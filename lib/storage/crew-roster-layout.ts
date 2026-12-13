/**
 * Crew-roster spreadsheet v2 (#126): the pure parts of the day-tab layout.
 *
 *   layoutDaySeats  — export: one day's seats grouped by role, filled first
 *   planSheetCrew   — import: a day tab's rows → one person-day each, with a
 *                     linked row when the person has a second role that day
 *
 * No DB, no ExcelJS. Tested in tests/store/crew-roster-layout.test.ts.
 */

import type { JobRequestAssignment, JobRequestDay } from "@/lib/store/types";
import { pairCrew, sameCrewRole, type CrewDay } from "@/lib/timekeeping/crew-day";
import { resolveRowTimes } from "./crew-roster-times";

// ─── Export ─────────────────────────────────────────────────────────────────

export type SeatRole = { positionId: string; specialtyId: string; shiftId: string };
export const roleKey = (r: SeatRole) => `${r.positionId}|${r.specialtyId}|${r.shiftId}`;

export type SeatTarget = SeatRole & { status: string };
export type SeatFill<T> = SeatRole & { item: T; sortOrder: number; filled: boolean };

export type SeatGroup<T> = {
  role: SeatRole;
  needed: number;
  assigned: number;
  /** Filled seats first (in Assigned Crew order), then open ones. `shiftId`
   *  is the person's own shift when it differs from the group's (a person
   *  with a shift filling a seat that has none). */
  rows: { item: T | null; status: string; shiftId?: string }[];
};

export const EXTRA_STATUS = "Extra — beyond current requirement";

/** Group one day's seats by role. Each needed seat takes one assignment row of
 *  the same role; rows beyond what's needed are marked Extra. */
export function layoutDaySeats<T>(
  targets: SeatTarget[],
  fills: SeatFill<T>[],
  compareRoles: (a: SeatRole, b: SeatRole) => number,
): SeatGroup<T>[] {
  const groups = new Map<string, { role: SeatRole; targets: SeatTarget[]; fills: SeatFill<T>[] }>();
  const groupFor = (r: SeatRole) => {
    const k = roleKey(r);
    let g = groups.get(k);
    if (!g) {
      g = { role: { positionId: r.positionId, specialtyId: r.specialtyId, shiftId: r.shiftId }, targets: [], fills: [] };
      groups.set(k, g);
    }
    return g;
  };
  for (const t of targets) groupFor(t).targets.push(t);
  for (const f of fills) groupFor(f).fills.push(f);

  // #16 (dev test 12/13): a seat with no shift (quote lines carry none) takes
  // anyone in that position and specialty, whatever their shift, before they
  // count as "over" in a group of their own.
  for (const open of groups.values()) {
    if (open.role.shiftId) continue;
    let spare = open.targets.length - open.fills.length;
    for (const g of groups.values()) {
      if (spare <= 0) break;
      if (!g.role.shiftId || g.role.positionId !== open.role.positionId || g.role.specialtyId !== open.role.specialtyId) continue;
      const sorted = [...g.fills].sort((a, b) => a.sortOrder - b.sortOrder);
      const extras = sorted.slice(g.targets.length, g.targets.length + spare);
      if (extras.length === 0) continue;
      g.fills = g.fills.filter((f) => !extras.includes(f));
      open.fills.push(...extras);
      spare -= extras.length;
    }
  }
  for (const [k, g] of groups) if (g.targets.length === 0 && g.fills.length === 0) groups.delete(k);

  return [...groups.values()]
    .sort((a, b) => compareRoles(a.role, b.role))
    .map((g) => {
      const fills = [...g.fills].sort((a, b) => a.sortOrder - b.sortOrder);
      const rows: SeatGroup<T>["rows"] = fills.map((f, i) => ({
        item: f.item as T | null,
        status: i < g.targets.length ? g.targets[i].status : EXTRA_STATUS,
        ...(f.shiftId !== g.role.shiftId ? { shiftId: f.shiftId } : {}),
      }));
      for (let i = fills.length; i < g.targets.length; i++) rows.push({ item: null, status: g.targets[i].status });
      return { role: g.role, needed: g.targets.length, assigned: fills.filter((f) => f.filled).length, rows };
    });
}

// ─── Import ─────────────────────────────────────────────────────────────────

/** One sheet row, already resolved to ids (person, role). */
export type SheetCrewRow = SeatRole & {
  sheet: string;
  rowNumber: number;
  dayId: string;
  employeeKey: string;
  employeeName: string;
  /** HH:MM; "" = blank cell, null = not readable as a time. */
  startTime: string | null;
  endTime: string | null;
  confirmed: boolean;
  reminder: boolean;
  notes: string;
};

export type SheetSkip = { sheet: string; dayId: string; rowNumber: number; employeeName: string; reason: string };

export type SheetCrewPlan = {
  days: CrewDay[];
  skipped: SheetSkip[];
  warnings: string[];
  /** Lines whose In/Out differ from the day's. */
  ownTimes: number;
};

type DayTimes = Pick<JobRequestDay, "startTime" | "endTime" | "startTime2" | "endTime2">;

