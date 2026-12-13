import { describe, expect, it } from "vitest";
import type { JobRequestAssignment } from "@/lib/store/types";
import {
  copyCrewDays, crewByPersonDay, crewDayPlan, crewLines, crewSlotForRow, crewPlanned, editCrewPlanned, editCrewRole, editCrewShared,
  findCrewOnDay, moveCrewPerson, orderCrew, pairCrew, renumberCrew, replaceCrewDay, type CrewDay, type CrewEditContext,
} from "@/lib/timekeeping/crew-day";

const a = (id: string, patch: Partial<JobRequestAssignment> = {}): JobRequestAssignment => ({
  id, jobRequestDayId: "d1", employeeKey: `emp-${id}`,
  positionId: "pos-r", specialtyId: "up", shiftId: "in",
  confirmed: true, notes: "n", reminderSent: true, sortOrder: 0,
  plannedIn1: "08:00", plannedOut1: "12:00", plannedIn2: "13:00", plannedOut2: "17:00",
  ...patch,
});
let n = 0;
const ctx: CrewEditContext = { newId: () => `new-${++n}` };
const single = (r: JobRequestAssignment): CrewDay => ({ main: r, linked: null });

describe("line 2 on Assigned Crew", () => {
  it("stays one row while the role matches", () => {
    const r = editCrewRole(single(a("a")), 2, { shiftId: "in" }, ctx);
    expect(r.day.linked).toBeNull();
  });

  it("splits off with the second planned pair; name/confirmed/notes stay on the main row", () => {
    const { day } = editCrewRole(single(a("a")), 2, { shiftId: "out" }, ctx);
    expect(day.main).toMatchObject({ shiftId: "in", plannedIn1: "08:00", plannedIn2: undefined, plannedOut2: undefined, notes: "n" });
    expect(day.linked).toMatchObject({
      linkedToId: "a", shiftId: "out", employeeKey: "emp-a",
      plannedIn1: undefined, plannedOut1: undefined, plannedIn2: "13:00", plannedOut2: "17:00",
      notes: undefined, reminderSent: false,
    });
    expect(crewPlanned(day)).toEqual({ plannedIn1: "08:00", plannedOut1: "12:00", plannedIn2: "13:00", plannedOut2: "17:00" });
  });

  it("folds back, keeping the second pair", () => {
    const split = editCrewRole(single(a("a")), 2, { positionId: "pos-s", specialtyId: undefined }, ctx).day;
    const back = editCrewRole(split, 2, { positionId: "pos-r", specialtyId: "up" }, ctx);
    expect(back.removedId).toBe(split.linked!.id);
    expect(back.day.linked).toBeNull();
    expect(back.day.main).toMatchObject({ plannedIn2: "13:00", plannedOut2: "17:00" });
  });

  it("line 2 follows line 1's shift when it hadn't changed its own, and folds when line 1 matches it", () => {
    const split = editCrewRole(single(a("a")), 2, { positionId: "pos-s" }, ctx).day;
    const moved = editCrewRole(split, 1, { shiftId: "out" }, ctx).day;
    expect(crewLines(moved).map((r) => r.shiftId)).toEqual(["out", "out"]);
    const r = editCrewRole(moved, 1, { positionId: "pos-s" }, ctx);
    expect(r.removedId).toBe(split.linked!.id);
    expect(r.day.main).toMatchObject({ positionId: "pos-s", shiftId: "out" });
  });

  it("line 2 keeps its own position when line 1's changes", () => {
    const split = editCrewRole(single(a("a")), 2, { positionId: "pos-s" }, ctx).day;
    const r = editCrewRole(split, 1, { positionId: "pos-f" }, ctx).day;
    expect(crewLines(r).map((x) => x.positionId)).toEqual(["pos-f", "pos-s"]);
  });

  it("planned times land on the row that owns them", () => {
    const split = editCrewRole(single(a("a")), 2, { shiftId: "out" }, ctx).day;
    const r = editCrewPlanned(split, { plannedIn1: "07:00", plannedOut2: "18:00" });
    expect(r.main.plannedIn1).toBe("07:00");
    expect(r.main.plannedOut2).toBeUndefined();
    expect(r.linked!.plannedOut2).toBe("18:00");
    expect(editCrewPlanned(single(a("b")), { plannedOut2: "19:00" }).main.plannedOut2).toBe("19:00");
  });

  it("clearing a line 2 time (↺) clears it; leaving it out keeps it", () => {
    const split = editCrewRole(single(a("a")), 2, { shiftId: "out" }, ctx).day;
    const set = editCrewPlanned(split, { plannedIn2: "21:30", plannedOut2: "02:00" });
    const cleared = editCrewPlanned(set, { plannedIn2: undefined });
    expect(cleared.linked!.plannedIn2).toBeUndefined();
    expect(cleared.linked!.plannedOut2).toBe("02:00");
    const one = editCrewPlanned(single(a("b")), { plannedOut2: "19:00" });
    expect(editCrewPlanned(one, { plannedOut2: undefined }).main.plannedOut2).toBeUndefined();
    expect(editCrewPlanned(one, { plannedIn1: "07:00" }).main.plannedOut2).toBe("19:00");
  });

  it("person and Confirmed go on both rows, notes only on the main row", () => {
    const split = editCrewRole(single(a("a")), 2, { shiftId: "out" }, ctx).day;
    const r = editCrewShared(split, { employeeKey: "emp-z", confirmed: false, notes: "x" });
    expect(r.main).toMatchObject({ employeeKey: "emp-z", confirmed: false, notes: "x" });
    expect(r.linked).toMatchObject({ employeeKey: "emp-z", confirmed: false, notes: undefined });
  });
});

