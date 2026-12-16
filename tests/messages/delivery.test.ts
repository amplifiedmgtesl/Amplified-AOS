import { describe, expect, it } from "vitest";
import { deliveryOutcome, isDeliveryEvent, problemLabel } from "@/lib/messages/delivery";

const ev = (type: string, extra: Record<string, unknown> = {}) => ({
  type,
  created_at: "2026-12-16T15:00:00Z",
  data: { email_id: "e1", to: ["Crew@Example.com"], ...extra },
});

describe("deliveryOutcome", () => {
  it("ignores received mail and unknown events", () => {
    expect(isDeliveryEvent("email.received")).toBe(false);
    expect(deliveryOutcome(ev("email.received"))).toBeNull();
    expect(deliveryOutcome(ev("email.opened"))).toBeNull();
  });

  it("delivered clears any earlier problem with the address", () => {
    const o = deliveryOutcome(ev("email.delivered"))!;
    expect(o.delivery).toBe("delivered");
    expect(o.clearsAddress).toBe(true);
    expect(o.notArrived).toBe(false);
    expect(o.address).toBe("crew@example.com");
  });

  it("a permanent bounce flags the address with a plain reason", () => {
    const o = deliveryOutcome(
      ev("email.bounced", { bounce: { type: "Permanent", subType: "General", message: "smtp; 550 5.1.1 user unknown" } }),
    )!;
    expect(o.delivery).toBe("bounced");
    expect(o.note).toBe("Mailbox doesn't exist");
    expect(o.addressProblem).toBe("bounced");
    expect(o.notArrived).toBe(true);
  });

  it("a bounce because of earlier bounces is 'blocked'", () => {
    const o = deliveryOutcome(ev("email.bounced", { bounce: { type: "Permanent", subType: "Suppressed", message: "on the suppression list" } }))!;
    expect(o.addressProblem).toBe("suppressed");
    expect(o.note).toMatch(/^Blocked/);
  });

  it("a temporary bounce says it didn't arrive but doesn't flag the address", () => {
    const o = deliveryOutcome(ev("email.bounced", { bounce: { type: "Temporary", subType: "MailboxFull", message: "" } }))!;
    expect(o.note).toBe("Their mailbox is full");
    expect(o.addressProblem).toBeNull();
    expect(o.notArrived).toBe(true);
  });

  it("spam report, suppression and failure", () => {
    expect(deliveryOutcome(ev("email.complained"))!.addressProblem).toBe("complained");
    const s = deliveryOutcome(ev("email.suppressed", { suppressed: { message: "on list", type: "OnAccountSuppressionList" } }))!;
    expect(s.addressProblem).toBe("suppressed");
    expect(s.detail).toBe("on list");
    const f = deliveryOutcome(ev("email.failed", { failed: { reason: "reached_daily_quota" } }))!;
    expect(f.note).toMatch(/daily sending limit/);
    expect(f.addressProblem).toBeNull();
  });

  it("delayed is only a note", () => {
    const o = deliveryOutcome(ev("email.delivery_delayed"))!;
    expect(o.delivery).toBe("delayed");
    expect(o.notArrived).toBe(false);
    expect(o.addressProblem).toBeNull();
  });
});

describe("problemLabel", () => {
  it("reads as kind, date and reason", () => {
    expect(problemLabel({ kind: "bounced", reason: "Mailbox doesn't exist", last_at: "2026-12-16T15:00:00" })).toBe(
      "Bounced 12/16: Mailbox doesn't exist",
    );
    expect(problemLabel({ kind: "complained", reason: "Marked our email as spam", last_at: "2026-12-16T15:00:00" })).toMatch(/^Spam report/);
  });
});
