// Crew texting checks (John's review 12/18, #1 and #6):
// - who said they're not coming, and who hasn't answered the evening-before
//   text, per upcoming day;
// - the crew page isn't ready, so You're booked and evening-before messages
//   won't go.

import type { CheckFn, Finding } from "../types";
import { dayReplyCounts, jobPageMissing, missingSentence, replyCountLabel } from "@/lib/crew-texts/logic";
import { dayName, shortDate } from "@/lib/messages/values";

const localYmd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const crewTextChecks: CheckFn[] = [
  (ctx) => {
    const today = localYmd(ctx.now);
    const out: Finding[] = [];
    for (const d of ctx.days) {
      if (!d.eventDate || d.eventDate < today) continue;
      const rows = ctx.assignments
        .filter((a) => a.jobRequestDayId === d.id && a.employeeKey)
        .map((a) => ({ employeeKey: a.employeeKey!, dayTextAt: a.dayTextAt ?? null, coming: a.coming ?? null }));
      const c = dayReplyCounts(rows);
      if (!c.notComing && !c.noReply) continue;
      out.push({
        id: `crew.day_replies:${d.id}`,
        severity: c.notComing ? "warning" : "info",
        category: "crew",
        title: `${dayName(d.eventDate)} ${shortDate(d.eventDate)}: ${replyCountLabel(c)}`,
        detail: "From the evening-before text. Names are marked on Assigned Crew and in Timekeeping.",
        downstream: "Short crew on the day unless someone is called or replaced.",
        fixLabel: "See Crew messages on the Assigned Crew tab",
      });
    }
    return out;
  },
  (ctx) => {
    if (!ctx.assignments.some((a) => a.employeeKey)) return [];
    const today = localYmd(ctx.now);
    const upcoming = ctx.days.filter((d) => d.eventDate && d.eventDate >= today);
    if (!upcoming.length) return [];
    const j = ctx.jobRequest as any;
    const missing = jobPageMissing(
      { venue: j.venue, venue_address: j.venueAddress, city: j.city },
      ctx.days.map((d) => ({ event_date: d.eventDate, call_time: d.callTime ?? null, start_time: d.startTime ?? null })),
    );
    if (!missing.length) return [];
    return [{
      id: "crew.page_not_ready",
      severity: "warning",
      category: "crew",
      title: "Crew page not ready",
      detail: missingSentence(missing),
      downstream: "You're booked and evening-before messages won't go until it's ready.",
      fixLabel: "Fill in the job details and Daily Requirements",
    }];
  },
];
