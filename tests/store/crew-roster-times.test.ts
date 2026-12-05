import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseSheetTime, resolveRowTimes } from "@/lib/storage/crew-roster-times";
import { parseRosterWorkbook } from "@/lib/storage/crew-roster-import";
import { writeRosterWorkbook, type RosterData } from "@/lib/storage/crew-roster-export";
import { DAY_COL, EMP_HEADERS, ROSTER_SCHEMA_VERSION, SHEET } from "@/lib/storage/crew-roster-schema";

describe("parseSheetTime", () => {
  it.each([
    ["08:00", "08:00"], ["9:00", "09:00"], ["9:00:00", "09:00"], ["1330", "13:30"], ["9", "09:00"],
    ["9:00 AM", "09:00"], ["5pm", "17:00"], ["5:30 p.m.", "17:30"], ["12:00 AM", "00:00"], ["12 PM", "12:00"],
    ["24:00", "00:00"], [0.375, "09:00"], [10 / 24, "10:00"], [0, "00:00"], [9, "09:00"],
    [new Date(Date.UTC(1899, 11, 30, 9, 0)), "09:00"],
    [new Date(Date.UTC(1899, 11, 30, 9, 59, 59, 999)), "10:00"],
    ["", ""], [null, ""], [undefined, ""],
  ])("%s -> %s", (input, expected) => expect(parseSheetTime(input)).toBe(expected));
  it.each(["TBD", "25:00", "9:75", "13 PM", "8-5", -1])("%s is unreadable", (v) =>
    expect(parseSheetTime(v)).toBeNull());
});

describe("resolveRowTimes", () => {
  const day = { startTime: "08:00", endTime: "03:00" };
  it("stores nothing when the row matches the day or is blank", () => {
    expect(resolveRowTimes("08:00", "03:00", day)).toEqual({});
    expect(resolveRowTimes("", "", day)).toEqual({});
  });
  it("stores both ends when one differs", () => {
    expect(resolveRowTimes("09:00", "14:00", day)).toEqual({ plannedIn1: "09:00", plannedOut1: "14:00" });
    expect(resolveRowTimes("21:00", "", day)).toEqual({ plannedIn1: "21:00", plannedOut1: "03:00" });
  });
  it("uses the sheet's times when the day has none", () => {
    expect(resolveRowTimes("09:00", "17:00", {})).toEqual({ plannedIn1: "09:00", plannedOut1: "17:00" });
  });
  it("falls back to the day and warns on an unreadable time", () => {
    const r = resolveRowTimes(null, "03:00", day);
    expect(r.plannedIn1).toBeUndefined();
    expect(r.warning).toMatch(/^Start couldn't be read/);
  });
  it("warns when 5:00 was probably meant as 5 PM", () => {
    expect(resolveRowTimes("08:00", "05:00", day).warning).toMatch(/21 hours/);
  });
});

const load = async (wb: ExcelJS.Workbook) => parseRosterWorkbook((await wb.xlsx.writeBuffer()) as ArrayBuffer);

describe("parseRosterWorkbook (day tabs)", () => {
  const base = () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet(SHEET.meta).getCell("A1").value = JSON.stringify({ jobRequestId: "j1", schemaVersion: ROSTER_SCHEMA_VERSION });
    wb.addWorksheet(SHEET.employees).addRow(EMP_HEADERS);
    return wb;
  };

  it("reads text times and real time cells after a save and reload", async () => {
    const wb = base();
    const day = wb.addWorksheet("0703");
    day.getCell(1, DAY_COL.dayId).value = "d1";
    const row = (n: number, start: any, end: any) => {
      day.getCell(n, DAY_COL.employee).value = `Person ${n}`;
      day.getCell(n, DAY_COL.in).value = start;
      day.getCell(n, DAY_COL.out).value = end;
      day.getCell(n, DAY_COL.in).numFmt = "h:mm";
    };
    row(2, "08:00", "03:00");
    row(3, 0.375, "03:00"); // how Google Sheets saves a typed 9:00
    row(4, 10 / 24, "TBD");
    const parsed = await load(wb);
    expect(parsed.crew.map((r) => [r.startTime, r.endTime])).toEqual([
      ["08:00", "03:00"], ["09:00", "03:00"], ["10:00", null],
    ]);
  });

  it("reads only AOS day tabs; the tab decides the day; First + Last stand in for Employee", async () => {
    const wb = base();
    wb.addWorksheet("Scratch").getCell("B2").value = "Somebody";
    const day = wb.addWorksheet("0704");
    day.getCell(1, DAY_COL.dayId).value = "d2";
    day.getCell(3, DAY_COL.first).value = "Pat";
    day.getCell(3, DAY_COL.last).value = "Lee";
    day.getCell(3, DAY_COL.confirmed).value = "yes";
    day.getCell(3, DAY_COL.reminder).value = "No";
    const parsed = await load(wb);
    expect(parsed.ignoredTabs).toEqual(["Scratch"]);
    expect(parsed.dayTabs).toEqual([{ sheet: "0704", dayId: "d2" }]);
    expect(parsed.crew).toMatchObject([{ sheet: "0704", rowNumber: 3, dayId: "d2", employeeName: "Pat Lee", confirmed: true, reminder: false }]);
  });

  it("refuses a file in the old layout", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet(SHEET.meta).getCell("A1").value = JSON.stringify({ jobRequestId: "j1", schemaVersion: 1 });
    await expect(load(wb)).rejects.toThrow(/old layout/);
  });
});

