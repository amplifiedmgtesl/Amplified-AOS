/**
 * Crew-roster spreadsheet — EXPORT side.
 *
 * Builds the coordinators' workbook for a job (v2, #126): one tab per job day
 * (named MMDD) with the day's info in column A and the crew from column B,
 * grouped by role, one row per seat. A person with two roles that day has two
 * rows. Then the Employees tab (radius-trimmed), Valid Roles (the dropdown
 * sources) and a very-hidden machine stamp the import's job guard checks.
 *
 * Seats come from "requirements" (job_request_crew_needs) or "quote" (the
 * active quote's lines). See docs/crew-roster-spreadsheet-spec.md.
 */

import { supabase } from "@/lib/supabase/client";
import { loadJobRequestDays, loadCrewNeedsForRequest } from "./job-request-days";
import { loadShifts } from "./job-request-shifts";
import { loadAssignmentsForRequest } from "./job-request-assignments";
import {
  resolveActiveQuoteForJob,
  loadQuote,
  resolveRateCardForJob,
} from "@/lib/store/quotes";
import type {
  JobRequest,
  JobRequestAssignment,
  JobRequestDay,
  JobRequestShift,
  Position,
  Specialty,
} from "@/lib/store/types";
import { loadZipCentroids, distanceBetweenZips, zip5 } from "./zip-distance";
import { layoutDaySeats, type SeatRole, type SeatTarget, type SeatFill } from "./crew-roster-layout";
import {
  SHEET,
  DAY_COL,
  DAY_HEADERS,
  DAY_FIRST_HIDDEN_COL,
  DAY_LAST_COL,
  DAY_INFO_COL,
  EMP_COL,
  EMP_HEADERS,
  ROLE_COL,
  ROLE_HEADERS,
  ROSTER_SCHEMA_VERSION,
  YES,
  NO,
  dayTabName,
  type RosterSource,
  type RosterMeta,
} from "./crew-roster-schema";

/** 1-based column index → Excel column letter (7 → "G"). */
function colLetter(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** One crew row on a day tab. */
export type RosterSheetRow = {
  count: number | "";
  positionName: string;
  specialtyName: string;
  shiftLabel: string;
  employeeName: string;
  inTime: string;
  outTime: string;
  reminder: boolean;
  confirmed: boolean;
  notes: string;
  status: string;
  assignmentId: string;
  positionId: string;
  specialtyId: string;
  shiftId: string;
};

export type RosterDayTab = {
  dayId: string;
  eventDate: string;
  name: string;
  /** Column A, top down. */
  info: string[];
  /** null = the blank row between role groups. */
  rows: (RosterSheetRow | null)[];
};

export type RosterRoleRow = { positionName: string; specialtyName: string; specialtyId: string };

export type RosterEmployeeRow = {
  fullName: string;
  first: string;
  last: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  employeeKey: string;
};

export type RosterData = {
  job: JobRequest;
  source: RosterSource;
  quoteDisplayCode?: string;
  quoteId?: string;
  dateRange: string;
  dayTabs: RosterDayTab[];
  employees: RosterEmployeeRow[];
  /** Human-readable description of how the Employees tab was trimmed. */
  employeeFilterNote: string;
  roles: RosterRoleRow[];
  /** The job's shift labels, in order — the Shift dropdown. */
  shiftLabels: string[];
};

// ─── Data gathering ──────────────────────────────────────────────────────────

function jobInfoRowToJobRequest(r: any): JobRequest {
  // Partial map — only the fields the workbook + meta need.
  return {
    id: r.id,
    clientId: r.client_id ?? undefined,
    client: r.client ?? "",
    eventName: r.event_name ?? "",
    venue: r.venue ?? "",
    venueAddress: r.venue_address ?? "",
    venueZip: r.venue_zip ?? undefined,
    city: r.city ?? "",
    state: r.state ?? "",
    cityState: r.city_state ?? "",
    receivedDate: r.received_date ?? "",
    requestDate: r.request_date ?? "",
    endDate: r.end_date ?? undefined,
    startTime: r.start_time ?? "",
    endTime: r.end_time ?? "",
    status: r.status ?? "",
    notes: r.notes ?? "",
    attachmentNames: [],
    packetNotes: "",
    jobNo: r.job_no ?? undefined,
  };
}

/** "Friday, July 3, 2026" — read as a calendar date, no time zone shift. */
function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric",
  });
}

