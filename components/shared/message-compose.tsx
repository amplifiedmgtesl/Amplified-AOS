"use client";

/**
 * Messages → New email (PLAN.md §7b). Opened from the Messages screen, an
 * employee ("Email"), or a job ("Email crew": ?job=<id>, crew pre-ticked).
 *
 * One email per person, each filled in for that person (their own days on
 * the job), each starting its own conversation so replies come back to the
 * right person and job. A template is optional; its wording can be changed
 * for this send. Any fill-in left empty for anyone blocks Send.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useAppPaths } from "@/lib/nav/paths";
import { useSearchParams } from "next/navigation";
import { fillTemplate, type FillResult } from "@/lib/messages/fill";
import { buildValues, type CompanyRow, type ShiftRow } from "@/lib/messages/values";
import {
  listPreviewJobs,
  listTemplates,
  loadCompany,
  loadSenderName,
  searchPeople,
  type JobPick,
  type MessageTemplate,
  type PersonPick,
} from "@/lib/messages/templates-store";
import { problemLabel } from "@/lib/messages/delivery";
import { formatPhone, phoneKey } from "@/lib/dialpad/events";
import { smsSegments } from "@/lib/dialpad/sms";
import {
  loadEmailProblems,
  loadEmployee,
  loadJobCrew,
  loadRunRecipients,
  loadShiftsForPeople,
  sendEmails,
  summarizeSend,
  type EmailProblem,
  type Recipient,
  type RunRecipient,
  type SendResultRow,
} from "@/lib/messages/messages-store";
import { shortDate, dayName } from "@/lib/messages/values";

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

interface Row extends Recipient {
  /** stable id for the list: employee_key or the typed address */
  rid: string;
  checked: boolean;
}

/**
 * Payroll lines have no clock times: in a pay email swap a template's
 * "[start]–[end]" for the job name, which they do have.
 */
function runItemLine(line: string): string {
  return line.replace(/\[\s*start\s*\]\s*[–-]\s*\[\s*end\s*\]/i, "[job]");
}

