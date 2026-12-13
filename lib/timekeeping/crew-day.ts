// Assigned Crew: one person per day with two lines, the same as Timekeeping
// (#125/#126). Line 2's position, specialty and shift follow line 1 until
// changed. All the same → one job_request_assignments row holding both planned
// pairs. Any one different → a second row LINKED to the first: the main row
// plans In/Out 1, the linked row plans In/Out 2 in its own plannedIn2/Out2.
// Name, Confirmed, Notes and Reminder Sent live on the main row.
//
// The database enforces the same shape (migration 20261205a).
// Pure functions only — tested in tests/timekeeping/crew-day.test.ts.

import type { JobRequestAssignment } from "@/lib/store/types";
import { entriesOf, pairEntries, type Paired } from "@/lib/timekeeping/person-day";

export type CrewDay = Paired<JobRequestAssignment>;

export const pairCrew = (rows: JobRequestAssignment[]): CrewDay[] => pairEntries(rows);
export const flattenCrew = (days: CrewDay[]): JobRequestAssignment[] => days.flatMap(entriesOf);

export type CrewRolePatch = Partial<Pick<JobRequestAssignment, "positionId" | "specialtyId" | "shiftId">>;
type Role = Pick<JobRequestAssignment, "positionId" | "specialtyId" | "shiftId">;

export type CrewEditContext = {
  /** Id for a new linked row. */
  newId: () => string;
};

export type CrewEditResult = {
  day: CrewDay;
  /** A linked row that no longer exists and must be deleted first. */
  removedId: string | null;
};

const v = (x: string | null | undefined) => x || null;

export function sameCrewRole(a: Role, b: Role): boolean {
  return v(a.positionId) === v(b.positionId) && v(a.specialtyId) === v(b.specialtyId) && v(a.shiftId) === v(b.shiftId);
}

/** The role on each line (line 2 = the linked row, or the main row again). */
export function crewLines(d: CrewDay): [Role, Role] {
  const two = d.linked ?? d.main;
  return [
    { positionId: d.main.positionId, specialtyId: d.main.specialtyId, shiftId: d.main.shiftId },
    { positionId: two.positionId, specialtyId: two.specialtyId, shiftId: two.shiftId },
  ];
}

/** The four planned times, wherever they are stored. */
export function crewPlanned(d: CrewDay) {
  const two = d.linked ?? d.main;
  return {
    plannedIn1: d.main.plannedIn1 ?? "", plannedOut1: d.main.plannedOut1 ?? "",
    plannedIn2: two.plannedIn2 ?? "", plannedOut2: two.plannedOut2 ?? "",
  };
}

function split(main: JobRequestAssignment, ctx: CrewEditContext): CrewDay {
  return {
    main: { ...main, plannedIn2: undefined, plannedOut2: undefined },
    linked: {
      ...main,
      id: ctx.newId(),
      linkedToId: main.id,
      plannedIn1: undefined, plannedOut1: undefined,
      notes: undefined, reminderSent: false,
      sortOrder: main.sortOrder,
    },
  };
}

function fold(d: CrewDay): CrewEditResult {
  if (!d.linked) return { day: d, removedId: null };
  return {
    day: { main: { ...d.main, plannedIn2: d.linked.plannedIn2, plannedOut2: d.linked.plannedOut2 }, linked: null },
    removedId: d.linked.id,
  };
}

function foldIfSame(d: CrewDay): CrewEditResult {
  return d.linked && sameCrewRole(d.main, d.linked) ? fold(d) : { day: d, removedId: null };
}

/**
 * Change position / specialty / shift on a line — the same rules as the
 * timesheet (person-day.ts editRole). Line 1: line 2 follows, piece by piece,
 * unless that piece was already changed on line 2 (position and specialty go
 * together). Line 2: splits off its own row the moment it differs, and folds
 * back when it matches again.
 */
