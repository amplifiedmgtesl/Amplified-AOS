import { describe, expect, it } from "vitest";
import {
  comparePayroll,
  entryHours,
  groupRunEntries,
  headsUpText,
  matchPayPeriod,
  paychexCheckHours,
  type PaychexPeriod,
  type RunEntry,
} from "@/lib/messages/pay-notices";

const period = (id: string, checkDate: string, checkCount = 50, status = "COMPLETED"): PaychexPeriod => ({
  payPeriodId: id, status, startDate: null, endDate: null, checkDate, submitByDate: null, checkCount,
});

describe("matchPayPeriod", () => {
  const periods = [period("a", "2026-11-13", 12), period("b", "2026-11-19", 1), period("c", "2026-12-11", 63), period("d", "2026-12-18", 171, "ENTRY")];

  it("takes the exact check date", () => {
    expect(matchPayPeriod(periods, "2026-12-18")?.payPeriodId).toBe("d");
  });

  it("else the next regular check date after the AOS pay date", () => {
    expect(matchPayPeriod(periods, "2026-11-06")?.payPeriodId).toBe("a");
    // the single-check off-cycle run on 11/19 is skipped
    expect(matchPayPeriod(periods, "2026-11-14")?.payPeriodId).toBe("c");
  });

  it("an off-cycle period still matches its exact date; nothing after → null", () => {
    expect(matchPayPeriod(periods, "2026-11-19")?.payPeriodId).toBe("b");
    expect(matchPayPeriod(periods, "2027-01-01")).toBeNull();
    expect(matchPayPeriod(periods, null)).toBeNull();
  });
});

describe("hours", () => {
  it("payroll-adjusted hours win over worked hours", () => {
    expect(entryHours({ total_hours: 4, pay_total_hours: 5 })).toBe(5);
    expect(entryHours({ total_hours: 4, pay_total_hours: null })).toBe(4);
    expect(entryHours({ total_hours: null, pay_total_hours: null })).toBe(0);
  });

  it("adds a Paychex check's hours, leaving out memo items", () => {
    expect(paychexCheckHours({ earnings: [{ hours: "8.5" }, { hours: "2.25" }, { hours: "40", memoed: true }, { hours: null }] })).toBe(10.75);
  });
});

const entry = (k: string, date: string, h: number, job = "j1"): RunEntry => ({
  employee_key: k, first_name: k.toUpperCase(), last_name: "X", email: `${k}@x.com`, work_date: date, position: "Stagehand", job_id: job, total_hours: h, pay_total_hours: null,
});

describe("groupRunEntries", () => {
  it("one row per person with sorted shifts, jobs and total", () => {
    const rows = groupRunEntries(
      [entry("ana", "2026-12-09", 5), entry("ana", "2026-12-08", 6.5, "j2"), entry("bo", "2026-12-08", 8)],
      new Map([["ana", "W1"]]),
      new Map([["j1", "WWE"], ["j2", "Christmas Show"]]),
    );
    expect(rows.map((r) => r.employeeKey)).toEqual(["ana", "bo"]);
    expect(rows[0].hours).toBe(11.5);
    expect(rows[0].jobIds).toEqual(["j1", "j2"]);
    expect(rows[0].shifts.map((s) => [s.event_date, s.job])).toEqual([["2026-12-08", "Christmas Show"], ["2026-12-09", "WWE"]]);
    expect(rows[0].workerId).toBe("W1");
    expect(rows[1].workerId).toBeNull();
  });
});

describe("comparePayroll", () => {
  const people = groupRunEntries(
    [entry("ana", "2026-12-08", 8), entry("bo", "2026-12-08", 8), entry("cy", "2026-12-08", 8), entry("di", "2026-12-08", 47)],
    new Map([["ana", "W1"], ["bo", "W2"], ["di", "W4"]]),
    new Map(),
  );
  const rows = comparePayroll(
    people,
    [{ workerId: "W1", checkDate: null, hours: 5 }, { workerId: "W1", checkDate: null, hours: 3 }, { workerId: "W2", checkDate: null, hours: 10 }, { workerId: "W9", checkDate: null, hours: 4 }],
    new Map([["W9", "Eve Z"]]),
  );

  it("sorts the ones that matter first and adds split checks", () => {
    expect(rows.map((r) => [r.kind, r.name])).toEqual([
      ["not_in_paychex", "DI X"],
      ["hours_differ", "BO X"],
      ["no_worker_id", "CY X"],
      ["paychex_only", "Eve Z"],
      ["match", "ANA X"],
    ]);
  });

  it("writes the heads-up, or nothing when all match", () => {
    const t = headsUpText(rows, "2026-12-18");
    expect(t).toContain("1 match, 4 to look at");
    expect(t).toContain("DI X: AOS 47 h, Paychex — h");
    expect(t).toContain("BO X: AOS 8 h, Paychex 10 h");
    expect(headsUpText(rows.filter((r) => r.kind === "match"), "2026-12-18")).toBe("");
  });
});
