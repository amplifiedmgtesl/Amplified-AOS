/**
 * lib/crew-texts/logic.ts
 *
 * Pure helpers for the crew texts (job page, PPE, invites, booking and
 * evening-before texts). No I/O. Unit-tested in tests/crew-texts.
 */

/** Letters and digits that can't be misread (no 0/O, 1/I/L). */
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** A random code for a link: the job page (6) or a person's PPE page (10). */
export function randomCode(length: number, rand: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < length; i++) out += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return out;
}

const YES = new Set(["Y", "YES", "YEA", "YEAH", "YEP", "YUP", "SURE", "OK", "OKAY", "K", "CONFIRM", "CONFIRMED", "IWILLBETHERE", "ILLBETHERE", "YESSIR", "YESMAAM", "ABSOLUTELY", "DEFINITELY"]);
const NO = new Set(["N", "NO", "NOPE", "NAH", "CANT", "CANNOT", "NOTHANKS", "NOSORRY", "SORRYNO", "PASS", "UNAVAILABLE"]);

/**
 * Sorts a reply: a plain yes or no is decided; anything else ("yes, but only
 * Thursday") is "read" for a person to read. Emoji thumbs count.
 */
/**
 * The answer a reply leads with, and whether it said anything more. "Yes
 * Friday" is a yes with more to read; "No problem" and "No worries" are yes.
 */
export function replyAnswer(text: string | null | undefined): { answer: "yes" | "no" | "read"; more: boolean } {
  const whole = classifyReply(text);
  if (whole !== "read") return { answer: whole, more: false };
  const raw = String(text ?? "").trim();
  if (/^no\s*(problem|prob|worries|worry)\b/i.test(raw)) return { answer: "yes", more: true };
  const first = raw.split(/[\s,.!;:-]+/)[0] ?? "";
  const word = first.toUpperCase().replace(/[^A-Z]/g, "");
  if (word && YES.has(word)) return { answer: "yes", more: true };
  if (word && NO.has(word)) return { answer: "no", more: true };
  return { answer: "read", more: true };
}

export function classifyReply(text: string | null | undefined): "yes" | "no" | "read" {
  const raw = String(text ?? "").trim();
  if (!raw) return "read";
  if (/^\s*👍+\s*$/u.test(raw)) return "yes";
  if (/^\s*👎+\s*$/u.test(raw)) return "no";
  const word = raw.toUpperCase().replace(/[^A-Z]/g, "");
  if (YES.has(word)) return "yes";
  if (NO.has(word)) return "no";
  return "read";
}