export function editCrewRole(d: CrewDay, line: 1 | 2, patch: CrewRolePatch, ctx: CrewEditContext): CrewEditResult {
  if (line === 1) {
    const main = { ...d.main, ...patch };
    if (!d.linked) return { day: { main, linked: null }, removedId: null };
    const follow: CrewRolePatch = {};
    const jobFollows = v(d.main.positionId) === v(d.linked.positionId) && v(d.main.specialtyId) === v(d.linked.specialtyId);
    if (jobFollows) {
      if ("positionId" in patch) follow.positionId = patch.positionId;
      if ("specialtyId" in patch) follow.specialtyId = patch.specialtyId;
    }
    if ("shiftId" in patch && v(d.main.shiftId) === v(d.linked.shiftId)) follow.shiftId = patch.shiftId;
    return foldIfSame({ main, linked: { ...d.linked, ...follow } });
  }
  if (d.linked) return foldIfSame({ main: d.main, linked: { ...d.linked, ...patch } });
  if (sameCrewRole(d.main, { ...d.main, ...patch })) return { day: d, removedId: null };
  const s = split(d.main, ctx);
  return { day: { main: s.main, linked: { ...s.linked!, ...patch } }, removedId: null };
}

export type PlannedPatch = Partial<Pick<JobRequestAssignment, "plannedIn1" | "plannedOut1" | "plannedIn2" | "plannedOut2">>;

/** Type a planned time on a line. */
export function editCrewPlanned(d: CrewDay, patch: PlannedPatch): CrewDay {
  const { plannedIn2, plannedOut2, ...one } = patch;
  // A key that's present but undefined clears the time (↺ / back to the
  // day's time); a key that's absent leaves it alone.
  const two: PlannedPatch = {
    ...("plannedIn2" in patch ? { plannedIn2 } : {}),
    ...("plannedOut2" in patch ? { plannedOut2 } : {}),
  };
  return d.linked
    ? { main: { ...d.main, ...one }, linked: { ...d.linked, ...two } }
    : { main: { ...d.main, ...one, ...two }, linked: null };
}

/** The person, the day and Confirmed go on both rows (every count of
 *  confirmed seats reads the rows); Notes and Reminder Sent stay on the main row. */
export function editCrewShared(
  d: CrewDay,
  patch: Partial<Pick<JobRequestAssignment, "employeeKey" | "jobRequestDayId" | "confirmed" | "notes" | "reminderSent">>,
): CrewDay {
  const both: Partial<JobRequestAssignment> = {};
  if ("employeeKey" in patch) both.employeeKey = patch.employeeKey;
  if ("jobRequestDayId" in patch) both.jobRequestDayId = patch.jobRequestDayId;
  if ("confirmed" in patch) both.confirmed = patch.confirmed;
  return {
    main: { ...d.main, ...patch },
    linked: d.linked ? { ...d.linked, ...both } : null,
  };
}

/** The person's day already on this job day, if any (other than `exceptMainId`). */
export function findCrewOnDay(
  rows: JobRequestAssignment[], employeeKey: string | null | undefined, dayId: string, exceptMainId?: string,
): CrewDay | null {
  if (!employeeKey) return null;
  return pairCrew(rows).find((d) =>
    d.main.id !== exceptMainId && d.main.jobRequestDayId === dayId && d.main.employeeKey === employeeKey) ?? null;
}

/** Number the rows of one day (or every day) 0, 1, 2… in list order (a
 *  person's two rows get consecutive numbers). Returns only the rows whose
 *  number changed — exactly what has to be saved. */
export function renumberCrew(rows: JobRequestAssignment[], dayId?: string): { rows: JobRequestAssignment[]; changed: JobRequestAssignment[] } {
  const next = new Map<string, number>();
  const changed: JobRequestAssignment[] = [];
  const out = flattenCrew(pairCrew(rows)).map((r) => {
    if (dayId !== undefined && r.jobRequestDayId !== dayId) return r;
    const n = next.get(r.jobRequestDayId) ?? 0;
    next.set(r.jobRequestDayId, n + 1);
    if (r.sortOrder === n) return r;
    const moved = { ...r, sortOrder: n };
    changed.push(moved);
    return moved;
  });
  return { rows: out, changed };
}

/** Move a person to just before `beforeId` (null = the end of their day).
 *  Both lines move together; other days are untouched. */
