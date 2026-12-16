/**
 * lib/messages/messages-store.ts
 *
 * Client-side reads for the Messages screen and the New email window.
 * RLS: office roles (admin, coordinator, payroll) read conversations and the
 * message log. Sending goes through /api/messages/send.
 */

import { supabase } from "@/lib/supabase/client";
import { accessToken } from "./templates-store";

export type ThreadStatus = "open" | "needs_person" | "done";

export interface ThreadSummary {
  id: string;
  subject: string;
  employee_key: string | null;
  job_request_id: string | null;
  contact_email: string | null;
  contact_name: string | null;
  status: ThreadStatus;
  unread: boolean;
  last_message_at: string;
  last_direction: "outbound" | "inbound" | null;
  last_snippet: string | null;
}

export interface LogMessage {
  id: string;
  direction: "outbound" | "inbound";
  status: string;
  skip_reason: string | null;
  event_type: string;
  to_address: string | null;
  from_address: string | null;
  from_name: string | null;
  subject: string | null;
  body: string | null;
  body_snippet: string | null;
  redirected_to: string | null;
  error: string | null;
  attachments: { filename: string | null; content_type: string | null; size: number | null }[] | null;
  sent_by: string | null;
  created_at: string;
}

export type InboxFilter = "needs_person" | "open" | "done" | "all";

const THREAD_COLS =
  "id, subject, employee_key, job_request_id, contact_email, contact_name, status, unread, last_message_at, last_direction, last_snippet";

export async function listThreads(
  filter: InboxFilter,
  opts: { employeeKey?: string | null; jobRequestId?: string | null; limit?: number } = {},
): Promise<{ threads: ThreadSummary[]; error: string | null }> {
  let q = supabase.from("message_threads").select(THREAD_COLS).order("last_message_at", { ascending: false }).limit(opts.limit ?? 200);
  if (filter !== "all") q = q.eq("status", filter);
  if (opts.employeeKey) q = q.eq("employee_key", opts.employeeKey);
  if (opts.jobRequestId) q = q.eq("job_request_id", opts.jobRequestId);
  const { data, error } = await q;
  return { threads: (data ?? []) as ThreadSummary[], error: error?.message ?? null };
}

export async function countNeedsPerson(): Promise<number> {
  const { count } = await supabase
    .from("message_threads")
    .select("id", { count: "exact", head: true })
    .eq("status", "needs_person");
  return count ?? 0;
}

export async function loadThread(id: string): Promise<{ thread: ThreadSummary | null; messages: LogMessage[]; error: string | null }> {
  const { data: t, error } = await supabase.from("message_threads").select(THREAD_COLS).eq("id", id).maybeSingle();
  if (error || !t) return { thread: null, messages: [], error: error?.message ?? "That conversation wasn't found." };
  const { data: msgs, error: e2 } = await supabase
    .from("notification_log")
    .select("id, direction, status, skip_reason, event_type, to_address, from_address, from_name, subject, body, body_snippet, redirected_to, error, attachments, sent_by, created_at")
    .eq("thread_id", id)
    .order("created_at");
  return { thread: t as ThreadSummary, messages: (msgs ?? []) as LogMessage[], error: e2?.message ?? null };
}

export async function setThreadStatus(id: string, status: ThreadStatus): Promise<string | null> {
  const { error } = await supabase.from("message_threads").update({ status, unread: false }).eq("id", id);
  return error?.message ?? null;
}

export async function markThreadRead(id: string): Promise<void> {
  await supabase.from("message_threads").update({ unread: false }).eq("id", id).eq("unread", true);
}

/** Link a conversation to a person and/or job (e.g. a fresh email from an unknown address). */
export async function linkThread(id: string, patch: { employee_key?: string | null; job_request_id?: string | null }): Promise<string | null> {
  const { error } = await supabase.from("message_threads").update(patch).eq("id", id);
  return error?.message ?? null;
}

// ── Names for lists ────────────────────────────────────────────────────