describe("roster workbook round trip", () => {
  it("writes day tabs that read back as the same crew", async () => {
    const seat = (p: Partial<RosterData["dayTabs"][number]["rows"][number] & object>) => ({
      count: 1 as const, positionName: "Rigger", specialtyName: "Up", shiftLabel: "Load In", employeeName: "",
      inTime: "08:00", outTime: "12:00", reminder: false, confirmed: false, notes: "", status: "",
      assignmentId: "", positionId: "rig", specialtyId: "up", shiftId: "s1", ...p,
    });
    const data: RosterData = {
      job: { id: "j1", eventName: "Show", jobNo: "J-1" } as RosterData["job"],
      source: "requirements",
      dateRange: "2026-07-03",
      dayTabs: [{
        dayId: "d1", eventDate: "2026-07-03", name: "0703", info: ["J-1 · Show", "Date: Friday, July 3, 2026"],
        rows: [
          seat({ employeeName: "Pat Lee", confirmed: true, notes: "gate 4", assignmentId: "a1" }),
          seat({}),
          null,
          seat({ positionName: "Stagehand", specialtyName: "General", positionId: "st", specialtyId: "gen", employeeName: "Pat Lee", inTime: "13:00", outTime: "17:00" }),
        ],
      }],
      employees: [{ fullName: "Pat Lee", first: "Pat", last: "Lee", phone: "555", email: "", address: "", city: "", state: "", zip: "", employeeKey: "e1" }],
      employeeFilterNote: "",
      roles: [
        { positionName: "Rigger", specialtyName: "Up", specialtyId: "up" },
        { positionName: "Stagehand", specialtyName: "General", specialtyId: "gen" },
      ],
      shiftLabels: ["Load In"],
    };
    const wb = await writeRosterWorkbook(data, "2026-12-05T00:00:00Z");
    expect(wb.worksheets.map((w: any) => w.name)).toEqual(["0703", SHEET.employees, SHEET.validRoles, SHEET.meta]);
    expect(wb.getWorksheet("0703").getCell(1, 1).value).toBe("J-1 · Show");
    const parsed = await load(wb);
    expect(parsed.meta.jobRequestId).toBe("j1");
    expect(parsed.employees.map((e) => e.employeeKey)).toEqual(["e1"]);
    expect(parsed.roleByPosSpec.get("stagehand||general")).toBe("gen");
    expect(parsed.crew.map((r) => [r.rowNumber, r.employeeName, r.positionName, r.shiftLabel, r.startTime, r.confirmed, r.notes])).toEqual([
      [2, "Pat Lee", "Rigger", "Load In", "08:00", true, "gate 4"],
      [5, "Pat Lee", "Stagehand", "Load In", "13:00", false, ""],
    ]);
  });
});
