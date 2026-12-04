import { describe, expect, it } from "vitest";
import type { TimeEntry } from "@/lib/store/types";
import { blankTimeEntry, computeTimeEntry } from "@/lib/store/timekeeping";
import {
  copyDays, dayHours, dayLocked, dayStatus, dayTimes, editRole, editShared, editTimes, entriesOf,
  findPersonOnDay, flattenDays, mergePlannedSlots, movePerson, pairEntries, replaceDay, sameRole,
  workedEntries, type EditContext, type PersonDay,
} from "@/lib/timekeeping/person-day";

const row = (id: string, patch: Partial<TimeEntry> = {}): TimeEntry => computeTimeEntry({
  ...blankTimeEntry(id),
  mealBreak1Minutes: 0, lunchMinutes: 0,
  employeeKey: `emp-${id}`, firstName: id, lastName: "X", workDate: "2026-12-04",
  position: "Rigger", positionId: "pos-r", specialtyId: "up", shiftId: "in",
  status: "planned",
  ...patch,
});
let n = 0;
const ctx: EditContext = { newId: () => `new-${++n}` };
const single = (r: TimeEntry): PersonDay => ({ main: r, linked: null });
const worked = row("a", { timeIn1: "08:00", timeOut1: "12:00", timeIn2: "13:00", timeOut2: "17:00", status: "submitted" });

describe("pairEntries", () => {
  it("folds a linked row into its main row and keeps main-row order", () => {
    const rows = [row("l", { linkedToId: "b" }), row("a"), row("b")];
    const days = pairEntries(rows);
    expect(days.map((d) => d.main.id)).toEqual(["a", "b"]);
    expect(days[1].linked?.id).toBe("l");
    expect(flattenDays(days).map((r) => r.id)).toEqual(["a", "b", "l"]);
  });
  it("never hides a linked row whose main row isn't loaded", () => {
    expect(pairEntries([row("l", { linkedToId: "gone" })]).map((d) => d.main.id)).toEqual(["l"]);
  });
});

describe("line 2", () => {
  it("stays on one row while everything matches", () => {
    const r = editRole(single(worked), 2, { shiftId: "in" }, ctx);
    expect(r.day.linked).toBeNull();
    expect(r.day.main).toBe(worked);
  });

  it("splits off its own row with its times, and no hours are lost or doubled", () => {
    const { day, removedId } = editRole(single(worked), 2, { shiftId: "out" }, ctx);
    expect(removedId).toBeNull();
    expect(day.linked).toMatchObject({ linkedToId: "a", shiftId: "out", timeIn1: "", timeOut1: "", timeIn2: "13:00", timeOut2: "17:00", totalHours: 4, status: "submitted" });
    expect(day.main).toMatchObject({ shiftId: "in", timeIn1: "08:00", timeIn2: "", timeOut2: "", totalHours: 4 });
    expect(dayHours(day).totalHours).toBe(8);
    expect(dayTimes(day)).toEqual({ timeIn1: "08:00", timeOut1: "12:00", timeIn2: "13:00", timeOut2: "17:00" });
  });

  it("folds back to exactly one row when it matches again", () => {
    const split = editRole(single(worked), 2, { shiftId: "out" }, ctx).day;
    const back = editRole(split, 2, { shiftId: "in" }, ctx);
    expect(back.removedId).toBe(split.linked!.id);
    expect(back.day.linked).toBeNull();
    expect(back.day.main).toMatchObject({ timeIn2: "13:00", timeOut2: "17:00", totalHours: 8, status: "submitted" });
  });

  it("folds when LINE 1 is changed to match it", () => {
    const split = editRole(single(worked), 2, { shiftId: "out" }, ctx).day;
    const r = editRole(split, 1, { shiftId: "out" }, ctx);
    expect(r.removedId).toBe(split.linked!.id);
    expect(r.day.main).toMatchObject({ shiftId: "out", totalHours: 8 });
  });

  it("keeps the second meal with the second pair", () => {
    const split = editRole(single(computeTimeEntry({ ...worked, mealBreak1Minutes: 30, mealBreak2Minutes: 60 })), 2, { shiftId: "out" }, ctx).day;
    expect(split.main.totalHours).toBe(3.5);
    expect(split.linked!.totalHours).toBe(3);
    expect(editRole(split, 2, { shiftId: "in" }, ctx).day.main.totalHours).toBe(6.5);
  });

  it("follows line 1's position when only its shift was changed", () => {
    const split = editRole(single(worked), 2, { shiftId: "out" }, ctx).day;
    const r = editRole(split, 1, { position: "Stagehand", positionId: "pos-s", specialtyId: null }, ctx).day;
    expect(r.linked).toMatchObject({ position: "Stagehand", positionId: "pos-s", specialtyId: null, shiftId: "out" });
    expect(editRole(r, 1, { specialtyId: "hand" }, ctx).day.linked!.specialtyId).toBe("hand");
  });

  it("does not follow a position that was changed on line 2", () => {
    const split = editRole(single(worked), 2, { position: "Stagehand", positionId: "pos-s", specialtyId: "hand" }, ctx).day;
    const r = editRole(split, 1, { specialtyId: "down" }, ctx).day;
    expect(r.linked).toMatchObject({ positionId: "pos-s", specialtyId: "hand" });
  });

  it("reprices only the row whose specialty changed", () => {
    const reprice = (r: TimeEntry) => ({ ...r, billStdRate: r.specialtyId === "hand" ? 30 : 60 });
    const d = editRole(single({ ...worked, billStdRate: 60 }), 2, { positionId: "pos-s", specialtyId: "hand" }, { ...ctx, reprice }).day;
    expect(d.main.billTotal).toBe(240);
    expect(d.linked!.billTotal).toBe(120);
  });

  it("treats a blank specialty as the one it will be stored as", () => {
    const resolveSpecialty = (p?: string | null, s?: string | null) => s || (p === "pos-r" ? "up" : null);
    expect(sameRole({ positionId: "pos-r", specialtyId: null, shiftId: "in" }, worked, { resolveSpecialty })).toBe(true);
    expect(editRole(single(worked), 2, { specialtyId: null }, { ...ctx, resolveSpecialty }).day.linked).toBeNull();
  });

  it("leaves staff-app rows alone", () => {
    expect(editRole(single({ ...worked, userId: "u" }), 2, { shiftId: "out" }, ctx).day.linked).toBeNull();
  });

  it("doesn't carry an invoice or payroll link onto the new row", () => {
    const d = editRole(single({ ...worked, payrollRunId: "p", invoiceLineId: "i" }), 2, { shiftId: "out" }, ctx).day;
    expect(d.linked).toMatchObject({ invoiceLineId: null, payrollRunId: null });
  });
});

