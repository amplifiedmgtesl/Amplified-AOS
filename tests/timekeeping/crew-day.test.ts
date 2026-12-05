import { describe, expect, it } from "vitest";
import type { JobRequestAssignment } from "@/lib/store/types";
import {
  copyCrewDays, crewLines, crewPlanned, editCrewPlanned, editCrewRole, editCrewShared,
  findCrewOnDay, moveCrewPerson, pairCrew, renumberCrew, type CrewDay, type CrewEditContext,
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

  it("the person goes on both rows, confirmed and notes only on the main row", () => {
    const split = editCrewRole(single(a("a")), 2, { shiftId: "out" }, ctx).day;
    const r = editCrewShared(split, { employeeKey: "emp-z", confirmed: false, notes: "x" });
    expect(r.main).toMatchObject({ employeeKey: "emp-z", confirmed: false, notes: "x" });
    expect(r.linked).toMatchObject({ employeeKey: "emp-z", notes: undefined });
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
});