export function moveCrewPerson(rows: JobRequestAssignment[], mainId: string, beforeId: string | null): JobRequestAssignment[] {
  if (mainId === beforeId) return rows;
  const days = pairCrew(rows);
  const from = days.findIndex((d) => d.main.id === mainId);
  if (from < 0) return rows;
  const [moved] = days.splice(from, 1);
  const dayId = moved.main.jobRequestDayId;
  let to = beforeId === null ? -1 : days.findIndex((d) => d.main.id === beforeId);
  if (beforeId !== null && (to < 0 || days[to].main.jobRequestDayId !== dayId)) return rows;
  if (to < 0) {
    const same = days.map((d, i) => (d.main.jobRequestDayId === dayId ? i : -1)).filter((i) => i >= 0);
    to = same.length ? same[same.length - 1] + 1 : from;
  }
  days.splice(to, 0, moved);
  return flattenCrew(days);
}

/** Copy people to another day: same roles on both lines, planned times blank
 *  (the new day uses its own), not yet confirmed or reminded. Anyone already
 *  on the target day is left out and returned. New rows go after `startOrder`. */
export function copyCrewDays(
  source: CrewDay[], existing: JobRequestAssignment[], targetDayId: string,
  newId: (i: number) => string, startOrder = 0,
): { rows: JobRequestAssignment[]; alreadyThere: CrewDay[] } {
  const taken = new Set(existing.filter((r) => r.jobRequestDayId === targetDayId && r.employeeKey).map((r) => r.employeeKey!));
  const alreadyThere: CrewDay[] = [];
  const rows: JobRequestAssignment[] = [];
  let n = 0;
  let order = startOrder;
  for (const d of source) {
    const key = d.main.employeeKey;
    if (key && taken.has(key)) { alreadyThere.push(d); continue; }
    if (key) taken.add(key);
    const blank = (r: JobRequestAssignment, id: string, linkedToId: string | null): JobRequestAssignment => ({
      ...r, id, linkedToId, jobRequestDayId: targetDayId,
      confirmed: false, reminderSent: false,
      plannedIn1: undefined, plannedOut1: undefined, plannedIn2: undefined, plannedOut2: undefined,
      sortOrder: order++,
    });
    const mainId = newId(n++);
    rows.push(blank(d.main, mainId, null));
    if (d.linked) rows.push(blank(d.linked, newId(n++), mainId));
  }
  return { rows, alreadyThere };
}

/** Replace one person's day inside the list, keeping its place. A linked row
 *  the edit folded away drops out with the old day. */
export function replaceCrewDay(rows: JobRequestAssignment[], mainId: string, next: CrewDay): JobRequestAssignment[] {
  return flattenCrew(pairCrew(rows).map((d) => (d.main.id === mainId ? next : d)));
}

/** Rows in display order: by sort_order, stable. */
export function orderCrew(rows: JobRequestAssignment[]): JobRequestAssignment[] {
  return rows.map((r, i) => ({ r, i })).sort((x, y) => x.r.sortOrder - y.r.sortOrder || x.i - y.i).map((x) => x.r);
}

// ─── Crew assignments seen from the timesheet ────────────────────────────────

type SlotLike = {
  assignmentId: string; linkedToId: string | null;
  employeeKey: string | null; eventDate: string; shiftId: string | null;
  plannedIn2?: string | null; plannedOut2?: string | null;
};

/** The job's crew per person per day, keyed `employeeKey|date` (the same key
 *  as personDayKey). The first main row wins if a person was exempted with two. */
export function crewByPersonDay<T extends SlotLike>(slots: T[]): Map<string, Paired<T>> {
  const out = new Map<string, Paired<T>>();
  const paired = pairEntries(slots.map((s) => ({ ...s, id: s.assignmentId }))) as unknown as Paired<T & { id: string }>[];
  for (const d of paired) {
    if (!d.main.employeeKey || !d.main.eventDate) continue;
    const key = `${d.main.employeeKey}|${d.main.eventDate}`;
    if (!out.has(key)) out.set(key, d);
  }
  return out;
}

/** One planned record for the person's day: pair 1 from the main row, pair 2
 *  from the linked row when there is one (it plans its own In/Out 2). */
export function crewDayPlan<T extends { plannedIn2?: string | null; plannedOut2?: string | null }>(d: Paired<T>): T {
  return d.linked ? { ...d.main, plannedIn2: d.linked.plannedIn2, plannedOut2: d.linked.plannedOut2 } : d.main;
}

/** The assignment behind one stored timesheet row: the line with its shift,
 *  else the main line. */
