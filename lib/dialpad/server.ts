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

/**
 * The conversation a text or voicemail from this number belongs in: the most
 * recent one with that number on the same channel. Null when there's none.
 */
export async function latestThreadForPhone(
  phone: string | null | undefined,
  channel: "sms" | "voice",
): Promise<ThreadRow | null> {
  const k = phoneKey(phone);
  if (!k) return null;
  const { data } = await supabaseAdmin
    .from("message_threads")
    .select("*")
    .eq("channel", channel)
    .eq("contact_phone", k)
    .order("last_message_at", { ascending: false })
    .limit(1);
  return ((data ?? [])[0] as ThreadRow) ?? null;
}
