/**
 * lib/messages/values.ts
 *
 * Turns AOS records into the values a template's fill-ins use. Pure: the
 * caller loads the rows (client loader for the editor preview, server
 * loader for sending) and passes them in.
 */

import { formatClock, hoursBetween } from "@/lib/time-utils";
import type { FillValues } from "./fill";

export interface PersonRow {
  first_name?: string | null;
  preferred_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface JobRow {
  event_name?: string | null;
  job_no?: string | null;
  client?: string | null;
  venue?: string | null;
  venue_address?: string | null;
  venue_address_2?: string | null;
  city?: string | null;
  state?: string | null;
  venue_zip?: string | null;
  city_state?: string | null;
}

/** One shift: a job day, plus the person's own planned times and position when known. */
export interface ShiftRow {
  event_date: string; // YYYY-MM-DD
  call_time?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  planned_in?: string | null;
  planned_out?: string | null;
  position?: string | null;
  hours?: number | null;
  job?: string | null;
  venue?: string | null;
}

export interface CompanyRow {
  companyName?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
}

export interface PayInfo {
  payDate?: string | null; // YYYY-MM-DD
  totalHours?: number | null;
}

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseYmd(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd ?? "");
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

/** "2026-11-28" → "11/28". */
export function shortDate(ymd: string | null | undefined): string {
  const d = ymd ? parseYmd(ymd) : null;
  return d ? `${d.getUTCMonth() + 1}/${d.getUTCDate()}` : "";
}

/** "2026-11-28" → "Sat". */
export function dayName(ymd: string | null | undefined): string {
  const d = ymd ? parseYmd(ymd) : null;
  return d ? DOW[d.getUTCDay()] : "";
}

/** "2026-12-18" → "Fri 12/18". */
export function dayAndDate(ymd: string | null | undefined): string {
  const s = shortDate(ymd);
  return s ? `${dayName(ymd)} ${s}` : "";
}

/** Sorted distinct dates → "11/28", "11/28–11/30", or "11/28, 12/2" when not consecutive. */
export function dateSpan(dates: string[]): string {
  const uniq = [...new Set(dates.filter(Boolean))].sort();
  if (uniq.length === 0) return "";
  if (uniq.length === 1) return shortDate(uniq[0]);
  let consecutive = true;
  for (let i = 1; i < uniq.length; i++) {
    const a = parseYmd(uniq[i - 1])!.getTime();
    const b = parseYmd(uniq[i])!.getTime();
    if (b - a !== 86_400_000) { consecutive = false; break; }
  }
  return consecutive
    ? `${shortDate(uniq[0])}–${shortDate(uniq[uniq.length - 1])}`
    : uniq.map(shortDate).join(", ");
}

function fmtHours(h: number): string {
  return Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0$/, "");
}

function venueAddress(job: JobRow): string {
  const street = [job.venue_address, job.venue_address_2].map((s) => (s ?? "").trim()).filter(Boolean).join(", ");
  const cityLine = [job.city, [job.state, job.venue_zip].filter(Boolean).join(" ")]
    .map((s) => (s ?? "").trim())
    .filter(Boolean)
    .join(", ") || (job.city_state ?? "").trim();
  return [street, cityLine].filter(Boolean).join(", ");
}

export function buildValues(o: {
  person?: PersonRow | null;
  job?: JobRow | null;
  shifts?: ShiftRow[];
  company?: CompanyRow | null;
  senderName?: string | null;
  pay?: PayInfo | null;
}): { values: FillValues; items: FillValues[] } {
  const p = o.person ?? null;
  const first = (p?.preferred_name || p?.first_name || (p?.full_name ?? "").split(" ")[0] || "").trim();
  const full = (p?.full_name || [p?.first_name, p?.last_name].filter(Boolean).join(" ") || "").trim();
  const job = o.job ?? null;
  const shifts = [...(o.shifts ?? [])].sort((a, b) =>
    (a.event_date + (a.planned_in || a.start_time || "")).localeCompare(b.event_date + (b.planned_in || b.start_time || "")),
  );

  const items: FillValues[] = shifts.map((s) => {
    const start = s.planned_in || s.start_time || "";
    const end = s.planned_out || s.end_time || "";
    let hours = s.hours ?? null;
    if (hours == null && start && end) {
      const h = hoursBetween(start, end);
      if (h > 0) hours = h;
    }
    return {
      day: dayName(s.event_date),
      date: shortDate(s.event_date),
      "call time": s.call_time ? formatClock(s.call_time) : "",
      start: start ? formatClock(start) : "",
      end: end ? formatClock(end) : "",
      position: s.position ?? "",
      hours: hours != null ? fmtHours(hours) : "",
      job: s.job ?? job?.event_name ?? "",
      venue: s.venue ?? job?.venue ?? "",
    };
  });

  const shiftHours = items.reduce((sum, it) => sum + (Number(it.hours) || 0), 0);
  const total = o.pay?.totalHours ?? (shiftHours > 0 ? shiftHours : null);

  const values: FillValues = {
    "first name": first,
    name: full,
    email: p?.email ?? "",
    phone: p?.phone ?? "",
    job: job?.event_name ?? "",
    "job no": job?.job_no ?? "",
    client: job?.client ?? "",
    venue: job?.venue ?? "",
    "venue address": job ? venueAddress(job) : "",
    dates: dateSpan(shifts.map((s) => s.event_date)),
    "pay date": o.pay?.payDate ? dayAndDate(o.pay.payDate) : "",
    "total hours": total != null ? fmtHours(total) : "",
    "company name": o.company?.companyName ?? "",
    "company phone": o.company?.phone ?? "",
    "company email": o.company?.email ?? "",
    "company website": o.company?.website ?? "",
    "sender name": o.senderName ?? "",
  };
  return { values, items };
}