describe("statuses", () => {
  const planned = editRole(single(row("a")), 2, { shiftId: "out" }, ctx).day;

  it("both halves stay Planned until someone works", () => {
    expect(entriesOf(planned).map((r) => r.status)).toEqual(["planned", "planned"]);
    expect(dayStatus(planned)).toBe("planned");
  });
  it("working one half makes the day Pending and leaves the other Planned", () => {
    const d = editTimes(planned, { timeIn1: "08:00", timeOut1: "12:00" });
    expect(entriesOf(d).map((r) => r.status)).toEqual(["submitted", "planned"]);
    expect(dayStatus(d)).toBe("submitted");
    expect(workedEntries(d).map((r) => r.id)).toEqual(["a"]);
  });
  it("working only the second half counts too", () => {
    const d = editTimes(planned, { timeIn2: "22:00", timeOut2: "02:00" });
    expect(entriesOf(d).map((r) => r.status)).toEqual(["planned", "submitted"]);
    expect(dayStatus(d)).toBe("submitted");
    expect(dayHours(d).totalHours).toBe(4);
  });
  it("clearing a half's time puts it back to Planned", () => {
    const both = editTimes(planned, { timeIn1: "08:00", timeIn2: "13:00" });
    expect(editTimes(both, { timeIn2: "" }).linked!.status).toBe("planned");
  });
  it("reads Approved when the worked half is, and locks", () => {
    const d = editTimes(planned, { timeIn1: "08:00", timeOut1: "12:00" });
    const ok = { ...d, main: { ...d.main, status: "approved" } };
    expect(dayStatus(ok)).toBe("approved");
    expect(dayLocked(ok)).toBe(true);
  });
  it("is still waiting while one worked half is", () => {
    const d = editTimes(planned, { timeIn1: "08:00", timeIn2: "13:00" });
    expect(dayStatus({ ...d, main: { ...d.main, status: "approved" } })).toBe("submitted");
  });
  it("No Show covers both, and a late punch lifts only the half worked", () => {
    const ns = editShared(planned, { status: "no_show" });
    expect(dayStatus(ns)).toBe("no_show");
    expect(dayStatus(editTimes(ns, { timeIn2: "13:00" }))).toBe("submitted");
  });
  it("folding keeps the worked half's status", () => {
    const d = editTimes(planned, { timeIn2: "13:00", timeOut2: "17:00" });
    expect(editRole(d, 2, { shiftId: "in" }, ctx).day.main.status).toBe("submitted");
  });
});

