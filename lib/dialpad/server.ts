/**
 * lib/dialpad/server.ts
 *
 * Database lookups for texts and voicemails coming in from Dialpad.
 * Uses the service-role client: the webhook route checks Dialpad's signature first.
 */

import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { phoneKey } from "./events";
import type { ThreadRow } from "@/lib/messages/threads-server";

/**
 * The employee who owns a phone number, only when exactly one active record
 * has it (two records with one number is the duplicate-employee case).
 * Phones are stored in many formats, so this narrows on the last four digits
 * and then compares all ten.
 */
export async function employeeForPhone(phone: string | null | undefined): Promise<{ key: string; name: string } | null> {
  const k = phoneKey(phone);
  if (!k) return null;
  const { data } = await supabaseAdmin
    .from("employees")
    .select("employee_key, first_name, last_name, phone")
    .eq("is_deleted", false)
    .ilike("phone", `%${k.slice(-4)}%`)
    .limit(50);
  const hits = (data ?? []).filter((r: any) => phoneKey(r.phone) === k);
  const keys = Array.from(new Set(hits.map((r: any) => r.employee_key).filter(Boolean)));
  if (keys.length !== 1) return null;
  const r: any = hits[0];
  const name = [r.first_name, r.last_name].filter(Boolean).join(" ");
  return { key: keys[0] as string, name };
}

/** After this many days with no texts, the next text starts a new conversation. */
export const TEXT_CONVERSATION_DAYS = 7;

/**
 * The text conversation a text with this number belongs in: the most recent
 * one, if it had a message in the last 7 days. Null → start a new one.
 */
export async function latestThreadForPhone(phone: string | null | undefined): Promise<ThreadRow | null> {
  const k = phoneKey(phone);
  if (!k) return null;
  const since = new Date(Date.now() - TEXT_CONVERSATION_DAYS * 86400000).toISOString();
  const { data } = await supabaseAdmin
    .from("message_threads")
    .select("*")
    .eq("channel", "sms")
    .eq("contact_phone", k)
    .gte("last_message_at", since)
    .order("last_message_at", { ascending: false })
    .limit(1);
  return ((data ?? [])[0] as ThreadRow) ?? null;
}
