// Getting AOS events into Google Calendar (#131): a prefilled "Add" link for
// one event, and an .ics file for a whole month. Pure functions, tested in
// tests/calendar/export.test.ts.

import type { CalendarEvent } from "@/lib/store/types";
import { parseMinutes } from "@/lib/time-utils";

/** What an all-day event holds in its start time (a text column). */
export const ALL_DAY = "All day";

/** "Client — Event", or just the title for a meeting or payroll date. */
export function eventTitle(e: Pick<CalendarEvent, "client" | "eventName">): string {
  return [e.client, e.eventName].filter(Boolean).join(" — ") || "Event";
}

/** YYYYMMDD, or YYYYMMDDTHHMMSS, `mins` past midnight of `date` (may be past 24h). */
function stamp(date: string, mins: number, withTime: boolean): string {
  const iso = new Date(Date.parse(`${date}T00:00:00Z`) + mins * 60_000).toISOString();
  const day = iso.slice(0, 10).replaceAll("-", "");
  return withTime ? `${day}T${iso.slice(11, 19).replaceAll(":", "")}` : day;
}

/**
 * Start and end as Google and .ics files want them, with no time zone, so they
 * read as the local time on the job. A start that isn't a clock time ("TBD",
 * "All day") makes it an all-day event, whose end date is the day AFTER the
 * last one. A finish at or before the start on one date is the next morning.
 */
export function eventSpan(
  e: Pick<CalendarEvent, "startDate" | "endDate" | "startTime" | "endTime">,
): { allDay: boolean; start: string; end: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.startDate || "")) return null;
  const last = e.endDate && e.endDate > e.startDate ? e.endDate : e.startDate;
  const from = parseMinutes(e.startTime ?? "");
  if (from == null) return { allDay: true, start: stamp(e.startDate, 0, false), end: stamp(last, 1440, false) };
  const start = stamp(e.startDate, from, true);
  const to = parseMinutes(e.endTime ?? "");
  if (to == null) return { allDay: false, start, end: stamp(last, from + 60, true) };
  return { allDay: false, start, end: stamp(last, last === e.startDate && to <= from ? to + 1440 : to, true) };
}

const details = (e: CalendarEvent) => [e.notes, e.venue, e.cityState].filter(Boolean).join("\n");
const location = (e: CalendarEvent) => [e.venue, e.venueAddress, e.cityState].filter(Boolean).join(", ");

export function googleCalendarLink(e: CalendarEvent): string {
  const span = eventSpan(e);
  const q = new URLSearchParams({ action: "TEMPLATE", text: eventTitle(e), details: details(e), location: location(e) });
  if (span) q.set("dates", `${span.start}/${span.end}`);
  return `https://calendar.google.com/calendar/render?${q}`;
}

const icsText = (v: string) =>
  v.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\;");

/** Lines over 75 bytes have to be folded onto a continuation line. Splits by
 *  character, so it never cuts one in half. */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "", size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > 73) { out.push(cur); cur = ""; size = 0; }
    cur += ch; size += n;
  }
  return [...out, cur].join("\r\n ");
}

/** The events as one calendar file. Each keeps the same UID every time, so
 *  importing the same month again updates it rather than doubling it. */
export function eventsToIcs(events: CalendarEvent[], now: Date = new Date()): string {
  const made = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const body = events.flatMap((e) => {
    const span = eventSpan(e);
    if (!span) return [];
    const kind = span.allDay ? ";VALUE=DATE" : "";
    return [
      "BEGIN:VEVENT",
      `UID:${e.id}@amplified-operations-suite`,
      `DTSTAMP:${made}`,
      `DTSTART${kind}:${span.start}`,
      `DTEND${kind}:${span.end}`,
      `SUMMARY:${icsText(eventTitle(e))}`,
      `DESCRIPTION:${icsText(details(e))}`,
      `LOCATION:${icsText(location(e))}`,
      "END:VEVENT",
    ];
  });
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Amplified Event Solutions//Operations Suite//EN",
    "CALSCALE:GREGORIAN", "METHOD:PUBLISH", ...body, "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}