describe("person + day", () => {
  it("finds someone already on the day, ignoring other days and the row itself", () => {
    const rows = [a("a"), a("l", { linkedToId: "a", shiftId: "out", plannedIn1: undefined, plannedOut1: undefined }), a("b", { jobRequestDayId: "d2", employeeKey: "emp-a" })];
    expect(findCrewOnDay(rows, "emp-a", "d1")?.main.id).toBe("a");
    expect(findCrewOnDay(rows, "emp-a", "d1", "a")).toBeNull();
    expect(findCrewOnDay(rows, "emp-a", "d3")).toBeNull();
    expect(findCrewOnDay(rows, undefined, "d1")).toBeNull();
  });

  it("copies both lines to another day, blank times, and skips people already there", () => {
    const rows = [a("a"), a("l", { linkedToId: "a", shiftId: "out" }), a("b")];
    const target = [a("x", { jobRequestDayId: "d2", employeeKey: "emp-b" })];
    let i = 0;
    const r = copyCrewDays(pairCrew(rows), target, "d2", () => `c${i++}`, 5);
    expect(r.alreadyThere.map((d) => d.main.id)).toEqual(["b"]);
    expect(r.rows).toMatchObject([
      { id: "c0", linkedToId: null, jobRequestDayId: "d2", confirmed: false, plannedIn1: undefined, plannedIn2: undefined, sortOrder: 5 },
      { id: "c1", linkedToId: "c0", shiftId: "out", sortOrder: 6 },
    ]);
  });
});

describe("order", () => {
  const rows = [
    a("a", { sortOrder: 0 }), a("b", { sortOrder: 1 }),
    a("bl", { linkedToId: "b", shiftId: "out", sortOrder: 2 }), a("c", { sortOrder: 3 }),
    a("z", { jobRequestDayId: "d2", sortOrder: 0 }),
  ];
  it("moves both lines together and stays inside the day", () => {
    expect(moveCrewPerson(rows, "b", "a").map((r) => r.id)).toEqual(["b", "bl", "a", "c", "z"]);
    expect(moveCrewPerson(rows, "a", null).map((r) => r.id)).toEqual(["b", "bl", "c", "a", "z"]);
    expect(moveCrewPerson(rows, "a", "z")).toBe(rows);
  });
  it("renumbers per day and reports only changed rows", () => {
    const { rows: out, changed } = renumberCrew(moveCrewPerson(rows, "c", "a"));
    expect(out.map((r) => [r.id, r.sortOrder])).toEqual([["c", 0], ["a", 1], ["b", 2], ["bl", 3], ["z", 0]]);
    expect(changed.map((r) => r.id)).toEqual(["c", "a", "b", "bl"]);
  });
  it("renumbers only the given day, leaving the others as saved", () => {
    const other = [...rows, a("y", { jobRequestDayId: "d2", sortOrder: 7 })];
    const { rows: out, changed } = renumberCrew(moveCrewPerson(other, "c", "a"), "d1");
    expect(out.find((r) => r.id === "y")!.sortOrder).toBe(7);
    expect(changed.every((r) => r.jobRequestDayId === "d1")).toBe(true);
  });
});

describe("replace + order", () => {
  it("drops a folded-away linked row and keeps the person's place", () => {
    const rows = [a("a"), a("b"), a("bl", { linkedToId: "b", shiftId: "out" }), a("c")];
    const folded = editCrewRole(pairCrew(rows)[1], 2, { shiftId: "in" }, ctx).day;
    expect(replaceCrewDay(rows, "b", folded).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
  it("orders by sort_order, keeping ties in list order", () => {
    const rows = [a("a", { sortOrder: 2 }), a("b", { sortOrder: 1 }), a("c", { sortOrder: 1 })];
    expect(orderCrew(rows).map((r) => r.id)).toEqual(["b", "c", "a"]);
  });
});

describe("crew seen from the timesheet", () => {
  const slot = (assignmentId: string, p: Partial<{ linkedToId: string | null; employeeKey: string | null; eventDate: string; shiftId: string | null; plannedIn1: string | null; plannedIn2: string | null; plannedOut2: string | null }> = {}) => ({
    assignmentId, linkedToId: null, employeeKey: "e1", eventDate: "2026-12-05", shiftId: "in",
    plannedIn1: "08:00", plannedIn2: null, plannedOut2: null, ...p,
  });
  it("pairs a person's two lines and merges the plan", () => {
    const m = crewByPersonDay([slot("l", { linkedToId: "a", shiftId: "out", plannedIn1: null, plannedIn2: "18:00", plannedOut2: "23:00" }), slot("a"), slot("b", { employeeKey: null })]);
    expect([...m.keys()]).toEqual(["e1|2026-12-05"]);
    const d = m.get("e1|2026-12-05")!;
    expect(crewDayPlan(d)).toMatchObject({ assignmentId: "a", plannedIn1: "08:00", plannedIn2: "18:00", plannedOut2: "23:00" });
    expect(crewSlotForRow(d, "out")?.assignmentId).toBe("l");
    expect(crewSlotForRow(d, "other")?.assignmentId).toBe("a");
    expect(crewSlotForRow(undefined, "in")).toBeNull();
  });
});
