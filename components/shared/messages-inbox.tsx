"use client";

/**
 * Messages (PLAN.md §7): every conversation AOS has (email, text,
 * voicemail), newest first. "Needs a person" = it came in and nobody has
 * answered yet. Bulk crew messages (invites, You're booked, PPE, payroll
 * setup, evening-before) show as ONE line per kind per job (no reply there);
 * a person's conversation shows again once they answer.
 */

import { ContactLink } from "@/components/shared/contact-link";
import { formatPhone } from "@/lib/dialpad/events";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useAppPaths } from "@/lib/nav/paths";
import { useRouter, useSearchParams } from "next/navigation";
import { bulkCountLabel, groupBulk, type BulkGroup } from "@/lib/messages/bulk";
import { CATEGORY_LABEL, type Category } from "@/lib/crew-texts/logic";
import {
  employeeNames,
  listBulkRows,
  jobNames,
  listThreads,
  type InboxFilter,
  type ThreadSummary,
} from "@/lib/messages/messages-store";

const CHANNEL_ICON: Record<string, string> = { email: "✉️", sms: "💬", voice: "📞" };
const CHANNEL_LABEL: Record<string, string> = { email: "Email", sms: "Text", voice: "Voicemail" };

const FILTERS: { id: InboxFilter; label: string; title: string }[] = [
  { id: "needs_person", label: "Needs a person", title: "Came in and nobody has answered yet" },
  { id: "open", label: "Waiting on them", title: "Sent from AOS; no answer needed yet" },
  { id: "done", label: "Done", title: "Answered or closed" },
  { id: "all", label: "All", title: "Everything" },
];

function when(ts: string): string {
  const d = new Date(ts);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "numeric", day: "numeric" }) + " " + d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const VIEW_KEY = "aos.messages.view";
const READ_KEY = "aos.messages.read";
const TYPE_KEY = "aos.messages.type";

type ReadFilter = "all" | "unread" | "read";
const READ_OPTIONS: { id: ReadFilter; label: string }[] = [
  { id: "all", label: "Read and unread" },
  { id: "unread", label: "Unread" },
  { id: "read", label: "Read" },
];
const TYPE_OPTIONS: { id: string; label: string }[] = [
  { id: "all", label: "All types" },
  { id: "email", label: "Email" },
  { id: "sms", label: "Text" },
  { id: "voice", label: "Voicemail" },
];

