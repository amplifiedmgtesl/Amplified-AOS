// #15 (dev test 12/13): a job shows on the calendar on EACH of its days, with
// that day's times, instead of once on its start date. "Add to Google" can
// then add one day or every day as separate events (a single start→end event
// for a July–December job blocked five months). Pure — tested in
// tests/calendar/job-days.test.ts.

import type { CalendarEvent } from "@/lib/store/types";

export type JobDay = {
  jobRequestId: string; eventDate: string;
  startTime?: string | null; endTime?: string | null; startTime2?: string | null; endTime2?: string | null;
};

/** A calendar entry; a job's day carries the job entry's id in jobEventId. */
export type ShownEvent = CalendarEvent & { jobEventId?: string };

/** The job a calendar entry belongs to (a quote stands in for its job). */
export const jobIdOf = (e: CalendarEvent): string | undefined =>
  e.source === "job_request" ? e.id : e.source === "quote_builder" ? e.lead : undefined;

/** One entry per job day: its date, from the day's first start to its last
 *  end (the job's own times when the day has none). Jobs with no days on
 *  record keep their single entry. */
export function expandJobDays(events: CalendarEvent[], days: JobDay[]): ShownEvent[] {
  const byJob = new Map<string, JobDay[]>();
  for (const d of days) byJob.set(d.jobRequestId, [...(byJob.get(d.jobRequestId) ?? []), d]);
  return events.flatMap((e): ShownEvent[] => {
    const jobId = jobIdOf(e);
    const list = jobId ? byJob.get(jobId) : undefined;
    if (!list || list.length === 0) return [e];
    return [...list].sort((a, b) => a.eventDate.localeCompare(b.eventDate)).map((d) => ({
      ...e,
      id: `${e.id}-${d.eventDate}`,
      jobEventId: e.id,
      startDate: d.eventDate,
      endDate: d.eventDate,
      startTime: d.startTime || e.startTime,
      endTime: d.endTime2 || d.endTime || e.endTime,
    }));
  });
}
