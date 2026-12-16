/**
 * lib/paychex/api.ts — Paychex Flex API client (backlog #117, #120).
 *
 * SERVER ONLY. Import from app/api/** route handlers, never from client code:
 * it reads PAYCHEX_API_KEY / PAYCHEX_API_SECRET from the server environment.
 *
 * Reads workers (sync, onboarding lookups) and, for the Onboarding screen
 * only, creates in-progress workers. That one write needs worker write
 * access on the "Amplified AOS" app in Flex → Company Settings →
 * Integrated apps. Worker records come back with legalId (SSN), birthDate
 * and sex — toWorker() copies only the fields we use, so those never leave
 * this file.
 */

import type { PaychexWorker } from "./sync-plan";
import { planFill, type AosFill, type FillPlan } from "./fill";
import type { PaychexPeriod, PaychexCheckLite } from "@/lib/messages/pay-notices";
import { paychexCheckHours } from "@/lib/messages/pay-notices";

const BASE = "https://api.paychex.com";
const PAGE = 50;          // Paychex rejects limit > 50 with HTTP 400
const CONCURRENCY = 8;    // parallel reads (list pages, contact lookups)

export class PaychexConfigError extends Error {}

// A read that drops ("fetch failed") or gets a 429/5xx is tried again, up to
// 3 tries in all. With ~525 calls per full read (11/24: 824 workers, 507
// active), one dropped call used to fail the whole read. READS ONLY: writes
// (create, fill) are never retried, so nothing can be sent twice.
const TRIES = 3;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchRetry(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, init);
      if ((res.status === 429 || res.status >= 500) && attempt < TRIES) { await sleep(1000 * attempt); continue; }
      return res;
    } catch (e) {
      if (attempt >= TRIES) throw e;
      await sleep(1000 * attempt);
    }
  }
}

async function getToken(): Promise<string> {
  const id = process.env.PAYCHEX_API_KEY;
  const secret = process.env.PAYCHEX_API_SECRET;
  if (!id || !secret) throw new PaychexConfigError("Paychex API keys aren't set on the server (PAYCHEX_API_KEY / PAYCHEX_API_SECRET).");
  const res = await fetchRetry(`${BASE}/auth/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Paychex sign-in failed (HTTP ${res.status}).`);
  const json = await res.json();
  return json.access_token as string;
}

