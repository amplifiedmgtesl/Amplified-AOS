/**
 * lib/crew-texts/calendar.ts
 *
 * The calendar events for a job (John's review #5): one per work day, from
 * the day's call time (else start) to its end, or — for one person — from
 * their own arrival on each day they're booked.
 */

import "server-only";
import { clockMinutes, dayEventTimes, type CalEvent } from "./logic";
import { siteUrl, type JobContext } from "./server";
import { dayName, shortDate } from "@/lib/messages/values";

function address(j: any): string {
  const street = [j.venue_address, j.venue_address_2].filter(Boolean).join(", ");
  const cityLine = [j.city, [j.state, j.venue_zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") || j.city_state || "";
  return [j.venue, street, cityLine].filter(Boolean).join(", ");
}

export function jobCalendarEvents(ctx: JobContext, opts: { employeeKey?: string | null } = {}): CalEvent[] {
  const j = ctx.job;
  const pageUrl = j.share_code ? `${siteUrl()}/job/${j.share_code}` : "";
  const title = [j.event_name || "Job", j.venue].filter(Boolean).join(", ");
  const out: CalEvent[] = [];
  for (const d of ctx.days) {
    let startMin: number | null;
    let position = "";
    if (opts.employeeKey) {
      const rows = ctx.rows.filter((r) => r.dayId === d.id && r.employeeKey === opts.employeeKey);
      if (!rows.length) continue;
      const first = rows.reduce((a, b) => ((a.arrival ?? 9999) <= (b.arrival ?? 9999) ? a : b));
      startMin = first.arrival;
      position = first.position;
    } else {
      startMin = clockMinutes(d.call_time) ?? clockMinutes(d.start_time) ?? clockMinutes(j.start_time);
    }
    if (startMin == null) continue;
    const endMin = clockMinutes(d.end_time) ?? clockMinutes(j.end_time);
    const { start, end } = dayEventTimes({ eventDate: d.event_date, startMinutes: startMin, endMinutes: endMin, hours: Number(j.expected_hours) || null, tz: ctx.tz });
    const description = [
      opts.employeeKey ? `Your arrival${position ? ` (${position})` : ""}.` : "Call time for the crew; your own arrival time is in your texts.",
      j.crew_instructions ? String(j.crew_instructions) : "",
      pageUrl ? `Job details: ${pageUrl}` : "",
    ].filter(Boolean).join("\n\n");
    out.push({
      uid: `${d.id}${opts.employeeKey ? `-${opts.employeeKey}` : ""}@amplified-aos.com`,
      title: opts.employeeKey ? title : `${title} (${dayName(d.event_date)} ${shortDate(d.event_date)})`,
      start,
      end,
      location: address(j),
      description,
      url: pageUrl || undefined,
      label: `${dayName(d.event_date)} ${shortDate(d.event_date)}`,
    });
  }
  return out;
}
