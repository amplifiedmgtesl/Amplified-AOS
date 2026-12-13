import { describe, it, expect } from "vitest";
import { placeInCrewOrder } from "@/lib/timekeeping/crew-day";

const r = (k: string, d = "2026-07-04", id = k) => ({ id, employeeKey: k, workDate: d });
const ids = (rows: { id: string }[]) => rows.map((x) => x.id);
const order = (...ks: string[]) => ks.map((k) => `${k}|2026-07-04`);

describe("placeInCrewOrder (#5)", () => {
  it("puts a new first-on-crew person at the top of the day", () => {
    const out = placeInCrewOrder([r("b"), r("c")], [[r("a"), r("a", "2026-07-04", "a2")]], order("a", "b", "c"));
    expect(ids(out)).toEqual(["a", "a2", "b", "c"]);
  });
  it("puts a middle person after the one above them", () => {
    expect(ids(placeInCrewOrder([r("a"), r("c")], [[r("b")]], order("a", "b", "c")))).toEqual(["a", "b", "c"]);
  });
  it("never moves people already on the sheet", () => {
    // Timekeeping has its own order c, a; b sits after a on Assigned Crew.
    expect(ids(placeInCrewOrder([r("c"), r("a")], [[r("b")]], order("a", "b", "c")))).toEqual(["c", "a", "b"]);
  });
  it("chains several new people in crew order", () => {
    expect(ids(placeInCrewOrder([r("c")], [[r("a")], [r("b")]], order("a", "b", "c")))).toEqual(["a", "b", "c"]);
  });
  it("keeps other days' rows where they are and appends a new day at the end", () => {
    const out = placeInCrewOrder([r("x", "2026-07-03"), r("y", "2026-07-04")], [[r("z", "2026-12-13")]], ["z|2026-12-13"]);
    expect(ids(out)).toEqual(["x", "y", "z"]);
  });
});
