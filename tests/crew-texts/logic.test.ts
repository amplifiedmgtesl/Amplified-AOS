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
  it("an evening arrival moves the text earlier, to 9 PM the night before (never under 12 hours)", () => {
    const { sendAt } = dayTextSendAt("2026-11-19", 19 * 60, tz); // 7 AM → 9 PM 11/18
    expect(sendAt.toISOString()).toBe("2026-11-19T03:00:00.000Z");
    expect(dayWord("2026-11-19", sendAt, tz)).toBe("Tomorrow");
  });
  it("a late-night arrival (12 hours before = after midnight) also goes 9 PM the evening before", () => {
    // 1 PM arrival → 1 AM → 9 PM 11/18.
    expect(dayTextSendAt("2026-11-19", 13 * 60, tz).sendAt.toISOString()).toBe("2026-11-19T03:00:00.000Z");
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

import { jobPageMissing, missingSentence, categoryFor, dayReplyCounts, replyCountLabel, dayEventTimes, icsCalendar, googleCalendarUrl, nameKey, looksLikeEmail } from "@/lib/crew-texts/logic";

describe("jobPageMissing", () => {
  const job = { venue: "Nationwide Arena", venue_address: "200 W Nationwide Blvd", city: "Columbus" };
  it("is ready with venue, address and a time each day", () => {
    expect(jobPageMissing(job, [{ event_date: "2026-12-18", call_time: "07:00" }, { event_date: "2026-12-19", start_time: "08:00" }])).toEqual([]);
  });
  it("lists what's missing", () => {
    const m = jobPageMissing({ venue: "", venue_address: "", city: "Columbus" }, [{ event_date: "2026-12-18" }, { event_date: "2026-12-19", call_time: "07:00" }]);
    expect(m).toEqual(["the venue name", "the venue address (street and city)", "a call time on 1 day"]);
    expect(missingSentence(m)).toBe("Job page not ready: add the venue name, the venue address (street and city) and a call time on 1 day.");
  });
  it("needs work days", () => {
    expect(jobPageMissing(job, [])).toEqual(["the work days"]);
  });
});

describe("categoryFor", () => {
  it("maps crew texts and pay emails", () => {
    expect(categoryFor("invite")).toBe("invite");
    expect(categoryFor("day_before")).toBe("day_before");
    expect(categoryFor("hours_received")).toBe("pay");
    expect(categoryFor("paid")).toBe("pay");
    expect(categoryFor("manual")).toBeNull();
    expect(categoryFor(null)).toBeNull();
  });
});

describe("dayReplyCounts", () => {
  it("counts each person once", () => {
    const c = dayReplyCounts([
      { employeeKey: "a", dayTextAt: "x", coming: "no" },
      { employeeKey: "a", dayTextAt: "x", coming: null },
      { employeeKey: "b", dayTextAt: "x", coming: null },
      { employeeKey: "c", dayTextAt: "x", coming: "yes" },
      { employeeKey: "d", dayTextAt: null, coming: null },
    ]);
    expect(c).toEqual({ notComing: 1, noReply: 1 });
    expect(replyCountLabel(c)).toBe("1 not coming · 1 no reply");
    expect(replyCountLabel({ notComing: 0, noReply: 0 })).toBe("");
  });
});

describe("calendar", () => {
  it("runs overnight when the end is before the start", () => {
    const { start, end } = dayEventTimes({ eventDate: "2026-12-18", startMinutes: 20 * 60, endMinutes: 2 * 60, tz: "America/New_York" });
    expect(start.toISOString()).toBe("2026-12-19T01:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-19T07:00:00.000Z");
  });
  it("uses the day's hours when there's no end", () => {
    const { start, end } = dayEventTimes({ eventDate: "2026-07-01", startMinutes: 8 * 60, endMinutes: null, hours: 5, tz: "America/Chicago" });
    expect(start.toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(end.toISOString()).toBe("2026-07-01T18:00:00.000Z");
  });
  it("writes an .ics file and a Google link", () => {
    const ev = { uid: "u1@aos", title: "Job, Arena", start: new Date("2026-12-18T12:30:00Z"), end: new Date("2026-12-18T21:00:00Z"), location: "200 W Nationwide Blvd, Columbus", description: "Line 1\nLine 2" };
    const ics = icsCalendar([ev], new Date("2026-12-17T00:00:00Z"));
    expect(ics).toContain("DTSTART:20261218T123000Z");
    expect(ics).toContain("SUMMARY:Job\\, Arena");
    expect(ics).toContain("DESCRIPTION:Line 1\\nLine 2");
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(googleCalendarUrl(ev)).toContain("dates=20261218T123000Z%2F20261218T210000Z");
  });
});

describe("new people", () => {
  it("normalizes names and checks emails", () => {
    expect(nameKey("  Jack  O'Stone ")).toBe("jack o stone");
    expect(looksLikeEmail("a@b.co")).toBe(true);
    expect(looksLikeEmail("a@b")).toBe(false);
  });
});
