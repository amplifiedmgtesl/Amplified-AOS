import { describe, expect, it } from "vitest";
import type { JobRequestAssignment } from "@/lib/store/types";
import { dayTabName } from "@/lib/storage/crew-roster-schema";
import {
  EXTRA_STATUS, layoutDaySeats, planSheetCrew, roleKey, rowsToDelete, type SheetCrewRow,
} from "@/lib/storage/crew-roster-layout";

const R = { positionId: "rig", specialtyId: "up", shiftId: "in" };
const S = { positionId: "stage", specialtyId: "hand", shiftId: "in" };

describe("day tab names", () => {
  it("names tabs MMDD and keeps them unique", () => {
    const taken = new Set<string>();
    expect(dayTabName("2026-07-03", taken)).toBe("0703");
    expect(dayTabName("2027-07-03", taken)).toBe("0703 2027");
    expect(dayTabName("2027-07-03", taken)).toBe("0703 (2)");
  });
});

describe("export: seats grouped by role", () => {
  const byName = (a: typeof R, b: typeof R) => roleKey(a).localeCompare(roleKey(b));
  it("fills needed seats in crew order, then open seats, then extras", () => {
    const groups = layoutDaySeats(
      [{ ...R, status: "" }, { ...R, status: "" }, { ...S, status: "" }],
      [
        { ...S, item: "s2", sortOrder: 2, filled: true },
        { ...S, item: "s1", sortOrder: 1, filled: true },
        { ...R, item: "r1", sortOrder: 0, filled: true },
      ],
      byName,
    );
    expect(groups.map((g) => [g.role.positionId, g.needed, g.assigned])).toEqual([["rig", 2, 1], ["stage", 1, 2]]);
    expect(groups[0].rows).toEqual([{ item: "r1", status: "" }, { item: null, status: "" }]);
    expect(groups[1].rows).toEqual([{ item: "s1", status: "" }, { item: "s2", status: EXTRA_STATUS }]);
  });
  it("#16: a seat with no shift takes a person on any shift (quote seats)", () => {
    const L = { positionId: "stage", specialtyId: "labor", shiftId: "" };
    const groups = layoutDaySeats(
      [{ ...L, status: "" }, { ...L, status: "" }, { ...L, status: "" }],
      [
        { ...L, shiftId: "t1", item: "brian", sortOrder: 0, filled: true },
        { ...L, item: "aaron", sortOrder: 1, filled: true },
      ],
      byName,
    );
    // One group, 2 of 3 filled — not "1 over" plus "2 short".
    expect(groups.map((g) => [g.role.shiftId, g.needed, g.assigned])).toEqual([["", 3, 2]]);
    expect(groups[0].rows).toEqual([
      { item: "brian", status: "", shiftId: "t1" }, { item: "aaron", status: "" }, { item: null, status: "" },
    ]);
  });
  it("#16: a shifted person keeps their own seat when one exists", () => {
    const L = { positionId: "stage", specialtyId: "labor", shiftId: "" };
    const groups = layoutDaySeats(
      [{ ...L, status: "" }, { ...L, shiftId: "t1", status: "" }],
      [{ ...L, shiftId: "t1", item: "brian", sortOrder: 0, filled: true }],
      byName,
    );
    expect(groups.map((g) => [g.role.shiftId, g.needed, g.assigned])).toEqual([["", 1, 0], ["t1", 1, 1]]);
  });
  it("an open AOS seat counts as a seat but not as assigned", () => {
    const [g] = layoutDaySeats([{ ...R, status: "" }], [{ ...R, item: "blank", sortOrder: 0, filled: false }], byName);
    expect([g.needed, g.assigned, g.rows.length]).toEqual([1, 0, 1]);
  });
});

