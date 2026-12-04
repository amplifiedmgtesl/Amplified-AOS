// One entry per person per day (#125).
//
// On screen a person always has two lines: line 1 = Time In/Out 1, line 2 =
// Time In/Out 2. Stored, that is ONE timesheet row while both lines have the
// same position, specialty and shift, and TWO rows once any of those differ:
// the main row keeps pair 1, and a row linked to it holds pair 2 in its own
// timeIn2 / timeOut2. Two rows so each half bills and pays at its own rate.
//
// Every screen that lists or counts people goes through here, so nobody ever
// shows twice. The database enforces the same shape (migration 20261204a).
//
// Pure functions only — tested in tests/timekeeping/person-day.test.ts.

import type { TimeEntry } from "@/lib/store/types";
import { computeTimeEntry, promoteWorkedStatus } from "@/lib/store/timekeeping";

/** One person on one day: the main row and, if line 2 differs, its linked row. */
export type Paired<T> = { main: T; linked: T | null };
export type PersonDay = Paired<TimeEntry>;

// ─── Reading ─────────────────────────────────────────────────────────────────

/** Fold linked rows into their main row. Order follows the main rows. A linked
 *  row whose main isn't in the list stands alone rather than disappearing. */
export function pairEntries<T extends { id: string; linkedToId?: string | null }>(rows: T[]): Paired<T>[] {
  const ids = new Set(rows.map((r) => r.id));
  const linkedByMain = new Map<string, T>();
  for (const r of rows) if (r.linkedToId && ids.has(r.linkedToId)) linkedByMain.set(r.linkedToId, r);
  return rows
    .filter((r) => !(r.linkedToId && ids.has(r.linkedToId)))
    .map((main) => ({ main, linked: linkedByMain.get(main.id) ?? null }));
}

/** The stored rows behind one person-day. */
export function entriesOf<T>(d: Paired<T>): T[] {
  return d.linked ? [d.main, d.linked] : [d.main];
}

/** Back to a flat list, linked rows right after their main row. */
export function flattenDays(days: PersonDay[]): TimeEntry[] {
  return days.flatMap(entriesOf);
}

/** The row that holds line 2's role and times. */
export function lineTwoEntry<T>(d: Paired<T>): T {
  return d.linked ?? d.main;
}

type Times = { timeIn1?: string; timeOut1?: string; timeIn2?: string; timeOut2?: string };

/** The day's four times, wherever they are stored. */
export function dayTimes<T extends Times>(d: Paired<T>) {
  const two = lineTwoEntry(d);
  return {
    timeIn1: d.main.timeIn1 ?? "", timeOut1: d.main.timeOut1 ?? "",
    timeIn2: two.timeIn2 ?? "", timeOut2: two.timeOut2 ?? "",
  };
}

type Hours = { stdHours: number; otHours: number; dtHours: number; totalHours: number; billTotal: number };

/** The day's hours and billing: both rows added together. Each row keeps its
 *  own overtime split — see DAILY RULES below. */
export function dayHours<T extends Hours>(d: Paired<T>): Hours {
  const sum = (f: (r: T) => number) => +entriesOf(d).reduce((n, r) => n + Number(f(r) || 0), 0).toFixed(2);
  return {
    stdHours: sum((r) => r.stdHours), otHours: sum((r) => r.otHours), dtHours: sum((r) => r.dtHours),
    totalHours: sum((r) => r.totalHours), billTotal: sum((r) => r.billTotal),
  };
}

// DAILY RULES (open — John is asking Connor, see docs/connor-requests-2026-12-01.md).
// Today: overtime is worked out per stored row (computeTimeEntry), and the
// 5-hour minimum per shift, or per position when the job has no shifts
// (applyDailyRulesToCandidates in lib/store/payroll.ts). Splitting line 2 off
// therefore behaves exactly like the two separate rows people had before. If
// Connor wants the day treated as one, those two places are what changes.

export function hasTime(r: Times): boolean {
  return !!(r.timeIn1 || r.timeOut1 || r.timeIn2 || r.timeOut2);
}

/**
 * The rows an approve / reject applies to: the ones with time. Someone planned
 * for two shifts who only worked the first has nothing to approve on the
 * second, and approving it would bless a zero-hour record. When neither row
 * has time, both count.
 */