const span = (a?: string, b?: string) => [a, b].filter(Boolean).join(" – ");

/** Pull everything the workbook needs for a job + chosen source. */
export async function gatherRoster(
  jobRequestId: string,
  source: RosterSource,
): Promise<RosterData> {
  const jobRes = await supabase
    .from("job_requests")
    .select("*")
    .eq("id", jobRequestId)
    .maybeSingle();
  if (jobRes.error) throw jobRes.error;
  if (!jobRes.data) throw new Error("Job not found");
  const job = jobInfoRowToJobRequest(jobRes.data);

  const [days, shifts, posRes, spcRes, rateCard, assignments] = await Promise.all([
    loadJobRequestDays(jobRequestId),
    loadShifts(jobRequestId),
    supabase.from("positions").select("*").eq("is_active", true).order("sort_order"),
    supabase.from("specialties").select("*").eq("is_active", true).order("sort_order"),
    resolveRateCardForJob(jobRequestId),
    loadAssignmentsForRequest(jobRequestId),
  ]);
  if (posRes.error) throw posRes.error;
  if (spcRes.error) throw spcRes.error;

  const positions: Position[] = (posRes.data ?? []).map((r: any) => ({
    id: r.id, name: r.name, sortOrder: r.sort_order, isActive: r.is_active,
  }));
  const specialties: Specialty[] = (spcRes.data ?? []).map((r: any) => ({
    id: r.id, positionId: r.position_id, name: r.name, sortOrder: r.sort_order, isActive: r.is_active,
  }));
  const posById = new Map(positions.map((p) => [p.id, p]));
  const spcById = new Map(specialties.map((s) => [s.id, s]));
  const dayByDate = new Map(days.map((d) => [d.eventDate, d]));
  const shiftById = new Map(shifts.map((s: JobRequestShift) => [s.id, s]));
  const shiftIndex = new Map(shifts.map((s, i) => [s.id, i]));

  const positionOf = (specialtyId?: string, fallback?: string) =>
    (specialtyId ? spcById.get(specialtyId)?.positionId : undefined) || fallback || "";
  const posName = (id: string) => posById.get(id)?.name ?? "";
  const spcName = (id: string) => spcById.get(id)?.name ?? "";
  const shiftLabel = (id: string) => (id ? shiftById.get(id)?.label ?? "" : "");

  // ── The needed seats, from the chosen source ──
  const targets: (SeatTarget & { dayId: string })[] = [];
  let unplaced = 0; // quote seats with no matching job day

  if (source === "requirements") {
    const needs = await loadCrewNeedsForRequest(jobRequestId);
    for (const n of needs) {
      const qty = Math.max(0, Math.round(n.quantity ?? 0));
      for (let i = 0; i < qty; i++) {
        targets.push({
          dayId: n.jobRequestDayId,
          shiftId: n.shiftId ?? "",
          specialtyId: n.specialtyId ?? "",
          positionId: positionOf(n.specialtyId ?? undefined),
          status: n.specialtyId ? "" : "⚠ no specialty — set it on the requirements tab",
        });
      }
    }
  } else {
    const active = await resolveActiveQuoteForJob(jobRequestId);
    if (!active) throw new Error("No active quote for this job. Pick Requirements as the source instead.");
    const quote = await loadQuote(active.id);
    if (!quote) throw new Error("Active quote could not be loaded.");
    for (const line of quote.lines) {
      const day = line.quoteDate ? dayByDate.get(line.quoteDate) : undefined;
      const crew = Math.max(0, Math.round(line.crewCount ?? line.qty ?? 0));
      if (!day) { unplaced += crew; continue; }
      for (let i = 0; i < crew; i++) {
        targets.push({
          dayId: day.id,
          shiftId: line.shiftId ?? "",
          specialtyId: line.specialtyId ?? "",
          positionId: positionOf(line.specialtyId ?? undefined),
          status: line.specialtyId ? "" : "⚠ quote line has no specialty",
        });
      }
    }
  }

  // employee names for prefill
  const empKeys = Array.from(new Set(assignments.map((a) => a.employeeKey).filter(Boolean))) as string[];
  const empNameByKey = new Map<string, string>();
  if (empKeys.length > 0) {
    const er = await supabase.from("employees").select("employee_key, full_name").in("employee_key", empKeys);
    if (er.error) throw er.error;
    for (const e of er.data ?? []) empNameByKey.set(e.employee_key, e.full_name ?? "");
  }

  const compareRoles = (a: SeatRole, b: SeatRole) =>
    (shiftIndex.get(a.shiftId) ?? 999) - (shiftIndex.get(b.shiftId) ?? 999) ||
    posName(a.positionId).localeCompare(posName(b.positionId)) ||
    spcName(a.specialtyId).localeCompare(spcName(b.specialtyId));
  const multiShift = shifts.length > 1;
  const roleLabel = (r: SeatRole) =>
    [posName(r.positionId) || "?", spcName(r.specialtyId)].filter(Boolean).join(" — ") +
    (multiShift && r.shiftId ? ` (${shiftLabel(r.shiftId)})` : "");

  // ── One tab per day ──
  const mainById = new Map(assignments.map((a) => [a.id, a]));
  const taken = new Set<string>();
  const dayTabs: RosterDayTab[] = [];
  const ordered = [...days].sort((a, b) => a.eventDate.localeCompare(b.eventDate) || a.sortOrder - b.sortOrder);

  const active = source === "quote" ? await resolveActiveQuoteForJob(jobRequestId) : null;
  const sourceLine = source === "quote"
    ? `Seats from quote ${active?.displayCode || job.jobNo || ""}`.trim()
    : "Seats from the job requirements";

  for (const d of ordered) {
    const fills: SeatFill<JobRequestAssignment>[] = assignments
      .filter((a) => a.jobRequestDayId === d.id)
      .map((a) => ({
        item: a,
        sortOrder: a.sortOrder ?? 0,
        filled: !!a.employeeKey,
        shiftId: a.shiftId ?? "",
        specialtyId: a.specialtyId ?? "",
        positionId: positionOf(a.specialtyId, a.positionId),
      }));
    const groups = layoutDaySeats(targets.filter((t) => t.dayId === d.id), fills, compareRoles);

    const rows: (RosterSheetRow | null)[] = [];
    for (const g of groups) {
      if (rows.length) rows.push(null);
      g.rows.forEach((seat, i) => {
        const a = seat.item;
        const main = a?.linkedToId ? mainById.get(a.linkedToId) : a;
        const lineTwo = !!a?.linkedToId;
        rows.push({
          count: i + 1,
          positionName: posName(g.role.positionId),
          specialtyName: spcName(g.role.specialtyId),
          shiftLabel: shiftLabel(seat.shiftId ?? g.role.shiftId),
          employeeName: a?.employeeKey ? (empNameByKey.get(a.employeeKey) ?? "") : "",
          inTime: lineTwo ? (a?.plannedIn2 || d.startTime2 || "") : (a?.plannedIn1 || d.startTime || ""),
          outTime: lineTwo ? (a?.plannedOut2 || d.endTime2 || "") : (a?.plannedOut1 || d.endTime || ""),
          reminder: !!main?.reminderSent,
          confirmed: !!a?.confirmed,
          notes: lineTwo ? "" : (a?.notes ?? ""),
          status: seat.status,
          assignmentId: a?.id ?? "",
          positionId: g.role.positionId,
          specialtyId: g.role.specialtyId,
          shiftId: seat.shiftId ?? g.role.shiftId,
        });
      });
    }

    const info = [
      [job.jobNo, job.eventName].filter(Boolean).join(" · "),
      // #16: how this file was made, at the top of every tab.
      sourceLine,
      job.venue,
      [job.venueAddress, [job.city, job.state].filter(Boolean).join(", ")].filter(Boolean).join(", "),
      "",
      `Date: ${longDate(d.eventDate)}`,
      "",
      "Request:",
      ...groups.map((g) => {
        const gap = g.assigned - g.needed;
        const note = gap < 0 ? `${-gap} short` : gap > 0 ? `${gap} over` : "full";
        return `  ${g.needed} ${roleLabel(g.role)} — ${g.assigned} assigned, ${note}`;
      }),
      "",
      `CALL TIME: ${d.callTime || d.startTime || ""}`,
      `Times: ${[span(d.startTime, d.endTime), span(d.startTime2, d.endTime2)].filter(Boolean).join(", ")}`,
    ];
    dayTabs.push({ dayId: d.id, eventDate: d.eventDate, name: dayTabName(d.eventDate, taken), info, rows });
  }

  // ── Valid Roles: rate-card specialties ∪ specialties used by this job ──
  const roleSpecIds = new Set<string>();
  for (const r of rateCard?.rows ?? []) if (r.specialty_id) roleSpecIds.add(r.specialty_id);
  for (const t of targets) if (t.specialtyId) roleSpecIds.add(t.specialtyId);
  for (const a of assignments) if (a.specialtyId) roleSpecIds.add(a.specialtyId);
  const roles: RosterRoleRow[] = Array.from(roleSpecIds)
    .map((sid) => {
      const s = spcById.get(sid);
      const p = s ? posById.get(s.positionId) : undefined;
      return { positionName: p?.name ?? "", specialtyName: s?.name ?? "", specialtyId: sid };
    })
    .filter((r) => r.specialtyName)
    .sort((a, b) => a.positionName.localeCompare(b.positionName) || a.specialtyName.localeCompare(b.specialtyName));

  // ── Employees tab: active roster trimmed to the venue radius ──
  // The full directory is a proprietary asset; the workbook goes to outside
  // crew leaders, so only people near the job (plus anyone already assigned)
  // are included. Unknown locations are excluded — fail closed.
  const assignedKeys = new Set(assignments.map((a) => a.employeeKey).filter(Boolean));
  const { employees, employeeFilterNote } = await filterEmployeesForExport(
    await loadActiveEmployeeRows(),
    job.venueZip,
    assignedKeys as Set<string>,
  );

  const dateRange =
    job.endDate && job.endDate !== job.requestDate
      ? `${job.requestDate} – ${job.endDate}`
      : job.requestDate;

  // Notes for the whole file go under the first day's info.
  if (dayTabs[0]) {
    dayTabs[0].info.push(
      "",
      employeeFilterNote,
      ...(unplaced ? [`⚠ ${unplaced} quote seat${unplaced === 1 ? " has" : "s have"} no matching job day — fix the quote date`] : []),
    );
  }

  return {
    job,
    source,
    // The quote's display code, matching the quote-draft-editor header:
    // frozen quote_no once issued, else the projected {job_no}_EST[_REVn].
    quoteDisplayCode: active?.displayCode ?? undefined,
    quoteId: active?.id,
    dateRange,
    dayTabs,
    employees,
    employeeFilterNote,
    roles,
    shiftLabels: shifts.map((s) => s.label).filter(Boolean),
  };
}

