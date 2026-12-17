import { describe, expect, it } from "vitest";
import {
  classifyReply, clockLabel, dayTextDue, replyAnswer, clockMinutes, dayTextSendAt, dayWord, isLeadPosition, jobTimeZone, localToUtc, randomCode,
} from "@/lib/crew-texts/logic";

describe("reply sorting", () => {
  it("plain yes and no are decided", () => {
    for (const t of ["yes", "YES!", "Yeah", "y", "ok", "👍", "Yes sir", "I'll be there"]) expect(classifyReply(t)).toBe("yes");
    for (const t of ["no", "No.", "nope", "can't", "👎", "no sorry"]) expect(classifyReply(t)).toBe("no");
  });
  it("anything longer is for a person to read", () => {
    for (const t of ["yes but only thursday", "Yes all days except Sat", "what's the rate?", "", "maybe"]) expect(classifyReply(t)).toBe("read");
  });
});

describe("evening-before send time", () => {
  const tz = "America/Chicago";
  it("12 hours before a morning arrival: the evening before", () => {
    const { sendAt, arriveAt } = dayTextSendAt("2026-11-19", 7 * 60 + 30, tz);
    expect(arriveAt.toISOString()).toBe("2026-11-19T13:30:00.000Z");
    expect(sendAt.toISOString()).toBe("2026-11-19T01:30:00.000Z"); // 7:30 PM 11/18 Central
    expect(dayWord("2026-11-19", sendAt, tz)).toBe("Tomorrow");
  });
  it("an early arrival moves the text back to 9 PM, not the middle of the night", () => {
    // 5 AM arrival → 5 PM the day before: inside the window, unchanged.
    expect(dayTextSendAt("2026-11-19", 5 * 60, tz).sendAt.toISOString()).toBe("2026-11-18T23:00:00.000Z");
    // 10 AM arrival → 10 PM the day before → 9 PM.
    expect(dayTextSendAt("2026-11-19", 10 * 60, tz).sendAt.toISOString()).toBe("2026-11-19T03:00:00.000Z");
  });
  it("an evening arrival moves the text up to 8 AM the same day", () => {
    const { sendAt } = dayTextSendAt("2026-11-19", 19 * 60, tz); // 7 AM → 8 AM
    expect(sendAt.toISOString()).toBe("2026-11-19T14:00:00.000Z");
    expect(dayWord("2026-11-19", sendAt, tz)).toBe("Today");
  });
  it("handles daylight saving", () => {
    expect(localToUtc("2026-07-01", 8 * 60, "America/New_York").toISOString()).toBe("2026-07-01T12:00:00.000Z");
    expect(localToUtc("2026-12-01", 8 * 60, "America/New_York").toISOString()).toBe("2026-12-01T13:00:00.000Z");
  });
});

describe("small helpers", () => {
  it("times", () => {
    expect(clockMinutes("07:30:00")).toBe(450);
    expect(clockMinutes("")).toBeNull();
    expect(clockLabel(450)).toBe("7:30 AM");
    expect(clockLabel(0)).toBe("12:00 AM");
    expect(clockLabel(13 * 60 + 5)).toBe("1:05 PM");
  });
  it("time zone from the job or its state", () => {
    expect(jobTimeZone("America/Denver", "TX")).toBe("America/Denver");
    expect(jobTimeZone(null, "tx")).toBe("America/Chicago");
    expect(jobTimeZone("", "OH")).toBe("America/New_York");
  });
  it("lead positions", () => {
    expect(isLeadPosition("Lead")).toBe(true);
    expect(isLeadPosition("Stagehand Lead")).toBe(true);
    expect(isLeadPosition("Head Rigger")).toBe(true);
    expect(isLeadPosition("Stagehand")).toBe(false);
  });
  it("codes avoid look-alike characters", () => {
    const c = randomCode(200);
    expect(c).toHaveLength(200);
    expect(/[01OIL]/.test(c)).toBe(false);
  });
});

import { fillTemplate, tidyGaps } from "@/lib/messages/fill";

describe("texts keep their one line", () => {
  it("an empty fill-in leaves the line, tidied", () => {
    const r = fillTemplate({ subject: "", body: "AES: Tomorrow [job], [venue], [venue address]. Lead: [lead] [lead phone]." }, { job: "WWE", venue: "Daikin Park", "venue address": "", lead: "Sean", "lead phone": "" }, [], { keepLines: true });
    expect(r.text).toBe("AES: Tomorrow WWE, Daikin Park. Lead: Sean.");
  });
  it("email still drops a line with an empty fill-in", () => {
    const r = fillTemplate({ subject: "", body: "Hi\nAt [venue].\nBye" }, { venue: "" });
    expect(r.text).toBe("Hi\nBye");
  });
  it("tidyGaps", () => {
    expect(tidyGaps("a, , b  c ,d")).toBe("a, b c,d");
  });
});

describe("evening-before: when the timer sends", () => {
  const tz = "America/Chicago";
  it("sends inside the window, after the send time", () => {
    expect(dayTextDue("2026-11-19", 7 * 60 + 30, tz, new Date("2026-11-19T01:45:00Z"))).toBe(true); // 7:45 PM
    expect(dayTextDue("2026-11-19", 7 * 60 + 30, tz, new Date("2026-11-19T01:00:00Z"))).toBe(false); // too soon
  });
  it("booked late at night: holds the text instead of sending at 11 PM", () => {
    expect(dayTextDue("2026-11-19", 6 * 60, tz, new Date("2026-11-19T05:00:00Z"))).toBe(false); // 11 PM
    expect(dayTextDue("2026-11-19", 9 * 60, tz, new Date("2026-11-19T14:15:00Z"))).toBe(true); // 8:15 AM, arrival 9 AM
  });
});

describe("replyAnswer: the answer a reply leads with", () => {
  it("records the leading yes or no and flags extra words", () => {
    expect(replyAnswer("Yes")).toEqual({ answer: "yes", more: false });
    expect(replyAnswer("Yes Friday")).toEqual({ answer: "yes", more: true });
    expect(replyAnswer("yes, fri and sat")).toEqual({ answer: "yes", more: true });
    expect(replyAnswer("No sorry working elsewhere")).toEqual({ answer: "no", more: true });
    expect(replyAnswer("No problem")).toEqual({ answer: "yes", more: true });
    expect(replyAnswer("What time?")).toEqual({ answer: "read", more: true });
    expect(replyAnswer("Nobody told me")).toEqual({ answer: "read", more: true });
  });
});