export function workedEntries<T extends Times>(d: Paired<T>): T[] {
  const worked = entriesOf(d).filter(hasTime);
  return worked.length > 0 ? worked : entriesOf(d);
}

/** One status for the person's day. Anything still waiting wins, so a day only
 *  reads Approved when everything worked on it is. */
export function dayStatus<T extends Times & { status?: string | null }>(d: Paired<T>): string | null {
  const s = workedEntries(d).map((r) => r.status ?? null);
  const waiting = s.find((x) => x === "submitted" || x === null || x === "");
  if (waiting !== undefined) return waiting || null;
  if (s.includes("rejected")) return "rejected";
  if (s.includes("approved") && s.every((x) => x === "approved")) return "approved";
  return s[0];
}

/** True when any row of the day is approved — person, date and role are fixed. */
export function dayLocked(d: PersonDay): boolean {
  return entriesOf(d).some((r) => r.status === "approved");
}

/** Who is on which day, for "already on this day" checks. Blank when the row
 *  has no person or no date. */
export function personDayKey(employeeKey?: string | null, workDate?: string | null): string {
  return employeeKey && workDate ? `${employeeKey}|${workDate}` : "";
}

/** The day this person already has on this date, if any (other than `exceptId`). */
export function findPersonOnDay(
  rows: TimeEntry[], employeeKey?: string | null, workDate?: string | null, exceptMainId?: string,
): PersonDay | null {
  const key = personDayKey(employeeKey, workDate);
  if (!key) return null;
  return pairEntries(rows).find((d) =>
    d.main.id !== exceptMainId && personDayKey(d.main.employeeKey, d.main.workDate) === key) ?? null;
}

// ─── Editing ─────────────────────────────────────────────────────────────────

export type RolePatch = Partial<Pick<TimeEntry, "position" | "positionId" | "specialtyId" | "shiftId">>;

export type EditContext = {
  /** What a blank specialty is saved as (db.ts fills in the position's first
   *  one). Two lines that would be STORED the same are the same. */
  resolveSpecialty?: (positionId: string | null | undefined, specialtyId: string | null | undefined) => string | null;
  /** Put the job's rate-card rates on a row after its specialty changed. */
  reprice?: (r: TimeEntry) => TimeEntry;
  /** Id for a new linked row. */
  newId: () => string;
};

export type EditResult = {
  day: PersonDay;
  /** A linked row that no longer exists and must be deleted from the database. */
  removedId: string | null;
};

type Role = Pick<TimeEntry, "positionId" | "specialtyId" | "shiftId">;

export function sameRole(a: Role, b: Role, ctx: Pick<EditContext, "resolveSpecialty"> = {}): boolean {
  const spec = (r: Role) => ctx.resolveSpecialty ? ctx.resolveSpecialty(r.positionId, r.specialtyId) : r.specialtyId || null;
  return (a.positionId || null) === (b.positionId || null)
    && spec(a) === spec(b)
    && (a.shiftId || null) === (b.shiftId || null);
}

function applyRole(r: TimeEntry, patch: RolePatch, ctx: EditContext): TimeEntry {
  const next = { ...r, ...patch };
  return "specialtyId" in patch && (patch.specialtyId || null) !== (r.specialtyId || null) && ctx.reprice
    ? ctx.reprice(next) : next;
}

/** Recompute hours, then settle the two statuses. A row with time is never
 *  Planned; a row with none is Planned, not Pending, when the other was worked. */
function settle(d: PersonDay): PersonDay {
  const main = promoteWorkedStatus(computeTimeEntry(d.main));
  if (!d.linked) return { main, linked: null };
  const linked = promoteWorkedStatus(computeTimeEntry(d.linked));
  const idle = (r: TimeEntry, other: TimeEntry): TimeEntry =>
    !hasTime(r) && hasTime(other) && (r.status === "submitted" || !r.status) ? { ...r, status: "planned" } : r;
  return { main: idle(main, linked), linked: idle(linked, main) };
}

/** Give line 2 its own row, taking the second pair of times with it. */
function split(main: TimeEntry, ctx: EditContext): PersonDay {
  return {
    main: { ...main, timeIn2: "", timeOut2: "", mealBreak2Minutes: 0 },
    linked: {
      ...main,
      id: ctx.newId(),
      linkedToId: main.id,
      timeIn1: "", timeOut1: "",
      lunchMinutes: 0, mealBreak1Minutes: 0,
      invoiceLineId: null, payrollRunId: null,
      createdAt: undefined,
      staffFinalized: false, staffFinalizedAt: null,
    },
  };
}

