/**
 * lib/dialpad/events.ts
 *
 * Reads the events Dialpad posts to /api/messages/dialpad. Pure; unit-tested.
 *
 * Two kinds come in (developers.dialpad.com/docs/sms-events, call-events):
 *  - Text events: one per message, in or out, and (with status on) one per
 *    delivery change. Fields: id, direction, from_number, to_number[], text
 *    (only with the "Message content export" key scope), message_status,
 *    message_delivery_result, mms, mms_url, contact {phone, name}, target.
 *  - Call events: one per call state change. A voicemail is a call event
 *    whose state mentions voicemail, or that carries a voicemail link.
 *
 * Phone numbers are compared on their last 10 digits (US numbers), so
 * "+1 (614) 555-0100", "614.555.0100" and "6145550100" all match.
 */

export type DialpadEventKind = "sms" | "call" | "unknown";

/** Last 10 digits of a phone number, or null when there aren't 10. */
export function phoneKey(value: unknown): string | null {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : null;
}

/** "(614) 555-0100" for a 10-digit key; anything else as given. */
export function formatPhone(value: unknown): string {
  const k = phoneKey(value);
  return k ? `(${k.slice(0, 3)}) ${k.slice(3, 6)}-${k.slice(6)}` : String(value ?? "");
}

export function eventKind(e: Record<string, any>): DialpadEventKind {
  if (e.call_id != null || typeof e.state === "string") return "call";
  if (e.message_status != null || e.text != null || e.text_content != null || e.mms != null) return "sms";
  if (e.id != null && e.direction != null && e.from_number != null) return "sms";
  return "unknown";
}

export interface SmsEvent {
  id: string;
  direction: "inbound" | "outbound";
  from: string | null;
  to: string[];
  /** The other party: the sender for inbound, the first recipient for outbound. */
  contactPhone: string | null;
  contactName: string | null;
  text: string;
  mms: boolean;
  mmsUrl: string | null;
  status: string | null;
  deliveryResult: string | null;
  internal: boolean;
  at: string;
}

export function readSms(e: Record<string, any>): SmsEvent {
  const direction = String(e.direction ?? "").toLowerCase() === "outbound" ? "outbound" : "inbound";
  const to: string[] = Array.isArray(e.to_number) ? e.to_number.map(String) : e.to_number ? [String(e.to_number)] : [];
  const from = e.from_number != null ? String(e.from_number) : null;
  const contactPhone = direction === "inbound" ? from ?? e.contact?.phone ?? null : e.contact?.phone ?? to[0] ?? null;
  const created =
    typeof e.event_timestamp === "number"
      ? new Date(e.event_timestamp).toISOString()
      : e.created_date
        ? new Date(e.created_date).toISOString()
        : new Date().toISOString();
  return {
    id: String(e.id ?? ""),
    direction,
    from,
    to,
    contactPhone: contactPhone ? String(contactPhone) : null,
    contactName: e.contact?.name ? String(e.contact.name) : null,
    text: String(e.text ?? e.text_content ?? ""),
    mms: Boolean(e.mms),
    mmsUrl: e.mms_url ? String(e.mms_url) : null,
    status: e.message_status != null ? String(e.message_status) : null,
    deliveryResult: e.message_delivery_result != null ? String(e.message_delivery_result) : null,
    internal: Boolean(e.is_internal),
    at: created,
  };
}

/** Dialpad's delivery wording → the words AOS already uses for email. */
export function smsDelivery(status: string | null, result: string | null): { delivery: string; note: string | null } | null {
  const s = (status ?? "").toLowerCase();
  const r = (result ?? "").toLowerCase();
  if (s === "delivered") return { delivery: "delivered", note: null };
  if (s === "failed" || s === "undelivered") {
    const notes: Record<string, string> = {
      invalid_destination: "Not a valid mobile number",
      invalid_source: "Our sending number was refused",
      no_route: "Carrier couldn't route it",
      not_supported: "Number can't receive texts",
      rejected: "Carrier rejected it",
      rejected_spam: "Carrier flagged it as spam",
      internal_error: "Dialpad error (can be retried)",
      time_out: "Timed out (can be retried)",
    };
    return { delivery: "failed", note: notes[r] ?? (r ? r.replace(/_/g, " ") : "Not delivered") };
  }
  return null;
}

export interface VoicemailEvent {
  callId: string;
  from: string | null;
  contactName: string | null;
  to: string | null;
  recordingUrl: string | null;
  transcript: string;
  durationSeconds: number | null;
  at: string;
}

/** A voicemail, or null for any other call event. */
export function readVoicemail(e: Record<string, any>): VoicemailEvent | null {
  const state = String(e.state ?? "").toLowerCase();
  const link = e.voicemail_link ?? e.voicemail_url ?? e.voicemail_recording_url ?? null;
  if (!state.includes("voicemail") && !link) return null;
  const from = e.external_number ?? e.contact?.phone ?? null;
  const ms = typeof e.event_timestamp === "number" ? e.event_timestamp : null;
  const dur = typeof e.duration === "number" ? Math.round(e.duration / (e.duration > 10000 ? 1000 : 1)) : null;
  return {
    callId: String(e.call_id ?? ""),
    from: from ? String(from) : null,
    contactName: e.contact?.name ? String(e.contact.name) : null,
    to: e.internal_number ? String(e.internal_number) : null,
    recordingUrl: link ? String(link) : null,
    transcript: String(e.voicemail_transcription ?? e.transcription_text ?? e.transcript ?? ""),
    durationSeconds: dur,
    at: ms ? new Date(ms).toISOString() : new Date().toISOString(),
  };
}

/**
 * What's in an event, with no message text or phone digits, for the server
 * log while we learn Dialpad's exact shapes.
 */
export function describeEvent(e: Record<string, any>): Record<string, unknown> {
  const kind = eventKind(e);
  return {
    kind,
    keys: Object.keys(e).sort(),
    direction: e.direction ?? null,
    state: e.state ?? null,
    message_status: e.message_status ?? null,
    delivery_result: e.message_delivery_result ?? null,
    target_type: e.target?.type ?? null,
    has_text: Boolean(e.text ?? e.text_content),
    is_internal: e.is_internal ?? null,
  };
}