export async function employeeNames(keys: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const uniq = [...new Set(keys.filter(Boolean))];
  if (!uniq.length) return m;
  const { data } = await supabase.from("employees").select("employee_key, full_name").in("employee_key", uniq);
  for (const r of (data ?? []) as any[]) m.set(r.employee_key, r.full_name ?? "");
  return m;
}

export async function jobNames(ids: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return m;
  const { data } = await supabase.from("job_requests").select("id, event_name, job_no").in("id", uniq);
  for (const r of (data ?? []) as any[]) m.set(r.id, [r.job_no, r.event_name].filter(Boolean).join(" · "));
  return m;
}

export async function userNames(ids: string[]): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return m;
  const { data } = await supabase.from("profiles").select("id, full_name, email").in("id", uniq);
  for (const r of (data ?? []) as any[]) m.set(r.id, r.full_name || r.email || "");
  return m;
}

// ── Recipients ─────────────────────────────────────────────────────────

export interface Recipient {
  employee_key: string | null;
  name: string;
  first_name: string | null;
  preferred_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  /** Crew picks: the days/positions this person has on the job. */
  days?: string[];
  positions?: string[];
}

export async function loadEmployee(key: string): Promise<Recipient | null> {
  const { data } = await supabase
    .from("employees")
    .select("employee_key, full_name, first_name, preferred_name, last_name, email, phone")
    .eq("employee_key", key)
    .maybeSingle();
  if (!data) return null;
  const r = data as any;
  return { employee_key: r.employee_key, name: r.full_name ?? "", first_name: r.first_name, preferred_name: r.preferred_name, last_name: r.last_name, email: r.email, phone: r.phone };
}