/** Line 2 matches line 1 again: one row, both pairs. */
function fold(d: PersonDay): EditResult {
  if (!d.linked) return { day: d, removedId: null };
  const { main, linked } = d;
  // Whichever half was worked carries the status (a Planned line 1 must not
  // hide a Pending line 2, nor the other way round).
  const status = dayStatus(d);
  return {
    day: settle({
      main: {
        ...main, status,
        timeIn2: linked.timeIn2, timeOut2: linked.timeOut2,
        mealBreak2Minutes: linked.mealBreak2Minutes ?? 0,
      },
      linked: null,
    }),
    removedId: linked.id,
  };
}

function foldIfSame(d: PersonDay, ctx: EditContext): EditResult {
  if (d.linked && sameRole(d.main, d.linked, ctx)) return fold(d);
  return { day: settle(d), removedId: null };
}

/**
 * Change position / specialty / shift on a line.
 *
 * Line 1: line 2 follows, piece by piece, unless that piece was already changed
 * on line 2. (Position and specialty go together, since a specialty belongs to
 * its position.) Line 2: splits off its own row the moment it differs, and
 * folds back in when it matches again.
 */
export function editRole(d: PersonDay, line: 1 | 2, patch: RolePatch, ctx: EditContext): EditResult {
  if (line === 1) {
    const main = applyRole(d.main, patch, ctx);
    if (!d.linked) return { day: settle({ main, linked: null }), removedId: null };
    const follow: RolePatch = {};
    const jobFollows = (d.main.positionId || null) === (d.linked.positionId || null)
      && (d.main.specialtyId || null) === (d.linked.specialtyId || null);
    if (jobFollows) {
      if ("position" in patch) follow.position = patch.position;
      if ("positionId" in patch) follow.positionId = patch.positionId;
      if ("specialtyId" in patch) follow.specialtyId = patch.specialtyId;
    }
    if ("shiftId" in patch && (d.main.shiftId || null) === (d.linked.shiftId || null)) follow.shiftId = patch.shiftId;
    return foldIfSame({ main, linked: applyRole(d.linked, follow, ctx) }, ctx);
  }
  if (d.linked) return foldIfSame({ main: d.main, linked: applyRole(d.linked, patch, ctx) }, ctx);
  // Staff-app rows aren't written by the grid's save, so a split would leave
  // the second pair of times on both rows.
  if (d.main.userId || sameRole(d.main, { ...d.main, ...patch }, ctx)) return { day: d, removedId: null };
  const s = split(d.main, ctx);
  return { day: settle({ main: s.main, linked: applyRole(s.linked!, patch, ctx) }), removedId: null };
}

/** Type or punch a time or meal on a line. */
export function editTimes(
  d: PersonDay,
  patch: Partial<Pick<TimeEntry, "timeIn1" | "timeOut1" | "timeIn2" | "timeOut2" | "mealBreak1Minutes" | "mealBreak2Minutes">>,
): PersonDay {
  const { timeIn2, timeOut2, mealBreak2Minutes, ...one } = patch;
  const two: Partial<TimeEntry> = {
    ...(timeIn2 !== undefined ? { timeIn2 } : {}),
    ...(timeOut2 !== undefined ? { timeOut2 } : {}),
    ...(mealBreak2Minutes !== undefined ? { mealBreak2Minutes } : {}),
  };
  return settle(d.linked
    ? { main: { ...d.main, ...one }, linked: { ...d.linked, ...two } }
    : { main: { ...d.main, ...one, ...two }, linked: null });
}

/** Change something both rows share: the person, the date, holiday, No Show. */
export function editShared(d: PersonDay, patch: Partial<TimeEntry>): PersonDay {
  return settle({
    main: { ...d.main, ...patch },
    linked: d.linked ? { ...d.linked, ...patch } : null,
  });
}

/** Replace one person-day inside a timesheet's rows, keeping its place. */
export function replaceDay(rows: TimeEntry[], mainId: string, next: PersonDay): TimeEntry[] {
  return flattenDays(pairEntries(rows).map((d) => (d.main.id === mainId ? next : d)));
}

