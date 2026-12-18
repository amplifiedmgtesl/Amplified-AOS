/**
 * lib/messages/threads-server.ts
 *
 * Server-side reads and writes for email conversations (message_threads).
 * Uses the service-role client: callers check who is allowed first.
 */

import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { newPartOfReply, newReplyToken, snippet } from "./threads";

export interface ThreadRow {
  id: string;
  channel: "email" | "sms" | "voice";
  reply_token: string;
  subject: string;
  employee_key: string | null;
  job_request_id: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  contact_name: string | null;
  status: "open" | "needs_person" | "done";
  unread: boolean;
  last_message_at: string;
  last_direction: "outbound" | "inbound" | null;
  last_snippet: string | null;
  last_category?: string | null;
}

function newThreadId(): string {
  return `mth-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function createThread(input: {
  subject: string;
  employeeKey?: string | null;
  jobRequestId?: string | null;
  contactEmail?: string | null;
  contactName?: string | null;
  /** Text and voicemail conversations: the other party's number. */
  contactPhone?: string | null;
  channel?: ThreadRow["channel"];
  status?: ThreadRow["status"];
  createdBy?: string | null;
}): Promise<ThreadRow> {
  // A token clash is ~impossible (31^12); retry once anyway rather than fail a send.
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = {
      id: newThreadId(),
      reply_token: newReplyToken(),
      subject: input.subject,
      employee_key: input.employeeKey ?? null,
      job_request_id: input.jobRequestId ?? null,
      contact_email: input.contactEmail ?? null,
      contact_name: input.contactName ?? null,
      contact_phone: input.contactPhone ?? null,
      channel: input.channel ?? "email",
      status: input.status ?? "open",
      unread: false,
      created_by: input.createdBy ?? null,
      updated_by: input.createdBy ?? null,
    };
    const { data, error } = await supabaseAdmin.from("message_threads").insert(row).select("*").single();
    if (!error && data) return data as ThreadRow;
    if (error?.code !== "23505") throw new Error(`Couldn't start the conversation: ${error?.message}`);
  }
  throw new Error("Couldn't start the conversation (reply token clash).");
}

export async function threadById(id: string): Promise<ThreadRow | null> {
  const { data } = await supabaseAdmin.from("message_threads").select("*").eq("id", id).maybeSingle();
  return (data as ThreadRow) ?? null;
}

export async function threadByToken(token: string): Promise<ThreadRow | null> {
  const { data } = await supabaseAdmin.from("message_threads").select("*").eq("reply_token", token).maybeSingle();
  return (data as ThreadRow) ?? null;
}

/**
 * The employee who owns an email address, only when exactly one active
 * record has it (two records with one address is the duplicate-employee case).
 */
export async function employeeKeyForEmail(email: string | null | undefined): Promise<string | null> {
  const e = (email ?? "").trim();
  if (!e) return null;
  const { data } = await supabaseAdmin
    .from("employees")
    .select("employee_key")
    .eq("is_deleted", false)
    .ilike("email", e)
    .limit(2);
  return data && data.length === 1 ? ((data[0] as any).employee_key ?? null) : null;
}

/** After a message in or out: move the thread to the top and set its state. */
export async function touchThread(
  id: string,
  change: { direction: "outbound" | "inbound"; text: string; status?: ThreadRow["status"]; unread?: boolean; by?: string | null; category?: string | null },
): Promise<void> {
  const patch: Record<string, unknown> = {
    last_message_at: new Date().toISOString(),
    last_direction: change.direction,
    // A bulk crew message (invite, booked...) shows under its bulk line in
    // Messages until the person answers; anything else is a conversation.
    last_category: change.direction === "outbound" ? change.category ?? null : null,
    last_snippet: snippet(change.direction === "inbound" ? newPartOfReply(change.text) : change.text),
  };
  if (change.status) patch.status = change.status;
  if (change.unread !== undefined) patch.unread = change.unread;
  if (change.by) patch.updated_by = change.by;
  const { error } = await supabaseAdmin.from("message_threads").update(patch).eq("id", id);
  if (error) console.error("[messages] thread update failed:", error.message);
}

/** The latest inbound email's Message-ID in a thread, to reply "in thread". */
export async function lastInboundMessageId(threadId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from("notification_log")
    .select("rfc_message_id")
    .eq("thread_id", threadId)
    .eq("direction", "inbound")
    .not("rfc_message_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1);
  return ((data ?? [])[0] as any)?.rfc_message_id ?? null;
}

export interface Sender {
  id: string;
  email: string;
  role: string;
  name: string;
}

/** The signed-in office user behind a request's bearer token, or null. */
export async function officeUserFromToken(token: string | null | undefined): Promise<Sender | null> {
  if (!token) return null;
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user?.email) return null;
  const { data: profile } = await supabaseAdmin.from("profiles").select("role, full_name").eq("id", user.id).single();
  const role = (profile?.role as string) ?? "";
  if (!["admin", "coordinator", "payroll", "crew_leader"].includes(role)) return null;
  return { id: user.id, email: user.email, role, name: (profile?.full_name as string) ?? "" };
}


/** The first code (from jobCodesInText) that is a real job's share code. */
export async function jobIdForCodes(codes: string[]): Promise<string | null> {
  if (!codes.length) return null;
  const { data } = await supabaseAdmin.from("job_requests").select("id, share_code").in("share_code", codes);
  for (const c of codes) {
    const hit = ((data ?? []) as any[]).find((r) => r.share_code === c);
    if (hit) return hit.id as string;
  }
  return null;
}