async function get(token: string, path: string): Promise<any> {
  const res = await fetchRetry(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Paychex request failed (HTTP ${res.status}) for ${path.split("?")[0]}.`);
  return res.json();
}

/** Company ID (Paychex's opaque key, not the 70400794 display number). */
async function companyIdFor(token: string): Promise<string> {
  const companies = await get(token, "/companies");
  const companyId = companies?.content?.[0]?.companyId;
  if (!companyId) throw new Error("Paychex returned no company for these API keys.");
  return companyId;
}

type RawWorker = {
  workerId: string;
  employeeId?: string;
  workerType?: string;
  name?: { givenName?: string; middleName?: string; familyName?: string };
  currentStatus?: { statusType?: string };
  hireDate?: string;
};

function toWorker(w: RawWorker): PaychexWorker {
  return {
    workerId: w.workerId,
    employeeId: String(w.employeeId ?? ""),
    workerType: w.workerType ?? "",
    firstName: w.name?.givenName ?? "",
    middleName: w.name?.middleName ?? "",
    lastName: w.name?.familyName ?? "",
    status: w.currentStatus?.statusType ?? "",
    hireDate: w.hireDate ? w.hireDate.slice(0, 10) : null,
    phone: "", email: "", street: "", city: "", stateCode: "", zip: "",
  };
}

/** Phone, email and mailing address for one worker. */
async function addContact(token: string, w: PaychexWorker): Promise<void> {
  const json = await get(token, `/workers/${encodeURIComponent(w.workerId)}/communications`);
  const list: any[] = json?.content ?? [];
  const pick = (type: string, prefer: string[]) =>
    list.filter((c) => c.type === type)
      .sort((a, b) => (prefer.indexOf(a.usageType) + 1 || 99) - (prefer.indexOf(b.usageType) + 1 || 99))[0];
  const email = pick("EMAIL", ["PERSONAL", "BUSINESS"]);
  // Seen 2026-10-14: type MOBILE_PHONE, fields dialCountry / dialArea / dialNumber.
  const phone = pick("MOBILE_PHONE", ["PERSONAL", "BUSINESS"]) ?? pick("PHONE", ["PERSONAL", "HOME", "BUSINESS"]);
  const addr = pick("STREET_ADDRESS", ["MAILING_ADDRESS", "HOME", "PERSONAL"]);
  w.email = email?.uri ?? "";
  w.phone = phone?.dialNumber ? `${phone.dialArea ?? ""}${phone.dialNumber}` : "";
  if (addr) {
    w.street = [addr.streetLineOne, addr.streetLineTwo].filter(Boolean).join(" ");
    w.city = addr.city ?? "";
    w.stateCode = addr.countrySubdivisionCode ?? "";
    w.zip = addr.postalCode ?? "";
  }
}

async function listWorkers(token: string): Promise<PaychexWorker[]> {
  const companyId = await companyIdFor(token);
  const path = (offset: number) => `/companies/${encodeURIComponent(companyId)}/workers?offset=${offset}&limit=${PAGE}`;
  // Page 1 says how many workers there are; the rest are read in parallel
  // (one at a time took ~37 s for 17 pages on 11/24).
  const first = await get(token, path(0));
  const pages: RawWorker[][] = [first?.content ?? []];
  const total = Number(first?.metadata?.pagination?.total ?? 0);
  if (total > PAGE) {
    const offsets: number[] = [];
    for (let o = PAGE; o < total; o += PAGE) offsets.push(o);
    let i = 0;
    const rest: RawWorker[][] = new Array(offsets.length);
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (i < offsets.length) {
        const n = i++;
        rest[n] = (await get(token, path(offsets[n])))?.content ?? [];
      }
    }));
    pages.push(...rest);
  } else if (!first?.metadata?.pagination && pages[0].length === PAGE) {
    // No total given: fall back to reading page by page.
    for (let offset = PAGE; ; offset += PAGE) {
      const rows: RawWorker[] = (await get(token, path(offset)))?.content ?? [];
      pages.push(rows);
      if (rows.length < PAGE) break;
    }
  }
  return pages.flat().map(toWorker);
}

/** Every Paychex worker (names/IDs only), plus the ACTIVE ones with contact
 *  info. One call per active worker for the contact info (~143 on 10/20,
 *  507 on 11/24), so
 *  screens read the copy in AOS instead (lib/paychex/snapshot.ts). */
export async function fetchPaychexWorkers(): Promise<{ active: PaychexWorker[]; all: PaychexWorker[] }> {
  const token = await getToken();
  const all = await listWorkers(token);
  const active = all.filter((w) => w.status === "ACTIVE");

  let i = 0;
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (i < active.length) {
      const w = active[i++];
      await addContact(token, w);
    }
  });
  await Promise.all(workers);
  return { active, all };
}

/** One worker by Paychex workerId, with contact info. Null if Paychex has no such worker. */
export async function fetchPaychexWorker(workerId: string): Promise<PaychexWorker | null> {
  const token = await getToken();
  const res = await fetchRetry(`${BASE}/workers/${encodeURIComponent(workerId)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Paychex request failed (HTTP ${res.status}) for /workers.`);
  const json = await res.json();
  const raw: RawWorker | undefined = json?.content?.[0] ?? json;
  if (!raw?.workerId) return null;
  const w = toWorker(raw);
  await addContact(token, w);
  return w;
}

export type NewWorker = {
  givenName: string;
  familyName: string;
  workerType: "EMPLOYEE" | "INDEPENDENT_CONTRACTOR";
  email: string;
  correlationId: string;
};

/** The request body we send — also what the log and a dry run show. */
export function newWorkerBody(w: NewWorker) {
  return [{
    workerCorrelationId: w.correlationId,
    workerType: w.workerType,
    name: { givenName: w.givenName, familyName: w.familyName },
    // Paychex emails the self-onboarding invite only when an email is in the
    // first call. Same shape the communications endpoint returns to us.
    communications: [{ type: "EMAIL", usageType: "PERSONAL", uri: w.email }],
  }];
}

export type CreateResult =
  | { ok: true; status: number; worker: PaychexWorker }
  | { ok: false; status: number; error: string };

/** Create an IN_PROGRESS worker. Only a 200 workerId is trusted: a 423
 *  (account locked) can return an ID that Paychex says not to use. */
export async function createPaychexWorker(w: NewWorker): Promise<CreateResult> {
  const token = await getToken();
  const companyId = await companyIdFor(token);
  const res = await fetch(`${BASE}/companies/${encodeURIComponent(companyId)}/workers`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/vnd.paychex.workers.v1+json",
    },
    body: JSON.stringify(newWorkerBody(w)),
    cache: "no-store",
  });
  const json: any = await res.json().catch(() => null);
  if (res.status !== 200 && res.status !== 201) {
    const msg = json?.errors?.[0]?.description ?? json?.errors?.[0]?.message ?? json?.message;
    const why = res.status === 423 ? "The Paychex account is locked — try again later."
      : res.status === 401 || res.status === 403 ? "Paychex refused: the AOS app doesn't have worker write access in Flex."
      : msg ? `Paychex said: ${msg}` : "Paychex didn't accept the request.";
    return { ok: false, status: res.status, error: `${why} (HTTP ${res.status})` };
  }
  const raw: RawWorker | undefined = json?.content?.[0];
  if (!raw?.workerId) return { ok: false, status: res.status, error: "Paychex replied without a worker ID." };
  const worker = toWorker(raw);
  try { await addContact(token, worker); } catch { /* checked by the caller */ }
  return { ok: true, status: res.status, worker };
}

async function send(token: string, method: "POST" | "PATCH", path: string, body: unknown): Promise<{ status: number; error: string | null }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (res.ok) return { status: res.status, error: null };
  const json: any = await res.json().catch(() => null);
  const msg = json?.errors?.[0]?.description ?? json?.errors?.[0]?.message ?? json?.message;
  return { status: res.status, error: `${msg ?? "Paychex didn't accept it"} (HTTP ${res.status})` };
}

export type FillResult = {
  plan: FillPlan | null;      // null when Paychex has no such worker
  done: string[];             // fields written (empty on a dry run)
  errors: string[];
};

/** Fill BLANKS on a Paychex worker from AOS (lib/paychex/fill.ts decides
 *  what). live=false only reads and plans. Never changes existing values. */
export async function fillPaychexWorker(workerId: string, aos: AosFill, live: boolean): Promise<FillResult> {
  const token = await getToken();
  const id = encodeURIComponent(workerId);
  const res = await fetchRetry(`${BASE}/workers/${id}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
  });
  if (res.status === 404) return { plan: null, done: [], errors: ["Paychex has no such worker."] };
  if (!res.ok) throw new Error(`Paychex request failed (HTTP ${res.status}) for /workers.`);
  const raw: any = (await res.json())?.content?.[0] ?? {};
  const comms: any[] = (await get(token, `/workers/${id}/communications`))?.content ?? [];
  const plan = planFill(aos, {
    status: raw.currentStatus?.statusType ?? "",
    hasPhone: comms.some((c) => c.type === "PHONE" || c.type === "MOBILE_PHONE"),
    hasAddress: comms.some((c) => c.type === "STREET_ADDRESS"),
    hireDate: raw.hireDate ?? null,
    exemptionType: raw.exemptionType ?? null,
    locationId: raw.locationId ?? null,
    organizationId: raw.organization?.organizationId ?? null,
  });
  const done: string[] = [];
  const errors: string[] = [];
  if (!live) return { plan, done, errors };

  if (plan.phone) {
    const r = await send(token, "POST", `/workers/${id}/communications`, plan.phone);
    r.error ? errors.push(`phone: ${r.error}`) : done.push("phone");
  }
  if (plan.address) {
    const r = await send(token, "POST", `/workers/${id}/communications`, plan.address);
    r.error ? errors.push(`address: ${r.error}`) : done.push("address");
  }
  if (plan.patch) {
    const r = await send(token, "PATCH", `/workers/${id}`, { workerId, ...plan.patch });
    r.error ? errors.push(`hire details: ${r.error}`) : done.push(...plan.fills.filter((f) => f !== "phone" && f !== "address"));
  }
  return { plan, done, errors };
}