export function crewSlotForRow<T extends SlotLike>(d: Paired<T> | undefined, shiftId: string | null | undefined): T | null {
  if (!d) return null;
  return entriesOf(d).find((s) => (s.shiftId || null) === (shiftId || null)) ?? d.main;
}

/**
 * #5 (dev test 12/13): place newly added people where they sit on Assigned
 * Crew, without moving anyone already on the timesheet.
 *
 * `groups` are the new people's rows (main + linked), one group per person-day,
 * in Assigned Crew order; `crewOrder` is every person-day key
 * (`employeeKey|date`) in that same order. Each group goes right after the
 * nearest person above it on Assigned Crew who is already on the sheet, else
 * right before the nearest one below, else after the day's last row, else at
 * the end. Existing rows keep their order (John: "A, new people only").
 */
export function placeInCrewOrder<R extends { workDate?: string | null; employeeKey?: string | null }>(
  rows: R[], groups: R[][], crewOrder: string[],
): R[] {
  const keyOf = (r: R) => (r.employeeKey && r.workDate ? `${r.employeeKey}|${r.workDate}` : "");
  const out = rows.slice();
  for (const group of groups) {
    if (group.length === 0) continue;
    const key = keyOf(group[0]);
    const at = crewOrder.indexOf(key);
    let pos = -1;
    if (at >= 0) {
      for (let i = at - 1; i >= 0 && pos < 0; i--) {
        const last = out.map(keyOf).lastIndexOf(crewOrder[i]);
        if (last >= 0) pos = last + 1;
      }
      for (let i = at + 1; i < crewOrder.length && pos < 0; i++) {
        const first = out.map(keyOf).indexOf(crewOrder[i]);
        if (first >= 0) pos = first;
      }
    }
    if (pos < 0) {
      const lastOfDay = out.map((r) => r.workDate || "").lastIndexOf(group[0].workDate || "");
      pos = lastOfDay >= 0 ? lastOfDay + 1 : out.length;
    }
    out.splice(pos, 0, ...group);
  }
  return out;
}

// ─── #10 (dev test 12/13): keep the two lines in time order ──────────────────

const clockMin = (t: string | null | undefined): number | null => {
  const m = (t || "").match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
/** Minutes from `from` to the next time the clock reads `to` (0–1439). */
const gapMin = (from: number, to: number) => (to - from + 1440) % 1440;

export type DayTimes = { startTime?: string | null; endTime?: string | null; startTime2?: string | null; endTime2?: string | null };

/**
 * Line 1 should be the block worked first. If line 2 actually comes first,
 * swap the lines: position, specialty, shift and planned times all move
 * together; the rows keep their ids, name, Confirmed, Notes and order.
 *
 * "Comes first" is decided by which order leaves the smaller gap between the
 * blocks, so overnight work isn't swapped: 21:30–02:00 then 03:00–07:00 keeps
 * its order (1 h gap vs 14.5 h), while 20:30–02:00 with 12:00–20:30 swaps
 * (0 h gap the other way round). Each line uses its own planned times, else
 * the day's (line 1 = the day's first block, line 2 = its second). Nothing
 * moves unless both lines have a start and an end; a tie keeps the order.
 */
export function orderCrewLines(d: CrewDay, day: DayTimes): CrewDay {
  const p = crewPlanned(d);
  const in1 = p.plannedIn1 || day.startTime || "", out1 = p.plannedOut1 || day.endTime || "";
  const in2 = p.plannedIn2 || day.startTime2 || "", out2 = p.plannedOut2 || day.endTime2 || "";
  const [s1, e1, s2, e2] = [in1, out1, in2, out2].map(clockMin);
  if (s1 == null || e1 == null || s2 == null || e2 == null) return d;
  if (!(gapMin(e2, s1) < gapMin(e1, s2))) return d;
  if (!d.linked) {
    return { main: { ...d.main, plannedIn1: in2, plannedOut1: out2, plannedIn2: in1, plannedOut2: out1 }, linked: null };
  }
  const [r1, r2] = crewLines(d);
  return {
    main: { ...d.main, ...r2, plannedIn1: in2, plannedOut1: out2 },
    linked: { ...d.linked, ...r1, plannedIn2: in1, plannedOut2: out1 },
  };
}
