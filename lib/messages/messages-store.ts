/**
 * lib/messages/messages-store.ts
 *
 * Client-side reads for the Messages screen and the New email window.
 * RLS: every AOS role (admin, coordinator, payroll, crew leader) reads
 * conversations and the message log. Sending goes through /api/messages/send.
 */

import { supabase } from "@/lib/supabase/client";
import { accessToken } from "./templates-store";
import type { BulkLogRow } from "./bulk";

export type ThreadStatus = "open" | "needs_person" | "done";

/** Which way a conversation runs. Texts and voicemail arrive with the phone service. */
export type ThreadChannel = "email" | "sms" | "voice";

export interface ThreadSummary {
  id: string;
  channel: ThreadChannel;
  subject: string;
  employee_key: string | null;
  job_request_id: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  contact_name: string | null;
  status: ThreadStatus;
  unread: boolean;
  last_message_at: string;
  last_direction: "outbound" | "inbound" | null;
  last_snippet: string | null;
  /** Set while the last message is a bulk crew message (shown under its bulk line). */
  last_category: string | null;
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
  /** What happened after sending (Resend's report): delivered, bounced, ... */
  delivery: string | null;
  delivery_note: string | null;
  attachments: { filename: string | null; content_type: string | null; size: number | null; url?: string | null }[] | null;
  sent_by: string | null;
  created_at: string;
}

export type InboxFilter = "needs_person" | "open" | "done" | "all";

const THREAD_COLS =
  "id, channel, subject, employee_key, job_request_id, contact_email, contact_phone, contact_name, status, unread, last_message_at, last_direction, last_snippet, last_category";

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
    .select("id, direction, status, skip_reason, event_type, to_address, from_address, from_name, subject, body, body_snippet, redirected_to, error, delivery, delivery_note, attachments, sent_by, created_at")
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

/** Link a conversation to a person and/or job (e.g. a fresh email from an unknown address). Its messages move with it. */
export async function linkThread(id: string, patch: { employee_key?: string | null; job_request_id?: string | null }): Promise<string | null> {
  const token = await accessToken();
  const res = await fetch("/api/messages/link", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
    body: JSON.stringify({ threadId: id, employeeKey: patch.employee_key, jobRequestId: patch.job_request_id }),
  });
  if (res.ok) return null;
  const r = await res.json().catch(() => ({}));
  return r.error ?? `Failed (${res.status})`;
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
  /** "sms" sends texts (no subject; `to` is a phone number). */
  channel?: "email" | "sms";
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

// ── Pay emails from a payroll run (PAY-NOTICES.md) ──────────────────────

export interface RunRecipient extends Recipient {
  hours: number;
  shifts: import("./values").ShiftRow[];
  /** Their one job, or the names joined when they worked several. */
  job: import("./values").JobRow | null;
  /** The job the conversation is linked to: their only job, else none. */
  jobId: string | null;
}