/**
 * Turn the sheet's rows into one person-day each. A person's first two rows on
 * a day with different roles become line 1 and line 2 (a linked row). A third
 * row, or a second row with the same role, is skipped with a reason.
 *
 * Ids are reused per person and day, so a re-import updates in place. Line 1 is
 * the row whose role matches the person's current line 1, else the first row.
 * Existing people keep their place in Assigned Crew; new people go after them.
 */
export function planSheetCrew(
  rows: SheetCrewRow[],
  existing: JobRequestAssignment[],
  days: Map<string, DayTimes>,
  newId: () => string,
): SheetCrewPlan {
  const plan: SheetCrewPlan = { days: [], skipped: [], warnings: [], ownTimes: 0 };
  const key = (dayId: string, emp: string) => `${dayId}|${emp}`;

  const current = new Map<string, CrewDay>();
  const nextOrder = new Map<string, number>();
  for (const d of pairCrew(existing)) {
    const day = d.main.jobRequestDayId;
    nextOrder.set(day, Math.max(nextOrder.get(day) ?? 0, (d.main.sortOrder ?? 0) + 1, (d.linked?.sortOrder ?? 0) + 1));
    if (d.main.employeeKey && !current.has(key(day, d.main.employeeKey))) current.set(key(day, d.main.employeeKey), d);
  }

  const byPerson = new Map<string, SheetCrewRow[]>();
  for (const r of rows) {
    const k = key(r.dayId, r.employeeKey);
    const list = byPerson.get(k) ?? [];
    list.push(r);
    byPerson.set(k, list);
  }

  const skip = (r: SheetCrewRow, reason: string) =>
    plan.skipped.push({ sheet: r.sheet, dayId: r.dayId, rowNumber: r.rowNumber, employeeName: r.employeeName, reason });

  for (const [k, list] of byPerson) {
    const kept: SheetCrewRow[] = [];
    for (const r of list) {
      if (kept.some((x) => sameCrewRole(x, r))) skip(r, "same person and role twice on this day");
      else if (kept.length === 2) skip(r, "a third row for this person on this day — two roles a day at most");
      else kept.push(r);
    }

    const was = current.get(k);
    if (was && kept.length === 2 && sameCrewRole(kept[1], was.main) && !sameCrewRole(kept[0], was.main)) kept.reverse();
    const [one, two] = kept;
    const day = days.get(one.dayId) ?? {};

    const t1 = resolveRowTimes(one.startTime, one.endTime, { startTime: day.startTime, endTime: day.endTime });
    const t2 = two ? resolveRowTimes(two.startTime, two.endTime, { startTime: day.startTime2, endTime: day.endTime2 }) : null;
    for (const [r, t] of [[one, t1], [two, t2]] as const) {
      if (!r || !t) continue;
      if (t.plannedIn1 || t.plannedOut1) plan.ownTimes++;
      if (t.warning) plan.warnings.push(`${r.employeeName} (${r.sheet}): ${t.warning}.`);
    }

    // One row now: keep the second pair the person already had.
    const oldTwo = was ? (was.linked ?? was.main) : null;
    let order = was?.main.sortOrder;
    if (order == null) {
      order = nextOrder.get(one.dayId) ?? 0;
      nextOrder.set(one.dayId, order + 1);
    }
    const notes = [...new Set(kept.map((r) => r.notes.trim()).filter(Boolean))].join("; ");
    const confirmed = kept.some((r) => r.confirmed);

    const main: JobRequestAssignment = {
      id: was?.main.id || newId(),
      jobRequestDayId: one.dayId,
      employeeKey: one.employeeKey,
      positionId: one.positionId || undefined,
      specialtyId: one.specialtyId || undefined,
      shiftId: one.shiftId || undefined,
      linkedToId: null,
      confirmed,
      reminderSent: kept.some((r) => r.reminder),
      notes: notes || undefined,
      sortOrder: order,
      plannedIn1: t1.plannedIn1,
      plannedOut1: t1.plannedOut1,
      plannedIn2: two ? undefined : oldTwo?.plannedIn2,
      plannedOut2: two ? undefined : oldTwo?.plannedOut2,
    };
    const linked: JobRequestAssignment | null = two && t2
      ? {
          id: was?.linked?.id || newId(),
          jobRequestDayId: one.dayId,
          employeeKey: one.employeeKey,
          positionId: two.positionId || undefined,
          specialtyId: two.specialtyId || undefined,
          shiftId: two.shiftId || undefined,
          linkedToId: main.id,
          confirmed,
          reminderSent: false,
          notes: undefined,
          sortOrder: order,
          plannedIn1: undefined,
          plannedOut1: undefined,
          plannedIn2: t2.plannedIn1,
          plannedOut2: t2.plannedOut1,
        }
      : null;
    plan.days.push({ main, linked });
  }
  return plan;
}

/** Ids of existing rows the import no longer wants, linked rows first. */
export function rowsToDelete(existing: JobRequestAssignment[], keep: CrewDay[]): string[] {
  const wanted = new Set(keep.flatMap((d) => (d.linked ? [d.main.id, d.linked.id] : [d.main.id])));
  return existing
    .filter((a) => !wanted.has(a.id))
    .sort((a, b) => Number(!a.linkedToId) - Number(!b.linkedToId))
    .map((a) => a.id);
}