// ─── Employee radius filter ──────────────────────────────────────────────────

/** Employees beyond this distance from the venue stay out of the workbook. */
export const EXPORT_RADIUS_MILES = 100;

/**
 * Trim the roster to employees within EXPORT_RADIUS_MILES of the venue zip.
 * Already-assigned employees always survive (the sheet must round-trip).
 * No resolvable venue zip → assigned crew only, with a note telling the
 * coordinator how to get the nearby list back.
 */
async function filterEmployeesForExport(
  all: RosterEmployeeRow[],
  venueZip: string | undefined,
  assignedKeys: Set<string>,
): Promise<{ employees: RosterEmployeeRow[]; employeeFilterNote: string }> {
  const jobZip = zip5(venueZip);
  const centroids = await loadZipCentroids();
  const venueCentroid = jobZip ? centroids[jobZip] : undefined;

  if (!venueCentroid) {
    const employees = all.filter((e) => assignedKeys.has(e.employeeKey));
    return {
      employees,
      employeeFilterNote: jobZip
        ? `Assigned crew only (${employees.length}) — venue zip ${jobZip} has no map data, so the nearby-employee list was left out.`
        : `Assigned crew only (${employees.length}) — set the venue zip on the job to include employees within ${EXPORT_RADIUS_MILES} miles.`,
    };
  }

  const employees = all.filter((e) => {
    if (assignedKeys.has(e.employeeKey)) return true;
    const d = distanceBetweenZips(centroids, jobZip, e.zip);
    return d !== null && d <= EXPORT_RADIUS_MILES;
  });
  return {
    employees,
    employeeFilterNote:
      `Employees within ${EXPORT_RADIUS_MILES} miles of venue zip ${jobZip}` +
      ` — ${employees.length} of ${all.length} active employees.`,
  };
}

