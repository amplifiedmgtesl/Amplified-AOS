/**
 * lib/messages/delivery-server.ts
 *
 * Records what Resend says happened to an email AOS sent: on the email's log
 * row, on the address (email_problems), and on its conversation when it
 * didn't arrive. Server only (service role).
 */

import { supabaseAdmin } from "@/lib/supabase/admin";
import { deliveryOutcome } from "./delivery";

export async function applyDeliveryEvent(event: any): Promise<{ ok: true; matched: boolean; delivery: string } | { ok: false; reason: string }> {
  const out = deliveryOutcome(event);
  if (!out) return { ok: false, reason: "not a delivery event" };
  const emailId: string | undefined = event?.data?.email_id;
  const at: string = event?.created_at ?? new Date().toISOString();

  // 1. The email's own log row.
  let log: { id: string; thread_id: string | null; delivery: string | null } | null = null;
  if (emailId) {
    const { data } = await supabaseAdmin
      .from("notification_log")
      .select("id, thread_id, delivery")
      .eq("direction", "outbound")
      .eq("provider_message_id", emailId)
      .limit(1);
    log = (data?.[0] as any) ?? null;
  }
  // A late "delayed" never overwrites a final outcome.
  if (log && !(out.delivery === "delayed" && log.delivery && log.delivery !== "delayed")) {
    const { error } = await supabaseAdmin
      .from("notification_log")
      .update({ delivery: out.delivery, delivery_note: out.note, delivery_at: at })
      .eq("id", log.id);
    if (error) console.error("[messages:delivery] log update failed:", error.message);
  }

  // 2. The address.
  if (out.address && out.addressProblem) {
    const { data: existing } = await supabaseAdmin.from("email_problems").select("email").eq("email", out.address).maybeSingle();
    const row = {
      email: out.address,
      kind: out.addressProblem,
      reason: out.note,
      detail: out.detail,
      last_at: at,
      last_log_id: log?.id ?? null,
      cleared_at: null,
    };
    const { error } = existing
      ? await supabaseAdmin.from("email_problems").update(row).eq("email", out.address)
      : await supabaseAdmin.from("email_problems").insert({ ...row, first_at: at });
    if (error) console.error("[messages:delivery] problem save failed:", error.message);
  } else if (out.address && out.clearsAddress) {
    await supabaseAdmin.from("email_problems").update({ cleared_at: at }).eq("email", out.address).is("cleared_at", null);
  }

  // 3. The conversation: a person needs to know it didn't arrive.
  if (log?.thread_id && out.notArrived) {
    const { error } = await supabaseAdmin
      .from("message_threads")
      .update({ status: "needs_person", unread: true, last_snippet: `Didn't arrive: ${out.note}` })
      .eq("id", log.thread_id);
    if (error) console.error("[messages:delivery] thread update failed:", error.message);
  }

  return { ok: true, matched: !!log, delivery: out.delivery };
}