/** "HH:MM" or "HH:MM:SS" → minutes after midnight; null if not a time. */
export function clockMinutes(t: string | null | undefined): number | null {
  const m = String(t ?? "").match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** How far ahead of UTC a time zone is at a given moment, in minutes. */
function zoneOffsetMinutes(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** A wall-clock date and time in a time zone → the moment it happens. */
export function localToUtc(ymd: string, minutes: number, tz: string): Date {
  const [y, mo, d] = ymd.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, Math.floor(minutes / 60), minutes % 60);
  // Two passes handle the hour around a daylight-saving change.
  let at = new Date(guess - zoneOffsetMinutes(tz, new Date(guess)) * 60000);
  at = new Date(guess - zoneOffsetMinutes(tz, at) * 60000);
  return at;
}

/** Minutes after midnight, in that zone, of a moment. */
export function localMinutes(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return (get("hour") % 24) * 60 + get("minute");
}

/** "YYYY-MM-DD" in that zone of a moment. */
export function localDate(at: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export const DAY_TEXT_HOURS_BEFORE = 12;
/** The evening-before text only goes between these local times (minutes). */
export const DAY_TEXT_EARLIEST = 8 * 60;
export const DAY_TEXT_LATEST = 21 * 60;

/**
 * When the evening-before text should go: 12 hours before arrival, moved into
 * 8 AM–9 PM job time, and always earlier, never later (John 12/18): after
 * 9 PM → 9 PM that evening; before 8 AM → 9 PM the evening before.
 */
export function dayTextSendAt(eventDate: string, arrivalMinutes: number, tz: string): { sendAt: Date; arriveAt: Date } {
  const arriveAt = localToUtc(eventDate, arrivalMinutes, tz);
  let sendAt = new Date(arriveAt.getTime() - DAY_TEXT_HOURS_BEFORE * 3600000);
  const sendLocal = localMinutes(sendAt, tz);
  const sendDay = localDate(sendAt, tz);
  if (sendLocal < DAY_TEXT_EARLIEST) {
    const prev = new Date(`${sendDay}T12:00:00Z`);
    prev.setUTCDate(prev.getUTCDate() - 1);
    sendAt = localToUtc(prev.toISOString().slice(0, 10), DAY_TEXT_LATEST, tz);
  }
  else if (sendLocal > DAY_TEXT_LATEST) sendAt = localToUtc(sendDay, DAY_TEXT_LATEST, tz);
  if (sendAt.getTime() >= arriveAt.getTime()) sendAt = new Date(arriveAt.getTime() - 3600000);
  return { sendAt, arriveAt };
}

/**
 * Is the evening-before text due now? From its send time until arrival, and
 * only between 8 AM and 9:59 PM job time: someone booked at 11 PM for a 6 AM
 * call isn't texted in the night (the office calls them instead).
 */
export function dayTextDue(eventDate: string, arrivalMinutes: number, tz: string, now: Date): boolean {
  const { sendAt, arriveAt } = dayTextSendAt(eventDate, arrivalMinutes, tz);
  if (now < sendAt || now >= arriveAt) return false;
  const local = localMinutes(now, tz);
  return local >= DAY_TEXT_EARLIEST && local < DAY_TEXT_LATEST + 60;
}

/** "Tomorrow" or "Today" for the text, from where the send falls. */
export function dayWord(eventDate: string, sendAt: Date, tz: string): string {
  const sendDay = localDate(sendAt, tz);
  if (sendDay === eventDate) return "Today";
  const d = new Date(`${sendDay}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  if (d.toISOString().slice(0, 10) === eventDate) return "Tomorrow";
  const [, m, day] = eventDate.split("-").map(Number);
  return `On ${m}/${day}`;
}

/** "7:30 AM" from minutes. */
export function clockLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const ap = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ap}`;
}

/** US time zones by state, for jobs with no time zone set. */
const STATE_TZ: Record<string, string> = {
  CA: "America/Los_Angeles", WA: "America/Los_Angeles", OR: "America/Los_Angeles", NV: "America/Los_Angeles",
  AZ: "America/Phoenix",
  CO: "America/Denver", UT: "America/Denver", NM: "America/Denver", MT: "America/Denver", WY: "America/Denver", ID: "America/Denver",
  TX: "America/Chicago", OK: "America/Chicago", KS: "America/Chicago", NE: "America/Chicago", SD: "America/Chicago", ND: "America/Chicago",
  MN: "America/Chicago", IA: "America/Chicago", MO: "America/Chicago", AR: "America/Chicago", LA: "America/Chicago", MS: "America/Chicago",
  AL: "America/Chicago", TN: "America/Chicago", WI: "America/Chicago", IL: "America/Chicago",
  AK: "America/Anchorage", HI: "Pacific/Honolulu",
};

/** The job's time zone: its own setting, else from its state, else Eastern. */
export function jobTimeZone(tz: string | null | undefined, state: string | null | undefined): string {
  const t = String(tz ?? "").trim();
  if (t.includes("/")) {
    try { new Intl.DateTimeFormat("en-US", { timeZone: t }); return t; } catch { /* fall through */ }
  }
  return STATE_TZ[String(state ?? "").trim().toUpperCase()] ?? "America/New_York";
}

/** Positions whose people are a job's lead on the job page and texts. */
export function isLeadPosition(name: string | null | undefined): boolean {
  return /\blead\b|\bhead\b/i.test(String(name ?? ""));
}

// ── Job page ready (John's review #6) ───────────────────────────────────

export interface ReadyJob {
  venue?: string | null;
  venue_address?: string | null;
  city?: string | null;
}
export interface ReadyDay {
  event_date: string | null;
  call_time?: string | null;
  start_time?: string | null;
}

/**
 * What the crew page still needs before booked-crew and evening-before texts
 * can go: the venue name and address, and a time on every work day. A day's
 * call time counts, else its start time (most jobs only set a start time).
 * Empty list = ready. Crew Instructions and a lead are optional.
 */
export function jobPageMissing(job: ReadyJob | null | undefined, days: ReadyDay[]): string[] {
  const out: string[] = [];
  if (!String(job?.venue ?? "").trim()) out.push("the venue name");
  if (!String(job?.venue_address ?? "").trim() || !String(job?.city ?? "").trim()) out.push("the venue address (street and city)");
  const work = days.filter((d) => d.event_date);
  if (!work.length) out.push("the work days");
  const noTime = work.filter((d) => clockMinutes(d.call_time) == null && clockMinutes(d.start_time) == null);
  if (noTime.length) out.push(`a call time on ${noTime.length === 1 ? "1 day" : `${noTime.length} days`}`);
  return out;
}

/** "Add the venue name and a call time on 2 days." */
export function missingSentence(missing: string[]): string {
  if (!missing.length) return "";
  const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `Job page not ready: add ${list}.`;
}

// ── Message categories (John's review #8) ───────────────────────────────

export type Category = "invite" | "booked" | "ppe" | "payroll_setup" | "day_before" | "pay";

export const CATEGORY_LABEL: Record<Category, string> = {
  invite: "Invite",
  booked: "Booked",
  ppe: "PPE",
  payroll_setup: "Payroll setup",
  day_before: "Evening-before",
  pay: "Hours / Paid",
};

/** The category of a message from its event type (null = a conversation). */
export function categoryFor(eventType: string | null | undefined): Category | null {
  const e = String(eventType ?? "");
  if (e === "invite" || e === "booked" || e === "ppe" || e === "payroll_setup" || e === "day_before") return e;
  if (/^(hours|paid|pay)/.test(e)) return "pay";
  return null;
}

// ── Evening-before replies (John's review #1) ───────────────────────────

export interface ReplyRow {
  employeeKey: string;
  dayTextAt: string | null;
  coming: string | null;
}

/**
 * For one day: people who said they're not coming, and people who were sent
 * the evening-before text and haven't replied. One count per person.
 */
export function dayReplyCounts(rows: ReplyRow[]): { notComing: number; noReply: number } {
  const byPerson = new Map<string, ReplyRow[]>();
  for (const r of rows) byPerson.set(r.employeeKey, [...(byPerson.get(r.employeeKey) ?? []), r]);
  let notComing = 0;
  let noReply = 0;
  for (const list of byPerson.values()) {
    if (list.some((r) => r.coming === "no")) notComing++;
    else if (list.some((r) => r.dayTextAt) && !list.some((r) => r.coming === "yes")) noReply++;
  }
  return { notComing, noReply };
}

/** "1 not coming · 3 no reply" ("" when nothing to show). */
export function replyCountLabel(c: { notComing: number; noReply: number }): string {
  return [c.notComing ? `${c.notComing} not coming` : "", c.noReply ? `${c.noReply} no reply` : ""].filter(Boolean).join(" · ");
}

// ── Calendar (John's review #5) ─────────────────────────────────────────

export interface CalEvent {
  uid: string;
  title: string;
  start: Date;
  end: Date;
  location: string;
  description: string;
  url?: string;
  /** "Fri 12/18", for a button. */
  label?: string;
}

/** One work day's event: from arrival (or call / start) to its end time. */
export function dayEventTimes(o: {
  eventDate: string;
  startMinutes: number;
  endMinutes: number | null;
  hours?: number | null;
  tz: string;
}): { start: Date; end: Date } {
  const start = localToUtc(o.eventDate, o.startMinutes, o.tz);
  let end: Date;
  if (o.endMinutes != null) {
    end = localToUtc(o.eventDate, o.endMinutes, o.tz);
    if (end.getTime() <= start.getTime()) end = new Date(end.getTime() + 86400000); // overnight
  } else {
    end = new Date(start.getTime() + (o.hours && o.hours > 0 ? o.hours : 10) * 3600000);
  }
  return { start, end };
}

function icsStamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function icsText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Lines over 75 characters folded, as the calendar format asks. */
function fold(line: string): string {
  if (line.length <= 75) return line;
  const parts = [line.slice(0, 75)];
  for (let i = 75; i < line.length; i += 74) parts.push(" " + line.slice(i, i + 74));
  return parts.join("\r\n");
}

/** A calendar file (.ics) Apple Calendar, Outlook and phones open. */
export function icsCalendar(events: CalEvent[], now = new Date()): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Amplified Event Solutions//AOS//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${icsStamp(now)}`,
      `DTSTART:${icsStamp(e.start)}`,
      `DTEND:${icsStamp(e.end)}`,
      `SUMMARY:${icsText(e.title)}`,
      ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
      ...(e.description ? [`DESCRIPTION:${icsText(e.description)}`] : []),
      ...(e.url ? [`URL:${e.url}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** A Google Calendar "add event" link for one event. */
export function googleCalendarUrl(e: CalEvent): string {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${icsStamp(e.start)}/${icsStamp(e.end)}`,
    location: e.location,
    details: e.description,
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

// ── People not in AOS (John's review #3) ────────────────────────────────

/** Lower-case, letters and spaces only: for matching a typed name. */
export function nameKey(s: string | null | undefined): string {
  return String(s ?? "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
}

/** A reasonable email address (one @, a dot after it). */
export function looksLikeEmail(s: string | null | undefined): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s ?? "").trim());
}
