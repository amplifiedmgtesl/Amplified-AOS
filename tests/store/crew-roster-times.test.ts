import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseSheetTime, resolveRowTimes } from "@/lib/storage/crew-roster-times";
import { parseRosterWorkbook } from "@/lib/storage/crew-roster-import";
import { CREW_COL, CREW_HEADERS, EMP_HEADERS, SHEET } from "@/lib/storage/crew-roster-schema";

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

describe("parseRosterWorkbook times", () => {
  it("reads text times and real time cells after a save and reload", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet(SHEET.meta).getCell("A1").value = JSON.stringify({ jobRequestId: "j1" });
    wb.addWorksheet(SHEET.employees).addRow(EMP_HEADERS);
    const crew = wb.addWorksheet(SHEET.crew);
    crew.addRow(CREW_HEADERS);
    const row = (n: number, start: any, end: any) => {
      crew.getCell(n, CREW_COL.employee).value = `Person ${n}`;
      crew.getCell(n, CREW_COL.start).value = start;
      crew.getCell(n, CREW_COL.end).value = end;
      crew.getCell(n, CREW_COL.start).numFmt = "h:mm";
    };
    row(2, "08:00", "03:00");
    row(3, 0.375, "03:00"); // how Google Sheets saves a typed 9:00
    row(4, 10 / 24, "TBD");
    const parsed = await parseRosterWorkbook((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(parsed.crew.map((r) => [r.startTime, r.endTime])).toEqual([
      ["08:00", "03:00"], ["09:00", "03:00"], ["10:00", null],
    ]);
  });
});