/** Everyone in a payroll run with their shifts and paid hours, for the pay emails. */
export async function loadRunRecipients(runId: string): Promise<{ payDate: string | null; people: RunRecipient[]; error: string | null }> {
  const { groupRunEntries } = await import("./pay-notices");
  const { data: run, error: runErr } = await supabase.from("payroll_runs").select("pay_date").eq("id", runId).maybeSingle();
  if (runErr || !run) return { payDate: null, people: [], error: runErr?.message ?? "Payroll run not found." };
  const entries: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("payroll_run_entries")
      .select("employee_key, first_name, last_name, email, work_date, position, job_id, total_hours, pay_total_hours")
      .eq("payroll_run_id", runId)
      .range(from, from + 999);
    if (error) return { payDate: run.pay_date, people: [], error: error.message };
    entries.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const jobIds = [...new Set(entries.map((e) => e.job_id).filter(Boolean))] as string[];
  const jobRows = new Map<string, any>();
  for (let i = 0; i < jobIds.length; i += 150) {
    const { data } = await supabase
      .from("job_requests")
      .select("id, event_name, job_no, client, venue, venue_address, venue_address_2, city, state, venue_zip, city_state")
      .in("id", jobIds.slice(i, i + 150));
    for (const j of (data ?? []) as any[]) jobRows.set(j.id, j);
  }
  const keys = [...new Set(entries.map((e) => e.employee_key).filter(Boolean))] as string[];
  const emp = new Map<string, any>();
  for (let i = 0; i < keys.length; i += 150) {
    const { data } = await supabase
      .from("employees")
      .select("employee_key, full_name, first_name, preferred_name, last_name, email, phone")
      .in("employee_key", keys.slice(i, i + 150));
    for (const e of (data ?? []) as any[]) emp.set(e.employee_key, e);
  }
  const names = new Map([...jobRows].map(([id, j]) => [id, j.event_name ?? j.job_no ?? ""]));
  const grouped = groupRunEntries(entries, new Map(), names, new Map(
    [...emp].map(([k, e]) => [k, { name: e.full_name, first: e.preferred_name || e.first_name, email: e.email }]),
  ));
  const people: RunRecipient[] = grouped.map((g) => {
    const e = emp.get(g.employeeKey) ?? {};
    const jobs = g.jobIds.map((id) => jobRows.get(id)).filter(Boolean);
    return {
      employee_key: g.employeeKey,
      name: g.name,
      first_name: e.first_name ?? g.firstName,
      preferred_name: e.preferred_name ?? null,
      last_name: e.last_name ?? null,
      email: g.email,
      phone: e.phone ?? null,
      hours: g.hours,
      shifts: g.shifts,
      jobId: jobs.length === 1 ? jobs[0].id : null,
      job: jobs.length === 1 ? jobs[0] : jobs.length > 1 ? { event_name: jobs.map((j: any) => j.event_name ?? j.job_no).join(" & ") } : null,
    };
  });
  return { payDate: run.pay_date, people, error: null };
}

