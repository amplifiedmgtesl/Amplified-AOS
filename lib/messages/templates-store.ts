/**
 * lib/messages/templates-store.ts
 *
 * Client-side reads and writes for message templates and the records the
 * editor's live preview fills them from. RLS: office roles read templates,
 * admins write them.
 */

import { supabase } from "@/lib/supabase/client";
import { loadCompanySettings } from "@/lib/store/company-settings";
import type { CompanyRow, JobRow, PersonRow, ShiftRow } from "./values";

/** How a message goes: email, or a text (sms). Voicemail is only ever inbound. */
export type MessageChannel = "email" | "sms";

export interface MessageTemplate {
  id: string;
  channel: MessageChannel;
  key: string | null;
  name: string;
  description: string;
  subject: string;
  body: string;
  itemLine: string;
  isActive: boolean;
  sortOrder: number;
  updatedAt: string | null;
}

function fromRow(r: any): MessageTemplate {
  return {
    id: r.id,
    channel: r.channel === "sms" ? "sms" : "email",
    key: r.key ?? null,
    name: r.name ?? "",
    description: r.description ?? "",
    subject: r.subject ?? "",
    body: r.body ?? "",
    itemLine: r.item_line ?? "",
    isActive: r.is_active !== false,
    sortOrder: r.sort_order ?? 100,
    updatedAt: r.updated_at ?? null,
  };
}

/** Active templates; pass a channel for one kind only (the email pickers ask for "email"). */
export async function listTemplates(channel?: MessageChannel): Promise<{ templates: MessageTemplate[]; error: string | null }> {
  let q = supabase.from("message_templates").select("*").eq("is_active", true);
  if (channel) q = q.eq("channel", channel);
  const { data, error } = await q
    .order("sort_order")
    .order("name");
  if (error) return { templates: [], error: error.message };
  return { templates: (data ?? []).map(fromRow), error: null };
}

export function newTemplateId(): string {
  return `mtpl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function saveTemplate(t: MessageTemplate): Promise<string | null> {
  const { error } = await supabase.from("message_templates").upsert({
    id: t.id,
    channel: t.channel,
    key: t.key,
    name: t.name.trim(),
    description: t.description.trim() || null,
    subject: t.subject,
    body: t.body,
    item_line: t.itemLine.trim() ? t.itemLine : null,
    is_active: t.isActive,
    sort_order: t.sortOrder,
  });
  if (!error) return null;
  if (error.code === "23505") return "Another template already has that name.";
  return error.message;
}

/** Templates an automated email uses (key set) can't be removed, only edited. */
export async function removeTemplate(id: string): Promise<string | null> {
  const { error } = await supabase.from("message_templates").update({ is_active: false }).eq("id", id).is("key", null);
  return error ? error.message : null;
}

// ── Preview records ────────────────────────────────────────────────────

export interface PersonPick extends PersonRow {
  employee_key: string;
}

export async function searchPeople(q: string): Promise<PersonPick[]> {
  const term = q.trim();
  if (term.length < 2) return [];
  const { data } = await supabase
    .from("employees")
    .select("employee_key, first_name, preferred_name, last_name, full_name, email, phone")
    .eq("is_deleted", false)
    .ilike("full_name", `%${term.replace(/[%_]/g, "")}%`)
    .order("full_name")
    .limit(10);
  return (data ?? []) as PersonPick[];
}

export interface JobPick extends JobRow {
  id: string;
  request_date: string | null;
}

/** Jobs from the last 60 days and anything later, newest first. */
export async function listPreviewJobs(): Promise<JobPick[]> {
  const since = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("job_requests")
    .select("id, event_name, job_no, client, venue, venue_address, venue_address_2, city, state, venue_zip, city_state, request_date")
    .gte("request_date", since)
    .order("request_date", { ascending: false })
    .limit(150);
  return (data ?? []) as JobPick[];
}

/**
 * A job's days as shifts. With a person, only the days they're on, with
 * their own planned times and position.
 */
export async function loadShifts(jobId: string, employeeKey?: string | null): Promise<ShiftRow[]> {
  const { data: days } = await supabase
    .from("job_request_days")
    .select("id, event_date, call_time, start_time, end_time")
    .eq("job_request_id", jobId)
    .order("event_date");
  const dayList = (days ?? []) as any[];
  if (!employeeKey) {
    return dayList.map((d) => ({ event_date: d.event_date, call_time: d.call_time, start_time: d.start_time, end_time: d.end_time }));
  }
  if (dayList.length === 0) return [];
  const { data: asg } = await supabase
    .from("job_request_assignments")
    .select("job_request_day_id, position_id, planned_in1, planned_out1, planned_in2, planned_out2")
    .eq("employee_key", employeeKey)
    .in("job_request_day_id", dayList.map((d) => d.id));
  const asgList = (asg ?? []) as any[];
  const posIds = [...new Set(asgList.map((a) => a.position_id).filter(Boolean))];
  const posNames = new Map<string, string>();
  if (posIds.length) {
    const { data: pos } = await supabase.from("positions").select("id, name").in("id", posIds);
    for (const p of (pos ?? []) as any[]) posNames.set(p.id, p.name);
  }
  const byDay = new Map(dayList.map((d) => [d.id, d]));
  return asgList
    .map((a) => {
      const d = byDay.get(a.job_request_day_id);
      if (!d) return null;
      return {
        event_date: d.event_date,
        call_time: d.call_time,
        start_time: d.start_time,
        end_time: d.end_time,
        planned_in: a.planned_in1,
        planned_out: a.planned_out2 || a.planned_out1,
        position: posNames.get(a.position_id) ?? "",
      } as ShiftRow;
    })
    .filter(Boolean) as ShiftRow[];
}

export async function loadCompany(): Promise<CompanyRow> {
  const c = await loadCompanySettings();
  return { companyName: c.companyName, phone: c.phone, email: c.email, website: c.website };
}

/** The signed-in user's name, for [sender name]. */
export async function loadSenderName(): Promise<string> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return "";
  const { data } = await supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
  return (data?.full_name as string) ?? "";
}

export async function accessToken(): Promise<string | null> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}