describe("times", () => {
  it("go to the right row", () => {
    const one = editTimes(single(row("a")), { timeIn2: "13:00", timeOut2: "15:00", mealBreak2Minutes: 30 });
    expect(one.main).toMatchObject({ timeIn2: "13:00", totalHours: 1.5 });
  });
});

describe("person + day", () => {
  const rows = flattenDays([editRole(single(worked), 2, { shiftId: "out" }, ctx).day, single(row("b"))]);
  it("finds someone already on the day, but not themselves", () => {
    expect(findPersonOnDay(rows, "emp-a", "2026-12-04")?.main.id).toBe("a");
    expect(findPersonOnDay(rows, "emp-a", "2026-12-04", "a")).toBeNull();
    expect(findPersonOnDay(rows, "emp-a", "2026-12-05")).toBeNull();
    expect(findPersonOnDay([row("x", { employeeKey: null })], null, "2026-12-04")).toBeNull();
  });
  it("moves both rows to another day", () => {
    const d = pairEntries(rows)[0];
    expect(entriesOf(editShared(d, { workDate: "2026-12-05" })).map((r) => r.workDate)).toEqual(["2026-12-05", "2026-12-05"]);
  });
  it("copies both lines to a new day, blank, and skips people already there", () => {
    let i = 0;
    const target = { workDate: "2026-12-05", isHoliday: false, holidayMultiplier: null };
    const existing = [...rows, row("b5", { employeeKey: "emp-b", workDate: "2026-12-05" })];
    const r = copyDays(pairEntries(rows), existing, target, () => `c${i++}`);
    expect(r.alreadyThere.map((d) => d.main.id)).toEqual(["b"]);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[1].linkedToId).toBe(r.rows[0].id);
    expect(r.rows.every((x) => x.status === "planned" && x.totalHours === 0 && !x.timeIn1 && !x.timeIn2)).toBe(true);
  });
  it("copies an old doubled person once", () => {
    let i = 0;
    const r = copyDays(pairEntries([row("a"), row("a2", { employeeKey: "emp-a", shiftId: "out" })]), [],
      { workDate: "2026-12-05", isHoliday: false, holidayMultiplier: null }, () => `c${i++}`);
    expect(r.rows).toHaveLength(1);
    expect(r.alreadyThere).toHaveLength(1);
  });
});

describe("order", () => {
  const split = editRole(single(worked), 2, { shiftId: "out" }, ctx).day;
  const rows = [...entriesOf(split), row("b"), row("c"), row("z", { workDate: "2026-12-05" })];
  const ids = (r: TimeEntry[]) => pairEntries(r).map((d) => d.main.id);
  it("moves both lines together", () => {
    const r = movePerson(rows, "a", "c");
    expect(ids(r)).toEqual(["b", "a", "c", "z"]);
    expect(r[2].linkedToId).toBe("a");
  });
  it("moves to the end of the day, not of the job", () => {
    expect(ids(movePerson(rows, "a", null))).toEqual(["b", "c", "a", "z"]);
  });
  it("won't move someone onto another day", () => {
    expect(movePerson(rows, "a", "z")).toBe(rows);
  });
  it("replaceDay keeps the place", () => {
    expect(ids(replaceDay(rows, "b", single(row("b", { lastName: "Y" }))))).toEqual(["a", "b", "c", "z"]);
  });
});

describe("mergePlannedSlots", () => {
  const day = { startTime: "08:00", endTime: "17:00", startTime2: null, endTime2: null };
  const none = { plannedIn1: null, plannedOut1: null, plannedIn2: null, plannedOut2: null };
  it("takes block 2 from the second shift's own times", () => {
    const r = mergePlannedSlots({ ...day, ...none }, { ...day, ...none, plannedIn1: "22:00", plannedOut1: "02:00" })!;
    expect([r.startTime, r.plannedIn2, r.plannedOut2]).toEqual(["08:00", "22:00", "02:00"]);
  });
  it("never schedules the day's first block twice", () => {
    const r = mergePlannedSlots({ ...day, ...none }, { ...day, ...none })!;
    expect([r.plannedIn2, r.startTime2]).toEqual([null, null]);
  });
  it("uses the one assignment when both lines share it", () => {
    const s = { ...day, ...none, plannedIn2: "18:00" };
    expect(mergePlannedSlots(s, s)).toBe(s);
    expect(mergePlannedSlots(s, null)).toBe(s);
  });
  it("plans nothing on line 1 when only line 2's shift was planned", () => {
    const r = mergePlannedSlots(null, { ...day, ...none, plannedIn1: "22:00", plannedOut1: "02:00" })!;
    expect([r.plannedIn1, r.startTime, r.plannedIn2]).toEqual([null, null, "22:00"]);
  });
});
