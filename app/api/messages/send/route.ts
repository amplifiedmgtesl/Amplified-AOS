/**
 * POST /api/messages/send — the New email window and "Reply" on the
 * Messages screen (PLAN.md §7b).
 *
 * Office roles only (admin, coordinator, payroll; who-can-email-whom is a
 * later setting, §11 #4). The browser sends each email already filled in
 * (the same preview the person checked); the server refuses any with a
 * bracket left, sends one email per person, and gives each its own
 * conversation so replies come back to the right person and job.
 *
 * Body:
 *   { templateId?, threadId?, messages: [{ to, name?, employeeKey?, jobRequestId?, subject, text }] }
 * With threadId (a reply): exactly one message, sent to that conversation's
 * address, in thread.
 *
 * On the test system every email goes to the sender (routing.ts) and only
 * the first of a multi-person send is delivered.
 */

import { NextRequest, NextResponse } from "next/server";
import { sendEmail } from "@/lib/notifications/send-email";
import { textToHtml } from "@/lib/messages/fill";
import { bareAddress } from "@/lib/messages/threads";
import {
  createThread,
  employeeKeyForEmail,
  lastInboundMessageId,
  officeUserFromToken,
  threadById,
  touchThread,
} from "@/lib/messages/threads-server";

const MAX_PER_SEND = 200;
const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

interface OutMessage {
  to?: string;
  name?: string | null;
  employeeKey?: string | null;
  jobRequestId?: string | null;
  subject?: string;
  text?: string;
}

export async function POST(req: NextRequest) {
  const me = await officeUserFromToken(req.headers.get("authorization")?.replace("Bearer ", ""));
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { templateId?: string | null; threadId?: string | null; messages?: OutMessage[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (messages.length === 0) return NextResponse.json({ error: "Nobody to send to." }, { status: 400 });
  if (messages.length > MAX_PER_SEND) {
    return NextResponse.json({ error: `At most ${MAX_PER_SEND} people in one send.` }, { status: 400 });
  }
  for (const m of messages) {
    if (!(m.subject ?? "").trim() || !(m.text ?? "").trim()) {
      return NextResponse.json({ error: "Every email needs a subject and a message." }, { status: 400 });
    }
  }

  // ── Reply in an existing conversation ─────────────────────────────────
  if (body.threadId) {
    if (messages.length !== 1) return NextResponse.json({ error: "A reply goes to one person." }, { status: 400 });
    const thread = await threadById(body.threadId);
    if (!thread) return NextResponse.json({ error: "That conversation wasn't found." }, { status: 404 });
    const to = bareAddress(thread.contact_email);
    if (!EMAIL_RE.test(to)) return NextResponse.json({ error: "This conversation has no email address to reply to." }, { status: 400 });
    const m = messages[0];
    const inReplyTo = await lastInboundMessageId(thread.id);
    const r = await sendEmail({
      to,
      subject: m.subject!.trim(),
      text: m.text!,
      html: textToHtml(m.text!),
      eventType: "reply",
      templateId: body.templateId ?? null,
      employeeKey: thread.employee_key,
      jobRequestId: thread.job_request_id,
      sentBy: me.id,
      senderEmail: me.email,
      threadId: thread.id,
      replyToken: thread.reply_token,
      inReplyTo,
    });
    if (r.status === "sent" || r.status === "queued") {
      await touchThread(thread.id, { direction: "outbound", text: m.text!, status: "done", unread: false, by: me.id });
    }
    return NextResponse.json({ results: [{ to, ...r, threadId: thread.id }] });
  }

  // ── New emails: one conversation per person ───────────────────────────
  const results: any[] = [];
  let delivered = 0;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const to = bareAddress(m.to);
    if (!EMAIL_RE.test(to)) {
      results.push({ to: m.to ?? "", status: "failed", error: "Not an email address." });
      continue;
    }
    // A typed address that belongs to one employee links the conversation to them.
    const employeeKey = m.employeeKey ?? (await employeeKeyForEmail(to));
    let thread;
    try {
      thread = await createThread({
        subject: m.subject!.trim(),
        employeeKey,
        jobRequestId: m.jobRequestId ?? null,
        contactEmail: to,
        contactName: m.name ?? null,
        status: "open",
        createdBy: me.id,
      });
    } catch (e: any) {
      results.push({ to, status: "failed", error: String(e?.message ?? e) });
      continue;
    }
    const r = await sendEmail({
      to,
      subject: m.subject!.trim(),
      text: m.text!,
      html: textToHtml(m.text!),
      eventType: "manual",
      templateId: body.templateId ?? null,
      employeeKey,
      jobRequestId: m.jobRequestId ?? null,
      sentBy: me.id,
      senderEmail: me.email,
      threadId: thread.id,
      replyToken: thread.reply_token,
      testBulkSkip: delivered > 0,
    });
    if (r.status === "sent" || r.status === "queued") delivered++;
    await touchThread(thread.id, { direction: "outbound", text: m.text!, status: "open", by: me.id });
    results.push({ to, ...r, threadId: thread.id });
  }
  return NextResponse.json({ results });
}
