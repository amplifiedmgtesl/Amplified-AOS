"use client";

/**
 * Crew messages on a job (crew texting plan 2026-12-17; John's review 12/18):
 * - JobCrewPageBox (job details, by the venue): the crew page link, always
 *   there, and Crew Instructions.
 * - JobBookedCrewSection (Assigned Crew tab): Text booked crew (You're booked
 *   text + email, PPE and payroll setup), each person's PPE / payroll, each
 *   day's evening-before text and answer, and "send now" per day. Waits until
 *   the crew page is ready (venue, address, a time each day).
 * - JobInvitesSection (Invites tab): find people near the venue or add
 *   someone new (checked against AOS first), send the invite by text and
 *   email, track answers, re-send, Add to Employee Directory, Book.
 *
 * Reads with the signed-in user's access (any AOS role); sends through
 * /api/crew-texts.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { accessToken } from "@/lib/messages/templates-store";
import { formatPhone, phoneKey } from "@/lib/dialpad/events";
import { smsSegments } from "@/lib/dialpad/sms";
import { classifyReply, jobPageMissing, looksLikeEmail, missingSentence } from "@/lib/crew-texts/logic";
import { loadZipCentroids, distanceBetweenZips, zip5 } from "@/lib/storage/zip-distance";
import { dayName, shortDate } from "@/lib/messages/values";
import { useAppPaths } from "@/lib/nav/paths";

interface Emp {
  employee_key: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  email: string | null;
  zip: string | null;
  status: string | null;
  paychex_worker_id: string | null;
}
interface Day { id: string; event_date: string; call_time?: string | null; start_time?: string | null }
interface Asg { id: string; job_request_day_id: string; employee_key: string | null; booked_text_at: string | null; day_text_at: string | null; coming: string | null }
interface Invite {
  id: string; employee_key: string | null; name: string | null; phone: string | null; email: string | null;
  to_address: string | null; distance_mi: number | null; log_id: string | null; email_log_id: string | null; invited_at: string | null;
  answer: string | null; answer_source: string | null; answer_at: string | null; answer_by: string | null; reply_text: string | null; notes: string | null;
}
interface Pos { id: string; name: string }
type Delivery = Map<string, { delivery: string | null; note: string | null; status: string }>;

const EMP_COLS = "employee_key, full_name, first_name, last_name, phone, email, zip, status, paychex_worker_id";
const fmtWhen = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const nameOf = (e: Emp | undefined) => (e?.full_name || [e?.first_name, e?.last_name].filter(Boolean).join(" ") || "").trim();
const isActive = (e: Emp) => !/terminated|inactive/i.test(e.status ?? "");

async function post(body: Record<string, unknown>) {
  const token = await accessToken();
  const res = await fetch("/api/crew-texts", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
    body: JSON.stringify(body),
  });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(r.error ?? `Failed (${res.status})`);
  return r;
}

function summarize(results: { status: string; error?: string | null; name?: string; skipReason?: string; kind?: string }[]): { ok: boolean; text: string } {
  const by = (kind: "text" | "email") => results.filter((r) => (r.kind === "email") === (kind === "email"));
  const failed = results.filter((r) => r.status === "failed");
  const parts: string[] = [];
  for (const kind of ["text", "email"] as const) {
    const rs = by(kind);
    const sent = rs.filter((r) => r.status === "sent").length;
    const queued = rs.filter((r) => r.status === "queued").length;
    const skipped = rs.filter((r) => r.status === "skipped" && r.skipReason !== "test_bulk").length;
    const word = kind === "text" ? "texts" : "emails";
    if (sent) parts.push(`${sent} ${word} sent`);
    if (queued) parts.push(`${queued} ${word} logged (sending is off on this system)`);
    if (skipped) parts.push(`${skipped} ${word} skipped`);
  }
  if (failed.length) parts.push(`${failed.length} failed: ${failed.slice(0, 3).map((f) => `${f.name ?? ""} ${f.error ?? ""}`.trim()).join("; ")}`);
  if (!parts.length) parts.push("Nothing to send");
  return { ok: failed.length === 0, text: parts.join(", ") };
}

function Notice({ notice }: { notice: { ok: boolean; text: string } | null }) {
  if (!notice) return null;
  return (
    <div role="status" style={{ color: notice.ok ? "#2a5a31" : "#b91c1c", fontSize: 13, fontWeight: 600, marginBottom: 8 }}>
      {notice.ok ? "✓ " : "✗ "}{notice.text}
    </div>
  );
}

async function loadPeople(keys: string[]): Promise<Map<string, Emp>> {
  const m = new Map<string, Emp>();
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await supabase.from("employees").select(EMP_COLS).in("employee_key", keys.slice(i, i + 200));
    for (const e of (data ?? []) as Emp[]) if (!m.has(e.employee_key)) m.set(e.employee_key, e);
  }
  return m;
}

async function loadDelivery(ids: string[]): Promise<Delivery> {
  if (!ids.length) return new Map();
  const { data } = await supabase.from("notification_log").select("id, delivery, delivery_note, status").in("id", ids);
  return new Map(((data ?? []) as any[]).map((r) => [r.id, { delivery: r.delivery, note: r.delivery_note, status: r.status }]));
}

function deliveredLabel(d: { delivery: string | null; note: string | null; status: string } | undefined): string {
  if (!d) return "";
  if (d.status === "failed" || d.delivery === "failed") return `Failed${d.note ? `: ${d.note}` : ""}`;
  if (d.status === "skipped" || d.status === "queued") return "Not sent";
  return d.delivery === "delivered" ? "Yes" : "Sent";
}

// ── Crew page link + Crew Instructions (job details) ────────────────────

export function JobCrewPageBox({ jobRequestId, readOnly }: { jobRequestId: string; readOnly?: boolean }) {
  const [code, setCode] = useState<string | null>(null);
  const [instructions, setInstructions] = useState("");
  const [saved, setSaved] = useState("");
  const [state, setState] = useState<"" | "saving" | "saved" | "copied">("");
  const [error, setError] = useState("");

  useEffect(() => {
    supabase.from("job_requests").select("crew_instructions, share_code").eq("id", jobRequestId).single().then(({ data }) => {
      setCode((data as any)?.share_code ?? null);
      setInstructions((data as any)?.crew_instructions ?? "");
      setSaved((data as any)?.crew_instructions ?? "");
    });
  }, [jobRequestId]);

  const link = code && typeof window !== "undefined" ? `${window.location.origin}/job/${code}` : null;

  async function save() {
    setState("saving");
    setError("");
    const { error: e } = await supabase.from("job_requests").update({ crew_instructions: instructions.trim() || null }).eq("id", jobRequestId);
    if (e) { setError(e.message); setState(""); return; }
    setSaved(instructions);
    setState("saved");
  }

  return (
    <div style={{ marginTop: 12, display: "grid", gap: 6 }}>
      <div>
        <small title="The page crew get in their texts and emails: venue, map, days, lead, Crew Instructions, PPE">Crew page</small>
        <div className="action-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {link ? (
            <>
              <a href={link} target="_blank" rel="noreferrer" style={{ color: "#1d4ed8", textDecoration: "underline", fontSize: 14 }} title="Open the crew page in a new tab">
                {link.replace(/^https?:\/\//, "")}
              </a>
              <button type="button" className="secondary" onClick={() => { navigator.clipboard?.writeText(link); setState("copied"); }} title="Copy the link">
                {state === "copied" ? "Copied" : "Copy"}
              </button>
            </>
          ) : <span className="muted" style={{ fontSize: 13 }}>Save the job to get its link.</span>}
        </div>
      </div>
      <div>
        <small title="Shown on the crew page and in the You're booked email: parking, where to meet, security, extra PPE for this job">Crew Instructions</small>
        <textarea value={instructions} onChange={(e) => { setInstructions(e.target.value); if (state === "saved") setState(""); }} rows={3} style={{ width: "100%" }} disabled={readOnly} placeholder="Parking, where to meet, security check-in, extra PPE…" />
        {!readOnly && (
          <div className="action-row" style={{ marginTop: 4, gap: 8, alignItems: "center" }}>
            <button type="button" className="secondary" onClick={save} disabled={state === "saving" || instructions === saved}>
              {state === "saving" ? "Saving…" : "Save Crew Instructions"}
            </button>
            {state === "saved" && <span style={{ color: "#2a5a31", fontSize: 12 }}>✓ Saved</span>}
            {error && <span style={{ color: "#b91c1c", fontSize: 12 }}>{error}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

// ── Booked crew messages (Assigned Crew tab) ────────────────────────────

export function JobBookedCrewSection({ jobRequestId, readOnly, refreshKey }: { jobRequestId: string; readOnly?: boolean; refreshKey?: number }) {
  const paths = useAppPaths();
  const [days, setDays] = useState<Day[]>([]);
  const [asg, setAsg] = useState<Asg[]>([]);
  const [people, setPeople] = useState<Map<string, Emp>>(new Map());
  const [ppe, setPpe] = useState<{ version: number; acked: Set<string> } | null>(null);
  const [notReady, setNotReady] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data: job }, { data: dayRows }, { data: pv }] = await Promise.all([
      supabase.from("job_requests").select("venue, venue_address, city").eq("id", jobRequestId).single(),
      supabase.from("job_request_days").select("id, event_date, call_time, start_time").eq("job_request_id", jobRequestId).order("event_date"),
      supabase.from("ppe_versions").select("version").order("version", { ascending: false }).limit(1),
    ]);
    const d = ((dayRows ?? []) as Day[]).filter((x) => x.event_date);
    setDays(d);
    setNotReady(missingSentence(jobPageMissing(job as any, d)));
    let a: Asg[] = [];
    if (d.length) {
      const { data } = await supabase
        .from("job_request_assignments")
        .select("id, job_request_day_id, employee_key, booked_text_at, day_text_at, coming")
        .in("job_request_day_id", d.map((x) => x.id));
      a = ((data ?? []) as Asg[]).filter((x) => x.employee_key);
    }
    setAsg(a);
    const keys = [...new Set(a.map((x) => x.employee_key!))];
    setPeople(await loadPeople(keys));
    const version = (pv ?? [])[0]?.version as number | undefined;
    if (version && keys.length) {
      const { data } = await supabase.from("ppe_acks").select("employee_key").eq("version", version).in("employee_key", keys);
      setPpe({ version, acked: new Set(((data ?? []) as any[]).map((r) => r.employee_key)) });
    } else setPpe(version ? { version, acked: new Set() } : null);
  }, [jobRequestId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  async function run(label: string, body: Record<string, unknown>) {
    setBusy(label);
    setNotice(null);
    try {
      const r = await post({ jobId: jobRequestId, ...body });
      if (r.results) setNotice(summarize(r.results));
      await load();
    } catch (e: any) {
      setNotice({ ok: false, text: String(e?.message ?? e) });
    } finally {
      setBusy(null);
    }
  }

  const crewKeys = useMemo(() => [...new Set(asg.map((a) => a.employee_key!))], [asg]);
  const notTexted = crewKeys.filter((k) => asg.some((a) => a.employee_key === k && !a.booked_text_at));
  const bookedAt = (k: string) => asg.filter((a) => a.employee_key === k).map((a) => a.booked_text_at).filter(Boolean).sort()[0] ?? null;
  if (!crewKeys.length) return null;

  return (
    <section style={{ marginTop: 16 }}>
      <Notice notice={notice} />
      <div className="action-row" style={{ marginBottom: 6, flexWrap: "wrap" }}>
        <h3 className="section-title" style={{ fontSize: 15, margin: 0, flex: 1 }}>Crew messages</h3>
        {!readOnly && (
          <button
            type="button"
            onClick={() => run("booked", { action: "booked" })}
            disabled={!!busy || notTexted.length === 0 || !!notReady}
            title={notReady || "You're booked text and email (their days, times, calendar link, job page); PPE link to anyone who hasn't acknowledged it; payroll setup to anyone not in Paychex"}
          >
            {busy === "booked" ? "Sending…" : `Text booked crew (${notTexted.length})`}
          </button>
        )}
      </div>
      <div style={{ overflowX: "auto" }}>
        <table className="table" style={{ fontSize: 13 }}>
          <thead>
            <tr>
              <th>Name</th><th>Phone</th><th>You&apos;re booked</th><th title={ppe ? `PPE version ${ppe.version}` : ""}>PPE</th><th>Payroll</th>
              {days.map((d) => <th key={d.id} title="Evening-before text and answer">{dayName(d.event_date)} {shortDate(d.event_date)}</th>)}
            </tr>
          </thead>
          <tbody>
            {crewKeys.map((k) => {
              const e = people.get(k);
              return (
                <tr key={k}>
                  <td><Link href={paths.employee(k, "messages")}>{nameOf(e) || k}</Link></td>
                  <td style={{ color: phoneKey(e?.phone) ? undefined : "#b91c1c" }}>{phoneKey(e?.phone) ? formatPhone(e!.phone) : "no mobile"}</td>
                  <td>{bookedAt(k) ? fmtWhen(bookedAt(k)) : <span className="muted">not yet</span>}</td>
                  <td>{ppe?.acked.has(k) ? "✓" : <span className="muted">not yet</span>}</td>
                  <td>{e?.paychex_worker_id ? "✓" : <span style={{ color: "#b45309" }}>not set up</span>}</td>
                  {days.map((d) => {
                    const rows = asg.filter((a) => a.employee_key === k && a.job_request_day_id === d.id);
                    if (!rows.length) return <td key={d.id} />;
                    const r = rows.find((x) => x.coming) ?? rows[0];
                    return (
                      <td key={d.id} title={r.day_text_at ? `Texted ${fmtWhen(r.day_text_at)}` : "Not texted yet"}>
                        {r.coming === "yes" ? <strong style={{ color: "#166534" }}>✓ coming</strong>
                          : r.coming === "no" ? <strong style={{ color: "#b91c1c" }}>✗ not coming</strong>
                          : r.day_text_at ? <span style={{ color: "#b45309" }}>no reply</span> : <span className="muted">·</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {days.length > 0 && !readOnly && (
        <div className="action-row" style={{ marginTop: 8, flexWrap: "wrap", gap: 6 }}>
          <span className="muted" style={{ fontSize: 12 }} title="Goes automatically 12 hours before each person's arrival, between 8 AM and 9 PM job time">Evening-before text:</span>
          {days.map((d) => {
            const rows = asg.filter((a) => a.job_request_day_id === d.id);
            const left = new Set(rows.filter((a) => !a.day_text_at).map((a) => a.employee_key)).size;
            return (
              <button key={d.id} type="button" className="secondary" disabled={!!busy || left === 0 || !!notReady} onClick={() => run(`day-${d.id}`, { action: "day_now", dayId: d.id })} title={notReady || "Send it now to everyone that day who hasn't had it"}>
                {busy === `day-${d.id}` ? "Sending…" : `${dayName(d.event_date)} ${shortDate(d.event_date)}: send now (${left})`}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ── Invites tab ─────────────────────────────────────────────────────────

export function JobInvitesSection({ jobRequestId, venueZip, readOnly }: { jobRequestId: string; venueZip?: string; readOnly?: boolean }) {
  const [days, setDays] = useState<Day[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [people, setPeople] = useState<Map<string, Emp>>(new Map());
  const [delivery, setDelivery] = useState<Delivery>(new Map());
  const [positions, setPositions] = useState<Pos[]>([]);
  const [assigned, setAssigned] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data: dayRows }, { data: inv }, { data: pos }] = await Promise.all([
      supabase.from("job_request_days").select("id, event_date").eq("job_request_id", jobRequestId).order("event_date"),
      supabase.from("job_invites").select("*").eq("job_request_id", jobRequestId).order("distance_mi", { ascending: true, nullsFirst: false }),
      supabase.from("positions").select("id, name").eq("is_active", true).order("sort_order"),
    ]);
    const d = ((dayRows ?? []) as Day[]).filter((x) => x.event_date);
    setDays(d);
    setPositions((pos ?? []) as Pos[]);
    const invList = (inv ?? []) as Invite[];
    setInvites(invList);
    let a: string[] = [];
    if (d.length) {
      const { data } = await supabase.from("job_request_assignments").select("employee_key").in("job_request_day_id", d.map((x) => x.id));
      a = ((data ?? []) as any[]).map((x) => x.employee_key).filter(Boolean);
    }
    setAssigned(new Set(a));
    setPeople(await loadPeople([...new Set(invList.map((x) => x.employee_key).filter(Boolean) as string[])]));
    setDelivery(await loadDelivery(invList.flatMap((x) => [x.log_id, x.email_log_id]).filter(Boolean) as string[]));
  }, [jobRequestId]);

  useEffect(() => { load(); }, [load]);

  async function run(label: string, body: Record<string, unknown>) {
    setBusy(label);
    setNotice(null);
    try {
      const r = await post({ jobId: jobRequestId, ...body });
      if (r.results) setNotice(summarize(r.results));
      await load();
      return r;
    } catch (e: any) {
      setNotice({ ok: false, text: String(e?.message ?? e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <Notice notice={notice} />
      <InvitesBlock
        jobRequestId={jobRequestId}
        venueZip={venueZip}
        days={days}
        positions={positions}
        invites={invites}
        people={people}
        delivery={delivery}
        assignedKeys={assigned}
        busy={busy}
        readOnly={readOnly}
        run={run}
        reload={load}
        setNotice={setNotice}
      />
    </div>
  );
}

interface Pick {
  /** employee_key, or "new:<phone|email>" for someone not in AOS. */
  id: string;
  e?: Emp;
  newbie?: { name: string; phone: string; email: string };
  miles: number | null;
  checked: boolean;
}

