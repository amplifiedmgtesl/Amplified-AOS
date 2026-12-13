import { describe, it, expect } from "vitest";
import { orderCrewLines, type CrewDay } from "@/lib/timekeeping/crew-day";

const base = { jobRequestDayId: "d", employeeKey: "adam", confirmed: false, reminderSent: false, sortOrder: 0 } as any;
const day = (main: any, linked: any | null): CrewDay => ({
  main: { ...base, id: "m", linkedToId: null, ...main },
  linked: linked ? { ...base, id: "l", linkedToId: "m", ...linked } : null,
});

describe("orderCrewLines (#10)", () => {
  it("swaps when line 2 is the earlier block (the 7/4 case)", () => {
    const d = day({ positionId: "light", shiftId: "t1" }, { positionId: "ops", shiftId: "t2", plannedIn2: "12:00", plannedOut2: "20:30" });
    const out = orderCrewLines(d, { startTime: "20:30", endTime: "02:00" });
    expect(out.main).toMatchObject({ id: "m", positionId: "ops", shiftId: "t2", plannedIn1: "12:00", plannedOut1: "20:30" });
    expect(out.linked).toMatchObject({ id: "l", positionId: "light", shiftId: "t1", plannedIn2: "20:30", plannedOut2: "02:00" });
  });
  it("keeps overnight work in order", () => {
    const d = day({ positionId: "a", plannedIn1: "21:30", plannedOut1: "02:00" }, { positionId: "b", plannedIn2: "03:00", plannedOut2: "07:00" });
    expect(orderCrewLines(d, {})).toBe(d);
  });
  it("keeps a day already in order (12/13)", () => {
    const d = day({ positionId: "a", plannedIn1: "08:00", plannedOut1: "12:30" }, { positionId: "b", plannedIn2: "12:30", plannedOut2: "17:30" });
    expect(orderCrewLines(d, {})).toBe(d);
  });
  it("swaps plain times when both lines share one role", () => {
    const d = day({ positionId: "a", plannedIn1: "14:00", plannedOut1: "18:00", plannedIn2: "08:00", plannedOut2: "12:00" }, null);
    expect(orderCrewLines(d, {}).main).toMatchObject({ plannedIn1: "08:00", plannedOut1: "12:00", plannedIn2: "14:00", plannedOut2: "18:00" });
  });
  it("does nothing without both blocks' times", () => {
    const d = day({ positionId: "a" }, { positionId: "b", plannedIn2: "06:00" });
    expect(orderCrewLines(d, { startTime: "20:30", endTime: "02:00" })).toBe(d);
  });
});
