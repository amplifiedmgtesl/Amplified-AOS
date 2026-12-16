/**
 * lib/messages/delivery.ts
 *
 * What happened to an email after AOS sent it, in plain English. Resend
 * reports each outcome to the webhook (email.delivered, email.bounced,
 * email.complained, email.suppressed, email.failed, email.delivery_delayed);
 * this turns one event into what AOS records and shows. Pure: no database.
 */

export type Delivery = "delivered" | "delayed" | "bounced" | "complained" | "suppressed" | "failed";
export type AddressProblemKind = "bounced" | "complained" | "suppressed";

export interface DeliveryOutcome {
  /** notification_log.delivery */
  delivery: Delivery;
  /** Short reason shown in AOS, e.g. "Mailbox doesn't exist". Null when delivered. */
  note: string | null;
  /** The provider's own wording, kept for whoever needs the detail. */
  detail: string | null;
  /** The address itself can't be reached: warn before anyone emails it again. */
  addressProblem: AddressProblemKind | null;
  /** The email didn't arrive: someone should know (the conversation goes back to Needs a person). */
  notArrived: boolean;
  /** Delivered: any earlier problem with this address is over. */
  clearsAddress: boolean;
  /** The address the provider actually sent to (lower-case). */
  address: string | null;
}

export const DELIVERY_EVENTS = [
  "email.delivered",
  "email.delivery_delayed",
  "email.bounced",
  "email.complained",
  "email.suppressed",
  "email.failed",
] as const;

export function isDeliveryEvent(type: unknown): boolean {
  return typeof type === "string" && (DELIVERY_EVENTS as readonly string[]).includes(type);
}

function bounceReason(type: string, subType: string, message: string): string {
  const s = subType.toLowerCase();
  const m = message.toLowerCase();
  if (s === "suppressed") return "Blocked: this address bounced before";
  if (s === "mailboxfull" || /mailbox (is )?full|quota/.test(m)) return "Their mailbox is full";
  if (s === "noemail" || /does not exist|doesn't exist|no such user|user unknown|unknown user|mailbox unavailable|invalid recipient|address rejected/.test(m)) {
    return "Mailbox doesn't exist";
  }
  if (s === "messagetoolarge") return "Email too large for their mailbox";
  if (s === "contentrejected" || s === "messagerejected") return "Their mail server refused it";
  if (type.toLowerCase() === "temporary" || type.toLowerCase() === "transient") return "Their mail server didn't accept it for now";
  return "Bounced: their mail server rejected it";
}

function failedReason(reason: string): string {
  const r = reason.toLowerCase();
  if (r.includes("daily_quota")) return "Not sent: the daily sending limit was reached";
  if (r.includes("monthly_quota") || r.includes("quota")) return "Not sent: the sending limit was reached";
  if (r.includes("invalid")) return "Not sent: the address isn't valid";
  return `Not sent (${reason.replace(/_/g, " ")})`;
}

/** One Resend webhook event → what AOS records. Null for anything that isn't a delivery outcome. */
export function deliveryOutcome(event: any): DeliveryOutcome | null {
  const type = event?.type;
  if (!isDeliveryEvent(type)) return null;
  const d = event?.data ?? {};
  const to = Array.isArray(d.to) ? d.to[0] : d.to;
  const address = typeof to === "string" && to.trim() ? to.trim().toLowerCase() : null;
  const base = { detail: null, addressProblem: null, notArrived: false, clearsAddress: false, address };

  switch (type) {
    case "email.delivered":
      return { ...base, delivery: "delivered", note: null, clearsAddress: true };
    case "email.delivery_delayed":
      return { ...base, delivery: "delayed", note: "Delayed: their mail server is slow; still trying" };
    case "email.complained":
      return {
        ...base,
        delivery: "complained",
        note: "Marked our email as spam",
        addressProblem: "complained",
        notArrived: true,
      };
    case "email.suppressed": {
      const msg = String(d.suppressed?.message ?? "");
      return {
        ...base,
        delivery: "suppressed",
        note: "Blocked: this address bounced or reported spam before",
        detail: msg || null,
        addressProblem: "suppressed",
        notArrived: true,
      };
    }
    case "email.bounced": {
      const b = d.bounce ?? {};
      const bType = String(b.type ?? "");
      const sub = String(b.subType ?? "");
      const msg = [b.message, ...(Array.isArray(b.diagnosticCode) ? b.diagnosticCode : [])].filter(Boolean).join(" ");
      const permanent = !/^(temporary|transient)$/i.test(bType);
      return {
        ...base,
        delivery: "bounced",
        note: bounceReason(bType, sub, msg),
        detail: msg || null,
        addressProblem: permanent ? (sub.toLowerCase() === "suppressed" ? "suppressed" : "bounced") : null,
        notArrived: true,
      };
    }
    case "email.failed": {
      const reason = String(d.failed?.reason ?? "unknown");
      return { ...base, delivery: "failed", note: failedReason(reason), detail: reason, notArrived: true };
    }
  }
  return null;
}

/** "Bounced 12/16: Mailbox doesn't exist" for a person or a To list. */
export function problemLabel(p: { kind: AddressProblemKind; reason: string | null; last_at: string }): string {
  const d = new Date(p.last_at);
  const when = Number.isNaN(d.getTime()) ? "" : ` ${d.getMonth() + 1}/${d.getDate()}`;
  const what = p.kind === "complained" ? "Spam report" : p.kind === "suppressed" ? "Blocked" : "Bounced";
  return `${what}${when}: ${p.reason ?? "email isn't reaching them"}`;
}
