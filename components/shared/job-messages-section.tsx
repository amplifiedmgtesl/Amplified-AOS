"use client";

/**
 * A job's Messages tab (John's review #4, #8): every text, email and
 * voicemail on the job. Each kind of bulk send (invites, You're booked, PPE,
 * payroll setup, evening-before) is ONE line; replies and conversations are a
 * line each. Filters: incoming / outgoing, type, category, needs a person,
 * and a name search. New email / New text start with the job's crew.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAppPaths } from "@/lib/nav/paths";
import { formatPhone } from "@/lib/dialpad/events";
import { bulkCountLabel, groupBulk, type BulkGroup } from "@/lib/messages/bulk";
import { CATEGORY_LABEL, categoryFor, type Category } from "@/lib/crew-texts/logic";
import { employeeNames, loadJobMessages, threadStatuses, type JobMessage, type ThreadStatus } from "@/lib/messages/messages-store";

const ICON: Record<string, string> = { email: "✉️", sms: "💬", voice: "📞" };
const fmt = (iso: string) => new Date(iso).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

type Dir = "all" | "inbound" | "outbound";
const CATEGORIES: { id: string; label: string }[] = [
  { id: "all", label: "All categories" },
  ...(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => ({ id: c, label: CATEGORY_LABEL[c] })),
  { id: "conversation", label: "Conversation" },
];

const categoryOf = (m: JobMessage) => m.category ?? categoryFor(m.event_type) ?? "conversation";

export function JobMessagesSection({ jobRequestId }: { jobRequestId: string }) {
  const router = useRouter();
  const paths = useAppPaths();
  const [msgs, setMsgs] = useState<JobMessage[] | null>(null);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [status, setStatus] = useState<Map<string, ThreadStatus>>(new Map());
  const [dir, setDir] = useState<Dir>("all");
  const [type, setType] = useState("all");
  const [cat, setCat] = useState("all");
  const [needs, setNeeds] = useState(false);
  const [search, setSearch] = useState("");
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let live = true;
    loadJobMessages(jobRequestId).then(async (m) => {
      if (!live) return;
      setMsgs(m);
      const [p, st] = await Promise.all([employeeNames(m.map((x) => x.employee_key ?? "")), threadStatuses(m.map((x) => x.thread_id ?? ""))]);
      if (!live) return;
      setPeople(p);
      setStatus(st);
    });
    return () => { live = false; };
  }, [jobRequestId, reloads]);

  const whoOf = (m: JobMessage) =>
    (m.employee_key && people.get(m.employee_key)) || m.from_name ||
    (m.direction === "inbound" ? m.from_address : m.to_address) || "";

  const lines = useMemo(() => {
    if (!msgs) return [];
    const s = search.trim().toLowerCase();
    const isBulk = (m: JobMessage) => m.direction === "outbound" && !!m.batch_id && !!m.category;
    const bulkRows = msgs.filter(isBulk).filter((m) =>
      (type === "all" || m.channel === type) &&
      (!s || whoOf(m).toLowerCase().includes(s)));
    const groups: BulkGroup[] = dir === "inbound" || needs ? [] : groupBulk(bulkRows.map((m) => ({ ...m, job_request_id: jobRequestId }))).filter((g) => cat === "all" || g.category === cat);
    const singles = msgs.filter((m) => !isBulk(m)).filter((m) =>
      (dir === "all" || m.direction === dir) &&
      (type === "all" || (m.channel ?? "email") === type) &&
      (cat === "all" || categoryOf(m) === cat) &&
      (!needs || (m.thread_id && status.get(m.thread_id) === "needs_person")) &&
      (!s || [whoOf(m), m.subject, m.body_snippet].some((v) => (v ?? "").toLowerCase().includes(s))));
    return [
      ...groups.map((g) => ({ kind: "bulk" as const, at: g.lastAt, g })),
      ...singles.map((m) => ({ kind: "one" as const, at: m.created_at, m })),
    ].sort((a, b) => b.at.localeCompare(a.at));
  }, [msgs, people, status, dir, type, cat, needs, search, jobRequestId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="action-row" style={{ marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
        <select value={dir} onChange={(e) => setDir(e.target.value as Dir)} style={{ width: "auto" }} title="Direction">
          <option value="all">In and out</option>
          <option value="inbound">Incoming</option>
          <option value="outbound">Outgoing</option>
        </select>
        <select value={type} onChange={(e) => setType(e.target.value)} style={{ width: "auto" }} title="Type">
          <option value="all">All types</option>
          <option value="sms">Text</option>
          <option value="email">Email</option>
          <option value="voice">Voicemail</option>
        </select>
        <select value={cat} onChange={(e) => setCat(e.target.value)} style={{ width: "auto" }} title="Category">
          {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
        <label style={{ fontSize: 13 }} title="Came in and nobody has answered yet">
          <input type="checkbox" checked={needs} onChange={(e) => setNeeds(e.target.checked)} /> Needs a person
        </label>
        <input placeholder="Search by name" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: "1 1 160px" }} />
        <button type="button" className="secondary" onClick={() => setReloads((n) => n + 1)} title="Check for new messages">↻</button>
        <Link href={paths.newMessage(`job=${encodeURIComponent(jobRequestId)}`)}><button type="button">✉️ New email</button></Link>
        <Link href={paths.newMessage(`mode=text&job=${encodeURIComponent(jobRequestId)}`)}><button type="button">💬 New text</button></Link>
      </div>

      {!msgs ? <div className="muted">Loading…</div> : lines.length === 0 ? (
        <div className="muted" style={{ padding: 8, fontSize: 13 }}>{msgs.length ? "No messages match." : "No messages on this job yet."}</div>
      ) : (
        <table style={{ fontSize: 13 }}>
          <thead>
            <tr><th style={{ width: 120 }}>When</th><th>Who</th><th>Message</th><th>Category</th></tr>
          </thead>
          <tbody>
            {lines.map((line) => line.kind === "bulk" ? (
              <tr key={`bulk-${line.g.key}`} className="msg-row" onClick={() => router.push(paths.bulk(jobRequestId, line.g.category))} title="Every send of this kind: who it went to and delivery">
                <td style={{ whiteSpace: "nowrap" }}>📣 ↗ {fmt(line.g.lastAt)}</td>
                <td>{bulkCountLabel(line.g)}</td>
                <td className="muted">
                  {[line.g.texts ? `${line.g.texts} texts` : "", line.g.emails ? `${line.g.emails} emails` : "", line.g.failed ? `${line.g.failed} failed` : ""].filter(Boolean).join(" · ")}
                </td>
                <td>{CATEGORY_LABEL[line.g.category as Category] ?? line.g.category}</td>
              </tr>
            ) : ((m) => {
              const needsPerson = m.thread_id && status.get(m.thread_id) === "needs_person";
              const who = whoOf(m);
              return (
                <tr key={m.id} className={`msg-row${needsPerson ? " msg-unread" : ""}`} onClick={() => m.thread_id && router.push(paths.thread(m.thread_id))}>
                  <td style={{ whiteSpace: "nowrap" }}>{ICON[m.channel ?? "email"] ?? "✉️"} {m.direction === "inbound" ? "↙" : "↗"} {fmt(m.created_at)}</td>
                  <td>{/^\d{10}$/.test(who) ? formatPhone(who) : who}</td>
                  <td>
                    {m.subject && <div>{m.subject}</div>}
                    {m.body_snippet && <div className="muted" style={{ fontSize: 12 }}>{m.body_snippet}</div>}
                  </td>
                  <td>{categoryOf(m) === "conversation" ? "Conversation" : CATEGORY_LABEL[categoryOf(m) as Category]}</td>
                </tr>
              );
            })(line.m))}
          </tbody>
        </table>
      )}
    </div>
  );
}
