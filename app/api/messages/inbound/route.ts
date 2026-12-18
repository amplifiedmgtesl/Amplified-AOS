/**
 * POST /api/messages/inbound — Resend calls this for every email received at
 * @amplified-aos.com (webhook event "email.received"; PLAN.md §5).
 *
 * 1. Check Resend's signature (RESEND_WEBHOOK_SECRET). No secret → refuse.
 * 2. Fetch the email itself (the webhook carries only who/subject).
 * 3. Find its conversation: a reply-<token>@ address → that thread. A
 *    job's own address (job-<code>@, the job page's "Email us") → a thread on
 *    that job. Else the sender's address → the employee, in a new thread.
 *    Else a new thread with an unknown sender.
 *    A reply to an invite or evening-before email records the answer.
 * 4. Hide SSNs and bank/card numbers, then log it (direction inbound) and
 *    put the conversation on the "needs a person" list. Out-of-office and
 *    bounce mail is kept but doesn't.
 *
 * Also takes Resend's delivery events for emails AOS sent (delivered,
 * bounced, complained, suppressed, failed, delayed): lib/messages/delivery*.
 *
 * Nothing is sent back automatically (the assistant is phase 6).
 * Responds 200 for anything it has handled or chooses to ignore, so Resend
 * doesn't retry; 5xx only when a retry could help.
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isDeliveryEvent } from "@/lib/messages/delivery";
import { applyDeliveryEvent } from "@/lib/messages/delivery-server";
import { getConfig } from "@/lib/notifications/config";
import { verifyWebhook } from "@/lib/notifications/webhook-signature";
import {
  bareAddress,
  baseSubject,
  displayName,
  domainOf,
  findJobCode,
  jobCodesInText,
  findReplyToken,
  htmlToText,
  isAutoReply,
  redactSensitive,
  snippet,
} from "@/lib/messages/threads";
import { jobIdForCodes, createThread, employeeKeyForEmail, threadByToken, touchThread } from "@/lib/messages/threads-server";
import { applyEmailReply } from "@/lib/crew-texts/actions";

export const dynamic = "force-dynamic";

const RESEND_API = "https://api.resend.com";

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const check = verifyWebhook(
    process.env.RESEND_WEBHOOK_SECRET,
    {
      id: req.headers.get("svix-id"),
      timestamp: req.headers.get("svix-timestamp"),
      signature: req.headers.get("svix-signature"),
    },
    raw,
  );
  if (!check.ok) {
    console.warn("[messages:inbound] refused:", check.reason);
    const noSecret = check.reason === "no webhook secret configured";
    return NextResponse.json({ error: noSecret ? "Inbound email isn't set up" : "Bad signature" }, { status: noSecret ? 503 : 401 });
  }

  let event: any;
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  // What happened to an email AOS sent (delivered, bounced, spam report...).
  if (isDeliveryEvent(event?.type)) {
    const r = await applyDeliveryEvent(event);
    return NextResponse.json(r, { status: r.ok ? 200 : 400 });
  }
  if (event?.type !== "email.received") return NextResponse.json({ ignored: event?.type ?? "unknown" });
  const emailId: string | undefined = event?.data?.email_id;
  if (!emailId) return NextResponse.json({ ignored: "no email_id" });

  // Resend may deliver the same event twice.
  const { data: seen } = await supabaseAdmin
    .from("notification_log")
    .select("id")
    .eq("direction", "inbound")
    .eq("provider_message_id", emailId)
    .limit(1);
  if (seen && seen.length) return NextResponse.json({ duplicate: true });

  const key = process.env.RESEND_API_KEY;
  if (!key) return NextResponse.json({ error: "RESEND_API_KEY missing" }, { status: 503 });
  const res = await fetch(`${RESEND_API}/emails/receiving/${encodeURIComponent(emailId)}`, {
    headers: { Authorization: `Bearer ${key}` },
    cache: "no-store",
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("[messages:inbound] fetch failed", res.status, detail.slice(0, 300));
    return NextResponse.json({ error: `Couldn't read the email (${res.status})` }, { status: 502 });
  }
  const email: any = await res.json();

  const config = getConfig();
  const ourDomain = domainOf(config.fromEmail);
  const headers: Record<string, unknown> = email.headers ?? {};
  const fromHeader = String(headers.from ?? headers.From ?? email.from ?? event.data.from ?? "");
  const from = bareAddress(email.from ?? event.data.from ?? fromHeader);
  const fromName = displayName(fromHeader);
  const toList: string[] = [...(email.to ?? event.data.to ?? [])];
  const allTo: string[] = [...toList, ...(email.cc ?? event.data.cc ?? []), ...(email.received_for ?? event.data.received_for ?? [])];
  const subject = String(email.subject ?? event.data.subject ?? "").trim();
  const rfcMessageId: string | null = email.message_id ?? event.data.message_id ?? null;
  const rawText: string = email.text || htmlToText(email.html);
  const { text, redacted } = redactSensitive(rawText);
  const auto = isAutoReply(headers, from);

  // Mail from our own domain (a loop, or a test from jobs@): log only.
  // Dialpad's own notices (voicemail emails etc.) too: the voicemail itself
  // already arrives through /api/messages/dialpad.
  const fromUs = domainOf(from) === ourDomain || /(^|\.)dialpad\.com$/i.test(domainOf(from));

  // ── Which conversation ────────────────────────────────────────────────
  let thread = null as Awaited<ReturnType<typeof threadByToken>>;
  const token = findReplyToken(allTo, ourDomain);
  if (token) thread = await threadByToken(token);

  if (!thread && !fromUs) {
    const employeeKey = await employeeKeyForEmail(from);
    // The job: from the code the crew page puts in the subject (John 12/18),
    // or an older job-<code>@ address.
    const jobCode = findJobCode(allTo, ourDomain);
    const jobRequestId = await jobIdForCodes([...jobCodesInText(subject), ...(jobCode ? [jobCode] : [])]);
    thread = await createThread({
      subject: baseSubject(subject) || "(no subject)",
      employeeKey,
      jobRequestId,
      contactEmail: from || null,
      contactName: fromName || null,
      status: auto ? "open" : "needs_person",
    });
  }

  const attachments = (email.attachments ?? event.data.attachments ?? []).map((a: any) => ({
    filename: a.filename ?? null,
    content_type: a.content_type ?? null,
    size: a.size ?? null,
  }));

  const { error: logError } = await supabaseAdmin.from("notification_log").insert({
    id: `nlog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    event_type: auto ? "inbound_auto" : "inbound",
    channel: "email",
    direction: "inbound",
    status: "received",
    to_address: toList.join(", ") || config.fromEmail,
    from_address: from || fromHeader || null,
    from_name: fromName || null,
    subject,
    body: text,
    body_snippet: snippet(text, 280),
    thread_id: thread?.id ?? null,
    employee_key: thread?.employee_key ?? null,
    job_request_id: thread?.job_request_id ?? null,
    provider: "resend",
    provider_message_id: emailId,
    rfc_message_id: rfcMessageId,
    attachments: attachments.length ? attachments : null,
    error: redacted ? `${redacted} sensitive number(s) hidden` : null,
    sent_at: email.created_at ?? event.data.created_at ?? new Date().toISOString(),
  });
  if (logError) {
    if (logError.code === "23505") return NextResponse.json({ duplicate: true });
    console.error("[messages:inbound] log insert failed:", logError.message);
    return NextResponse.json({ error: "Couldn't save the email" }, { status: 500 });
  }

  // An answer to an invite or evening-before email: record it. A plain YES /
  // NO is handled; anything more still needs a person to read it.
  let handled = false;
  if (thread && !auto) {
    try {
      const r = await applyEmailReply(thread.id, thread.employee_key ?? null, text);
      handled = r.kind !== null && r.answer !== "read" && !r.more;
      if (r.kind) {
        await supabaseAdmin.from("notification_log").update({ category: r.kind === "invite" ? "invite" : "day_before" })
          .eq("direction", "inbound").eq("provider_message_id", emailId);
      }
    } catch (e: any) {
      console.error("[messages:inbound] reply matching failed:", e?.message ?? e);
    }
  }

  if (thread) {
    await touchThread(thread.id, {
      direction: "inbound",
      text,
      ...(auto ? {} : handled ? { unread: true } : { status: "needs_person" as const, unread: true }),
    });
  }
  return NextResponse.json({ ok: true, threadId: thread?.id ?? null });
}