/** Everyone assigned to a job, once each, with their days and positions. */
export async function loadJobCrew(jobId: string): Promise<Recipient[]> {
  const { data: days } = await supabase.from("job_request_days").select("id, event_date").eq("job_request_id", jobId);
  const dayList = (days ?? []) as any[];
  if (!dayList.length) return [];
  const dayDate = new Map(dayList.map((d) => [d.id, d.event_date as string]));
  const { data: asg } = await supabase
    .from("job_request_assignments")
    .select("employee_key, job_request_day_id, position_id")
    .in("job_request_day_id", dayList.map((d) => d.id));
  const asgList = ((asg ?? []) as any[]).filter((a) => a.employee_key);
  if (!asgList.length) return [];
  const posIds = [...new Set(asgList.map((a) => a.position_id).filter(Boolean))];
  const posName = new Map<string, string>();
  if (posIds.length) {
    const { data: pos } = await supabase.from("positions").select("id, name").in("id", posIds);
    for (const p of (pos ?? []) as any[]) posName.set(p.id, p.name);
  }
  const keys = [...new Set(asgList.map((a) => a.employee_key as string))];
  const { data: emps } = await supabase
    .from("employees")
    .select("employee_key, full_name, first_name, preferred_name, last_name, email, phone")
    .in("employee_key", keys);
  const byKey = new Map(((emps ?? []) as any[]).map((e) => [e.employee_key, e]));
  const out = new Map<string, Recipient>();
  for (const a of asgList) {
    const e = byKey.get(a.employee_key);
    if (!e) continue;
    const r = out.get(a.employee_key) ?? {
      employee_key: e.employee_key,
      name: e.full_name ?? "",
      first_name: e.first_name,
      preferred_name: e.preferred_name,
      last_name: e.last_name,
      email: e.email,
      phone: e.phone,
      days: [],
      positions: [],
    };
    const d = dayDate.get(a.job_request_day_id);
    if (d && !r.days!.includes(d)) r.days!.push(d);
    const p = posName.get(a.position_id);
    if (p && !r.positions!.includes(p)) r.positions!.push(p);
    out.set(a.employee_key, r);
  }
  return [...out.values()]
    .map((r) => ({ ...r, days: [...(r.days ?? [])].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── Sending ────────────────────────────────────────────────────────────

export interface OutgoingEmail {
  to: string;
  name?: string | null;
  employeeKey?: string | null;
  jobRequestId?: string | null;
  subject: string;
  text: string;
}

export interface SendResultRow {
  to: string;
  status: "sent" | "queued" | "skipped" | "failed";
  skipReason?: string;
  error?: string | null;
  redirectedTo?: string | null;
  deliveredTo?: string | null;
  threadId?: string;
}

export async function sendEmails(payload: {
  messages: OutgoingEmail[];
  templateId?: string | null;
  threadId?: string | null;
}): Promise<{ results: SendResultRow[]; error: string | null }> {
  const token = await accessToken();
  const res = await fetch("/api/messages/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
    body: JSON.stringify(payload),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) return { results: [], error: j.error ?? `Send failed (${res.status}).` };
  return { results: j.results ?? [], error: null };
}

/** One-line summary of a send for the person who clicked Send. */
export function summarizeSend(results: SendResultRow[]): { ok: boolean; text: string } {
  const n = (s: string) => results.filter((r) => r.status === s).length;
  const sent = n("sent");
  const queued = n("queued");
  const failed = n("failed");
  const testSkipped = results.filter((r) => r.skipReason === "test_bulk").length;
  const parts: string[] = [];
  if (sent) parts.push(`${sent} sent`);
  if (queued) parts.push(`${queued} not sent (email is switched off on this system; logged)`);
  if (testSkipped) parts.push(`${testSkipped} logged only (test system sends just the first, to you)`);
  if (failed) parts.push(`${failed} failed`);
  const redirected = results.find((r) => r.redirectedTo)?.redirectedTo;
  if (redirected) parts.push(`test system: delivered to ${redirected}`);
  return { ok: failed === 0 && (sent > 0 || testSkipped > 0), text: parts.join(" · ") || "Nothing was sent." };
}

/**
 * Shifts for many people on one job in three queries (the template
 * preview's loadShifts does one person). Map: employee_key → their shifts.
 */
export async function loadShiftsForPeople(jobId: string, keys: string[]): Promise<Map<string, import("./values").ShiftRow[]>> {
  const out = new Map<string, import("./values").ShiftRow[]>();
  const want = [...new Set(keys.filter(Boolean))];
  if (!jobId || !want.length) return out;
  const { data: days } = await supabase
    .from("job_request_days")
    .select("id, event_date, call_time, start_time, end_time")
    .eq("job_request_id", jobId);
  const dayList = (days ?? []) as any[];
  if (!dayList.length) return out;
  const byDay = new Map(dayList.map((d) => [d.id, d]));
  const asgList: any[] = [];
  for (let i = 0; i < want.length; i += 150) {
    const { data } = await supabase
      .from("job_request_assignments")
      .select("employee_key, job_request_day_id, position_id, planned_in1, planned_out1, planned_out2")
      .in("job_request_day_id", dayList.map((d) => d.id))
      .in("employee_key", want.slice(i, i + 150));
    asgList.push(...((data ?? []) as any[]));
  }
  const posIds = [...new Set(asgList.map((a) => a.position_id).filter(Boolean))];
  const posName = new Map<string, string>();
  if (posIds.length) {
    const { data: pos } = await supabase.from("positions").select("id, name").in("id", posIds);
    for (const p of (pos ?? []) as any[]) posName.set(p.id, p.name);
  }
  for (const a of asgList) {
    const d = byDay.get(a.job_request_day_id);
    if (!d) continue;
    const list = out.get(a.employee_key) ?? [];
    list.push({
      event_date: d.event_date,
      call_time: d.call_time,
      start_time: d.start_time,
      end_time: d.end_time,
      planned_in: a.planned_in1,
      planned_out: a.planned_out2 || a.planned_out1,
      position: posName.get(a.position_id) ?? "",
    });
    out.set(a.employee_key, list);
  }
  for (const [k, list] of out) out.set(k, list.sort((x, y) => x.event_date.localeCompare(y.event_date)));
  return out;
}

export async function loadJob(id: string): Promise<import("./templates-store").JobPick | null> {
  const { data } = await supabase
    .from("job_requests")
    .select("id, event_name, job_no, client, venue, venue_address, venue_address_2, city, state, venue_zip, city_state, request_date")
    .eq("id", id)
    .maybeSingle();
  return (data as any) ?? null;
}