// ── Pay periods and checks (pay emails, Connor's heads-up) ──────────────
// Only check dates, status and hours per worker leave this file. Net pay,
// rates, amounts and taxes are dropped here.


/** Pay periods whose check dates fall between from and to (YYYY-MM-DD). */
export async function fetchPayPeriods(from: string, to: string): Promise<PaychexPeriod[]> {
  const token = await getToken();
  const companyId = await companyIdFor(token);
  const json = await get(token, `/companies/${encodeURIComponent(companyId)}/payperiods?from=${from}T00:00:00Z&to=${to}T00:00:00Z`);
  return ((json?.content ?? []) as any[]).map((p) => ({
    payPeriodId: String(p.payPeriodId),
    status: String(p.status ?? ""),
    startDate: p.startDate ? String(p.startDate).slice(0, 10) : null,
    endDate: p.endDate ? String(p.endDate).slice(0, 10) : null,
    checkDate: p.checkDate ? String(p.checkDate).slice(0, 10) : null,
    submitByDate: p.submitByDate ? String(p.submitByDate).slice(0, 10) : null,
    checkCount: p.checkCount == null ? null : Number(p.checkCount),
    description: p.description ?? null,
  }));
}

/** Every check in a pay period, reduced to worker, date and hours. */
export async function fetchPeriodCheckHours(payPeriodId: string): Promise<PaychexCheckLite[]> {
  const token = await getToken();
  const companyId = await companyIdFor(token);
  const path = (offset: number) =>
    `/companies/${encodeURIComponent(companyId)}/checks?payperiodid=${encodeURIComponent(payPeriodId)}&offset=${offset}&limit=${PAGE}`;
  const lite = (c: any): PaychexCheckLite => ({
    workerId: String(c.workerId ?? ""),
    checkDate: c.checkDate ? String(c.checkDate).slice(0, 10) : null,
    hours: paychexCheckHours(c),
  });
  const first = await get(token, path(0));
  const out: PaychexCheckLite[] = ((first?.content ?? []) as any[]).map(lite);
  const total = Number(first?.metadata?.pagination?.itemCount ?? out.length);
  const offsets: number[] = [];
  for (let o = PAGE; o < total; o += PAGE) offsets.push(o);
  for (let i = 0; i < offsets.length; i += CONCURRENCY) {
    const pages = await Promise.all(offsets.slice(i, i + CONCURRENCY).map((o) => get(token, path(o))));
    for (const p of pages) out.push(...((p?.content ?? []) as any[]).map(lite));
  }
  return out.filter((c) => c.workerId);
}
