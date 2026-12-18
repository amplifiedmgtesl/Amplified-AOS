/**
 * lib/notifications/send-email.ts
 *
 * Sends one already-filled email (from a message template) and logs it.
 * Used by the template editor's "Send test to me" now, and by the New email
 * window and the automated emails later. Same safety as notify(): the
 * kill switch, the test-system redirect, and one notification_log row per
 * attempt.
 *
 * Server-only.
 */

import "server-only";
import { getConfig } from "./config";
import { writeLog, type LogRow } from "./log";
import { getEmailProvider } from "./providers";
import { routeEmail } from "./routing";
import { leftoverBrackets } from "@/lib/messages/fill";
import { domainOf, replyAddress } from "@/lib/messages/threads";
import { formatFrom } from "./routing";
import type { ChannelStatus, SkipReason } from "./types";

export interface SendEmailInput {
  to: string;
  cc?: string[];
  subject: string;
  text: string;
  html: string;
  /** What kind of email this is, for the log (e.g. "template_test", "hours_received"). */
  eventType: string;
  templateId?: string | null;
  employeeKey?: string | null;
  jobRequestId?: string | null;
  /** The signed-in person who sent it (null for automated emails). */
  sentBy?: string | null;
  /** On the test system, a manual send goes to the sender's own address. */
  senderEmail?: string | null;
  /** The conversation this email belongs to: replies come back to it. */
  threadId?: string | null;
  /** The thread's reply token; sets Reply-To to reply-<token>@<our domain>. */
  replyToken?: string | null;
  /** When answering an email: its Message-ID, for In-Reply-To / References. */
  inReplyTo?: string | null;
  /** What it's about (e.g. job_invite / inv-…), for matching a reply. */
  entityType?: string | null;
  entityId?: string | null;
  /** Crew message kind (invite, booked, ...) and the bulk send it's part of. */
  category?: string | null;
  batchId?: string | null;
  /**
   * Test system only: this email is one of many in a single send. Only the
   * first is delivered (to the sender); the rest are logged as skipped, so
   * a 38-person test doesn't put 38 emails in the tester's inbox.
   */
  testBulkSkip?: boolean;
}

export interface SendEmailResult {
  status: ChannelStatus;
  skipReason?: SkipReason | "unfilled";
  deliveredTo: string | null;
  redirectedTo: string | null;
  error?: string | null;
  logId: string | null;
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const config = getConfig();
  const route = routeEmail({
    to: input.to,
    cc: input.cc,
    isProduction: config.isProduction,
    testAddress: input.senderEmail || config.testEmail,
  });

  const base: LogRow = {
    event_type: input.eventType,
    channel: "email",
    entity_type: input.entityType ?? null,
    entity_id: input.entityId ?? null,
    to_address: input.to,
    cc: route.cc.length ? route.cc.join(", ") : null,
    subject: input.subject,
    body_snippet: input.text.slice(0, 280),
    attachment_path: null,
    status: "queued",
    skip_reason: null,
    provider: null,
    provider_message_id: null,
    error: null,
    idempotency_key: null,
    sent_at: null,
    direction: "outbound",
    template_id: input.templateId ?? null,
    employee_key: input.employeeKey ?? null,
    job_request_id: input.jobRequestId ?? null,
    sent_by: input.sentBy ?? null,
    from_address: config.from,
    body: input.text,
    redirected_to: route.redirectedTo,
    withheld_cc: route.withheldCc.length ? route.withheldCc.join(", ") : null,
    thread_id: input.threadId ?? null,
    in_reply_to: input.inReplyTo ?? null,
    category: input.category ?? null,
    batch_id: input.batchId ?? null,
  };

  // Last line of defence: never send an email with a bracket left in it.
  const left = [...leftoverBrackets(input.subject), ...leftoverBrackets(input.text)];
  if (left.length) {
    const logId = await writeLog({ ...base, status: "failed", error: `unfilled: ${left.join(" ")}` });
    return { status: "failed", skipReason: "unfilled", deliveredTo: null, redirectedTo: null, error: `Not sent: ${left.join(" ")} isn't filled in.`, logId };
  }

  if (!config.isProduction && input.testBulkSkip) {
    const logId = await writeLog({ ...base, status: "skipped", skip_reason: "test_bulk" });
    return { status: "skipped", skipReason: "test_bulk", deliveredTo: null, redirectedTo: route.redirectedTo, logId };
  }

  if (!route.deliverTo) {
    const logId = await writeLog({ ...base, status: "skipped", skip_reason: "no_test_address" });
    return { status: "skipped", skipReason: "no_test_address", deliveredTo: null, redirectedTo: null, logId };
  }

  if (!config.enabled) {
    const logId = await writeLog({ ...base, status: "queued", skip_reason: "disabled" });
    return { status: "queued", skipReason: "disabled", deliveredTo: null, redirectedTo: route.redirectedTo, logId };
  }

  const provider = getEmailProvider();
  try {
    const outcome = await provider.send({
      to: route.deliverTo,
      from: config.from,
      cc: route.cc.length ? route.cc : undefined,
      subject: input.subject,
      html: input.html,
      text: input.text,
      replyTo: input.replyToken
        ? formatFrom(config.fromName, replyAddress(input.replyToken, domainOf(config.fromEmail)))
        : undefined,
      headers: input.inReplyTo ? { "In-Reply-To": input.inReplyTo, References: input.inReplyTo } : undefined,
    });
    const logId = await writeLog({
      ...base,
      status: "sent",
      provider: provider.name,
      provider_message_id: outcome.providerMessageId,
      sent_at: new Date().toISOString(),
    });
    return { status: "sent", deliveredTo: route.deliverTo, redirectedTo: route.redirectedTo, logId };
  } catch (e: any) {
    const error = String(e?.message ?? e);
    const logId = await writeLog({ ...base, status: "failed", provider: provider.name, error });
    return { status: "failed", deliveredTo: null, redirectedTo: route.redirectedTo, error, logId };
  }
}
