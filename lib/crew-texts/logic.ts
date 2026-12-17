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
 * 8 AM–9 PM job time. Too early (before 8 AM) → 8 AM that morning; too late
 * (after 9 PM) → 9 PM. Never after arrival.
 */
export function dayTextSendAt(eventDate: string, arrivalMinutes: number, tz: string): { sendAt: Date; arriveAt: Date } {
  const arriveAt = localToUtc(eventDate, arrivalMinutes, tz);
  let sendAt = new Date(arriveAt.getTime() - DAY_TEXT_HOURS_BEFORE * 3600000);
  const sendLocal = localMinutes(sendAt, tz);
  const sendDay = localDate(sendAt, tz);
  if (sendLocal < DAY_TEXT_EARLIEST) sendAt = localToUtc(sendDay, DAY_TEXT_EARLIEST, tz);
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
