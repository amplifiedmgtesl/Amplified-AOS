"use client";

/**
 * One email conversation (PLAN.md §7): every message in and out, the person
 * and job it's about, and a reply box. Replying sends from
 * jobs@amplified-aos.com in the same thread and marks the conversation done.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BackRow } from "./back-link";
import { useAppPaths } from "@/lib/nav/paths";
import { ContactLink, EmailLink, PhoneLink } from "@/components/shared/contact-link";
import { formatPhone } from "@/lib/dialpad/events";
import { smsSegments } from "@/lib/dialpad/sms";
import { fillTemplate } from "@/lib/messages/fill";
import { buildValues, type CompanyRow, type ShiftRow } from "@/lib/messages/values";
import { newPartOfReply, replySubject } from "@/lib/messages/threads";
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
import {
  voicemailAudio,
  linkThread,
  loadEmployee,
  loadJob,
  loadShiftsForPeople,
  loadThread,
  markThreadRead,
  sendEmails,
  setThreadStatus,
  summarizeSend,
  userNames,
  type LogMessage,
  type Recipient,
  type ThreadSummary,
} from "@/lib/messages/messages-store";

const STATUS_LABEL: Record<string, string> = { needs_person: "Needs a person", open: "Waiting on them", done: "Done" };

function stamp(ts: string) {
  return new Date(ts).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function outcomeNote(m: LogMessage): string | null {
  if (m.direction === "inbound") return null;
  if (m.status === "queued") return "Not sent: email is switched off on this system.";
  if (m.status === "failed") return `Failed: ${m.error ?? "unknown error"}`;
  if (m.skip_reason === "test_bulk") return "Logged only (test system sends just the first email of a group).";
  if (m.status === "skipped") return `Skipped (${m.skip_reason}).`;
  if (m.redirected_to) return `Test system: delivered to ${m.redirected_to}, not ${m.to_address}.`;
  return null;
}

export default function MessageThread({ id }: { id: string }) {
  const paths = useAppPaths();
  const [thread, setThread] = useState<ThreadSummary | null>(null);
  const [messages, setMessages] = useState<LogMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [person, setPerson] = useState<Recipient | null>(null);
  const [job, setJob] = useState<JobPick | null>(null);
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [senders, setSenders] = useState<Map<string, string>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [company, setCompany] = useState<CompanyRow | null>(null);
  const [senderName, setSenderName] = useState("");
  const [reply, setReply] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Linking an unknown sender
  const [linking, setLinking] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<PersonPick[]>([]);
  const [jobs, setJobs] = useState<JobPick[]>([]);

  async function reload() {
    const r = await loadThread(id);
    setThread(r.thread);
    setMessages(r.messages);
    setError(r.error);
    if (r.thread?.unread) markThreadRead(id);
    if (r.thread?.employee_key) loadEmployee(r.thread.employee_key).then(setPerson); else setPerson(null);
    if (r.thread?.job_request_id) loadJob(r.thread.job_request_id).then(setJob); else setJob(null);
    setSenders(await userNames(r.messages.map((m) => m.sent_by ?? "")));
  }

  useEffect(() => {
    reload();
    loadCompany().then(setCompany);
    loadSenderName().then(setSenderName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Reply templates of the conversation's kind (Text for texts, Email for email).
  const replyChannel = thread?.channel === "sms" ? "sms" : "email";
  useEffect(() => {
    listTemplates(replyChannel).then(({ templates }) => setTemplates(templates));
  }, [replyChannel]);

  useEffect(() => {
    if (!job || !person?.employee_key) { setShifts([]); return; }
    loadShiftsForPeople(job.id, [person.employee_key]).then((m) => setShifts(m.get(person.employee_key!) ?? []));
  }, [job, person]);

  useEffect(() => {
    if (!linking) return;
    if (!jobs.length) listPreviewJobs().then(setJobs);
    let cancelled = false;
    const t = setTimeout(async () => { const r = await searchPeople(q); if (!cancelled) setFound(r); }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q, linking, jobs.length]);

  const filled = useMemo(() => {
    const { values, items } = buildValues({
      person: person ? { first_name: person.first_name, preferred_name: person.preferred_name, last_name: person.last_name, full_name: person.name, email: person.email, phone: person.phone } : { full_name: thread?.contact_name ?? "", email: thread?.contact_email ?? "" },
      job,
      shifts,
      company,
      senderName,
    });
    const tpl = templates.find((t) => t.id === templateId);
    return fillTemplate({ subject: replySubject(thread?.subject), body: reply, itemLine: tpl?.itemLine ?? "" }, values, items, { keepLines: thread?.channel === "sms" });
  }, [reply, person, job, shifts, company, senderName, thread, templates, templateId]);

  function applyTemplate(tid: string) {
    setTemplateId(tid);
    const t = templates.find((x) => x.id === tid);
    if (t) setReply(t.body);
  }

  async function sendReply() {
    if (!thread) return;
    setSending(true);
    setResult(null);
    const isText = thread.channel === "sms";
    const { results, error } = await sendEmails({
      threadId: thread.id,
      templateId: templateId || null,
      channel: isText ? "sms" : "email",
      messages: [{ to: isText ? thread.contact_phone ?? "" : thread.contact_email ?? "", subject: isText ? "" : filled.subject, text: filled.text }],
    });
    setSending(false);
    if (error) { setResult({ ok: false, text: error }); return; }
    const s = summarizeSend(results);
    setResult(s);
    if (s.ok || results.some((r) => r.status === "queued")) {
      setReply("");
      setTemplateId("");
      reload();
    }
  }

  async function changeStatus(status: ThreadSummary["status"]) {
    const e = await setThreadStatus(id, status);
    if (e) setError(e); else reload();
  }

  if (error && !thread) return <div className="card" style={{ color: "#b91c1c" }}>{error}</div>;
  if (!thread) return <div className="muted">Loading…</div>;

  const who = person?.name || thread.contact_name || thread.contact_email || "Unknown sender";
  // Newest first. A text conversation shows its last 7 days; the rest is on the person's page.
  const newest = messages.length ? new Date(messages[messages.length - 1].created_at).getTime() : 0;
  const shown = [...messages]
    .filter((m) => thread.channel !== "sms" || newest - new Date(m.created_at).getTime() <= 7 * 86400000)
    .reverse();
  const isText = thread.channel === "sms";
  const replyTo = isText ? thread.contact_phone : thread.contact_email;
  const seg = smsSegments(filled.text);
  const canReply = !!replyTo && filled.ok && reply.trim() !== "" && !sending;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <BackRow fallback={paths.messages} />
      <div className="card">
        <div className="action-row" style={{ alignItems: "baseline", gap: 10 }}>
          <h2 className="section-title" style={{ margin: 0, flex: 1 }}>{thread.subject || "(no subject)"}</h2>
          <span className="badge">{STATUS_LABEL[thread.status]}</span>
          {thread.status !== "done" ? (
            <button className="secondary" onClick={() => changeStatus("done")} title="Nothing more to do here">Mark done</button>
          ) : (
            <button className="secondary" onClick={() => changeStatus("needs_person")} title="Put it back on the Needs a person list">Reopen</button>
          )}
        </div>
        <div style={{ marginTop: 8, fontSize: 14, display: "flex", gap: 18, flexWrap: "wrap" }}>
          <span>
            <span className="muted">With </span>
            {person?.employee_key ? <Link href={paths.employee(person.employee_key)}>{who}</Link> : who}
            {thread.contact_email && <span className="muted"> · <EmailLink email={thread.contact_email} /></span>}
            {thread.contact_phone && <span className="muted"> · <PhoneLink phone={formatPhone(thread.contact_phone)} /></span>}
          </span>
          {job && (
            <span>
              <span className="muted">Job </span>
              <Link href={paths.job(job.id)}>{[job.job_no, job.event_name].filter(Boolean).join(" · ")}</Link>
            </span>
          )}
          <button className="secondary" style={{ fontSize: 12, padding: "2px 8px" }} onClick={() => setLinking((v) => !v)} title="Link this conversation to a person or job">
            {person?.employee_key || job ? "Change person / job" : "Link person / job"}
          </button>
        </div>
        {error && <div style={{ color: "#b91c1c", fontSize: 13, marginTop: 8 }}>{error}</div>}
        {linking && (
          <div className="grid2" style={{ marginTop: 10 }}>
            <div style={{ position: "relative" }}>
              <label className="field-label">
                Person
                {thread.employee_key && (
                  <button type="button" className="secondary" style={{ fontSize: 11, padding: "1px 6px", marginLeft: 8 }}
                    title="This isn't them: take the person off this conversation"
                    onClick={async () => { const e = await linkThread(id, { employee_key: null }); if (e) setError(e); else reload(); }}>Clear</button>
                )}
              </label>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name" style={{ width: "100%" }} />
              {found.length > 0 && (
                <div className="card" style={{ position: "absolute", zIndex: 5, left: 0, right: 0, padding: 6, maxHeight: 220, overflow: "auto" }}>
                  {found.map((p) => (
                    <div key={p.employee_key} style={{ padding: "5px 8px", cursor: "pointer" }} onMouseDown={async () => {
                      const err = await linkThread(id, { employee_key: p.employee_key });
                      setQ(""); setFound([]); if (err) setError(err); else reload();
                    }}>{p.full_name} <span className="muted" style={{ fontSize: 12 }}>{p.email}</span></div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <label className="field-label">Job</label>
              <select value={thread.job_request_id ?? ""} onChange={async (ev) => { const e = await linkThread(id, { job_request_id: ev.target.value || null }); if (e) setError(e); else reload(); }} style={{ width: "100%" }}>
                <option value="">(none)</option>
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.request_date ?? ""} · {j.event_name ?? j.job_no}</option>)}
              </select>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        {thread.channel === "sms" && (
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>
            Last 7 days
            {thread.employee_key && <> · <Link href={paths.employee(thread.employee_key, "messages")}>Full history</Link></>}
          </div>
        )}
        {shown.length === 0 && <div className="muted">No messages yet.</div>}
        {shown.map((m) => {
          const inbound = m.direction === "inbound";
          const full = m.body ?? m.body_snippet ?? "";
          const part = inbound ? newPartOfReply(full) : full;
          const isOpen = expanded.has(m.id);
          const note = outcomeNote(m);
          return (
            <div key={m.id} className={`msg-bubble ${inbound ? "in" : "out"}`}>
              <div className="action-row" style={{ fontSize: 12, marginBottom: 6 }}>
                <strong style={{ flex: 1 }}>
                  {inbound
                    ? (m.from_name || m.from_address || "Unknown")
                    : `Amplified Jobs${m.sent_by && senders.get(m.sent_by) ? ` (sent by ${senders.get(m.sent_by)})` : m.sent_by ? "" : " (automatic)"}`}
                </strong>
                {!inbound && m.delivery === "delivered" && <span className="muted" title="Their mail server accepted it">✓ Delivered</span>}
                <span className="muted">{stamp(m.created_at)}</span>
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: -4, marginBottom: 6 }}>
                {inbound ? <>From {m.from_address ? <ContactLink value={m.from_address} /> : "unknown address"}</> : <>To {m.to_address ? <ContactLink value={m.to_address} /> : "no address"}</>}
              </div>
              {m.subject && <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{m.subject}</div>}
              <div style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{isOpen ? full : part}</div>
              {inbound && part !== full.trim() && (
                <button className="secondary" style={{ fontSize: 12, padding: "2px 8px", marginTop: 6 }} onClick={() => setExpanded((s) => { const n = new Set(s); n.has(m.id) ? n.delete(m.id) : n.add(m.id); return n; })}>
                  {isOpen ? "Hide quoted text" : "Show quoted text"}
                </button>
              )}
              {(m.attachments ?? []).filter((a) => a.url).map((a, i) => (
                <div key={i} style={{ fontSize: 13, marginTop: 6 }}>
                  {a.filename === "voicemail" ? (
                    <VoicemailPlayer logId={m.id} />
                  ) : (
                    <a href={a.url!} target="_blank" rel="noopener noreferrer" title="Opens in Dialpad">
                      {a.filename === "picture" ? "🖼 View picture" : `📎 ${a.filename ?? "Open"}`}
                    </a>
                  )}
                </div>
              ))}
              {(m.attachments ?? []).some((a) => !a.url) && (
                <div className="muted" style={{ fontSize: 12, marginTop: 6 }} title="Attachments are listed only for now; open the email in Resend to get them.">
                  📎 {(m.attachments ?? []).filter((a) => !a.url).map((a) => a.filename).filter(Boolean).join(", ")}
                </div>
              )}
              {inbound && m.error && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>🔒 {m.error}</div>}
              {note && <div style={{ fontSize: 12, marginTop: 6, color: m.status === "failed" ? "#b91c1c" : "#b45309" }}>{note}</div>}
              {!inbound && m.delivery && m.delivery !== "delivered" && (
                <div style={{ fontSize: 12, marginTop: 6, color: m.delivery === "delayed" ? "#b45309" : "#b91c1c" }}>
                  {m.delivery === "delayed" ? m.delivery_note : `Didn't arrive: ${m.delivery_note ?? m.delivery}`}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {thread.channel !== "voice" && <div className="card">
        <div className="action-row" style={{ marginBottom: 8 }}>
          <strong style={{ flex: 1 }}>Reply</strong>
          <select value={templateId} onChange={(e) => applyTemplate(e.target.value)} title="Start from a template">
            <option value="">(no template)</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        {!replyTo ? (
          <div className="muted">{isText ? "This conversation has no phone number to text." : "This conversation has no email address to reply to."}</div>
        ) : (
          <>
            <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>
              {isText ? `Text to ${formatPhone(replyTo)}` : `To ${replyTo} · ${filled.subject}`}
            </div>
            <textarea rows={isText ? 3 : 7} value={reply} onChange={(e) => { setReply(e.target.value); setResult(null); }} style={{ width: "100%" }} placeholder={`Hi ${(person?.preferred_name || person?.first_name || "").trim() || "…"},`} />
            {reply.trim() && /\[/.test(reply) && (
              <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: 10, marginTop: 8, background: "#fff", whiteSpace: "pre-wrap", fontSize: 13 }}>
                {filled.text}
              </div>
            )}
            {!filled.ok && reply.trim() && (
              <div style={{ color: "#b91c1c", fontSize: 13, marginTop: 6 }}>
                Fill in first: {[...filled.missing.map((x) => `[${x}]`), ...filled.unknown.map((x) => `[${x}]`)].join(", ")}
              </div>
            )}
            {isText && reply.trim() && (
              <div className="muted" style={{ fontSize: 12, marginTop: 4 }} title="Texts are billed per 160-character piece (70 with emoji or curly quotes)">
                {seg.chars} characters · {seg.segments} {seg.segments === 1 ? "text" : "texts"}{seg.unicode ? " (has emoji or special characters)" : ""}
              </div>
            )}
            <div className="action-row" style={{ marginTop: 10 }}>
              <button onClick={sendReply} disabled={!canReply} title={isText ? "Texts from the Crew number. Marks it done." : "From jobs@amplified-aos.com, in this conversation. Marks it done."}>
                {sending ? "Sending…" : "Send reply"}
              </button>
              {result && (
                <span role="status" style={{ color: result.ok ? "#2a5a31" : "#b91c1c", fontSize: 13, fontWeight: 600, alignSelf: "center" }}>
                  {result.ok ? "✓ " : "✗ "}{result.text}
                </span>
              )}
            </div>
          </>
        )}
      </div>}
    </div>
  );
}

/** Plays a voicemail inside AOS (no Dialpad login): asks AOS for a fresh audio address. */
function VoicemailPlayer({ logId }: { logId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (src) return <audio controls autoPlay src={src} style={{ width: "100%", maxWidth: 420 }} />;
  return (
    <span>
      <button className="secondary" style={{ fontSize: 13, padding: "2px 10px" }} disabled={busy}
        onClick={async () => {
          setBusy(true); setErr(null);
          const r = await voicemailAudio(logId);
          setBusy(false);
          if (r.url) setSrc(r.url); else setErr(r.error);
        }}>
        {busy ? "Loading…" : "▶ Play voicemail"}
      </button>
      {err && <span style={{ color: "#b91c1c", marginLeft: 8, fontSize: 12 }}>{err}</span>}
    </span>
  );
}