describe("import: rows to person-days", () => {
  const row = (p: Partial<SheetCrewRow> = {}): SheetCrewRow => ({
    ...R, sheet: "0703", rowNumber: 2, dayId: "d1", employeeKey: "e1", employeeName: "Pat",
    startTime: "", endTime: "", confirmed: false, reminder: false, notes: "", ...p,
  });
  const days = new Map([["d1", { startTime: "08:00", endTime: "12:00", startTime2: "13:00", endTime2: "17:00" }]]);
  let n = 0;
  const newId = () => `new-${++n}`;
  const asg = (id: string, p: Partial<JobRequestAssignment> = {}): JobRequestAssignment => ({
    id, jobRequestDayId: "d1", employeeKey: "e1", ...R, sortOrder: 3, confirmed: false, ...p,
  });

  it("two roles become line 1 and a linked line 2, times compared with each window", () => {
    const p = planSheetCrew(
      [row({ confirmed: true, notes: "gate 4" }), row({ ...S, rowNumber: 9, startTime: "14:00", reminder: true, notes: "gate 4" })],
      [], days, newId,
    );
    expect(p.skipped).toEqual([]);
    expect(p.days).toHaveLength(1);
    const { main, linked } = p.days[0];
    expect(main).toMatchObject({ positionId: "rig", confirmed: true, reminderSent: true, notes: "gate 4", plannedIn1: undefined });
    expect(linked).toMatchObject({ positionId: "stage", linkedToId: main.id, confirmed: true, plannedIn2: "14:00", plannedOut2: "17:00", notes: undefined });
    expect(p.ownTimes).toBe(1);
  });

  it("reuses ids and keeps line 1 on the role the person already had there", () => {
    const existing = [asg("m", { ...S }), asg("l", { ...R, linkedToId: "m" })];
    const p = planSheetCrew([row(), row({ ...S, rowNumber: 3 })], existing, days, newId);
    expect(p.days[0].main).toMatchObject({ id: "m", positionId: "stage", sortOrder: 3 });
    expect(p.days[0].linked).toMatchObject({ id: "l", positionId: "rig", linkedToId: "m" });
    expect(rowsToDelete(existing, p.days)).toEqual([]);
  });

  it("one row folds a linked role away and keeps the second pair", () => {
    const existing = [asg("m"), asg("l", { ...S, linkedToId: "m", plannedIn2: "18:00", plannedOut2: "22:00" })];
    const p = planSheetCrew([row()], existing, days, newId);
    expect(p.days[0].linked).toBeNull();
    expect(p.days[0].main).toMatchObject({ id: "m", plannedIn2: "18:00", plannedOut2: "22:00" });
    expect(rowsToDelete(existing, p.days)).toEqual(["l"]);
  });

  it("skips a repeated role and a third row, with reasons", () => {
    const p = planSheetCrew(
      [row(), row({ rowNumber: 3 }), row({ ...S, rowNumber: 4 }), row({ ...S, shiftId: "out", rowNumber: 5 })],
      [], days, newId,
    );
    expect(p.skipped.map((s) => [s.rowNumber, s.reason])).toEqual([
      [3, "same person and role twice on this day"],
      [5, "a third row for this person on this day — two roles a day at most"],
    ]);
    expect(p.days[0].linked?.positionId).toBe("stage");
  });

  it("new people go after the people already on the day; gone people are deleted, linked rows first", () => {
    const existing = [asg("m", { employeeKey: "e9" }), asg("l", { ...S, employeeKey: "e9", linkedToId: "m" }), asg("k", { employeeKey: "e1", sortOrder: 0 })];
    const p = planSheetCrew([row({ employeeKey: "e2" }), row()], existing, days, newId);
    expect(p.days.map((d) => [d.main.employeeKey, d.main.sortOrder])).toEqual([["e2", 4], ["e1", 0]]);
    expect(rowsToDelete(existing, p.days)).toEqual(["l", "m"]);
  });

  it("an unreadable time warns and falls back to the day", () => {
    const p = planSheetCrew([row({ startTime: null })], [], days, newId);
    expect(p.days[0].main.plannedIn1).toBeUndefined();
    expect(p.warnings[0]).toContain("Pat (0703)");
  });
});
