import { describe, expect, it } from "vitest";
import { ALL_DAY, eventSpan, eventsToIcs, eventTitle, googleCalendarLink } from "@/lib/calendar/export";
import type { CalendarEvent } from "@/lib/store/types";

const ev = (o: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "e1", source: "job_request", client: "Acme", eventName: "Big Show", venue: "Arena", cityState: "Columbus, OH",
  startDate: "2026-12-10", endDate: "2026-12-10", startTime: "08:30", endTime: "17:15", notes: "", status: "booked", ...o,
});
const span = (o: Partial<CalendarEvent>) => { const s = eventSpan(ev(o))!; return [s.start, s.end]; };

describe("eventSpan", () => {
  it("keeps the minutes", () => {
    expect(span({})).toEqual(["20261210T083000", "20261210T171500"]);
  });
  it("ends the next morning when the finish is before the start, across a month end too", () => {
    expect(span({ startTime: "23:00", endTime: "02:00" })).toEqual(["20261210T230000", "20261211T020000"]);
    expect(span({ startDate: "2026-12-31", endDate: "2026-12-31", startTime: "23:00", endTime: "00:00" })[1]).toBe("20270101T000000");
  });
  it("an 11 PM start with no finish ends at midnight, never at 24:00", () => {
    expect(span({ startTime: "23:00", endTime: "" })[1]).toBe("20261211T000000");
  });
  it("uses the end date of a multi-day event as given", () => {
    expect(span({ endDate: "2026-12-12", endTime: "06:00" })[1]).toBe("20261212T060000");
  });
  it("is all day when the start isn't a clock time, ending the day after", () => {
    expect(eventSpan(ev({ startTime: ALL_DAY }))).toEqual({ allDay: true, start: "20261210", end: "20261211" });
    expect(eventSpan(ev({ startTime: "TBD", endDate: "2026-12-12" }))?.end).toBe("20261213");
  });
  it("has nothing to say without a date", () => {
    expect(eventSpan(ev({ startDate: "" }))).toBeNull();
  });
});

describe("sharing", () => {
  it("titles a non-job event without a client", () => {
    expect(eventTitle(ev())).toBe("Acme — Big Show");
    expect(eventTitle(ev({ client: "", eventName: "Payroll due" }))).toBe("Payroll due");
  });
  it("builds a Google link that survives & and #", () => {
    const q = new URL(googleCalendarLink(ev({ eventName: "R&B #1" }))).searchParams;
    expect(q.get("text")).toBe("Acme — R&B #1");
    expect(q.get("dates")).toBe("20261210T083000/20261210T171500");
  });
  it("writes a calendar file with stable ids, escaped text and folded lines", () => {
    const ics = eventsToIcs([ev({ notes: `Gate 4, ask for Sam; ${"x".repeat(120)}` }), ev({ id: "e2", startTime: ALL_DAY }), ev({ id: "e3", startDate: "" })], new Date("2026-12-04T10:00:00Z"));
    expect(ics).toContain("UID:e1@amplified-operations-suite");
    expect(ics).toContain("DTSTAMP:20261204T100000Z");
    expect(ics).toContain("Gate 4\\, ask for Sam\;");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261210");
    expect(ics).not.toContain("e3@");
    for (const line of ics.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