/** AOS run vs Paychex (server: /api/messages/paychex-check). */
export async function checkRunAgainstPaychex(runId: string): Promise<{
  period: { checkDate: string | null; status: string; checkCount: number | null } | null;
  rows: import("./pay-notices").CompareRow[];
  text: string;
  note: string | null;
  error: string | null;
}> {
  const token = await accessToken();
  try {
    const res = await fetch("/api/messages/paychex-check", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ runId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { period: null, rows: [], text: "", note: null, error: json.error ?? `HTTP ${res.status}` };
    return { period: json.period, rows: json.rows ?? [], text: json.text ?? "", note: json.note ?? null, error: null };
  } catch (e) {
    return { period: null, rows: [], text: "", note: null, error: e instanceof Error ? e.message : "Network error" };
  }
}

/** Addresses that can't be reached right now (bounced, spam report, blocked), by lower-case address. */
export interface EmailProblem {
  email: string;
  kind: "bounced" | "complained" | "suppressed";
  reason: string | null;
  last_at: string;
}

export async function loadEmailProblems(emails: (string | null | undefined)[]): Promise<Map<string, EmailProblem>> {
  const list = Array.from(new Set(emails.map((e) => (e ?? "").trim().toLowerCase()).filter(Boolean)));
  const out = new Map<string, EmailProblem>();
  for (let i = 0; i < list.length; i += 200) {
    const { data } = await supabase
      .from("email_problems")
      .select("email, kind, reason, last_at")
      .in("email", list.slice(i, i + 200))
      .is("cleared_at", null);
    for (const r of (data ?? []) as EmailProblem[]) out.set(r.email, r);
  }
  return out;
}

/** A fresh, short-lived audio address for a voicemail (office users only). */
export async function voicemailAudio(logId: string): Promise<{ url: string | null; error: string | null }> {
  const token = await accessToken();
  const res = await fetch(`/api/messages/voicemail?log=${encodeURIComponent(logId)}`, {
    headers: { Authorization: `Bearer ${token ?? ""}` },
    cache: "no-store",
  });
  const j = await res.json().catch(() => ({}));
  return res.ok && j.url ? { url: j.url, error: null } : { url: null, error: j.error ?? `Couldn't play it (${res.status}).` };
}

export interface PersonMessage {
  id: string;
  channel: "email" | "sms" | "voice";
  direction: "inbound" | "outbound";
  subject: string | null;
  body_snippet: string | null;
  /** Full text (crew-leader view only). */
  body?: string | null;
  thread_id: string | null;
  created_at: string;
}

/** Every email, text and voicemail with one person, newest first (their page's history). */
export async function loadPersonMessages(employeeKey: string, limit = 500): Promise<PersonMessage[]> {
  const { data: threads } = await supabase.from("message_threads").select("id").eq("employee_key", employeeKey).limit(1000);
  const ids = (threads ?? []).map((t: any) => t.id as string);
  let q = supabase
    .from("notification_log")
    .select("id, channel, direction, subject, body_snippet, thread_id, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  q = ids.length ? q.or(`employee_key.eq.${employeeKey},thread_id.in.(${ids.join(",")})`) : q.eq("employee_key", employeeKey);
  const { data } = await q;
  return (data ?? []) as PersonMessage[];
}

// ── Bulk crew messages and a job's messages (John's review #8) ───────────

const BULK_COLS = "id, job_request_id, category, batch_id, channel, employee_key, to_address, created_at, sent_by, status, delivery, delivery_note, thread_id";

async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>, max = 10000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) break;
    out.push(...((data ?? []) as T[]));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

export interface BulkRow extends BulkLogRow {
  delivery_note: string | null;
  thread_id: string | null;
}

/** Bulk crew messages (every send has a batch), for one job or the last 120 days. */
export async function listBulkRows(opts: { jobRequestId?: string | null; category?: string | null } = {}): Promise<BulkRow[]> {
  const since = new Date(Date.now() - 120 * 86400000).toISOString();
  return pageAll<BulkRow>((from, to) => {
    let q = supabase.from("notification_log").select(BULK_COLS).eq("direction", "outbound").not("batch_id", "is", null);
    if (opts.jobRequestId) q = q.eq("job_request_id", opts.jobRequestId);
    else q = q.gte("created_at", since);
    if (opts.category) q = q.eq("category", opts.category);
    return q.order("created_at", { ascending: false }).range(from, to);
  });
}

export interface JobMessage {
  id: string;
  direction: "outbound" | "inbound";
  channel: string | null;
  event_type: string | null;
  category: string | null;
  batch_id: string | null;
  thread_id: string | null;
  employee_key: string | null;
  to_address: string | null;
  from_address: string | null;
  from_name: string | null;
  subject: string | null;
  body_snippet: string | null;
  status: string | null;
  delivery: string | null;
  sent_by: string | null;
  created_at: string;
}

/** Every text, email and voicemail AOS has on a job, newest first. */
export async function loadJobMessages(jobRequestId: string): Promise<JobMessage[]> {
  return pageAll<JobMessage>((from, to) =>
    supabase
      .from("notification_log")
      .select("id, direction, channel, event_type, category, batch_id, thread_id, employee_key, to_address, from_address, from_name, subject, body_snippet, status, delivery, sent_by, created_at")
      .eq("job_request_id", jobRequestId)
      .order("created_at", { ascending: false })
      .range(from, to));
}

/** Status of conversations (for "Needs a person"). */
export async function threadStatuses(ids: string[]): Promise<Map<string, ThreadStatus>> {
  const m = new Map<string, ThreadStatus>();
  const uniq = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 200) {
    const { data } = await supabase.from("message_threads").select("id, status").in("id", uniq.slice(i, i + 200));
    for (const r of (data ?? []) as any[]) m.set(r.id, r.status);
  }
  return m;
}
