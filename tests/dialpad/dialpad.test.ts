import { describe, expect, it } from "vitest";
import { signDialpadEvent, verifyDialpadEvent } from "@/lib/dialpad/webhook";
import { eventKind, formatPhone, phoneKey, readSms, readVoicemail, smsDelivery } from "@/lib/dialpad/events";

const SECRET = "test-secret";

describe("verifyDialpadEvent", () => {
  it("accepts an event signed with our secret", () => {
    const r = verifyDialpadEvent(SECRET, signDialpadEvent(SECRET, { id: 1, text: "hi" }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.payload.text).toBe("hi");
  });

  it("refuses a wrong secret, a tampered body, and no secret", () => {
    const token = signDialpadEvent(SECRET, { id: 1 });
    expect(verifyDialpadEvent("other", token).ok).toBe(false);
    const [h, , s] = token.split(".");
    const forged = `${h}.${Buffer.from(JSON.stringify({ id: 2 })).toString("base64url")}.${s}`;
    expect(verifyDialpadEvent(SECRET, forged).ok).toBe(false);
    expect(verifyDialpadEvent(undefined, token)).toEqual({ ok: false, reason: "no webhook secret configured" });
  });

  it("refuses plain JSON, 'none' signing, and expired events", () => {
    expect(verifyDialpadEvent(SECRET, '{"id":1}').ok).toBe(false);
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from("{}").toString("base64url")}.`;
    expect(verifyDialpadEvent(SECRET, none).ok).toBe(false);
    const old = signDialpadEvent(SECRET, { id: 1, exp: 100 });
    expect(verifyDialpadEvent(SECRET, old, 200)).toEqual({ ok: false, reason: "event expired" });
  });
});

describe("phones", () => {
  it("compares on the last 10 digits", () => {
    expect(phoneKey("+1 (614) 555-0100")).toBe("6145550100");
    expect(phoneKey("614.555.0100")).toBe("6145550100");
    expect(phoneKey("555-0100")).toBeNull();
    expect(formatPhone("+16145550100")).toBe("(614) 555-0100");
  });
});

describe("reading events", () => {
  const inbound = {
    id: 4755860820500480,
    direction: "inbound",
    from_number: "+16145550100",
    to_number: ["+17402675936"],
    text: "Yes",
    message_status: "pending",
    contact: { phone: "+16145550100", name: "Pat Crew" },
    event_timestamp: 1797523600000,
  };

  it("tells texts from calls", () => {
    expect(eventKind(inbound)).toBe("sms");
    expect(eventKind({ call_id: 1, state: "voicemail" })).toBe("call");
    expect(eventKind({ hello: 1 })).toBe("unknown");
  });

  it("reads an incoming text (ids kept as strings)", () => {
    const s = readSms(inbound);
    expect(s.id).toBe("4755860820500480");
    expect(s.direction).toBe("inbound");
    expect(s.contactPhone).toBe("+16145550100");
    expect(s.text).toBe("Yes");
    expect(s.to).toEqual(["+17402675936"]);
  });

  it("uses the recipient as the contact for an outgoing text", () => {
    const s = readSms({ ...inbound, direction: "outbound", from_number: "+17402675936", to_number: ["+16145550100"], contact: undefined });
    expect(s.contactPhone).toBe("+16145550100");
  });

  it("maps delivery results to plain words", () => {
    expect(smsDelivery("delivered", "accepted")).toEqual({ delivery: "delivered", note: null });
    expect(smsDelivery("failed", "not_supported")).toEqual({ delivery: "failed", note: "Number can't receive texts" });
    expect(smsDelivery("undelivered", "weird_code")).toEqual({ delivery: "failed", note: "weird code" });
    expect(smsDelivery("pending", null)).toBeNull();
  });

  it("finds voicemails among call events", () => {
    expect(readVoicemail({ call_id: 9, state: "hangup" })).toBeNull();
    const vm = readVoicemail({
      call_id: 9,
      state: "voicemail",
      external_number: "+16145550100",
      internal_number: "+17402682612",
      voicemail_link: "https://dialpad.com/r/abc",
      voicemail_transcription: "Running late",
    })!;
    expect(vm.callId).toBe("9");
    expect(vm.from).toBe("+16145550100");
    expect(vm.recordingUrl).toBe("https://dialpad.com/r/abc");
    expect(vm.transcript).toBe("Running late");
  });
});

import { routeSms, smsSegments, toE164 } from "@/lib/dialpad/sms";

describe("texts AOS sends", () => {
  it("normalizes US numbers", () => {
    expect(toE164("(614) 555-0100")).toBe("+16145550100");
    expect(toE164("+1 614 555 0100")).toBe("+16145550100");
    expect(toE164("555-0100")).toBeNull();
  });

  it("only production texts the real number; test systems use the test number", () => {
    expect(routeSms({ to: "6145550100", isProduction: true })).toEqual({ deliverTo: "+16145550100", redirectedTo: null });
    expect(routeSms({ to: "6145550100", isProduction: false, testNumber: "740-267-5936" })).toEqual({ deliverTo: "+17402675936", redirectedTo: "+17402675936" });
    expect(routeSms({ to: "6145550100", isProduction: false })).toEqual({ deliverTo: null, redirectedTo: null });
  });

  it("counts billed pieces", () => {
    expect(smsSegments("a".repeat(160)).segments).toBe(1);
    expect(smsSegments("a".repeat(161)).segments).toBe(2);
    expect(smsSegments("Hi 👍").unicode).toBe(true);
    expect(smsSegments("a".repeat(71) + "’").segments).toBe(2);
    expect(smsSegments("").segments).toBe(0);
  });
});

import { plainSmsText as _plain, smsSegments as _segs } from "@/lib/dialpad/sms";
describe("plainSmsText", () => {
  it("swaps look-alikes so the text stays in the cheaper format", () => {
    const t = _plain("You\u2019re booked 12/18\u201312/19 \u201cok\u201d\u2026");
    expect(t).toBe("You're booked 12/18-12/19 \"ok\"...");
    expect(_segs(t).unicode).toBe(false);
  });
});