/** Active employee roster for the Employees tab (and import matching). */
export async function loadActiveEmployeeRows(): Promise<RosterEmployeeRow[]> {
  const PAGE = 1000;
  const out: RosterEmployeeRow[] = [];
  let start = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { data, error } = await supabase
      .from("employees")
      .select("employee_key, full_name, first_name, last_name, phone, email, address, city, state, state_code, zip")
      .eq("is_deleted", false)
      .order("full_name")
      .range(start, start + PAGE - 1);
    if (error) throw error;
    const rows = data ?? [];
    for (const r of rows) {
      out.push({
        employeeKey: r.employee_key,
        fullName: r.full_name ?? "",
        first: r.first_name ?? "",
        last: r.last_name ?? "",
        phone: r.phone ?? "",
        email: r.email ?? "",
        address: r.address ?? "",
        city: r.city ?? "",
        state: r.state_code || r.state || "",
        zip: r.zip ?? "",
      });
    }
    if (rows.length < PAGE) break;
    start += PAGE;
    if (start > 50000) break;
  }
  return out;
}

// ─── Workbook writing ──────────────────────────────────────────────────────────

const HIDDEN_HEADER_FILL = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE7E6E6" } } as const;

/** Build an ExcelJS workbook from gathered data. `exportedAtISO` is passed in
 *  (Date.now is unavailable in some runtimes; the caller stamps it). */
