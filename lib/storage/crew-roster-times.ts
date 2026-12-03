/**
 * Start/End times typed on the crew-roster spreadsheet.
 *
 * Pure helpers (no DB, no ExcelJS) so they can be unit tested. Everything comes
 * out as HH:MM 24h, the format job days and timesheets already use.
 */

function hhmm(totalMinutes: number): string {
  const m = ((totalMinutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * Read a time cell. AOS exports times as text ("08:00"), but a time typed in
 * Excel or Google Sheets comes back as a real time value (a Date, or a fraction
 * of a day).
 * Returns "" for a blank cell and null when it can't be read as a time.
 */
export function parseSheetTime(value: unknown): string | null {
  if (value == null) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    // Time-only cells are stored as float days, so round to the nearest minute.
    return hhmm(Math.round(value.getTime() / 60000));
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return null;
    if (value < 1) return hhmm(Math.round(value * 1440));
    return parseSheetTime(String(value)); // 9, 900, 1330
  }
  const s = String(value).trim().toLowerCase();
  if (!s) return "";
  const m = s.match(/^(\d{1,2})(?::?(\d{2}))?(?::\d{2})?\s*(?:([ap])\.?(?:m\.?)?)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (min > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === "p" ? 12 : 0);
  } else if (h > 24 || (h === 24 && min > 0)) {
    return null;
  }
  return hhmm(h * 60 + min);
}

/** Longest start→end that goes in without a "check this" note. */
const LONG_HOURS = 16;

export type RowTimes = {
  /** Set only when this person's times differ from the day's. */
  plannedIn1?: string;
  plannedOut1?: string;
  warning?: string;
};

/**
 * Work out one person's times from their row. The same times as the day are not
 * stored, so those people keep following the day if it's changed later. When
 * only one end differs, both are stored, so the pair never half-follows the day.
 */
export function resolveRowTimes(
  start: string | null,
  end: string | null,
  day: { startTime?: string | null; endTime?: string | null },
): RowTimes {
  const dayStart = parseSheetTime(day.startTime) || "";
  const dayEnd = parseSheetTime(day.endTime) || "";
  const bad = [start === null ? "Start" : "", end === null ? "End" : ""].filter(Boolean).join(" and ");
  const inTime = start || dayStart;
  const outTime = end || dayEnd;
  const out: RowTimes = {};
  if (inTime !== dayStart || outTime !== dayEnd) {
    out.plannedIn1 = inTime || undefined;
    out.plannedOut1 = outTime || undefined;
  }
  if (bad) {
    out.warning = `${bad} couldn't be read as a time, so the day's time was used`;
  } else if (out.plannedIn1 && out.plannedOut1) {
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
    const len = (mins(outTime) - mins(inTime) + 1440) % 1440;
    if (len > LONG_HOURS * 60) {
      out.warning = `${inTime} to ${outTime} is ${Math.round((len / 60) * 10) / 10} hours. Times are 24-hour (5 PM is 17:00)`;
    }
  }
  return out;
}
