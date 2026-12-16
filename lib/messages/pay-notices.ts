/**
 * lib/messages/pay-notices.ts
 *
 * Pure logic for the pay emails and Connor's heads-up (PAY-NOTICES.md):
 * which Paychex pay period an AOS payroll run belongs to, how AOS hours
 * compare with Paychex's, and each person's lines for the email.
 * No I/O; unit-tested.
 */

import type { ShiftRow } from "./values";

export interface PaychexPeriod {
  payPeriodId: string;
  status: string; // INITIAL | ENTRY | COMPLETED | …
  startDate: string | null;
  endDate: string | null;
  checkDate: string | null; // YYYY-MM-DD
  submitByDate: string | null;
  checkCount: number | null;
  description?: string | null;
}

export interface PaychexCheckLite {
  workerId: string;
  checkDate: string | null;
  hours: number;
}

export interface RunEntry {
  employee_key: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  work_date: string; // YYYY-MM-DD
  position: string | null;
  job_id: string | null;
  total_hours: number | null;
  pay_total_hours: number | null;
}

export interface RunPerson {
  employeeKey: string;
  name: string;
  firstName: string;
  email: string | null;
  workerId: string | null;
  hours: number;
  jobIds: string[];
  shifts: ShiftRow[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Hours this entry is paid for (the payroll adjustment wins over worked hours). */
export function entryHours(e: Pick<RunEntry, "total_hours" | "pay_total_hours">): number {
  const h = e.pay_total_hours ?? e.total_hours ?? 0;
  return Number.isFinite(Number(h)) ? Number(h) : 0;
}

/**
 * One row per person in a run, with their shifts for [items] (job name and
 * position on each line) and total hours.
 */
export function groupRunEntries(
  entries: RunEntry[],
  workerIds: Map<string, string | null>,
  jobNames: Map<string, string>,
  people: Map<string, { name?: string | null; first?: string | null; email?: string | null }> = new Map(),
): RunPerson[] {
  const by = new Map<string, RunPerson>();
  for (const e of entries) {
    if (!e.employee_key) continue;
    const p = people.get(e.employee_key);
    const r = by.get(e.employee_key) ?? {
      employeeKey: e.employee_key,
      name: (p?.name || [e.first_name, e.last_name].filter(Boolean).join(" ")).trim(),
      firstName: (p?.first || e.first_name || "").trim(),
      email: (p?.email || e.email || null),
      workerId: workerIds.get(e.employee_key) ?? null,
      hours: 0,
      jobIds: [],
      shifts: [],
    };
    const h = entryHours(e);
    r.hours = round2(r.hours + h);
    if (e.job_id && !r.jobIds.includes(e.job_id)) r.jobIds.push(e.job_id);
    r.shifts.push({
      event_date: e.work_date,
      hours: h,
      position: e.position ?? "",
      job: e.job_id ? jobNames.get(e.job_id) ?? "" : "",
    });
    by.set(e.employee_key, r);
  }
  return [...by.values()]
    .map((r) => ({ ...r, shifts: r.shifts.sort((a, b) => a.event_date.localeCompare(b.event_date)) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The Paychex pay period for an AOS run: the one whose check date is the
 * run's pay date; else the first check date after it (AOS pay dates have
 * been earlier than Paychex's real ones). Off-cycle periods with a single
 * check are only used on an exact date match.
 */
export function matchPayPeriod(periods: PaychexPeriod[], payDate: string | null): PaychexPeriod | null {
  if (!payDate) return null;
  const withDate = periods.filter((p) => p.checkDate);
  const exact = withDate.filter((p) => p.checkDate === payDate).sort((a, b) => (b.checkCount ?? 0) - (a.checkCount ?? 0));
  if (exact.length) return exact[0];
  const after = withDate
    .filter((p) => (p.checkDate as string) > payDate && (p.checkCount ?? 0) > 1)
    .sort((a, b) => (a.checkDate as string).localeCompare(b.checkDate as string));
  return after[0] ?? null;
}

/** Hours on one Paychex check: every earning with hours that isn't memo-only. */
export function paychexCheckHours(check: { earnings?: { hours?: string | number | null; memoed?: boolean | null }[] }): number {
  let h = 0;
  for (const e of check.earnings ?? []) {
    if (e.memoed) continue;
    const n = Number(e.hours ?? 0);
    if (Number.isFinite(n)) h += n;
  }
  return round2(h);
}

export type CompareKind = "match" | "hours_differ" | "no_worker_id" | "not_in_paychex" | "paychex_only";

export interface CompareRow {
  kind: CompareKind;
  employeeKey: string | null;
  workerId: string | null;
  name: string;
  aosHours: number | null;
  paychexHours: number | null;
}

/**
 * AOS run vs Paychex checks, person by person (Connor's heads-up). Several
 * checks for one worker in a period are added together.
 */
export function comparePayroll(
  people: RunPerson[],
  checks: PaychexCheckLite[],
  paychexNames: Map<string, string> = new Map(),
  tolerance = 0.01,
): CompareRow[] {
  const px = new Map<string, number>();
  for (const c of checks) px.set(c.workerId, round2((px.get(c.workerId) ?? 0) + c.hours));
  const seen = new Set<string>();
  const rows: CompareRow[] = [];
  for (const p of people) {
    if (!p.workerId) {
      rows.push({ kind: "no_worker_id", employeeKey: p.employeeKey, workerId: null, name: p.name, aosHours: p.hours, paychexHours: null });
      continue;
    }
    seen.add(p.workerId);
    const ph = px.get(p.workerId);
    if (ph === undefined) {
      rows.push({ kind: "not_in_paychex", employeeKey: p.employeeKey, workerId: p.workerId, name: p.name, aosHours: p.hours, paychexHours: null });
    } else {
      rows.push({
        kind: Math.abs(ph - p.hours) <= tolerance ? "match" : "hours_differ",
        employeeKey: p.employeeKey,
        workerId: p.workerId,
        name: p.name,
        aosHours: p.hours,
        paychexHours: ph,
      });
    }
  }
  for (const [workerId, hours] of px) {
    if (seen.has(workerId)) continue;
    rows.push({ kind: "paychex_only", employeeKey: null, workerId, name: paychexNames.get(workerId) ?? `Paychex worker ${workerId}`, aosHours: null, paychexHours: hours });
  }
  const order: CompareKind[] = ["not_in_paychex", "hours_differ", "no_worker_id", "paychex_only", "match"];
  return rows.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.name.localeCompare(b.name));
}

export const COMPARE_LABEL: Record<CompareKind, string> = {
  not_in_paychex: "In AOS, not in Paychex (will go unpaid unless added)",
  hours_differ: "Hours differ",
  no_worker_id: "In AOS, no Paychex worker ID (can't be matched)",
  paychex_only: "In Paychex, not in this AOS run",
  match: "Match",
};

/** The heads-up as plain text, one line per difference. Empty when all match. */
export function headsUpText(rows: CompareRow[], checkDate: string | null): string {
  const diffs = rows.filter((r) => r.kind !== "match");
  if (!diffs.length) return "";
  const fmt = (n: number | null) => (n == null ? "—" : String(round2(n)));
  const lines: string[] = [];
  for (const kind of ["not_in_paychex", "hours_differ", "no_worker_id", "paychex_only"] as CompareKind[]) {
    const group = diffs.filter((r) => r.kind === kind);
    if (!group.length) continue;
    lines.push(`${COMPARE_LABEL[kind]} (${group.length}):`);
    for (const r of group) lines.push(`  ${r.name}: AOS ${fmt(r.aosHours)} h, Paychex ${fmt(r.paychexHours)} h`);
    lines.push("");
  }
  const matched = rows.length - diffs.length;
  return `Payroll check ${checkDate ?? ""}: ${matched} match, ${diffs.length} to look at.\n\n${lines.join("\n").trim()}\n`;
}