export default function MessagesInbox() {
  const router = useRouter();
  const params = useSearchParams();
  const paths = useAppPaths();
  // The tab comes from ?view=, else the one last used (kept for this browser
  // tab, so coming back from a conversation lands on the same list).
  const isView = (v: string | null): v is InboxFilter => !!v && FILTERS.some((f) => f.id === v);
  const fromUrl = params.get("view");
  const [filter, setFilter] = useState<InboxFilter | null>(isView(fromUrl) ? fromUrl : null);
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    if (filter) return;
    const remembered = sessionStorage.getItem(VIEW_KEY);
    setFilter(isView(remembered) ? remembered : "needs_person");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [bulk, setBulk] = useState<BulkGroup[]>([]);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [jobs, setJobs] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // Read-status and type filters, remembered like the tab.
  const [readFilter, setReadFilter] = useState<ReadFilter>("all");
  const [typeFilter, setTypeFilter] = useState("all");
  useEffect(() => {
    const r = sessionStorage.getItem(READ_KEY);
    if (READ_OPTIONS.some((o) => o.id === r)) setReadFilter(r as ReadFilter);
    const t = sessionStorage.getItem(TYPE_KEY);
    if (TYPE_OPTIONS.some((o) => o.id === t)) setTypeFilter(t as string);
  }, []);
  useEffect(() => { sessionStorage.setItem(READ_KEY, readFilter); }, [readFilter]);
  useEffect(() => { sessionStorage.setItem(TYPE_KEY, typeFilter); }, [typeFilter]);

  useEffect(() => {
    if (!filter) return;
    let cancelled = false;
    setLoading(true);
    // Bulk lines go with what's waiting on them (and All).
    const wantBulk = filter === "open" || filter === "all";
    Promise.all([listThreads(filter, { limit: 400 }), wantBulk ? listBulkRows() : Promise.resolve([])]).then(async ([{ threads, error }, bulkRows]) => {
      if (cancelled) return;
      // A conversation whose last message is a bulk one sits under its bulk line.
      setThreads(threads.filter((t) => !(t.last_category && t.last_direction === "outbound")));
      const groups = groupBulk(bulkRows);
      setBulk(groups);
      setError(error);
      const [p, j] = await Promise.all([
        employeeNames(threads.map((t) => t.employee_key ?? "")),
        jobNames([...threads.map((t) => t.job_request_id ?? ""), ...groups.map((g) => g.jobRequestId)]),
      ]);
      if (cancelled) return;
      setPeople(p);
      setJobs(j);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [filter, reloads]);

  useEffect(() => {
    if (!filter) return;
    sessionStorage.setItem(VIEW_KEY, filter);
    if (params.get("view") !== filter) router.replace(`${paths.messages}?view=${filter}`);
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = search.trim().toLowerCase();
  const shown = threads.filter((t) =>
    (readFilter === "all" || (readFilter === "unread" ? t.unread : !t.unread)) &&
    (typeFilter === "all" || (t.channel ?? "email") === typeFilter) &&
    (!s || [t.subject, t.contact_email, t.contact_phone, t.contact_name, people.get(t.employee_key ?? ""), jobs.get(t.job_request_id ?? ""), t.last_snippet]
      .some((v) => (v ?? "").toLowerCase().includes(s))));
  const shownBulk = bulk.filter((g) =>
    readFilter !== "unread" &&
    (typeFilter === "all" || (typeFilter === "sms" ? g.texts > 0 : typeFilter === "email" ? g.emails > 0 : false)) &&
    (!s || [CATEGORY_LABEL[g.category as Category], jobs.get(g.jobRequestId)].some((v) => (v ?? "").toLowerCase().includes(s))));
  // Threads and bulk lines together, newest first.
  const lines: ({ kind: "thread"; at: string; t: ThreadSummary } | { kind: "bulk"; at: string; g: BulkGroup })[] = [
    ...shown.map((t) => ({ kind: "thread" as const, at: t.last_message_at, t })),
    ...shownBulk.map((g) => ({ kind: "bulk" as const, at: g.lastAt, g })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const narrowed = readFilter !== "all" || typeFilter !== "all" || !!s;

  return (
    <div className="card">
      <div className="action-row" style={{ marginBottom: 12, gap: 8 }}>
        {FILTERS.map((f) => (
          <button key={f.id} className={filter === f.id ? "" : "secondary"} title={f.title} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
        <select value={readFilter} onChange={(e) => setReadFilter(e.target.value as ReadFilter)} style={{ width: "auto" }} title="Read status">
          {READ_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} style={{ width: "auto" }} title="Type">
          {TYPE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        <input placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: "1 1 180px" }} />
        <button className="secondary" title="Check for new messages" disabled={loading} onClick={() => setReloads((n) => n + 1)}>↻ Refresh</button>
        <Link href={paths.newMessage()}><button>✉️ New email</button></Link>
        <Link href={paths.newMessage("mode=text")}><button>💬 New text</button></Link>
      </div>

      {error && <div style={{ color: "#b91c1c" }}>{error}</div>}
      {loading ? (
        <div className="muted">Loading…</div>
      ) : lines.length === 0 ? (
        <div className="muted" style={{ padding: 12 }}>{narrowed ? "No conversations match." : filter === "needs_person" ? "Nothing waiting." : "No conversations."}</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th style={{ width: 110 }}>When</th>
              <th>Who</th>
              <th>Subject</th>
              <th>Job</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => line.kind === "bulk" ? (
              <tr key={`bulk-${line.g.key}`} className="msg-row" onClick={() => router.push(paths.bulk(line.g.jobRequestId, line.g.category))} title="Every send of this kind on the job: who it went to and delivery">
                <td style={{ whiteSpace: "nowrap" }}>
                  <span title="Bulk send">📣</span>{" "}<span title="Went out">↗</span>{" "}{when(line.g.lastAt)}
                </td>
                <td>{bulkCountLabel(line.g)}</td>
                <td>
                  {CATEGORY_LABEL[line.g.category as Category] ?? line.g.category}
                  <div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>
                    {[line.g.texts ? `${line.g.texts} texts` : "", line.g.emails ? `${line.g.emails} emails` : "", line.g.failed ? `${line.g.failed} failed` : ""].filter(Boolean).join(" · ")}
                  </div>
                </td>
                <td style={{ fontSize: 13 }}>{jobs.get(line.g.jobRequestId) || ""}</td>
              </tr>
            ) : ((t) => (
              <tr key={t.id} className={`msg-row${t.unread ? " msg-unread" : ""}`} onClick={() => router.push(paths.thread(t.id))}>
                <td style={{ whiteSpace: "nowrap" }}>
                  <span title={CHANNEL_LABEL[t.channel] ?? "Email"}>{CHANNEL_ICON[t.channel] ?? "✉️"}</span>{" "}
                  <span title={t.last_direction === "inbound" ? "Last message came in" : "Last message went out"}>{t.last_direction === "inbound" ? "↙" : "↗"}</span>{" "}
                  {when(t.last_message_at)}
                </td>
                <td>
                  {people.get(t.employee_key ?? "") || t.contact_name || t.contact_email || t.contact_phone || "—"}
                  {!t.employee_key && (t.contact_email || t.contact_phone) && <div className="muted" style={{ fontSize: 12, fontWeight: 400 }}><ContactLink value={t.contact_email || (t.contact_phone ? formatPhone(t.contact_phone) : "")} /></div>}
                </td>
                <td>
                  {t.subject || "(no subject)"}
                  {t.last_snippet && <div className="muted" style={{ fontSize: 12, fontWeight: 400 }}>{t.last_snippet}</div>}
                </td>
                <td style={{ fontSize: 13 }}>{jobs.get(t.job_request_id ?? "") || ""}</td>
              </tr>
            ))(line.t))}
          </tbody>
        </table>
      )}
    </div>
  );
}