function InvitesBlock(p: {
  jobRequestId: string;
  venueZip?: string;
  days: Day[];
  positions: Pos[];
  invites: Invite[];
  people: Map<string, Emp>;
  delivery: Delivery;
  assignedKeys: Set<string>;
  busy: string | null;
  readOnly?: boolean;
  run: (label: string, body: Record<string, unknown>) => Promise<any>;
  reload: () => Promise<void>;
  setNotice: (n: { ok: boolean; text: string } | null) => void;
}) {
  const paths = useAppPaths();
  const [open, setOpen] = useState(false);
  const [radius, setRadius] = useState(100);
  const [found, setFound] = useState<Pick[]>([]);
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Emp[]>([]);
  const [body, setBody] = useState("");
  const [booking, setBooking] = useState<string | null>(null);
  // Add someone new: name + mobile and/or email, checked against AOS first.
  const [nn, setNn] = useState({ name: "", phone: "", email: "" });
  const [matches, setMatches] = useState<Emp[] | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    supabase.from("message_templates").select("body").eq("key", "sms_invite").limit(1).then(({ data }) => {
      setBody(((data ?? [])[0] as any)?.body ?? "");
    });
  }, []);

  useEffect(() => {
    if (q.trim().length < 2) { setHits([]); return; }
    let live = true;
    const t = setTimeout(async () => {
      const { data } = await supabase.from("employees").select(EMP_COLS).eq("is_deleted", false).ilike("full_name", `%${q.trim()}%`).limit(10);
      if (live) setHits((data ?? []) as Emp[]);
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const invited = new Set(p.invites.map((i) => i.employee_key).filter(Boolean) as string[]);
  const invitedPhones = new Set(p.invites.map((i) => phoneKey(i.phone)).filter(Boolean));
  const invitedEmails = new Set(p.invites.map((i) => (i.email ?? "").toLowerCase()).filter(Boolean));

  async function findNearby() {
    setFinding(true);
    try {
      const centroids = await loadZipCentroids();
      const jobZip = zip5(p.venueZip);
      if (!jobZip || !centroids[jobZip]) {
        p.setNotice({ ok: false, text: "Set the venue zip on the job to find people nearby. You can still add people by name." });
        return;
      }
      const all: Emp[] = [];
      for (let start = 0; start < 20000; start += 1000) {
        const { data } = await supabase.from("employees").select(EMP_COLS).eq("is_deleted", false).not("phone", "is", null).range(start, start + 999);
        all.push(...((data ?? []) as Emp[]));
        if ((data ?? []).length < 1000) break;
      }
      const seen = new Set<string>();
      const list = all
        .filter((e) => isActive(e) && phoneKey(e.phone) && !invited.has(e.employee_key) && !p.assignedKeys.has(e.employee_key))
        .filter((e) => (seen.has(e.employee_key) ? false : (seen.add(e.employee_key), true)))
        .map((e) => ({ e, miles: distanceBetweenZips(centroids, jobZip, e.zip) }))
        .filter((x) => x.miles !== null && x.miles <= radius)
        .sort((a, b) => (a.miles ?? 0) - (b.miles ?? 0))
        .map((x) => ({ id: x.e.employee_key, e: x.e, miles: x.miles, checked: true }));
      setFound((cur) => [...cur.filter((c) => !c.e || !list.some((l) => l.id === c.id)), ...list]);
      if (!list.length) p.setNotice({ ok: false, text: `No one new with a mobile number within ${radius} miles.` });
    } finally {
      setFinding(false);
    }
  }

  function addPerson(e: Emp) {
    setQ("");
    setHits([]);
    setMatches(null);
    setNn({ name: "", phone: "", email: "" });
    if (!phoneKey(e.phone) && !looksLikeEmail(e.email)) { p.setNotice({ ok: false, text: `${nameOf(e)} has no mobile number or email.` }); return; }
    if (invited.has(e.employee_key)) { p.setNotice({ ok: false, text: `${nameOf(e)} is already invited.` }); return; }
    if (p.assignedKeys.has(e.employee_key)) { p.setNotice({ ok: false, text: `${nameOf(e)} is already on the crew.` }); return; }
    setFound((cur) => (cur.some((x) => x.id === e.employee_key) ? cur : [{ id: e.employee_key, e, miles: null, checked: true }, ...cur]));
  }

  /** Someone new: look for them in AOS by email, mobile and name before adding. */
  async function checkNew() {
    const name = nn.name.trim();
    const ph = phoneKey(nn.phone);
    const em = nn.email.trim();
    if (!name) { p.setNotice({ ok: false, text: "Type their name." }); return; }
    if (!ph && !em) { p.setNotice({ ok: false, text: "Type a mobile number or an email." }); return; }
    if (nn.phone.trim() && !ph) { p.setNotice({ ok: false, text: "That mobile number doesn't look right (10 digits)." }); return; }
    if (em && !looksLikeEmail(em)) { p.setNotice({ ok: false, text: "That email doesn't look right." }); return; }
    setChecking(true);
    try {
      const found = new Map<string, Emp>();
      const add = (rows: any[] | null) => { for (const e of (rows ?? []) as Emp[]) if (!found.has(e.employee_key)) found.set(e.employee_key, e); };
      if (em) add((await supabase.from("employees").select(EMP_COLS).eq("is_deleted", false).ilike("email", em).limit(5)).data);
      if (ph) {
        const { data } = await supabase.from("employees").select(EMP_COLS).eq("is_deleted", false).ilike("phone", `%${ph.slice(-4)}%`).limit(200);
        add(((data ?? []) as Emp[]).filter((e) => phoneKey(e.phone) === ph));
      }
      const parts = name.split(/\s+/).filter((x) => x.length > 1);
      if (parts.length) {
        let qy = supabase.from("employees").select(EMP_COLS).eq("is_deleted", false);
        for (const part of parts) qy = qy.ilike("full_name", `%${part}%`);
        add((await qy.limit(10)).data);
      }
      const list = [...found.values()];
      if (list.length) setMatches(list);
      else addNew();
    } finally {
      setChecking(false);
    }
  }

  function addNew() {
    const ph = phoneKey(nn.phone);
    const em = nn.email.trim().toLowerCase();
    if ((ph && invitedPhones.has(ph)) || (em && invitedEmails.has(em))) {
      p.setNotice({ ok: false, text: `${nn.name.trim()} is already invited.` });
      return;
    }
    const id = `new:${ph || em}`;
    setFound((cur) => (cur.some((x) => x.id === id) ? cur : [{ id, newbie: { name: nn.name.trim(), phone: ph ?? "", email: em }, miles: null, checked: true }, ...cur]));
    setNn({ name: "", phone: "", email: "" });
    setMatches(null);
  }

  const chosen = found.filter((x) => x.checked);
  const seg = smsSegments(body);
  const texted = chosen.filter((x) => phoneKey(x.e?.phone ?? x.newbie?.phone)).length;

  async function send() {
    const r = await p.run("invite", {
      action: "invite",
      body,
      people: chosen.map((x) => x.e
        ? { employeeKey: x.e.employee_key, distance: x.miles != null ? Math.round(x.miles) : null }
        : { name: x.newbie!.name, phone: x.newbie!.phone || null, email: x.newbie!.email || null }),
    });
    if (r?.results) { setFound([]); setOpen(false); }
  }

  async function setAnswer(inv: Invite, answer: string) {
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from("job_invites").update({
      answer: answer || null, answer_source: answer ? "manual" : null, answer_by: answer ? user?.id ?? null : null, answer_at: answer ? new Date().toISOString() : null,
    }).eq("id", inv.id);
    if (error) p.setNotice({ ok: false, text: error.message }); else p.reload();
  }

  async function saveNotes(inv: Invite, notes: string) {
    if ((inv.notes ?? "") === notes) return;
    const { error } = await supabase.from("job_invites").update({ notes: notes || null }).eq("id", inv.id);
    if (error) p.setNotice({ ok: false, text: error.message }); else p.reload();
  }

  async function addToDirectory(inv: Invite) {
    const r = await p.run(`add-${inv.id}`, { action: "add_employee", inviteId: inv.id });
    if (r?.employeeKey) p.setNotice({ ok: true, text: r.existed ? `${inv.name} was already in AOS; linked.` : `${inv.name} added to the Employee Directory.` });
  }

  const failedOf = (i: Invite) => [i.log_id, i.email_log_id].some((id) => id && /Failed/.test(deliveredLabel(p.delivery.get(id))));
  const counts = {
    invited: p.invites.length,
    yes: p.invites.filter((i) => i.answer === "yes").length,
    no: p.invites.filter((i) => i.answer === "no").length,
    read: p.invites.filter((i) => i.answer === "read").length,
    none: p.invites.filter((i) => !i.answer).length,
    failed: p.invites.filter(failedOf).length,
  };

  return (
    <section>
      <div className="action-row" style={{ marginBottom: 6, flexWrap: "wrap" }}>
        <h3 className="section-title" style={{ fontSize: 15, margin: 0, flex: 1 }}>Invites</h3>
        {p.invites.length > 0 && (
          <span className="muted" style={{ fontSize: 12 }}>
            Invited {counts.invited} · Yes {counts.yes} · No {counts.no} · Read it {counts.read} · No reply {counts.none}{counts.failed ? ` · Failed ${counts.failed}` : ""}
          </span>
        )}
        {!p.readOnly && counts.none > 0 && (
          <button type="button" className="secondary" disabled={!!p.busy || !body.trim()} onClick={() => p.run("resend", { action: "resend", body })} title="Send the invite again (text and email), only to people who haven't answered">
            {p.busy === "resend" ? "Sending…" : `Re-send to no replies (${counts.none})`}
          </button>
        )}
        {!p.readOnly && <button type="button" onClick={() => setOpen((o) => !o)}>{open ? "Close" : p.invites.length ? "Invite more" : "Invite people"}</button>}
      </div>

      {open && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="action-row" style={{ flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <label title="Active people with a mobile number, by their home zip">Within <input type="number" value={radius} min={5} max={1000} onChange={(e) => setRadius(Number(e.target.value) || 100)} style={{ width: 70 }} /> miles</label>
            <button type="button" className="secondary" onClick={findNearby} disabled={finding}>{finding ? "Finding…" : "Find people nearby"}</button>
            <div style={{ position: "relative", flex: 1, minWidth: 200 }}>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="or add a person by name" style={{ width: "100%" }} />
              {hits.length > 0 && (
                <div className="card" style={{ position: "absolute", zIndex: 5, left: 0, right: 0, top: "100%", padding: 6, maxHeight: 240, overflow: "auto" }}>
                  {hits.map((e) => (
                    <div key={e.employee_key} onMouseDown={() => addPerson(e)} style={{ padding: "6px 8px", cursor: "pointer" }}>
                      {nameOf(e)} <span className="muted" style={{ fontSize: 12 }}>{phoneKey(e.phone) ? formatPhone(e.phone) : e.email || "no mobile or email"}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="action-row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 8, alignItems: "center" }}>
            <span style={{ fontSize: 13, fontWeight: 600 }} title="Someone not in AOS yet. We check AOS for them first.">Add someone new:</span>
            <input value={nn.name} onChange={(e) => { setNn({ ...nn, name: e.target.value }); setMatches(null); }} placeholder="Name" style={{ width: 160 }} />
            <input value={nn.phone} onChange={(e) => { setNn({ ...nn, phone: e.target.value }); setMatches(null); }} placeholder="Mobile" style={{ width: 130 }} />
            <input value={nn.email} onChange={(e) => { setNn({ ...nn, email: e.target.value }); setMatches(null); }} placeholder="Email" style={{ width: 190 }} />
            <button type="button" className="secondary" onClick={checkNew} disabled={checking}>{checking ? "Checking…" : "Add"}</button>
          </div>
          {matches && (
            <div className="card" style={{ marginBottom: 8, padding: 8, fontSize: 13 }}>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>Already in AOS?</div>
              {matches.map((e) => (
                <div key={e.employee_key} className="action-row" style={{ gap: 8, padding: "3px 0" }}>
                  <span style={{ flex: 1 }}>{nameOf(e)} <span className="muted">{[phoneKey(e.phone) ? formatPhone(e.phone) : "", e.email].filter(Boolean).join(" · ")}</span></span>
                  <button type="button" className="secondary" onClick={() => addPerson(e)}>Use this person</button>
                </div>
              ))}
              <div className="action-row" style={{ marginTop: 4 }}>
                <button type="button" className="secondary" onClick={addNew} title="Invite them as someone not in AOS yet">None of these: add {nn.name.trim() || "them"} as new</button>
              </div>
            </div>
          )}

          {found.length > 0 && (
            <>
              <div className="action-row" style={{ fontSize: 13, marginBottom: 4 }}>
                <span style={{ flex: 1 }}><strong>{chosen.length}</strong> of {found.length} ticked</span>
                <button type="button" className="secondary" onClick={() => setFound((c) => c.map((x) => ({ ...x, checked: true })))}>All</button>
                <button type="button" className="secondary" onClick={() => setFound((c) => c.map((x) => ({ ...x, checked: false })))}>None</button>
              </div>
              <div style={{ maxHeight: 260, overflow: "auto", border: "1px solid var(--line)", borderRadius: 10, marginBottom: 10 }}>
                {found.map((x) => (
                  <label key={x.id} style={{ display: "flex", gap: 8, padding: "5px 10px", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                    <input type="checkbox" checked={x.checked} onChange={(ev) => setFound((c) => c.map((y) => (y.id === x.id ? { ...y, checked: ev.target.checked } : y)))} />
                    <span style={{ flex: 1 }}>
                      {x.e ? nameOf(x.e) : x.newbie!.name}
                      {x.newbie && <span style={{ color: "#b45309", fontSize: 11 }}> not in AOS</span>}
                    </span>
                    <span className="muted">{x.miles != null ? `${Math.round(x.miles)} mi` : "added"}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          <label className="field-label" title="[first name], [city], [dates] and [job link] fill in. Type the rate in. Anyone with an email also gets it by email; email only if there's no mobile.">Invite text</label>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} style={{ width: "100%" }} />
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {seg.chars} characters · {seg.segments} {seg.segments === 1 ? "text" : "texts"} each
            {texted > 0 && <> · {texted} texted · about ${(texted * seg.segments * 0.008).toFixed(2)}</>}
          </div>
          <div className="action-row" style={{ marginTop: 8 }}>
            <button type="button" onClick={send} disabled={!!p.busy || chosen.length === 0 || !body.trim()}>
              {p.busy === "invite" ? "Sending…" : `Send to ${chosen.length}`}
            </button>
          </div>
        </div>
      )}

      {p.invites.length > 0 && (
        <div style={{ overflowX: "auto" }}>
          <table className="table" style={{ fontSize: 13 }}>
            <thead>
              <tr><th>Name</th><th>Distance</th><th>Invited</th><th>Delivered</th><th>Answer</th><th>Their reply</th><th>Notes</th><th /></tr>
            </thead>
            <tbody>
              {p.invites.map((inv) => {
                const e = inv.employee_key ? p.people.get(inv.employee_key) : undefined;
                const textD = inv.log_id ? deliveredLabel(p.delivery.get(inv.log_id)) : "";
                const emailD = inv.email_log_id ? deliveredLabel(p.delivery.get(inv.email_log_id)) : "";
                const delivered = [textD && `Text: ${textD}`, emailD && `Email: ${emailD}`].filter(Boolean).join(" · ");
                const onCrew = !!inv.employee_key && p.assignedKeys.has(inv.employee_key);
                const answered = inv.answer === "yes" || inv.answer === "read";
                return (
                  <tr key={inv.id}>
                    <td>
                      {inv.employee_key
                        ? <Link href={paths.employee(inv.employee_key, "messages")}>{nameOf(e) || inv.name || inv.employee_key}</Link>
                        : <>{inv.name} <span style={{ color: "#b45309", fontSize: 11 }} title={[inv.phone ? formatPhone(inv.phone) : "", inv.email].filter(Boolean).join(" · ")}>not in AOS</span></>}
                    </td>
                    <td>{inv.distance_mi != null ? `${Math.round(Number(inv.distance_mi))} mi` : ""}</td>
                    <td>{fmtWhen(inv.invited_at)}</td>
                    <td style={{ color: /Failed/.test(delivered) ? "#b91c1c" : undefined }}>{delivered}</td>
                    <td title={inv.answer_source === "manual" ? `Set by hand ${fmtWhen(inv.answer_at)}` : inv.answer_at ? `From their reply ${fmtWhen(inv.answer_at)}` : ""}>
                      <select value={inv.answer ?? ""} onChange={(ev) => setAnswer(inv, ev.target.value)} disabled={p.readOnly}
                        style={{ fontWeight: 600, color: inv.answer === "yes" ? "#166534" : inv.answer === "no" ? "#b91c1c" : inv.answer === "read" ? "#b45309" : undefined }}>
                        <option value="">No reply</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                        <option value="read">Read it</option>
                      </select>
                      {inv.answer_source === "manual" && <span className="muted" style={{ fontSize: 11 }}> by hand</span>}
                    </td>
                    <td style={{ maxWidth: 220, whiteSpace: "pre-wrap" }}>{inv.reply_text ?? ""}</td>
                    <td><input defaultValue={inv.notes ?? ""} onBlur={(ev) => saveNotes(inv, ev.target.value.trim())} disabled={p.readOnly} style={{ width: 120 }} placeholder="e.g. Thu only" /></td>
                    <td>
                      {onCrew ? <span className="muted">on crew</span>
                        : p.readOnly ? null
                        : !inv.employee_key ? (
                          <button type="button" className="secondary" disabled={!!p.busy} onClick={() => addToDirectory(inv)} title="Make their employee record so they can be booked">
                            {p.busy === `add-${inv.id}` ? "Adding…" : "Add to Employee Directory"}
                          </button>
                        )
                        : answered && (
                          booking === inv.id
                            ? <BookForm inv={inv} days={p.days} positions={p.positions} onDone={() => { setBooking(null); p.reload(); }} onError={(t) => p.setNotice({ ok: false, text: t })} />
                            : <button type="button" className="secondary" onClick={() => setBooking(inv.id)}>Book</button>
                        )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Book: pick the days and the position; adds them to Assigned Crew, Confirmed. */
function BookForm({ inv, days, positions, onDone, onError }: { inv: Invite; days: Day[]; positions: Pos[]; onDone: () => void; onError: (t: string) => void }) {
  const guessAll = classifyReply(inv.reply_text) === "yes";
  const [picked, setPicked] = useState<Set<string>>(new Set(guessAll ? days.map((d) => d.id) : []));
  const [positionId, setPositionId] = useState(positions.find((x) => x.name === "Stagehand")?.id ?? positions[0]?.id ?? "");
  const [saving, setSaving] = useState(false);

  async function book() {
    if (!picked.size || !positionId) return;
    setSaving(true);
    const rows = [...picked].map((dayId, i) => ({
      id: `jra-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}${i}`,
      job_request_day_id: dayId,
      employee_key: inv.employee_key!,
      position_id: positionId,
      confirmed: true,
      notes: inv.notes || null,
      sort_order: 900,
    }));
    const { error } = await supabase.from("job_request_assignments").insert(rows);
    setSaving(false);
    if (error) onError(error.message); else onDone();
  }

  return (
    <div style={{ display: "grid", gap: 4, minWidth: 170 }}>
      <select value={positionId} onChange={(e) => setPositionId(e.target.value)}>
        {positions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
      {days.map((d) => (
        <label key={d.id} style={{ fontSize: 12 }}>
          <input type="checkbox" checked={picked.has(d.id)} onChange={(e) => setPicked((cur) => { const n = new Set(cur); if (e.target.checked) n.add(d.id); else n.delete(d.id); return n; })} />{" "}
          {dayName(d.event_date)} {shortDate(d.event_date)}
        </label>
      ))}
      <button onClick={book} disabled={saving || !picked.size || !positionId}>{saving ? "Booking…" : "Add to crew"}</button>
    </div>
  );
}
