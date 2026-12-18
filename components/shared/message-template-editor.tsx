"use client";

/**
 * Maintenance → Message Templates. Admins edit the wording of every email AOS
 * sends and see it filled in for a real person and job as they type.
 * Fill-in rules: lib/messages/fill.ts. Plan: aos-email/PLAN.md §3c.
 */

import { formatPhone } from "@/lib/dialpad/events";
import { smsSegments } from "@/lib/dialpad/sms";
import { useEffect, useMemo, useRef, useState } from "react";
import { FILL_INS, ITEM_FILL_INS, fillTemplate } from "@/lib/messages/fill";
import { buildValues, type CompanyRow, type ShiftRow } from "@/lib/messages/values";
import {
  accessToken,
  listPreviewJobs,
  listTemplates,
  loadCompany,
  loadSenderName,
  loadShifts,
  newTemplateId,
  removeTemplate,
  saveTemplate,
  searchPeople,
  type JobPick,
  type MessageTemplate,
  type PersonPick,
} from "@/lib/messages/templates-store";

type Field = "subject" | "body" | "itemLine";

function blankTemplate(): MessageTemplate {
  return {
    id: newTemplateId(),
    channel: "email",
    key: null,
    name: "",
    description: "",
    subject: "",
    body: "Hi [first name],\n\n\n\nAmplified Jobs",
    itemLine: "",
    isActive: true,
    sortOrder: 100,
    updatedAt: null,
  };
}