export async function writeRosterWorkbook(data: RosterData, exportedAtISO: string): Promise<any> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Amplified AOS";
  // First/Last/Phone are formulas; have Excel work them out on open rather
  // than trust the values saved with them.
  wb.calcProperties = { ...(wb.calcProperties ?? {}), fullCalcOnLoad: true };

  // Day tabs first (the coordinators' layout), then the lists they draw on.
  const dayWs = data.dayTabs.map((t) => wb.addWorksheet(t.name));

  // ── Employees ──
  const emps = wb.addWorksheet(SHEET.employees);
  emps.addRow(EMP_HEADERS).font = { bold: true };
  for (const e of data.employees) {
    emps.addRow([e.fullName, e.first, e.last, e.phone, e.email, e.address, e.city, e.state, e.zip, e.employeeKey]);
  }
  emps.getColumn(EMP_COL.employeeKey).hidden = true;
  [22, 14, 14, 16, 26, 28, 16, 8, 10].forEach((w, i) => { emps.getColumn(i + 1).width = w; });
  emps.views = [{ state: "frozen", ySplit: 1 }];

  // ── Valid Roles ──
  // data.roles is sorted by position then specialty, so each position's
  // specialties are contiguous — required by the cascading specialty list.
  const roles = wb.addWorksheet(SHEET.validRoles);
  roles.addRow(ROLE_HEADERS).font = { bold: true };
  const distinctPositions: string[] = [];
  for (const r of data.roles) {
    roles.addRow([r.positionName, r.specialtyName, r.specialtyId]);
    if (r.positionName && !distinctPositions.includes(r.positionName)) distinctPositions.push(r.positionName);
  }
  // Dropdown sources down their own hidden columns, independent of the A/B rows.
  distinctPositions.forEach((p, i) => { roles.getCell(i + 2, ROLE_COL.positionList).value = p; });
  data.shiftLabels.forEach((s, i) => { roles.getCell(i + 2, ROLE_COL.shiftList).value = s; });
  roles.getColumn(ROLE_COL.specialtyId).hidden = true;
  roles.getColumn(ROLE_COL.positionList).hidden = true;
  roles.getColumn(ROLE_COL.shiftList).hidden = true;
  roles.getColumn(ROLE_COL.position).width = 22;
  roles.getColumn(ROLE_COL.specialty).width = 22;

  const lastRoleRow = data.roles.length + 1;
  const lastPosRow = distinctPositions.length + 1;

  // Named ranges drive the cross-sheet dropdowns. A raw cross-sheet range in
  // data validation is unreliable (Excel may drop/repair it); a defined name is
  // the supported way. Sized to current data + a growth buffer so employees the
  // coordinator appends still appear in the dropdown. (ExcelJS can't write a
  // dynamic OFFSET/COUNTA name — it corrupts the formula — so we use a fixed
  // bound with headroom.)
  const empListLastRow = data.employees.length + 1 + 200;
  wb.definedNames.add(`${SHEET.employees}!$A$2:$A$${empListLastRow}`, "EmployeeNames");
  wb.definedNames.add(`'${SHEET.validRoles}'!$${colLetter(ROLE_COL.positionList)}$2:$${colLetter(ROLE_COL.positionList)}$${Math.max(lastPosRow, 2)}`, "PositionNames");
  const hasShifts = data.shiftLabels.length > 0;
  if (hasShifts) {
    const c = colLetter(ROLE_COL.shiftList);
    wb.definedNames.add(`'${SHEET.validRoles}'!$${c}$2:$${c}$${data.shiftLabels.length + 1}`, "ShiftNames");
  }

  // First/Last/Phone follow the Employee picked, from the Employees tab.
  const empByName = new Map(data.employees.map((e) => [e.fullName.toLowerCase(), e]));
  const empCol = colLetter(DAY_COL.employee);
  const lookup = (r: number, n: number, value: string) => ({
    formula: `IF($${empCol}${r}="","",IFERROR(VLOOKUP($${empCol}${r},${SHEET.employees}!$A:$D,${n},FALSE),""))`,
    result: value,
  });

  const keys = Object.keys(DAY_COL) as (keyof typeof DAY_COL)[];
  const posCol = colLetter(DAY_COL.position);
  const specCol = colLetter(DAY_COL.specialty);

  data.dayTabs.forEach((tab, ti) => {
    const ws = dayWs[ti];

    // Header row, from column B.
    for (const k of keys) {
      if (k === "dayId") continue;
      const cell = ws.getCell(1, DAY_COL[k]);
      cell.value = DAY_HEADERS[k];
      cell.font = { bold: true };
      if (DAY_COL[k] >= DAY_FIRST_HIDDEN_COL) cell.fill = HIDDEN_HEADER_FILL as any;
    }
    ws.getCell(1, DAY_COL.dayId).value = tab.dayId;

    tab.rows.forEach((s, i) => {
      if (!s) return;
      const r = i + 2;
      const e = empByName.get(s.employeeName.toLowerCase());
      const set = (col: number, v: unknown) => { ws.getCell(r, col).value = v as any; };
      set(DAY_COL.count, s.count);
      set(DAY_COL.position, s.positionName);
      set(DAY_COL.specialty, s.specialtyName);
      set(DAY_COL.shift, s.shiftLabel);
      set(DAY_COL.employee, s.employeeName);
      set(DAY_COL.first, lookup(r, 2, e?.first ?? ""));
      set(DAY_COL.last, lookup(r, 3, e?.last ?? ""));
      set(DAY_COL.phone, lookup(r, 4, e?.phone ?? ""));
      set(DAY_COL.in, s.inTime);
      set(DAY_COL.out, s.outTime);
      set(DAY_COL.reminder, s.reminder ? YES : NO);
      set(DAY_COL.confirmed, s.confirmed ? YES : NO);
      set(DAY_COL.notes, s.notes);
      set(DAY_COL.status, s.status);
      set(DAY_COL.assignmentId, s.assignmentId);
      set(DAY_COL.positionId, s.positionId);
      set(DAY_COL.specialtyId, s.specialtyId);
      set(DAY_COL.shiftId, s.shiftId);
    });

    // Column A: the day's info, top down. Written after the rows so it wins.
    tab.info.forEach((line, i) => {
      const cell = ws.getCell(i + 1, DAY_INFO_COL);
      cell.value = line;
      if (line.startsWith("CALL TIME") || line.startsWith("Date:") || i === 0) cell.font = { bold: true };
    });

    for (let c = DAY_FIRST_HIDDEN_COL; c <= DAY_LAST_COL; c++) ws.getColumn(c).hidden = true;
    // #3 (dev test 12/13): column A as wide as its longest line (the Request
    // lines were cut off); headers like "Reminder Sent" fit.
    const infoWidth = Math.min(80, Math.max(44, ...tab.info.map((l) => l.length + 2)));
    const widths: Record<number, number> = {
      [DAY_INFO_COL]: infoWidth, [DAY_COL.count]: 7, [DAY_COL.position]: 16, [DAY_COL.specialty]: 18,
      [DAY_COL.shift]: 12, [DAY_COL.employee]: 24, [DAY_COL.first]: 12, [DAY_COL.last]: 14,
      [DAY_COL.phone]: 14, [DAY_COL.in]: 8, [DAY_COL.out]: 8, [DAY_COL.reminder]: 15,
      [DAY_COL.confirmed]: 12, [DAY_COL.notes]: 24, [DAY_COL.status]: 30,
    };
    for (const [c, w] of Object.entries(widths)) ws.getColumn(Number(c)).width = w;
    ws.views = [{ state: "frozen", ySplit: 1 }];
    // #2: prints landscape, one page wide, header row on every page.
    ws.pageSetup = {
      ...ws.pageSetup,
      orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      printTitlesRow: "1:1",
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
    };

    // Dropdowns over the rows plus room to add more. Blank rows between
    // groups get them too, so a seat can be added anywhere.
    const lastRow = Math.max(tab.rows.length + 1 + 50, 60);
    const yesNo = { type: "list" as const, allowBlank: true, formulae: [`"${YES},${NO}"`] };
    for (let r = 2; r <= lastRow; r++) {
      ws.getCell(r, DAY_COL.position).dataValidation = { type: "list", allowBlank: true, formulae: ["PositionNames"] };
      // Specialty cascades from the row's Position — the contiguous block of
      // that position's specialties (Valid Roles is sorted by position).
      ws.getCell(r, DAY_COL.specialty).dataValidation = {
        type: "list", allowBlank: true,
        formulae: [
          `OFFSET('${SHEET.validRoles}'!$B$2,` +
            `MATCH($${posCol}${r},'${SHEET.validRoles}'!$A$2:$A$${lastRoleRow},0)-1,0,` +
            `COUNTIF('${SHEET.validRoles}'!$A$2:$A$${lastRoleRow},$${posCol}${r}),1)`,
        ],
      };
      if (hasShifts) {
        ws.getCell(r, DAY_COL.shift).dataValidation = { type: "list", allowBlank: true, formulae: ["ShiftNames"] };
      }
      ws.getCell(r, DAY_COL.employee).dataValidation = { type: "list", allowBlank: true, formulae: ["EmployeeNames"] };
      ws.getCell(r, DAY_COL.reminder).dataValidation = yesNo;
      ws.getCell(r, DAY_COL.confirmed).dataValidation = yesNo;
    }

    // Plain .xlsx can't clear Specialty when Position changes (that needs a
    // macro), so a Specialty that doesn't belong to its Position turns red.
    ws.addConditionalFormatting({
      ref: `${specCol}2:${specCol}${lastRow}`,
      rules: [
        {
          type: "expression",
          priority: 1,
          formulae: [
            `AND($${specCol}2<>"",COUNTIFS('${SHEET.validRoles}'!$A:$A,$${posCol}2,'${SHEET.validRoles}'!$B:$B,$${specCol}2)=0)`,
          ],
          style: {
            fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFFC7CE" } },
            font: { color: { argb: "FF9C0006" } },
          },
        },
      ],
    });
  });

  // ── Meta (very hidden machine stamp) ──
  const meta: RosterMeta = {
    schemaVersion: ROSTER_SCHEMA_VERSION,
    jobRequestId: data.job.id,
    jobNo: data.job.jobNo ?? "",
    eventName: data.job.eventName,
    source: data.source,
    quoteId: data.quoteId,
    quoteDisplayCode: data.source === "quote" ? (data.quoteDisplayCode || data.job.jobNo) : undefined,
    exportedAt: exportedAtISO,
  };
  const metaSheet = wb.addWorksheet(SHEET.meta);
  metaSheet.getCell("A1").value = JSON.stringify(meta);
  metaSheet.state = "veryHidden";

  return wb;
}

/** High-level: gather + write, return a Blob ready to download. */
export async function buildRosterWorkbookBlob(
  jobRequestId: string,
  source: RosterSource,
  exportedAtISO: string,
): Promise<{ blob: Blob; filename: string }> {
  const data = await gatherRoster(jobRequestId, source);
  return rosterBlob(data, exportedAtISO, "");
}

export async function rosterBlob(data: RosterData, exportedAtISO: string, suffix: string): Promise<{ blob: Blob; filename: string }> {
  if (data.dayTabs.length === 0) throw new Error("This job has no days yet. Add them under Daily Requirements first.");
  const wb = await writeRosterWorkbook(data, exportedAtISO);
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const safe = (data.job.jobNo || data.job.eventName || "roster").replace(/[^\w.-]+/g, "_");
  return { blob, filename: `crew-roster_${safe}${suffix}.xlsx` };
}
