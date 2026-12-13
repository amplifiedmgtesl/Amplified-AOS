import { describe, it, expect } from "vitest";
import { expandJobDays } from "@/lib/calendar/job-days";
import { eventSpan } from "@/lib/calendar/export";

const job = { id: "jobreq-1", source: "job_request", client: "C", eventName: "BigShow", venue: "Nationwide", cityState: "",
  startDate: "2026-07-03", endDate: "2026-12-13", startTime: "21:30", endTime: "18:00", notes: "", status: "lead", lead: "jobreq-1" } as any;

describe("expandJobDays (#15)", () => {
  const days = [
    { jobRequestId: "jobreq-1", eventDate: "2026-12-13", startTime: "08:00", endTime: "18:00" },
    { jobRequestId: "jobreq-1", eventDate: "2026-07-03", startTime: "21:30", endTime: "02:00", startTime2: "04:00", endTime2: "09:00" },
  ];
  it("puts the job on each of its days with that day's times", () => {
    const out = expandJobDays([job], days);
    expect(out.map((e) => [e.startDate, e.endDate, e.startTime, e.endTime])).toEqual([
      ["2026-07-03", "2026-07-03", "21:30", "09:00"],
      ["2026-12-13", "2026-12-13", "08:00", "18:00"],
    ]);
    expect(out.every((e) => e.jobEventId === "jobreq-1")).toBe(true);
    expect(new Set(out.map((e) => e.id)).size).toBe(2);
  });
  it("an overnight day ends the next morning, not months later", () => {
    const [first] = expandJobDays([job], days);
    expect(eventSpan(first)).toEqual({ allDay: false, start: "20260703T213000", end: "20260704T090000" });
  });
  it("leaves jobs with no days and other events alone", () => {
    const meeting = { ...job, id: "manual-1", source: "manual_calendar" };
    expect(expandJobDays([job, meeting], [])).toEqual([job, meeting]);
  });
  it("a quote stands in for its job", () => {
    const q = { ...job, id: "q-1", source: "quote_builder", lead: "jobreq-1" };
    expect(expandJobDays([q], days)).toHaveLength(2);
  });
});