function nextFriday(): string {
  const d = new Date();
  const add = (5 - d.getDay() + 7) % 7 || 7;
  d.setDate(d.getDate() + add);
  // Local date, not toISOString(): in the evening (US time) UTC is already
  // tomorrow, which showed Saturday instead of Friday.
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function same(a: MessageTemplate | null, b: MessageTemplate | null) {
  if (!a || !b) return a === b;
  return a.channel === b.channel && a.name === b.name && a.description === b.description && a.subject === b.subject && a.body === b.body && a.itemLine === b.itemLine;
}

export default function MessageTemplateEditor() {
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saved, setSaved] = useState<MessageTemplate | null>(null); // as stored
  const [draft, setDraft] = useState<MessageTemplate | null>(null); // being edited
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // Result of "Send test to me", shown beside the button (the top notice is
  // usually scrolled out of view down there).
  const [sendResult, setSendResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Preview context
  const [company, setCompany] = useState<CompanyRow | null>(null);
  const [senderName, setSenderName] = useState("");
  const [jobs, setJobs] = useState<JobPick[]>([]);
  const [jobId, setJobId] = useState("");
  const [personQuery, setPersonQuery] = useState("");
  const [personResults, setPersonResults] = useState<PersonPick[]>([]);
  const [person, setPerson] = useState<PersonPick | null>(null);
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [payDate, setPayDate] = useState(nextFriday());

  const refs = {
    subject: useRef<HTMLInputElement>(null),
    body: useRef<HTMLTextAreaElement>(null),
    itemLine: useRef<HTMLInputElement>(null),
  };
  const [lastField, setLastField] = useState<Field>("body");

  async function reload(selectId?: string) {
    const { templates, error } = await listTemplates();
    setTemplates(templates);
    setLoadError(error);
    const pick = templates.find((t) => t.id === selectId) ?? templates[0] ?? null;
    setSaved(pick);
    setDraft(pick ? { ...pick } : null);
  }

  useEffect(() => {
    reload();
    loadCompany().then(setCompany);
    loadSenderName().then(setSenderName);
    listPreviewJobs().then(setJobs);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!jobId) { setShifts([]); return; }
    loadShifts(jobId, person?.employee_key).then((s) => { if (!cancelled) setShifts(s); });
    return () => { cancelled = true; };
  }, [jobId, person?.employee_key]);

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      const r = await searchPeople(personQuery);
      if (!cancelled) setPersonResults(r);
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [personQuery]);

  const job = jobs.find((j) => j.id === jobId) ?? null;
  const dirty = !same(saved, draft) || (draft != null && saved == null);
  const isNew = draft != null && !templates.some((t) => t.id === draft.id);

  const preview = useMemo(() => {
    if (!draft) return null;
    const { values, items } = buildValues({ person, job, shifts, company, senderName, pay: { payDate } });
    // Crew-text fill-ins only exist when AOS sends: show examples here.
    const sample = { "job link": "amplified-aos.com/job/K7QM2X", "ppe link": "amplified-aos.com/ppe/K7QM2XP4RT", arrival: "7:30 AM", lead: "Pat Lee", "lead phone": "(614) 555-0100", city: String((job as any)?.city || "Columbus"), day: "Tomorrow", "invite text": "Stagehands needed in Columbus, 12/18-12/19. $25/hr, 5-hr minimum. Reply YES with the days you can work, or NO.", "calendar link": "amplified-aos.com/job/K7QM2X/calendar?p=K7QM2XP4RT", "payroll setup": "To get paid, apply at amplifiedesl.com/apply, then email jobs@amplifiedesl.com your name, phone and the job name.", "crew instructions": String((job as any)?.crew_instructions || "Park in Lot C. Meet at the loading dock."), "job email": "job-k7qm2x@amplified-aos.com" };
    return fillTemplate({ subject: draft.subject, body: draft.body, itemLine: draft.itemLine }, { ...sample, ...values }, items, { keepLines: draft.channel === "sms" });
  }, [draft, person, job, shifts, company, senderName, payDate]);

  function patch(p: Partial<MessageTemplate>) {
    setDraft((d) => (d ? { ...d, ...p } : d));
    setNotice(null);
    setSendResult(null);
  }

  function pickTemplate(id: string) {
    if (dirty && !window.confirm("Discard your changes to this template?")) return;
    const t = templates.find((x) => x.id === id) ?? null;
    setSaved(t);
    setDraft(t ? { ...t } : null);
    setNotice(null);
    setSendResult(null);
    setConfirmRemove(false);
  }

  function startNew() {
    if (dirty && !window.confirm("Discard your changes to this template?")) return;
    setSaved(null);
    setDraft(blankTemplate());
    setNotice(null);
    setSendResult(null);
    setConfirmRemove(false);
  }

  function insert(name: string) {
    if (!draft) return;
    const field: Field = ITEM_FILL_INS.includes(name) && !FILL_INS.some((g) => g.names.includes(name)) ? "itemLine" : lastField;
    const el = refs[field].current;
    const token = `[${name}]`;
    const current = draft[field];
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const next = current.slice(0, start) + token + current.slice(end);
    patch({ [field]: next } as Partial<MessageTemplate>);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  }

  async function save() {
    if (!draft) return;
    if (!draft.name.trim()) { setNotice({ ok: false, text: "Give the template a name." }); return; }
    setBusy(true);
    const err = await saveTemplate(draft);
    setBusy(false);
    if (err) { setNotice({ ok: false, text: err }); return; }
    await reload(draft.id);
    setNotice({ ok: true, text: "Saved." });
  }

  async function remove() {
    if (!draft) return;
    setBusy(true);
    const err = await removeTemplate(draft.id);
    setBusy(false);
    setConfirmRemove(false);
    if (err) { setNotice({ ok: false, text: err }); return; }
    await reload();
    setNotice({ ok: true, text: "Template removed." });
  }

  async function sendTest() {
    if (!draft || !preview?.ok) return;
    setBusy(true);
    setSending(true);
    setSendResult(null);
    try {
      const token = await accessToken();
      const res = await fetch("/api/messages/test-send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
        body: JSON.stringify({
          templateId: isNew ? null : draft.id,
          subject: preview.subject,
          text: preview.text,
          channel: draft.channel,
          employeeKey: person?.employee_key ?? null,
          jobRequestId: jobId || null,
        }),
      });
      const r = await res.json();
      if (!res.ok) setSendResult({ ok: false, text: r.error ?? "Test email failed." });
      else if (r.status === "sent") setSendResult({ ok: true, text: `Test sent to ${r.to}.` });
      else if (r.status === "queued") setSendResult({ ok: false, text: "Not sent: sending is switched off on this system. It's in the log." });
      else setSendResult({ ok: false, text: r.error ?? `Not sent (${r.skipReason ?? r.status}).` });
    } catch (e: any) {
      setSendResult({ ok: false, text: String(e?.message ?? e) });
    } finally {
      setBusy(false);
      setSending(false);
    }
  }

  const sendBlockedReason = !preview
    ? ""
    : preview.missing.length
      ? `Fill in first: ${preview.missing.map((m) => `[${m}]`).join(", ")}`
      : preview.unknown.length
        ? `Not a fill-in: ${preview.unknown.map((m) => `[${m}]`).join(", ")}`
        : "";

  return (
    <div className="grid" style={{ gap: 16 }}>
      <div className="card">
        <div className="action-row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select
            value={draft?.id ?? ""}
            onChange={(e) => pickTemplate(e.target.value)}
            style={{ minWidth: 260 }}
            title="Pick a template to edit"
          >
            {isNew && <option value={draft!.id}>(new template)</option>}
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.channel === "sms" ? "💬 " : "✉️ "}{t.name}{t.key ? " ⚙" : ""}</option>
            ))}
          </select>
          <button className="secondary" onClick={startNew} disabled={busy}>+ New template</button>
          <span style={{ flex: 1 }} />
          {dirty && <span className="muted" style={{ fontSize: 12 }}>Unsaved changes</span>}
          <button onClick={save} disabled={busy || !draft || !dirty}>Save</button>
          {draft && !isNew && (
            confirmRemove ? (
              <>
                <button style={{ background: "#b91c1c" }} onClick={remove} disabled={busy}>Remove it</button>
                <button className="secondary" onClick={() => setConfirmRemove(false)}>Keep</button>
              </>
            ) : (
              <button
                className="secondary"
                onClick={() => setConfirmRemove(true)}
                disabled={busy || !!draft.key}
                title={draft.key ? "An automated email uses this template, so it can be edited but not removed." : "Remove this template"}
              >
                Remove
              </button>
            )
          )}
        </div>
        {loadError && <div style={{ color: "#b91c1c", marginTop: 8 }}>{loadError}</div>}
        {notice && (
          <div style={{ color: notice.ok ? "#2a5a31" : "#b91c1c", marginTop: 8, fontSize: 13 }}>{notice.text}</div>
        )}
      </div>

      {draft && (
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 16, alignItems: "start" }} className="template-editor-grid">
          <div className="card">
            <div className="grid2">
              <label>
                <div className="muted">Name</div>
                <input type="text" value={draft.name} onChange={(e) => patch({ name: e.target.value })} />
              </label>
              <label title="When this template is used. Shown as a tooltip.">
                <div className="muted">When it's used</div>
                <input type="text" value={draft.description} onChange={(e) => patch({ description: e.target.value })} />
              </label>
            </div>

            <label style={{ display: "block", marginTop: 10, maxWidth: 200 }} title="Email has a subject; a text is the message only">
              <div className="muted">Type</div>
              <select value={draft.channel} onChange={(e) => patch({ channel: e.target.value as MessageTemplate["channel"] })} disabled={!!draft.key}>
                <option value="email">✉️ Email</option>
                <option value="sms">💬 Text</option>
              </select>
            </label>

            {draft.channel !== "sms" && <label style={{ display: "block", marginTop: 10 }}>
              <div className="muted">Subject</div>
              <input
                ref={refs.subject}
                type="text"
                value={draft.subject}
                onFocus={() => setLastField("subject")}
                onChange={(e) => patch({ subject: e.target.value })}
              />
            </label>}

            <label style={{ display: "block", marginTop: 10 }}>
              <div className="muted">Message</div>
              <textarea
                ref={refs.body}
                rows={draft.channel === "sms" ? 5 : 14}
                value={draft.body}
                onFocus={() => setLastField("body")}
                onChange={(e) => patch({ body: e.target.value })}
                style={{ width: "100%", fontFamily: "inherit", fontSize: 14, lineHeight: 1.5 }}
              />
            </label>

            <label
              style={{ display: "block", marginTop: 10 }}
              title="How each shift reads. [items] on a line of its own in the message becomes one of these lines per shift."
            >
              <div className="muted">Line per shift ([items])</div>
              <input
                ref={refs.itemLine}
                type="text"
                value={draft.itemLine}
                onFocus={() => setLastField("itemLine")}
                onChange={(e) => patch({ itemLine: e.target.value })}
                placeholder="[day] [date]  [start]–[end]  [position]"
              />
            </label>

            <div style={{ marginTop: 12 }}>
              <div
                className="muted"
                style={{ fontSize: 12, marginBottom: 4 }}
                title="Click to insert where your cursor is. Add ! inside the brackets ([pay date!]) to make one required: the email can't be sent without it. A line whose fill-in is empty is left out."
              >
                Fill-ins
              </div>
              {[...FILL_INS, { group: "Per shift", names: ITEM_FILL_INS.filter((n) => !FILL_INS.some((g) => g.names.includes(n))) }].map((g) => (
                <div key={g.group} style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center", marginBottom: 4 }}>
                  <span className="muted" style={{ fontSize: 11, width: 64 }}>{g.group}</span>
                  {g.names.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className="secondary"
                      style={{ padding: "2px 8px", fontSize: 12, minWidth: 0 }}
                      onClick={() => insert(n)}
                    >
                      [{n}]
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="card">
            <div className="grid2" style={{ marginBottom: 8 }}>
              <label style={{ position: "relative" }} title="Preview with a real person">
                <div className="muted">Person</div>
                {person ? (
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span style={{ flex: 1 }}>{person.full_name}</span>
                    <button type="button" className="secondary" style={{ padding: "2px 8px", minWidth: 0 }} onClick={() => { setPerson(null); setPersonQuery(""); }}>×</button>
                  </div>
                ) : (
                  <>
                    <input type="text" value={personQuery} onChange={(e) => setPersonQuery(e.target.value)} placeholder="Type a name" />
                    {personResults.length > 0 && (
                      <div className="card" style={{ position: "absolute", zIndex: 20, left: 0, right: 0, padding: 4, marginTop: 2 }}>
                        {personResults.map((p) => (
                          <div
                            key={p.employee_key}
                            style={{ padding: "4px 6px", cursor: "pointer" }}
                            onMouseDown={() => { setPerson(p); setPersonResults([]); }}
                          >
                            {p.full_name}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </label>
              <label title="Preview with a real job. With a person picked too, only their days show.">
                <div className="muted">Job</div>
                <select value={jobId} onChange={(e) => setJobId(e.target.value)}>
                  <option value="">(none)</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>{j.request_date ?? ""} · {j.event_name ?? j.job_no ?? j.id}</option>
                  ))}
                </select>
              </label>
            </div>
            <label style={{ display: "block", marginBottom: 12, maxWidth: 200 }} title="Pay date used for [pay date] in the preview">
              <div className="muted">Pay date</div>
              <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
            </label>

            {preview && (
              <div style={{ border: "1px solid var(--line)", borderRadius: 12, background: "#fff", padding: 14 }}>
                <div className="muted" style={{ fontSize: 12 }}>To: {draft.channel === "sms" ? (person?.phone ? formatPhone(person.phone) : "(pick a person)") : person?.email || "(pick a person)"}</div>
                {draft.channel !== "sms" && <div style={{ fontWeight: 700, margin: "6px 0 10px" }}>{preview.subject || <span className="muted">(no subject)</span>}</div>}
                <div style={{ whiteSpace: "pre-wrap", fontSize: 14, lineHeight: 1.5 }}>{preview.text}</div>
                {draft.channel === "sms" && (() => { const g = smsSegments(preview.text); return (
                  <div className="muted" style={{ fontSize: 12, marginTop: 8 }} title="Texts are billed per 160-character piece (70 with emoji or curly quotes)">
                    {g.chars} characters · {g.segments} {g.segments === 1 ? "text" : "texts"}{g.unicode ? " (has emoji or special characters)" : ""}
                  </div>); })()}
              </div>
            )}

            {sendBlockedReason && (
              <div style={{ color: "#b91c1c", fontSize: 13, marginTop: 8 }}>{sendBlockedReason}</div>
            )}

            <div className="action-row" style={{ marginTop: 12 }}>
              <button
                className="secondary"
                onClick={sendTest}
                disabled={busy || !preview?.ok || (draft.channel !== "sms" && !preview.subject) || !preview.text.trim()}
                title={sendBlockedReason || (draft.channel === "sms" ? "Texts this preview to the test number only." : "Sends this preview to your own email address only.")}
              >
                {sending ? "Sending…" : "Send test to me"}
              </button>
              {sendResult && (
                <span role="status" style={{ color: sendResult.ok ? "#2a5a31" : "#b91c1c", fontSize: 13, fontWeight: 600, alignSelf: "center" }}>
                  {sendResult.ok ? "✓ " : "✗ "}{sendResult.text}
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
