/**
 * POST /api/messages/dialpad — Dialpad calls this for text and call events on
 * the company's numbers (an SMS subscription and a call subscription pointing
 * at a webhook with a secret; see docs/aos-texting.md).
 *
 * 1. Check Dialpad's signature (DIALPAD_WEBHOOK_SECRET; the body is a JWT).
 *    No secret → refuse.
 * 2. Incoming text → find the person by phone, put it in their latest text
 *    conversation (or a new one), log it, and flag it "needs a person".
 *    STOP / UNSTOP / HELP replies are logged but not flagged: Dialpad
 *    handles them itself.
 * 3. Delivery update for a text AOS sent → mark that message delivered or
 *    failed, with the reason.
 * 4. Voicemail → its own item (one per voicemail), with the recording
 *    link; the transcript is filled in when Dialpad sends it.
 * Texts with a number go in one conversation until 7 days pass with none.
 * Anything else is acknowledged and ignored.
 *
 * Texts between Dialpad users (internal) are ignored unless
 * DIALPAD_KEEP_INTERNAL=1, which the testing setup uses.
 *
 * Dialpad gives up after 5 seconds and retries 5xx, so this answers 200 for
 * anything handled or ignored and 5xx only when a retry could help.
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { verifyDialpadEvent } from "@/lib/dialpad/webhook";
import { describeEvent, eventKind, formatPhone, phoneKey, readSms, readVoicemail, smsDelivery } from "@/lib/dialpad/events";
import { employeeForPhone, latestThreadForPhone } from "@/lib/dialpad/server";
import { redactSensitive, snippet } from "@/lib/messages/threads";
import { createThread, jobIdForCodes, touchThread } from "@/lib/messages/threads-server";
import { jobCodesInText } from "@/lib/messages/threads";
import { applyReply } from "@/lib/crew-texts/actions";

export const dynamic = "force-dynamic";

const OPT_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "UNSTOP", "START", "HELP"]);

function logId(): string {
  return `nlog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function alreadyLogged(providerMessageId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from("notification_log")
    .select("id")
    .eq("provider", "dialpad")
    .eq("direction", "inbound")
    .eq("provider_message_id", providerMessageId)
    .limit(1);
  return Boolean(data && data.length);
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const check = verifyDialpadEvent(process.env.DIALPAD_WEBHOOK_SECRET, raw);
  if (check.ok === false) {
    console.warn("[messages:dialpad] refused:", check.reason);
    const noSecret = check.reason === "no webhook secret configured";
    return NextResponse.json({ error: noSecret ? "Dialpad isn't set up" : "Bad signature" }, { status: noSecret ? 503 : 401 });
  }
  const e = check.payload as Record<string, any>;
  console.log("[messages:dialpad] event", JSON.stringify(describeEvent(e)));

  const kind = eventKind(e);
  if (kind === "sms") return handleSms(e);
  if (kind === "call") return handleCall(e);
  return NextResponse.json({ ignored: "unknown event" });
}

async function handleSms(e: Record<string, any>) {
  const sms = readSms(e);
  if (!sms.id) return NextResponse.json({ ignored: "no message id" });

  // A text AOS sent: record what happened to it.
  if (sms.direction === "outbound") {
    const outcome = smsDelivery(sms.status, sms.deliveryResult);
    if (!outcome) return NextResponse.json({ ignored: `outbound ${sms.status ?? "no status"}` });
    const { error } = await supabaseAdmin
      .from("notification_log")
      .update({ delivery: outcome.delivery, delivery_note: outcome.note, delivery_at: new Date().toISOString() })
      .eq("provider", "dialpad")
      .eq("direction", "outbound")
      .eq("provider_message_id", sms.id);
    if (error) console.error("[messages:dialpad] delivery update failed:", error.message);
    return NextResponse.json({ ok: true, delivery: outcome.delivery });
  }

  if (sms.internal && process.env.DIALPAD_KEEP_INTERNAL !== "1") return NextResponse.json({ ignored: "internal" });
  if (await alreadyLogged(sms.id)) return NextResponse.json({ duplicate: true });

  const { text, redacted } = redactSensitive(sms.text);
  const word = text.trim().toUpperCase().replace(/[^A-Z]/g, "");
  const optWord = OPT_WORDS.has(word);
  const person = await employeeForPhone(sms.contactPhone);
  const name = person?.name || sms.contactName || formatPhone(sms.contactPhone);

  let thread = await latestThreadForPhone(sms.contactPhone);
  if (!thread) {
    thread = await createThread({
      subject: `Texts with ${name}`,
      channel: "sms",
      employeeKey: person?.key ?? null,
      contactPhone: phoneKey(sms.contactPhone),
      contactName: person?.name || sms.contactName || null,
      status: optWord ? "open" : "needs_person",
    });
  }

  // "Text us" on the crew page puts the job code in the text (John 12/18).
  const codeJob = await jobIdForCodes(jobCodesInText(text));
  const attachments = sms.mmsUrl ? [{ filename: "picture", content_type: null, size: null, url: sms.mmsUrl }] : null;
  const { error } = await supabaseAdmin.from("notification_log").insert({
    id: logId(),
    event_type: optWord ? "inbound_optout" : "inbound",
    channel: "sms",
    direction: "inbound",
    status: "received",
    to_address: sms.to.map(formatPhone).join(", ") || null,
    from_address: formatPhone(sms.contactPhone),
    from_name: person?.name || sms.contactName || null,
    subject: null,
    body: text,
    body_snippet: snippet(text, 280),
    thread_id: thread.id,
    employee_key: thread.employee_key ?? person?.key ?? null,
    job_request_id: codeJob ?? thread.job_request_id ?? null,
    provider: "dialpad",
    provider_message_id: sms.id,
    attachments,
    error: redacted ? `${redacted} sensitive number(s) hidden` : null,
    sent_at: sms.at,
  });
  if (error) {
    if (error.code === "23505") return NextResponse.json({ duplicate: true });
    console.error("[messages:dialpad] log insert failed:", error.message);
    return NextResponse.json({ error: "Couldn't save the text" }, { status: 500 });
  }
  // A reply to an invite or an evening-before text: record the answer. A
  // plain YES / NO is handled; a reply with more words ("Yes Friday") is
  // recorded too but still needs a person to read it.
  let handled = false;
  if (!optWord) {
    try {
      const r = await applyReply(thread.employee_key ?? person?.key ?? null, text, sms.contactPhone);
      handled = r.kind !== null && r.answer !== "read" && !r.more;
      // File the reply on the job it answers (the conversation may be older).
      if (r.jobId) {
        await supabaseAdmin.from("notification_log").update({ job_request_id: r.jobId, category: r.kind === "invite" ? "invite" : r.kind === "day" ? "day_before" : null })
          .eq("provider", "dialpad").eq("provider_message_id", sms.id).eq("direction", "inbound");
      }
    } catch (e: any) {
      console.error("[messages:dialpad] reply matching failed:", e?.message ?? e);
    }
  }
  await touchThread(thread.id, {
    direction: "inbound",
    text: text || (sms.mms ? "(picture)" : ""),
    ...(optWord ? {} : handled ? { unread: true } : { status: "needs_person" as const, unread: true }),
  });
  return NextResponse.json({ ok: true, threadId: thread.id, handled });
}

async function handleCall(e: Record<string, any>) {
  const vm = readVoicemail(e);
  if (!vm) return NextResponse.json({ ignored: `call ${e.state ?? ""}`.trim() });
  if (!vm.callId) return NextResponse.json({ ignored: "voicemail without call id" });
  const providerId = `vm-${vm.callId}`;
  if (await alreadyLogged(providerId)) {
    // Dialpad sends the voicemail first and the transcript in a later event.
    if (!vm.transcript) return NextResponse.json({ duplicate: true });
    const { text } = redactSensitive(vm.transcript);
    const { data: rows } = await supabaseAdmin
      .from("notification_log")
      .update({ body: text, body_snippet: snippet(text, 280) })
      .eq("provider", "dialpad")
      .eq("direction", "inbound")
      .eq("provider_message_id", providerId)
      .select("thread_id");
    const threadId = (rows ?? [])[0]?.thread_id as string | undefined;
    if (threadId) await supabaseAdmin.from("message_threads").update({ last_snippet: snippet(text) }).eq("id", threadId);
    return NextResponse.json({ ok: true, transcript: true });
  }

  const person = await employeeForPhone(vm.from);
  const name = person?.name || vm.contactName || formatPhone(vm.from);
  // Each voicemail is its own item in Messages.
  const thread = await createThread({
      subject: `Voicemail from ${name}`,
      channel: "voice",
      employeeKey: person?.key ?? null,
      contactPhone: phoneKey(vm.from),
      contactName: person?.name || vm.contactName || null,
      status: "needs_person",
    });
  const { text } = redactSensitive(vm.transcript);
  const body = text || "(voicemail, no transcript yet)";
  const { error } = await supabaseAdmin.from("notification_log").insert({
    id: logId(),
    event_type: "voicemail",
    channel: "voice",
    direction: "inbound",
    status: "received",
    to_address: vm.to ? formatPhone(vm.to) : null,
    from_address: formatPhone(vm.from),
    from_name: person?.name || vm.contactName || null,
    subject: null,
    body,
    body_snippet: snippet(body, 280),
    thread_id: thread.id,
    employee_key: thread.employee_key ?? person?.key ?? null,
    job_request_id: thread.job_request_id ?? null,
    provider: "dialpad",
    provider_message_id: providerId,
    attachments: vm.recordingUrl
      ? [{ filename: "voicemail", content_type: "audio", size: vm.durationSeconds, url: vm.recordingUrl }]
      : null,
    sent_at: vm.at,
  });
  if (error) {
    if (error.code === "23505") return NextResponse.json({ duplicate: true });
    console.error("[messages:dialpad] voicemail insert failed:", error.message);
    return NextResponse.json({ error: "Couldn't save the voicemail" }, { status: 500 });
  }
  await touchThread(thread.id, { direction: "inbound", text: body, status: "needs_person", unread: true });
  return NextResponse.json({ ok: true, threadId: thread.id });
}
