"use client";

/**
 * The job's "Invites & Texts" tab (crew texting plan, 2026-12-17):
 * 1. Crew page: the shared job page link and the job's Instructions box.
 * 2. Booked crew: who got "You're booked", PPE acknowledged, payroll set up,
 *    and each day's evening-before texts and YES replies.
 * 3. Invites: find people near the venue, send the availability text, track
 *    the answers, Book.
 *
 * Reads with the signed-in user's access (admin, coordinator); sends through
 * /api/crew-texts.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase/client";
import { accessToken } from "@/lib/messages/templates-store";
import { formatPhone, phoneKey } from "@/lib/dialpad/events";
import { smsSegments } from "@/lib/dialpad/sms";
import { classifyReply } from "@/lib/crew-texts/logic";
import { loadZipCentroids, distanceBetweenZips, zip5 } from "@/lib/storage/zip-distance";
import { dayName, shortDate } from "@/lib/messages/values";

interface Emp {
  employee_key: string;
  full_name: string | null;
  first_name: string | null;
  last_name: string | null;
  phone: string | null;
  zip: string | null;
  status: string | null;
  paychex_worker_id: string | null;
}
interface Day { id: string; event_date: string }
interface Asg { id: string; job_request_day_id: string; employee_key: string | null; booked_text_at: string | null; day_text_at: string | null; coming: string | null }
interface Invite {
  id: string; employee_key: string; to_address: string | null; distance_mi: number | null; log_id: string | null; invited_at: string | null;
  answer: string | null; answer_source: string | null; answer_at: string | null; answer_by: string | null; reply_text: string | null; notes: string | null;
}
interface Pos { id: string; name: string }

const EMP_COLS = "employee_key, full_name, first_name, last_name, phone, zip, status, paychex_worker_id";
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

function summarize(results: { status: string; error?: string | null; name?: string; skipReason?: string }[]): { ok: boolean; text: string } {
  const sent = results.filter((r) => r.status === "sent").length;
  const queued = results.filter((r) => r.status === "queued").length;
  const failed = results.filter((r) => r.status === "failed");
  const skipped = results.filter((r) => r.status === "skipped" && r.skipReason !== "test_bulk");
  const parts = [];
  if (sent) parts.push(`${sent} sent`);
  if (queued) parts.push(`${queued} logged (sending is off on this system)`);
  if (skipped.length) parts.push(`${skipped.length} skipped`);
  if (failed.length) parts.push(`${failed.length} failed: ${failed.slice(0, 3).map((f) => `${f.name ?? ""} ${f.error ?? ""}`.trim()).join("; ")}`);
  if (!parts.length) parts.push("Nothing to send");
  return { ok: failed.length === 0, text: parts.join(", ") };
}

export function JobCrewTextsSection({ jobRequestId, venueZip, readOnly }: { jobRequestId: string; venueZip?: string; readOnly?: boolean }) {
  const [days, setDays] = useState<Day[]>([]);
  const [asg, setAsg] = useState<Asg[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [people, setPeople] = useState<Map<string, Emp>>(new Map());
  const [delivery, setDelivery] = useState<Map<string, { delivery: string | null; note: string | null; status: string }>>(new Map());
  const [ppe, setPpe] = useState<{ version: number; acked: Set<string> } | null>(null);
  const [positions, setPositions] = useState<Pos[]>([]);
  const [instructions, setInstructions] = useState("");
  const [savedInstructions, setSavedInstructions] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data: job }, { data: dayRows }, { data: inv }, { data: pv }, { data: pos }] = await Promise.all([
      supabase.from("job_requests").select("crew_instructions, share_code").eq("id", jobRequestId).single(),
      supabase.from("job_request_days").select("id, event_date").eq("job_request_id", jobRequestId).order("event_date"),
      supabase.from("job_invites").select("*").eq("job_request_id", jobRequestId).order("distance_mi", { ascending: true, nullsFirst: false }),
      supabase.from("ppe_versions").select("version").order("version", { ascending: false }).limit(1),
      supabase.from("positions").select("id, name").eq("is_active", true).order("sort_order"),
    ]);
    setInstructions((job as any)?.crew_instructions ?? "");
    setSavedInstructions((job as any)?.crew_instructions ?? "");
    setLink((job as any)?.share_code ? `${window.location.origin}/job/${(job as any).share_code}` : null);
    const d = ((dayRows ?? []) as Day[]).filter((x) => x.event_date);
    setDays(d);
    setPositions((pos ?? []) as Pos[]);
    const invList = (inv ?? []) as Invite[];
    setInvites(invList);
    let a: Asg[] = [];
    if (d.length) {
      const { data } = await supabase
        .from("job_request_assignments")
        .select("id, job_request_day_id, employee_key, booked_text_at, day_text_at, coming")
        .in("job_request_day_id", d.map((x) => x.id));
      a = ((data ?? []) as Asg[]).filter((x) => x.employee_key);
    }
    setAsg(a);
    const keys = [...new Set([...a.map((x) => x.employee_key!), ...invList.map((x) => x.employee_key)])];
    const m = new Map<string, Emp>();
    for (let i = 0; i < keys.length; i += 200) {
      const { data } = await supabase.from("employees").select(EMP_COLS).in("employee_key", keys.slice(i, i + 200));
      for (const e of (data ?? []) as Emp[]) if (!m.has(e.employee_key)) m.set(e.employee_key, e);
    }
    setPeople(m);
    const version = (pv ?? [])[0]?.version as number | undefined;
    if (version && keys.length) {
      const { data } = await supabase.from("ppe_acks").select("employee_key").eq("version", version).in("employee_key", keys);
      setPpe({ version, acked: new Set(((data ?? []) as any[]).map((r) => r.employee_key)) });
    } else setPpe(version ? { version, acked: new Set() } : null);
    const logIds = invList.map((x) => x.log_id).filter(Boolean) as string[];
    if (logIds.length) {
      const { data } = await supabase.from("notification_log").select("id, delivery, delivery_note, status").in("id", logIds);
      setDelivery(new Map(((data ?? []) as any[]).map((r) => [r.id, { delivery: r.delivery, note: r.delivery_note, status: r.status }])));
    } else setDelivery(new Map());
  }, [jobRequestId]);

  useEffect(() => { load(); }, [load]);

  async function run(label: string, body: Record<string, unknown>) {
    setBusy(label);
    setNotice(null);
    try {
      const r = await post({ jobId: jobRequestId, ...body });
      if (r.url) setLink(r.url);
      if (r.results) setNotice(summarize(r.results));
      await load();
      return r;
    } catch (e: any) {
      setNotice({ ok: false, text: String(e?.message ?? e) });
    } finally {
      setBusy(null);
    }
  }

  async function saveInstructions() {
    setBusy("instructions");
    const { error } = await supabase.from("job_requests").update({ crew_instructions: instructions.trim() || null }).eq("id", jobRequestId);
    setBusy(null);
    if (error) setNotice({ ok: false, text: error.message });
    else { setSavedInstructions(instructions); setNotice({ ok: true, text: "Instructions saved." }); }
  }

  // ── Booked crew ─────────────────────────────────────────────────────
  const crewKeys = useMemo(() => [...new Set(asg.map((a) => a.employee_key!))], [asg]);
  const notTexted = crewKeys.filter((k) => asg.some((a) => a.employee_key === k && !a.booked_text_at));
  const bookedAt = (k: string) => asg.filter((a) => a.employee_key === k).map((a) => a.booked_text_at).filter(Boolean).sort()[0] ?? null;

  return (
    <div className="grid" style={{ gap: 16 }}>
      {notice && (
        <div role="status" style={{ color: notice.ok ? "#2a5a31" : "#b91c1c", fontSize: 13, fontWeight: 600 }}>
          {notice.ok ? "✓ " : "✗ "}{notice.text}
        </div>
      )}

      {/* 1. Crew page */}
      <section>
        <h3 className="section-title" style={{ fontSize: 15, margin: "0 0 6px" }}>Crew page</h3>
        <div className="action-row" style={{ marginBottom: 8, flexWrap: "wrap" }}>
          {link ? (
            <>
              <a href={link} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>{link.replace(/^https?:\/\//, "")}</a>
              <button className="secondary" onClick={() => navigator.clipboard?.writeText(link)} title="Copy the link">Copy</button>
            </>
          ) : (
            <button className="secondary" onClick={() => run("link", { action: "link" })} disabled={!!busy || readOnly} title="Make the link crew get in their You're booked text">
              Make job page link
            </button>
          )}
        </div>
        <label className="field-label" title="Shown on the job page: parking, where to meet, security, anything for this job">Instructions</label>
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4} style={{ width: "100%" }} disabled={readOnly} placeholder="Parking, where to meet, security check-in…" />
        {!readOnly && (
          <div className="action-row" style={{ marginTop: 6 }}>
            <button onClick={saveInstructions} disabled={busy === "instructions" || instructions === savedInstructions}>Save instructions</button>
          </div>
        )}
      </section>

      {/* 2. Booked crew */}
      <section>
        <div className="action-row" style={{ marginBottom: 6 }}>
          <h3 className="section-title" style={{ fontSize: 15, margin: 0, flex: 1 }}>Booked crew</h3>
          {!readOnly && (
            <button
              onClick={() => run("booked", { action: "booked" })}
              disabled={!!busy || notTexted.length === 0}
              title="You're booked with the job page link; also the PPE link to anyone who hasn't acknowledged it and payroll setup to anyone with no Paychex ID"
            >
              {busy === "booked" ? "Sending…" : `Text booked crew (${notTexted.length})`}
            </button>
          )}
        </div>
        {crewKeys.length === 0 ? (
          <div className="muted" style={{ fontSize: 13 }}>No one on Assigned Crew yet.</div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="table" style={{ fontSize: 13 }}>
              <thead>
                <tr>
                  <th>Name</th><th>Phone</th><th>You&apos;re booked</th><th title={ppe ? `PPE version ${ppe.version}` : ""}>PPE</th><th>Payroll</th>
                  {days.map((d) => <th key={d.id} title="Evening-before text and reply">{dayName(d.event_date)} {shortDate(d.event_date)}</th>)}
                </tr>
              </thead>
              <tbody>
                {crewKeys.map((k) => {
                  const e = people.get(k);
                  return (
                    <tr key={k}>
                      <td><Link href={`/employee-directory/${encodeURIComponent(k)}#messages`}>{nameOf(e) || k}</Link></td>
                      <td style={{ color: phoneKey(e?.phone) ? undefined : "#b91c1c" }}>{phoneKey(e?.phone) ? formatPhone(e!.phone) : "no mobile"}</td>
                      <td>{bookedAt(k) ? fmtWhen(bookedAt(k)) : <span className="muted">not yet</span>}</td>
                      <td>{ppe?.acked.has(k) ? "✓" : <span className="muted">not yet</span>}</td>
                      <td>{e?.paychex_worker_id ? "✓" : <span style={{ color: "#b45309" }}>not set up</span>}</td>
                      {days.map((d) => {
                        const rows = asg.filter((a) => a.employee_key === k && a.job_request_day_id === d.id);
                        if (!rows.length) return <td key={d.id} />;
                        const r = rows[0];
                        return (
                          <td key={d.id} title={r.day_text_at ? `Texted ${fmtWhen(r.day_text_at)}` : "Not texted yet"}>
                            {r.coming === "yes" ? <strong style={{ color: "#166534" }}>✓ coming</strong>
                              : r.coming === "no" ? <strong style={{ color: "#b91c1c" }}>✗ not coming</strong>
                              : r.day_text_at ? <span className="muted">texted</span> : <span className="muted">·</span>}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {days.length > 0 && crewKeys.length > 0 && !readOnly && (
          <div className="action-row" style={{ marginTop: 8, flexWrap: "wrap", gap: 6 }}>
            <span className="muted" style={{ fontSize: 12 }} title="Goes automatically 12 hours before each person's arrival, between 8 AM and 9 PM job time">Evening-before text:</span>
            {days.map((d) => {
              const rows = asg.filter((a) => a.job_request_day_id === d.id);
              const left = new Set(rows.filter((a) => !a.day_text_at).map((a) => a.employee_key)).size;
              return (
                <button key={d.id} className="secondary" disabled={!!busy || left === 0} onClick={() => run(`day-${d.id}`, { action: "day_now", dayId: d.id })} title="Send it now to everyone that day who hasn't had it">
                  {busy === `day-${d.id}` ? "Sending…" : `${dayName(d.event_date)} ${shortDate(d.event_date)}: send now (${left})`}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Invites */}
      <InvitesBlock
        jobRequestId={jobRequestId}
        venueZip={venueZip}
        days={days}
        positions={positions}
        invites={invites}
        people={people}
        delivery={delivery}
        assignedKeys={new Set(crewKeys)}
        busy={busy}
        readOnly={readOnly}
        run={run}
        reload={load}
        setNotice={setNotice}
      />
    </div>
  );
}

function InvitesBlock(p: {
  jobRequestId: string;
  venueZip?: string;
  days: Day[];
  positions: Pos[];
  invites: Invite[];
  people: Map<string, Emp>;
  delivery: Map<string, { delivery: string | null; note: string | null; status: string }>;
  assignedKeys: Set<string>;
  busy: string | null;
  readOnly?: boolean;
  run: (label: string, body: Record<string, unknown>) => Promise<any>;
  reload: () => Promise<void>;
  setNotice: (n: { ok: boolean; text: string } | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [radius, setRadius] = useState(100);
  const [found, setFound] = useState<{ e: Emp; miles: number | null; checked: boolean }[]>([]);
  const [finding, setFinding] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Emp[]>([]);
  const [body, setBody] = useState("");
  const [booking, setBooking] = useState<string | null>(null);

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

  const invited = new Set(p.invites.map((i) => i.employee_key));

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
        .map((x) => ({ ...x, checked: true }));
      setFound(list);
      if (!list.length) p.setNotice({ ok: false, text: `No one new with a mobile number within ${radius} miles.` });
    } finally {
      setFinding(false);
    }
  }

  function addPerson(e: Emp) {
    setQ("");
    setHits([]);
    if (!phoneKey(e.phone)) { p.setNotice({ ok: false, text: `${nameOf(e)} has no mobile number.` }); return; }
    if (invited.has(e.employee_key)) { p.setNotice({ ok: false, text: `${nameOf(e)} is already invited.` }); return; }
    setFound((cur) => (cur.some((x) => x.e.employee_key === e.employee_key) ? cur : [{ e, miles: null, checked: true }, ...cur]));
  }

  const chosen = found.filter((x) => x.checked);
  const seg = smsSegments(body);

  async function send() {
    const r = await p.run("invite", {
      action: "invite",
      body,
      people: chosen.map((x) => ({ employeeKey: x.e.employee_key, distance: x.miles != null ? Math.round(x.miles) : null })),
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

  const counts = {
    invited: p.invites.length,
    yes: p.invites.filter((i) => i.answer === "yes").length,
    no: p.invites.filter((i) => i.answer === "no").length,
    read: p.invites.filter((i) => i.answer === "read").length,
    none: p.invites.filter((i) => !i.answer).length,
    failed: p.invites.filter((i) => i.log_id && (p.delivery.get(i.log_id)?.delivery === "failed" || p.delivery.get(i.log_id)?.status === "failed")).length,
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
          <button className="secondary" disabled={!!p.busy || !body.trim()} onClick={() => p.run("resend", { action: "resend", body })} title="Send the invite text again, only to people who haven't answered">
            {p.busy === "resend" ? "Sending…" : `Re-send to no replies (${counts.none})`}
          </button>
        )}
        {!p.readOnly && <button onClick={() => setOpen((o) => !o)}>{open ? "Close" : p.invites.length ? "Invite more" : "Invite people"}</button>}
      </div>

      {open && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="action-row" style={{ flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <label title="Active people with a mobile number, by their home zip">Within <input type="number" value={radius} min={5} max={1000} onChange={(e) => setRadius(Number(e.target.value) || 100)} style={{ width: 70 }} /> miles</label>
            <button className="secondary" onClick={findNearby} disabled={finding}>{finding ? "Finding…" : "Find people nearby"}</button>
            <div style={{ position: "relative", flex: 1, minWidth: 200 }}>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="or add a person by name" style={{ width: "100%" }} />
              {hits.length > 0 && (
                <div className="card" style={{ position: "absolute", zIndex: 5, left: 0, right: 0, top: "100%", padding: 6, maxHeight: 240, overflow: "auto" }}>
                  {hits.map((e) => (
                    <div key={e.employee_key} onMouseDown={() => addPerson(e)} style={{ padding: "6px 8px", cursor: "pointer" }}>
                      {nameOf(e)} <span className="muted" style={{ fontSize: 12 }}>{phoneKey(e.phone) ? formatPhone(e.phone) : "no mobile"}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          {found.length > 0 && (
            <>
              <div className="action-row" style={{ fontSize: 13, marginBottom: 4 }}>
                <span style={{ flex: 1 }}><strong>{chosen.length}</strong> of {found.length} ticked</span>
                <button className="secondary" onClick={() => setFound((c) => c.map((x) => ({ ...x, checked: true })))}>All</button>
                <button className="secondary" onClick={() => setFound((c) => c.map((x) => ({ ...x, checked: false })))}>None</button>
              </div>
              <div style={{ maxHeight: 260, overflow: "auto", border: "1px solid var(--line)", borderRadius: 10, marginBottom: 10 }}>
                {found.map((x) => (
                  <label key={x.e.employee_key} style={{ display: "flex", gap: 8, padding: "5px 10px", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                    <input type="checkbox" checked={x.checked} onChange={(ev) => setFound((c) => c.map((y) => (y.e.employee_key === x.e.employee_key ? { ...y, checked: ev.target.checked } : y)))} />
                    <span style={{ flex: 1 }}>{nameOf(x.e)}</span>
                    <span className="muted">{x.miles != null ? `${Math.round(x.miles)} mi` : "added"}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          <label className="field-label" title="[first name], [city], [dates] and [job link] fill in. Type the rate in.">Invite text</label>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} style={{ width: "100%" }} />
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {seg.chars} characters · {seg.segments} {seg.segments === 1 ? "text" : "texts"} each
            {chosen.length > 0 && <> · {chosen.length} people · about ${(chosen.length * seg.segments * 0.008).toFixed(2)}</>}
          </div>
          <div className="action-row" style={{ marginTop: 8 }}>
            <button onClick={send} disabled={!!p.busy || chosen.length === 0 || !body.trim()}>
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
                const e = p.people.get(inv.employee_key);
                const d = inv.log_id ? p.delivery.get(inv.log_id) : undefined;
                const delivered = !d ? "" : d.status === "failed" ? `Failed${d.note ? `: ${d.note}` : ""}` : d.status === "skipped" || d.status === "queued" ? "Not sent" : d.delivery === "delivered" ? "Yes" : d.delivery === "failed" ? `Failed${d.note ? `: ${d.note}` : ""}` : "Sent";
                const onCrew = p.assignedKeys.has(inv.employee_key);
                return (
                  <tr key={inv.id}>
                    <td><Link href={`/employee-directory/${encodeURIComponent(inv.employee_key)}#messages`}>{nameOf(e) || inv.employee_key}</Link></td>
                    <td>{inv.distance_mi != null ? `${Math.round(Number(inv.distance_mi))} mi` : ""}</td>
                    <td>{fmtWhen(inv.invited_at)}</td>
                    <td style={{ color: /Failed/.test(delivered) ? "#b91c1c" : undefined }}>{delivered}</td>
                    <td title={inv.answer_source === "manual" ? `Set by hand ${fmtWhen(inv.answer_at)}` : inv.answer_at ? `From their text ${fmtWhen(inv.answer_at)}` : ""}>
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
                        : !p.readOnly && (inv.answer === "yes" || inv.answer === "read") && (
                          booking === inv.id
                            ? <BookForm inv={inv} days={p.days} positions={p.positions} onDone={() => { setBooking(null); p.reload(); }} onError={(t) => p.setNotice({ ok: false, text: t })} />
                            : <button className="secondary" onClick={() => setBooking(inv.id)}>Book</button>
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
      employee_key: inv.employee_key,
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
