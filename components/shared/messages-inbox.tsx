"use client";

/**
 * Messages (PLAN.md §7): every email conversation AOS has, newest first.
 * "Needs a person" = mail that came in and nobody has answered yet.
 */

import { ContactLink } from "@/components/shared/contact-link";
import { formatPhone } from "@/lib/dialpad/events";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  employeeNames,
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
    listThreads(filter).then(async ({ threads, error }) => {
      if (cancelled) return;
      setThreads(threads);
      setError(error);
      const [p, j] = await Promise.all([
        employeeNames(threads.map((t) => t.employee_key ?? "")),
        jobNames(threads.map((t) => t.job_request_id ?? "")),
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
    if (params.get("view") !== filter) router.replace(`/messages?view=${filter}`);
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = search.trim().toLowerCase();
  const shown = threads.filter((t) =>
    (readFilter === "all" || (readFilter === "unread" ? t.unread : !t.unread)) &&
    (typeFilter === "all" || (t.channel ?? "email") === typeFilter) &&
    (!s || [t.subject, t.contact_email, t.contact_phone, t.contact_name, people.get(t.employee_key ?? ""), jobs.get(t.job_request_id ?? ""), t.last_snippet]
      .some((v) => (v ?? "").toLowerCase().includes(s))));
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
        <Link href="/messages/new"><button>✉️ New email</button></Link>
        <Link href="/messages/new?mode=text"><button>💬 New text</button></Link>
      </div>

      {error && <div style={{ color: "#b91c1c" }}>{error}</div>}
      {loading ? (
        <div className="muted">Loading…</div>
      ) : shown.length === 0 ? (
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
            {shown.map((t) => (
              <tr key={t.id} className={`msg-row${t.unread ? " msg-unread" : ""}`} onClick={() => router.push(`/messages/${t.id}`)}>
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
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
