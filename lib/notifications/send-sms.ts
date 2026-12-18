/**
 * lib/notifications/send-sms.ts
 *
 * Sends one already-filled text through Dialpad and logs it, the way
 * send-email.ts does for email. Server only.
 *
 * - Test system (not production): goes to DIALPAD_TEST_NUMBER instead
 *   (lib/dialpad/sms.ts routeSms); no test number → logged, not sent.
 * - A number that replied STOP is never texted (Dialpad's opt-out list).
 * - Texts are off unless NOTIFICATIONS_ENABLED=true and Dialpad is set up.
 */

import "server-only";
import { getConfig } from "./config";
import { writeLog, type LogRow } from "./log";
import { leftoverBrackets } from "@/lib/messages/fill";
import { optedOutNumbers, sendDialpadSms } from "@/lib/dialpad/api";
import { formatPhone, phoneKey } from "@/lib/dialpad/events";
import { plainSmsText, routeSms } from "@/lib/dialpad/sms";
import type { SendEmailResult } from "./send-email";

export interface SendSmsInput {
  to: string;
  text: string;
  eventType: string;
  templateId?: string | null;
  employeeKey?: string | null;
  jobRequestId?: string | null;
  sentBy?: string | null;
  threadId?: string | null;
  /** What the text is about, for matching the reply (e.g. job_invite / inv-…, job_day / jrd-…). */
  entityType?: string | null;
  entityId?: string | null;
  /** Crew message kind (invite, booked, ...) and the bulk send it's part of. */
  category?: string | null;
  batchId?: string | null;
  /** Test system only: one of many in a send; only the first is delivered. */
  testBulkSkip?: boolean;
}

export async function sendSms(raw: SendSmsInput): Promise<SendEmailResult> {
  const input = { ...raw, text: plainSmsText(raw.text) };
  const config = getConfig();
  const route = routeSms({ to: input.to, isProduction: config.isProduction, testNumber: process.env.DIALPAD_TEST_NUMBER });
  const base: LogRow = {
    event_type: input.eventType,
    channel: "sms",
    entity_type: input.entityType ?? null,
    entity_id: input.entityId ?? null,
    to_address: formatPhone(input.to),
    cc: null,
    subject: null,
    body_snippet: input.text.slice(0, 280),
    attachment_path: null,
    status: "queued",
    skip_reason: null,
    provider: "dialpad",
    provider_message_id: null,
    error: null,
    idempotency_key: null,
    sent_at: null,
    direction: "outbound",
    template_id: input.templateId ?? null,
    employee_key: input.employeeKey ?? null,
    job_request_id: input.jobRequestId ?? null,
    sent_by: input.sentBy ?? null,
    from_address: null,
    body: input.text,
    redirected_to: route.redirectedTo ? formatPhone(route.redirectedTo) : null,
    thread_id: input.threadId ?? null,
    category: input.category ?? null,
    batch_id: input.batchId ?? null,
  };
  const result = (status: SendEmailResult["status"], logId: string | null, extra: Partial<SendEmailResult> = {}): SendEmailResult => ({
    status,
    deliveredTo: null,
    redirectedTo: base.redirected_to ?? null,
    logId,
    ...extra,
  });

  if (!phoneKey(input.to)) {
    const logId = await writeLog({ ...base, status: "skipped", skip_reason: "no_address" });
    return result("skipped", logId, { skipReason: "no_address", error: "Not a phone number." });
  }
  const left = leftoverBrackets(input.text);
  if (left.length) {
    const logId = await writeLog({ ...base, status: "failed", error: `unfilled: ${left.join(" ")}` });
    return result("failed", logId, { skipReason: "unfilled", error: `Not sent: ${left.join(" ")} isn't filled in.` });
  }
  if (!config.isProduction && input.testBulkSkip) {
    const logId = await writeLog({ ...base, status: "skipped", skip_reason: "test_bulk" });
    return result("skipped", logId, { skipReason: "test_bulk" });
  }
  if (!route.deliverTo) {
    const logId = await writeLog({ ...base, status: "skipped", skip_reason: "no_test_address" });
    return result("skipped", logId, { skipReason: "no_test_address" });
  }
  // STOP is checked against the person's own number, even on the test system.
  try {
    const out = await optedOutNumbers();
    if (out.has(phoneKey(input.to)!)) {
      const logId = await writeLog({ ...base, status: "skipped", skip_reason: "opted_out" });
      return result("skipped", logId, { skipReason: "opted_out", error: "They replied STOP to our texts." });
    }
  } catch (e: any) {
    // Can't read the list: don't risk texting someone who opted out.
    const logId = await writeLog({ ...base, status: "failed", error: `opt-out check failed: ${e?.message ?? e}` });
    return result("failed", logId, { error: "Couldn't check the STOP list; not sent." });
  }
  if (!config.enabled || !process.env.DIALPAD_API_KEY) {
    const logId = await writeLog({ ...base, status: "queued", skip_reason: "disabled" });
    return result("queued", logId, { skipReason: "disabled" });
  }
  try {
    const id = await sendDialpadSms(route.deliverTo, input.text);
    const logId = await writeLog({ ...base, status: "sent", provider_message_id: id || null, sent_at: new Date().toISOString() });
    return result("sent", logId, { deliveredTo: route.deliverTo });
  } catch (e: any) {
    const error = String(e?.message ?? e);
    const logId = await writeLog({ ...base, status: "failed", error });
    return result("failed", logId, { error });
  }
}