/** Copy people to another day: same roles, times blank, both lines kept
 *  together. Anyone already on the target day is left out and returned. */
export function copyDays(
  source: PersonDay[],
  existing: TimeEntry[],
  target: { workDate: string | undefined; isHoliday: boolean; holidayMultiplier: number | null },
  newId: (i: number) => string,
): { rows: TimeEntry[]; alreadyThere: PersonDay[] } {
  const taken = new Set(existing.map((r) => personDayKey(r.employeeKey, r.workDate)).filter(Boolean));
  const alreadyThere: PersonDay[] = [];
  const rows: TimeEntry[] = [];
  let n = 0;
  for (const d of source) {
    const key = personDayKey(d.main.employeeKey, target.workDate);
    if (key && taken.has(key)) { alreadyThere.push(d); continue; }
    if (key) taken.add(key);
    const mainId = newId(n++);
    const blank = (r: TimeEntry, id: string, linkedToId: string | null) => computeTimeEntry({
      ...r, id, linkedToId,
      workDate: target.workDate, endDate: target.workDate,
      isHoliday: target.isHoliday, holidayMultiplier: target.holidayMultiplier,
      timeIn1: "", timeOut1: "", timeIn2: "", timeOut2: "",
      mealBreak1Minutes: 0, mealBreak2Minutes: 0,
      status: "planned",
      invoiceLineId: null, payrollRunId: null,
      userId: null, staffFinalized: false, staffFinalizedAt: null,
      payrollDailyRulesExempt: false, createdAt: undefined,
    });
    rows.push(blank(d.main, mainId, null));
    if (d.linked) rows.push(blank(d.linked, newId(n++), mainId));
  }
  return { rows, alreadyThere };
}

// ─── Order ───────────────────────────────────────────────────────────────────

/** Move a person to just before `beforeId` (null = the end of their day).
 *  Both lines move together, and other days are untouched. */
export function movePerson(rows: TimeEntry[], mainId: string, beforeId: string | null): TimeEntry[] {
  if (mainId === beforeId) return rows;
  const days = pairEntries(rows);
  const from = days.findIndex((d) => d.main.id === mainId);
  if (from < 0) return rows;
  const [moved] = days.splice(from, 1);
  let to = beforeId === null ? -1 : days.findIndex((d) => d.main.id === beforeId);
  if (beforeId !== null && (to < 0 || (days[to].main.workDate || "") !== (moved.main.workDate || ""))) return rows;
  if (to < 0) {
    const sameDay = days.map((d, i) => ((d.main.workDate || "") === (moved.main.workDate || "") ? i : -1)).filter((i) => i >= 0);
    to = sameDay.length ? sameDay[sameDay.length - 1] + 1 : from;
  }
  days.splice(to, 0, moved);
  return flattenDays(days);
}

// ─── Planned times ───────────────────────────────────────────────────────────

type Slot = {
  startTime: string | null; endTime: string | null; startTime2: string | null; endTime2: string | null;
  plannedIn1: string | null; plannedOut1: string | null; plannedIn2: string | null; plannedOut2: string | null;
};

/**
 * Planned times for someone on two shifts, as one slot: block 1 from the first
 * shift's assignment, block 2 from the second's.
 *
 * Both assignments carry the SAME day window, so the second one's own times win
 * and otherwise it gets only the day's second block. Falling back to the first
 * block would schedule (and copy) the same hours twice.
 */
export function mergePlannedSlots<T extends Slot>(one: T | null, two: T | null): T | null {
  // One assignment behind both lines (same shift), or no plan for line 2's
  // shift: the assignment already says what block 1 and block 2 are.
  if (!two || one === two) return one;
  // Only line 2's shift was planned: nothing is expected on line 1.
  if (!one) return {
    ...two,
    plannedIn1: null, plannedOut1: null, startTime: null, endTime: null,
    plannedIn2: two.plannedIn1 || two.plannedIn2, plannedOut2: two.plannedOut1 || two.plannedOut2,
  };
  return {
    ...one,
    plannedIn2: two.plannedIn1 || two.plannedIn2, plannedOut2: two.plannedOut1 || two.plannedOut2,
    startTime2: two.startTime2, endTime2: two.endTime2,
  };
}