function nextFriday(): string {
  const d = new Date();
  const add = (5 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + add);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function MessageCompose() {
  const paths = useAppPaths();
  const params = useSearchParams();
  // Email or Text. Pay emails (?run=) are email only.
  const [mode, setMode] = useState<"email" | "sms">(params.get("mode") === "text" && !params.get("run") ? "sms" : "email");
  const isText = mode === "sms";
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [itemLine, setItemLine] = useState("");

  const [jobs, setJobs] = useState<JobPick[]>([]);
  const [jobId, setJobId] = useState("");
  const [crewLoaded, setCrewLoaded] = useState<string | null>(null);
  const [dayFilter, setDayFilter] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [shiftsByKey, setShiftsByKey] = useState<Map<string, ShiftRow[]>>(new Map());

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PersonPick[]>([]);
  const [typed, setTyped] = useState("");

  const [company, setCompany] = useState<CompanyRow | null>(null);
  const [senderName, setSenderName] = useState("");
  const [payDate, setPayDate] = useState(nextFriday());
  const [previewIndex, setPreviewIndex] = useState(0);
  // Pay emails: ?run=<payroll run id> fills the list from the run, each
  // person with their own shifts, jobs and paid hours (PAY-NOTICES.md).
  const runId = params.get("run");
  const [runPeople, setRunPeople] = useState<Map<string, RunRecipient>>(new Map());
  const [runError, setRunError] = useState<string | null>(null);

  // Addresses that bounced, reported spam or are blocked: shown in red and
  // unticked once when they first appear, so nobody expects them to get it.
  const [badAddresses, setBadAddresses] = useState<Map<string, EmailProblem>>(new Map());
  const untickedForProblem = useRef<Set<string>>(new Set());
  const emailKey = rows.map((r) => (r.email ?? "").trim().toLowerCase()).filter(Boolean).sort().join(",");
  useEffect(() => {
    if (!emailKey) return;
    let live = true;
    loadEmailProblems(emailKey.split(",")).then((m) => {
      if (!live) return;
      setBadAddresses(m);
      setRows((cur) => cur.map((r) => {
        const e = (r.email ?? "").trim().toLowerCase();
        if (!m.has(e) || untickedForProblem.current.has(r.rid)) return r;
        untickedForProblem.current.add(r.rid);
        return { ...r, checked: false };
      }));
    });
    return () => { live = false; };
  }, [emailKey]);

  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string; results: SendResultRow[] } | null>(null);

  // ── Load ──────────────────────────────────────────────────────────────
  useEffect(() => {
    listTemplates(params.get("mode") === "text" && !params.get("run") ? "sms" : "email").then(({ templates }) => {
      setTemplates(templates);
      const key = params.get("template");
      const t = key ? templates.find((x) => x.key === key || x.id === key) : null;
      if (t) {
        setTemplateId(t.id);
        setSubject(t.subject);
        setBody(t.body);
        setItemLine(runId ? runItemLine(t.itemLine) : t.itemLine);
      }
    });
    if (runId) {
      loadRunRecipients(runId).then(({ payDate, people, error }) => {
        setRunError(error);
        if (payDate) setPayDate(payDate);
        setRunPeople(new Map(people.map((p) => [p.employee_key!, p])));
        // Nobody gets a pay email that says "0 hours": they start unticked and flagged.
        setRows(people.map((p) => ({ ...p, rid: p.employee_key!, checked: p.hours > 0 })));
      });
    }
    // Prefilled by another screen (Payroll → Paychex check → Email differences).
    try {
      const raw = sessionStorage.getItem("aos.compose.prefill");
      if (raw) {
        sessionStorage.removeItem("aos.compose.prefill");
        const pre = JSON.parse(raw) as { to?: string; subject?: string; body?: string };
        if (pre.subject) setSubject(pre.subject);
        if (pre.body) setBody(pre.body);
        const a = (pre.to ?? "").trim().toLowerCase();
        if (EMAIL_RE.test(a)) {
          setRows((cur) => (cur.some((r) => r.rid === a) ? cur : [...cur, { employee_key: null, name: a, first_name: null, preferred_name: null, last_name: null, email: a, phone: null, rid: a, checked: true }]));
        } else if (phoneKey(a)) {
          const k = phoneKey(a)!;
          setRows((cur) => (cur.some((r) => r.rid === k) ? cur : [...cur, { employee_key: null, name: formatPhone(k), first_name: null, preferred_name: null, last_name: null, email: null, phone: k, rid: k, checked: true }]));
        }
      }
    } catch { /* storage unavailable */ }
    loadCompany().then(setCompany);
    loadSenderName().then(setSenderName);
    listPreviewJobs().then(setJobs);
    const emp = params.get("employee");
    const job = params.get("job");
    if (job) setJobId(job);
    if (emp) {
      loadEmployee(emp).then((r) => {
        if (r) setRows((cur) => (cur.some((x) => x.rid === r.employee_key) ? cur : [...cur, { ...r, rid: r.employee_key!, checked: true }]));
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Email crew": a job from the link fills the list with its crew, ticked.
  useEffect(() => {
    const fromLink = params.get("job");
    if (!jobId || jobId !== fromLink || crewLoaded === jobId) return;
    setCrewLoaded(jobId);
    loadJobCrew(jobId).then((crew) => {
      setRows((cur) => {
        const have = new Set(cur.map((r) => r.rid));
        return [...cur, ...crew.filter((c) => !have.has(c.employee_key!)).map((c) => ({ ...c, rid: c.employee_key!, checked: true }))];
      });
    });
  }, [jobId, crewLoaded, params]);

  // The job's shifts for everyone listed (for [items] and [dates]).
  const keysKey = rows.map((r) => r.employee_key).filter(Boolean).sort().join(",");
  useEffect(() => {
    let cancelled = false;
    if (!jobId) { setShiftsByKey(new Map()); return; }
    loadShiftsForPeople(jobId, keysKey ? keysKey.split(",") : []).then((m) => { if (!cancelled) setShiftsByKey(m); });
    return () => { cancelled = true; };
  }, [jobId, keysKey]);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      const r = await searchPeople(query);
      if (!cancelled) setResults(r);
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query]);

  function switchMode(next: "email" | "sms") {
    if (next === mode) return;
    setMode(next);
    setTemplateId("");
    setSubject("");
    setBody("");
    setItemLine("");
    setOutcome(null);
    listTemplates(next).then(({ templates }) => setTemplates(templates));
  }

  function pickTemplate(id: string) {
    setTemplateId(id);
    const t = templates.find((x) => x.id === id);
    if (t) {
      setSubject(t.subject);
      setBody(t.body);
      setItemLine(runId ? runItemLine(t.itemLine) : t.itemLine);
    }
    setOutcome(null);
  }

  function addPerson(p: PersonPick) {
    setRows((cur) => (cur.some((r) => r.rid === p.employee_key) ? cur : [...cur, {
      employee_key: p.employee_key,
      name: p.full_name ?? "",
      first_name: p.first_name ?? null,
      preferred_name: p.preferred_name ?? null,
      last_name: p.last_name ?? null,
      email: p.email ?? null,
      phone: p.phone ?? null,
      rid: p.employee_key,
      checked: true,
    }]));
    setQuery("");
    setResults([]);
  }

  function addTyped() {
    if (isText) {
      const k = phoneKey(typed);
      if (!k) return;
      setRows((cur) => (cur.some((r) => r.rid === k) ? cur : [...cur, {
        employee_key: null, name: formatPhone(k), first_name: null, preferred_name: null, last_name: null, email: null, phone: k, rid: k, checked: true,
      }]));
      setTyped("");
      return;
    }
    const a = typed.trim().toLowerCase();
    if (!EMAIL_RE.test(a)) return;
    setRows((cur) => (cur.some((r) => r.rid === a) ? cur : [...cur, {
      employee_key: null, name: a, first_name: null, preferred_name: null, last_name: null, email: a, phone: null, rid: a, checked: true,
    }]));
    setTyped("");
  }

  async function addCrew() {
    if (!jobId) return;
    const crew = await loadJobCrew(jobId);
    setRows((cur) => {
      const have = new Set(cur.map((r) => r.rid));
      return [...cur, ...crew.filter((c) => !have.has(c.employee_key!)).map((c) => ({ ...c, rid: c.employee_key!, checked: true }))];
    });
  }

  const job = jobs.find((j) => j.id === jobId) ?? null;
  const jobDays = useMemo(() => {
    const s = new Set<string>();
    for (const r of rows) for (const d of r.days ?? []) s.add(d);
    return [...s].sort();
  }, [rows]);

  const visible = rows.filter((r) => !dayFilter || (r.days ?? []).includes(dayFilter));
  const chosen = visible.filter((r) => r.checked);
  const hasAddress = (r: Row) => (isText ? !!phoneKey(r.phone) : !!r.email && EMAIL_RE.test(r.email.trim()));
  const sendable = chosen.filter(hasAddress);
  const noEmail = chosen.filter((r) => !hasAddress(r));

  // Fill for everyone being sent to; any failure blocks Send.
  const filled = useMemo(() => {
    return sendable.map((r) => {
      const fromRun = r.employee_key ? runPeople.get(r.employee_key) : undefined;
      const shifts = fromRun ? fromRun.shifts : r.employee_key ? shiftsByKey.get(r.employee_key) ?? [] : [];
      const { values, items } = buildValues({
        person: r.employee_key ? { first_name: r.first_name, preferred_name: r.preferred_name, last_name: r.last_name, full_name: r.name, email: r.email, phone: r.phone } : { email: r.email },
        job: fromRun ? fromRun.job : job,
        shifts,
        company,
        senderName,
        pay: { payDate, totalHours: fromRun ? fromRun.hours : null },
      });
      return { row: r, result: fillTemplate({ subject, body, itemLine }, values, items, { keepLines: isText }) as FillResult };
    });
  }, [sendable, shiftsByKey, runPeople, job, company, senderName, payDate, subject, body, itemLine, isText]);
  const seg = smsSegments(filled[0]?.result.text ?? body);

  const problems = filled.filter((f) => !f.result.ok);
  const usesPayDate = /\[\s*pay date\s*!?\]/i.test(subject + body);
  const idx = Math.min(previewIndex, Math.max(0, filled.length - 1));
  const shown = filled[idx] ?? null;
  const canSend = !sending && filled.length > 0 && problems.length === 0 && (isText || subject.trim() !== "") && body.trim() !== "";

  async function send() {
    setSending(true);
    setOutcome(null);
    const { results, error } = await sendEmails({
      templateId: templateId || null,
      channel: mode,
      messages: filled.map((f) => ({
        to: isText ? phoneKey(f.row.phone)! : f.row.email!.trim(),
        name: f.row.employee_key ? f.row.name : null,
        employeeKey: f.row.employee_key,
        jobRequestId: jobId || (f.row.employee_key ? runPeople.get(f.row.employee_key)?.jobId ?? null : null),
        subject: isText ? "" : f.result.subject,
        text: f.result.text,
      })),
    });
    setSending(false);
    setConfirming(false);
    if (error) setOutcome({ ok: false, text: error, results: [] });
    else setOutcome({ ...summarizeSend(results), results });
  }

  const missingFor = (f: { result: FillResult }) => [...f.result.missing.map((m) => `[${m}]`), ...f.result.unknown.map((u) => `[${u}] (unknown)`)].join(", ");

  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 16, alignItems: "start" }} className="template-editor-grid">
      {/* ── Left: who and what ───────────────────────────────────────── */}
      <div className="card">
        <div className="action-row" style={{ marginBottom: 10 }}>
          <h2 className="section-title" style={{ margin: 0, flex: 1 }}>{isText ? "New text" : "New email"}</h2>
          {!runId && (
            <span className="action-row" style={{ gap: 4 }}>
              <button className={isText ? "secondary" : undefined} onClick={() => switchMode("email")}>✉️ Email</button>
              <button className={isText ? undefined : "secondary"} onClick={() => switchMode("sms")}>💬 Text</button>
            </span>
          )}
          <Link href={paths.messages} className="secondary" style={{ fontSize: 13 }}>Back to Messages</Link>
        </div>

        {runId && (
          <div style={{ marginBottom: 10, fontSize: 13 }}>
            <strong>From payroll run</strong> · pay date {payDate}{" "}
            <Link href={`/payroll/${encodeURIComponent(runId)}`}>open run</Link>
            {runError && <div style={{ color: "#b91c1c" }}>{runError}</div>}
          </div>
        )}
        {!runId && <label className="field-label">Job</label>}
        {!runId && <div className="action-row" style={{ marginBottom: 10 }}>
          <select value={jobId} onChange={(e) => { setJobId(e.target.value); setDayFilter(""); }} style={{ flex: 1 }} title="Fills [job], [venue], [dates] and each person's own days">
            <option value="">(no job)</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>{j.request_date ?? ""} · {j.event_name ?? j.job_no ?? j.id}</option>
            ))}
          </select>
          <button className="secondary" onClick={addCrew} disabled={!jobId} title="Add everyone assigned to this job">+ Crew</button>
        </div>}

        <label className="field-label">To</label>
        <div style={{ position: "relative", marginBottom: 6 }}>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Add a person by name" style={{ width: "100%" }} />
          {results.length > 0 && (
            <div className="card" style={{ position: "absolute", zIndex: 5, left: 0, right: 0, top: "100%", padding: 6, maxHeight: 260, overflow: "auto" }}>
              {results.map((p) => (
                <div key={p.employee_key} onMouseDown={() => addPerson(p)} style={{ padding: "6px 8px", cursor: "pointer" }}>
                  {p.full_name} <span className="muted" style={{ fontSize: 12 }}>{isText ? (p.phone ? formatPhone(p.phone) : "no phone") : p.email || "no email"}</span>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="action-row" style={{ marginBottom: 10 }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addTyped()} placeholder={isText ? "or type a phone number" : "or type an email address"} style={{ flex: 1 }} />
          <button className="secondary" onClick={addTyped} disabled={isText ? !phoneKey(typed) : !EMAIL_RE.test(typed.trim())}>Add</button>
        </div>

        {rows.length > 0 && (
          <>
            <div className="action-row" style={{ marginBottom: 6, fontSize: 13 }}>
              <span style={{ flex: 1 }}><strong>{chosen.length}</strong> of {visible.length} ticked</span>
              {jobDays.length > 1 && (
                <select value={dayFilter} onChange={(e) => setDayFilter(e.target.value)} title="Only people working this day">
                  <option value="">All days</option>
                  {jobDays.map((d) => <option key={d} value={d}>{dayName(d)} {shortDate(d)}</option>)}
                </select>
              )}
              <button className="secondary" onClick={() => setRows((cur) => cur.map((r) => (visible.includes(r) ? { ...r, checked: true } : r)))}>All</button>
              <button className="secondary" onClick={() => setRows((cur) => cur.map((r) => (visible.includes(r) ? { ...r, checked: false } : r)))}>None</button>
            </div>
            <div style={{ maxHeight: 280, overflow: "auto", border: "1px solid var(--line)", borderRadius: 10, marginBottom: 12 }}>
              {visible.map((r) => (
                <label key={r.rid} style={{ display: "flex", gap: 8, padding: "6px 10px", borderBottom: "1px solid var(--line)", alignItems: "baseline", fontSize: 13 }}>
                  <input type="checkbox" checked={r.checked} onChange={(e) => setRows((cur) => cur.map((x) => (x.rid === r.rid ? { ...x, checked: e.target.checked } : x)))} />
                  <span style={{ flex: 1 }}>
                    {r.name}
                    {(r.positions ?? []).length > 0 && <span className="muted"> · {(r.positions ?? []).join(", ")}</span>}
                    {r.employee_key && runPeople.has(r.employee_key) && !(runPeople.get(r.employee_key)!.hours > 0) && (
                      <span style={{ color: "#b91c1c" }} title="No paid hours on this run. Check the run before emailing them."> · 0 hrs</span>
                    )}
                  </span>
                  <span className="muted" style={{ color: hasAddress(r) ? undefined : "#b91c1c" }}>
                    {isText ? (phoneKey(r.phone) ? formatPhone(r.phone) : "no phone") : r.email || "no email"}
                    {!isText && badAddresses.has((r.email ?? "").trim().toLowerCase()) && (
                      <span style={{ color: "#b91c1c", display: "block", fontSize: 12 }}>{problemLabel(badAddresses.get((r.email ?? "").trim().toLowerCase())!)}</span>
                    )}
                  </span>
                  <button className="secondary" style={{ padding: "0 6px" }} title="Take off the list" onClick={(e) => { e.preventDefault(); setRows((cur) => cur.filter((x) => x.rid !== r.rid)); }}>×</button>
                </label>
              ))}
            </div>
          </>
        )}

        <label className="field-label">Template</label>
        <select value={templateId} onChange={(e) => pickTemplate(e.target.value)} style={{ width: "100%", marginBottom: 10 }}>
          <option value="">(none: write it here)</option>
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>

        {!isText && <label className="field-label">Subject</label>}
        {!isText && <input value={subject} onChange={(e) => { setSubject(e.target.value); setOutcome(null); }} style={{ width: "100%", marginBottom: 10 }} />}
        <label className="field-label">Message</label>
        <textarea value={body} onChange={(e) => { setBody(e.target.value); setOutcome(null); }} rows={isText ? 5 : 12} style={{ width: "100%" }} />
        {isText && body.trim() && (
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }} title="Texts are billed per 160-character piece (70 with emoji or curly quotes)">
            {seg.chars} characters · {seg.segments} {seg.segments === 1 ? "text" : "texts"} each{seg.unicode ? " (has emoji or special characters)" : ""}
          </div>
        )}
        {/\[\s*items\s*!?\]/i.test(body) && (
          <>
            <label className="field-label" style={{ marginTop: 10 }}>Line per shift ([items])</label>
            <input value={itemLine} onChange={(e) => setItemLine(e.target.value)} style={{ width: "100%" }} />
          </>
        )}
        {usesPayDate && (
          <div style={{ marginTop: 10 }}>
            <label className="field-label">Pay date</label>
            <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
          </div>
        )}
      </div>

      {/* ── Right: preview and send ──────────────────────────────────── */}
      <div className="card">
        <div className="action-row" style={{ marginBottom: 8 }}>
          <strong style={{ flex: 1 }}>
            {filled.length === 0 ? "Preview" : filled.length === 1 ? "Goes to 1 person" : `Goes to ${filled.length} people, one ${isText ? "text" : "email"} each`}
          </strong>
          {filled.length > 1 && (
            <>
              <button className="secondary" onClick={() => setPreviewIndex(Math.max(0, idx - 1))} disabled={idx === 0}>‹</button>
              <span className="muted" style={{ fontSize: 13 }}>{idx + 1} / {filled.length}</span>
              <button className="secondary" onClick={() => setPreviewIndex(Math.min(filled.length - 1, idx + 1))} disabled={idx >= filled.length - 1}>›</button>
            </>
          )}
        </div>

        <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 14, background: "#fff", minHeight: 160 }}>
          {shown ? (
            <>
              <div className="muted" style={{ fontSize: 12 }}>To: {isText ? formatPhone(shown.row.phone) : shown.row.email}</div>
              {!isText && <div style={{ fontWeight: 700, margin: "4px 0 10px" }}>{shown.result.subject || <span className="muted">(no subject)</span>}</div>}
              <div style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{shown.result.text}</div>
            </>
          ) : (
            <div className="muted">Add people and write the {isText ? "text" : "email"}.</div>
          )}
        </div>

        {noEmail.length > 0 && (
          <div style={{ color: "#b45309", fontSize: 13, marginTop: 8 }}>
            {isText ? "No phone number" : "No email address"}, not sent: {noEmail.map((r) => r.name).join(", ")}
          </div>
        )}
        {problems.length > 0 && (
          <div style={{ color: "#b91c1c", fontSize: 13, marginTop: 8 }}>
            {problems.length === filled.length
              ? <>Fill in first: {missingFor(problems[0])}</>
              : <>Can&apos;t fill in for {problems.length}: {problems.slice(0, 5).map((p) => `${p.row.name} (${missingFor(p)})`).join("; ")}{problems.length > 5 ? "…" : ""}</>}
          </div>
        )}

        <div className="action-row" style={{ marginTop: 12 }}>
          {!confirming ? (
            <button onClick={() => (filled.length > 1 ? setConfirming(true) : send())} disabled={!canSend} title={isText ? "From the Crew number. Replies come back to Messages." : "From jobs@amplified-aos.com. Replies come back to Messages."}>
              {sending ? "Sending…" : filled.length > 1 ? `Send ${filled.length} ${isText ? "texts" : "emails"}` : "Send"}
            </button>
          ) : (
            <>
              <button onClick={send} disabled={!canSend} style={{ background: "#b91c1c", borderColor: "#b91c1c", color: "#fff" }}>
                {sending ? "Sending…" : `Yes, send ${filled.length}`}
              </button>
              <button className="secondary" onClick={() => setConfirming(false)} disabled={sending}>Cancel</button>
            </>
          )}
          {outcome && (
            <span role="status" style={{ color: outcome.ok ? "#2a5a31" : "#b91c1c", fontSize: 13, fontWeight: 600, alignSelf: "center" }}>
              {outcome.ok ? "✓ " : "✗ "}{outcome.text}
            </span>
          )}
        </div>
        {outcome && outcome.results.some((r) => r.status === "failed") && (
          <ul style={{ fontSize: 13, color: "#b91c1c", marginTop: 8 }}>
            {outcome.results.filter((r) => r.status === "failed").map((r, i) => <li key={i}>{r.to}: {r.error}</li>)}
          </ul>
        )}
        {outcome?.ok && (
          <div style={{ marginTop: 8, fontSize: 13 }}>
            <Link href={`${paths.messages}?view=open`}>See it in Messages</Link>
          </div>
        )}
      </div>
    </div>
  );
}
