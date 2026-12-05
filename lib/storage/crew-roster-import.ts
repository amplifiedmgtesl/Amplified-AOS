/**
 * Crew-roster spreadsheet — IMPORT side (v2, #126: one tab per day).
 *
 * Reads back a workbook produced by crew-roster-export.ts and reconciles it
 * onto a job:
 *   Step 0  job-identity guard (stamp must match the job on screen)
 *   Step A  employees-first — name-match existing or create new (min: a name)
 *   Step B  each day tab's rows → one person-day each (two roles = a linked
 *           second row), saved over that day's crew
 *   Step C  re-export with per-row Status notes as the fix loop
 *
 * Only tabs carrying an AOS day id are read; the tab decides the day. Any
 * other tab (the coordinators' scratch tabs) is left alone, and so are the
 * days whose tab isn't in the file.
 *
 * See docs/crew-roster-spreadsheet-spec.md.
 */

import { supabase } from "@/lib/supabase/client";
import {
  loadAssignmentsForRequest,
  deleteAssignment,
  savePersonDayAssignments,
} from "./job-request-assignments";
import { loadJobRequestDays } from "./job-request-days";
import { loadShifts } from "./job-request-shifts";
import { parseSheetTime } from "./crew-roster-times";
import { gatherRoster, rosterBlob, loadActiveEmployeeRows, type RosterEmployeeRow } from "./crew-roster-export";
import { planSheetCrew, rowsToDelete, type SheetCrewRow, type SheetSkip } from "./crew-roster-layout";
import {
  SHEET,
  DAY_COL,
  EMP_COL,
  ROLE_COL,
  ROSTER_SCHEMA_VERSION,
  YES,
  type RosterMeta,
  type RosterSource,
} from "./crew-roster-schema";
import { entriesOf } from "@/lib/timekeeping/person-day";

// ─── Parsed shapes ─────────────────────────────────────────────────────────────

export type ParsedEmployeeRow = {
  rowNumber: number;
  fullName: string;
  first: string;
  last: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  employeeKey: string; // "" => coordinator-added (new)
};

export type ParsedCrewRow = {
  sheet: string;
  rowNumber: number;
  /** From the tab, never from the row. */
  dayId: string;
  shiftLabel: string;  // visible Shift column — authoritative for shift binding
  positionName: string;
  specialtyName: string;
  /** The Employee column, else First + Last. */
  employeeName: string;
  /** HH:MM; "" = blank cell, null = not readable as a time. */
  startTime: string | null;
  endTime: string | null;
  reminder: boolean;
  confirmed: boolean;
  notes: string;
  shiftId: string;
  specialtyId: string;
};

export type ParsedRoster = {
  meta: RosterMeta;
  /** Every day tab in the file, rows or not — the days this import owns. */
  dayTabs: { sheet: string; dayId: string }[];
  /** Tabs that aren't AOS day tabs, left alone. */
  ignoredTabs: string[];
  crew: ParsedCrewRow[];
  employees: ParsedEmployeeRow[];
  /** "position||specialty" (lower) -> specialtyId — disambiguates specialty
   *  names that repeat across positions. */
  roleByPosSpec: Map<string, string>;
  /** specialtyName (lower) -> specialtyId — fallback when position is blank. */
  roleSpecByName: Map<string, string>;
};

// ─── Cell helpers ──────────────────────────────────────────────────────────────

function cellStr(ws: any, row: number, col: number): string {
  const c = ws.getCell(row, col);
  const v = c?.value;
  if (v == null) return "";
  if (typeof v === "object") {
    // rich text / formula result / hyperlink object
    if ("result" in v) return String((v as any).result ?? "");
    if ("text" in v) return String((v as any).text ?? "");
    if ("richText" in v) return (v as any).richText.map((t: any) => t.text).join("");
    return String(c.text ?? "");
  }
  return String(v);
}

/** Read a time cell as HH:MM (see parseSheetTime). */
function cellTime(ws: any, row: number, col: number): string | null {
  const v = ws.getCell(row, col)?.value;
  if (v instanceof Date || typeof v === "number") return parseSheetTime(v);
  if (v && typeof v === "object" && "result" in v) return parseSheetTime((v as any).result);
  return parseSheetTime(cellStr(ws, row, col));
}

// ─── Parse ───────────────────────────────────────────────────────────────────

const yes = (s: string) => s.trim().toLowerCase() === YES.toLowerCase();

export async function parseRosterWorkbook(buffer: ArrayBuffer): Promise<ParsedRoster> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const metaSheet = wb.getWorksheet(SHEET.meta);
  if (!metaSheet) {
    throw new Error("This file isn't a roster workbook (missing job stamp). Export a fresh template and use that.");
  }
  let meta: RosterMeta;
  try {
    meta = JSON.parse(cellStr(metaSheet, 1, 1));
  } catch {
    throw new Error("Roster job stamp is corrupt. Export a fresh template.");
  }
  if (meta.schemaVersion !== ROSTER_SCHEMA_VERSION) {
    throw new Error("This roster file is from the old layout (one Crew tab). Export a fresh one, copy the names across, and import that.");
  }

  const empWs = wb.getWorksheet(SHEET.employees);
  const roleWs = wb.getWorksheet(SHEET.validRoles);
  if (!empWs) throw new Error("Roster workbook is missing the Employees tab.");

  const roleByPosSpec = new Map<string, string>();
  const roleSpecByName = new Map<string, string>();
  if (roleWs) {
    roleWs.eachRow((_row: any, n: number) => {
      if (n === 1) return;
      const pos = cellStr(roleWs, n, ROLE_COL.position).trim();
      const name = cellStr(roleWs, n, ROLE_COL.specialty).trim();
      const id = cellStr(roleWs, n, ROLE_COL.specialtyId).trim();
      if (name && id) {
        roleSpecByName.set(name.toLowerCase(), id);
        roleByPosSpec.set(`${pos.toLowerCase()}||${name.toLowerCase()}`, id);
      }
    });
  }

  const employees: ParsedEmployeeRow[] = [];
  empWs.eachRow((_row: any, n: number) => {
    if (n === 1) return;
    const first = cellStr(empWs, n, EMP_COL.first).trim();
    const last = cellStr(empWs, n, EMP_COL.last).trim();
    // Full Name is what the dropdown shows, but tolerate a coordinator who
    // filled only First/Last — derive the name so the row still imports.
    const fullName = cellStr(empWs, n, EMP_COL.fullName).trim() || [first, last].filter(Boolean).join(" ");
    if (!fullName) return;
    employees.push({
      rowNumber: n,
      fullName,
      first,
      last,
      phone: cellStr(empWs, n, EMP_COL.phone).trim(),
      email: cellStr(empWs, n, EMP_COL.email).trim(),
      address: cellStr(empWs, n, EMP_COL.address).trim(),
      city: cellStr(empWs, n, EMP_COL.city).trim(),
      state: cellStr(empWs, n, EMP_COL.state).trim(),
      zip: cellStr(empWs, n, EMP_COL.zip).trim(),
      employeeKey: cellStr(empWs, n, EMP_COL.employeeKey).trim(),
    });
  });

  const fixed = new Set<string>(Object.values(SHEET));
  const dayTabs: ParsedRoster["dayTabs"] = [];
  const ignoredTabs: string[] = [];
  const crew: ParsedCrewRow[] = [];
  for (const ws of wb.worksheets) {
    if (fixed.has(ws.name)) continue;
    const dayId = cellStr(ws, 1, DAY_COL.dayId).trim();
    if (!dayId) { ignoredTabs.push(ws.name); continue; }
    dayTabs.push({ sheet: ws.name, dayId });
    for (let n = 2; n <= ws.rowCount; n++) {
      const employeeName = cellStr(ws, n, DAY_COL.employee).trim() ||
        [cellStr(ws, n, DAY_COL.first).trim(), cellStr(ws, n, DAY_COL.last).trim()].filter(Boolean).join(" ");
      if (!employeeName) continue; // open seat or spacer row
      crew.push({
        sheet: ws.name,
        rowNumber: n,
        dayId,
        shiftLabel: cellStr(ws, n, DAY_COL.shift).trim(),
        positionName: cellStr(ws, n, DAY_COL.position).trim(),
        specialtyName: cellStr(ws, n, DAY_COL.specialty).trim(),
        employeeName,
        startTime: cellTime(ws, n, DAY_COL.in),
        endTime: cellTime(ws, n, DAY_COL.out),
        reminder: yes(cellStr(ws, n, DAY_COL.reminder)),
        confirmed: yes(cellStr(ws, n, DAY_COL.confirmed)),
        notes: cellStr(ws, n, DAY_COL.notes).trim(),
        shiftId: cellStr(ws, n, DAY_COL.shiftId).trim(),
        specialtyId: cellStr(ws, n, DAY_COL.specialtyId).trim(),
      });
    }
  }
  if (dayTabs.length === 0) throw new Error("No day tabs found in this file. Export a fresh roster and fill that in.");

  return { meta, dayTabs, ignoredTabs, crew, employees, roleByPosSpec, roleSpecByName };
}

// ─── Name matching (deliberately name-based; phone/email too dirty to require) ──

function normName(s: string): string {
  return s.toLowerCase().trim().replace(/\s+/g, " ");
}

function scoreName(query: string, full: string): number {
  const tokens = normName(query).split(" ").filter(Boolean);
  const fl = full.toLowerCase();
  const words = fl.split(/\s+/);
  let total = 0;
  for (const t of tokens) {
    let s = 0;
    if (words.some((w) => w.startsWith(t))) s = 100;
    else if (fl.includes(t)) s = 50;
    if (s === 0) return 0;
    total += s;
  }
  return total;
}

export type EmployeeCandidate = {
  employeeKey: string;
  fullName: string;
  phone: string;
  email: string;
  city: string;
  state: string;
};

export type EmployeeMatch = {
  parsed: ParsedEmployeeRow;
  candidates: EmployeeCandidate[];
};

export type EmployeeReconcilePlan = {
  /** new rows with no plausible existing match — created automatically */
  autoCreate: ParsedEmployeeRow[];
  /** new rows that resemble existing people — coordinator chooses link vs create */
  ambiguous: EmployeeMatch[];
};

/** Plan employee reconciliation for the new (blank-key) Employees-tab rows.
 *  Bias toward *asking*: any plausible name match → ambiguous (prompt the
 *  coordinator); only truly-novel names auto-create. */
export async function planEmployeeReconciliation(
  parsed: ParsedRoster,
  existing?: RosterEmployeeRow[],
): Promise<EmployeeReconcilePlan> {
  const roster = existing ?? (await loadActiveEmployeeRows());
  const autoCreate: ParsedEmployeeRow[] = [];
  const ambiguous: EmployeeMatch[] = [];

  for (const row of parsed.employees) {
    if (row.employeeKey) continue; // already an existing person
    const scored = roster
      .map((e) => ({ e, score: scoreName(row.fullName, e.fullName) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
    if (scored.length === 0) {
      autoCreate.push(row);
    } else {
      ambiguous.push({
        parsed: row,
        candidates: scored.map((x) => ({
          employeeKey: x.e.employeeKey,
          fullName: x.e.fullName,
          phone: x.e.phone,
          email: x.e.email,
          city: x.e.city,
          state: x.e.state,
        })),
      });
    }
  }
  return { autoCreate, ambiguous };
}

// ─── Contact-info updates for EXISTING employees ───────────────────────────────
// A coordinator may correct an existing person's phone/email/address on the
// Employees tab. We surface those diffs for confirmation (never auto-applied,
// never silently overwritten). Name fields are intentionally excluded — Excel
// autocomplete makes sheet-driven name edits too risky; names change in the
// Employee Directory.

/** field = ParsedEmployeeRow/RosterEmployeeRow property; col = employees column. */
export const CONTACT_FIELDS = [
  { key: "phone", label: "Phone", col: "phone" },
  { key: "email", label: "Email", col: "email" },
  { key: "address", label: "Address", col: "address" },
  { key: "city", label: "City", col: "city" },
  { key: "state", label: "State", col: "state_code" },
  { key: "zip", label: "Zip", col: "zip" },
] as const;

export type ContactChange = { field: string; label: string; from: string; to: string };
export type ContactUpdate = { employeeKey: string; fullName: string; changes: ContactChange[] };

/** Diff the sheet's existing-employee rows against the DB. A blank sheet cell is
 *  "no change" (we never clear a DB value). Phone compares on digits only so
 *  formatting differences don't register as edits. */
export function planContactUpdates(parsed: ParsedRoster, existing: RosterEmployeeRow[]): ContactUpdate[] {
  const byKey = new Map(existing.map((e) => [e.employeeKey, e]));
  const out: ContactUpdate[] = [];
  for (const row of parsed.employees) {
    if (!row.employeeKey) continue; // new employees handled by reconciliation
    const cur = byKey.get(row.employeeKey);
    if (!cur) continue;
    const changes: ContactChange[] = [];
    for (const f of CONTACT_FIELDS) {
      const to = String((row as any)[f.key] ?? "").trim();
      if (!to) continue; // blank = leave the DB value alone
      const from = String((cur as any)[f.key] ?? "").trim();
      const same = f.key === "phone"
        ? to.replace(/\D/g, "") === from.replace(/\D/g, "")
        : to.toLowerCase() === from.toLowerCase();
      if (!same) changes.push({ field: f.key, label: f.label, from, to });
    }
    if (changes.length) out.push({ employeeKey: row.employeeKey, fullName: row.fullName, changes });
  }
  return out;
}

// ─── Commit ────────────────────────────────────────────────────────────────────

export type EmployeeDecision = { action: "create" | "link"; linkKey?: string };

/** Approved contact updates to apply: employee_key + the columns→values. */
export type ApprovedUpdate = { employeeKey: string; set: Record<string, string> };

export type ImportResult = {
  employeesCreated: number;
  employeesLinked: number;
  employeesUpdated: number;
  assignmentsUpserted: number;
  assignmentsDeleted: number;
  /** How many of those have their own start/end, different from the day's. */
  ownTimes: number;
  /** Rows not imported, with the tab and reason (written back to the Status column). */
  skipped: SheetSkip[];
  /** Day tabs read, and other tabs left alone (the coordinators' scratch tabs). */
  tabsRead: number;
  tabsIgnored: string[];
  /** Non-blocking notices — e.g. a new employee whose First/Last didn't match
   *  the Full Name (Excel autocomplete), reconciled from the Full Name. */
  warnings: string[];
};

/** Reconcile a new employee's name parts against the Full Name. Excel's in-cell
 *  AutoComplete can silently fill First/Last from another row (e.g. "Doe" ->
 *  "Doeringer"). The Full Name is what the coordinator sees and what the Crew
 *  dropdown binds to, so it's authoritative: a typed First/Last is trusted only
 *  when it actually appears in the Full Name; otherwise it's re-derived and a
 *  warning is raised. */
function reconcileName(fullNameRaw: string, firstRaw: string, lastRaw: string): {
  fullName: string; first: string; last: string; warning: string | null;
} {
  const fullName = (fullNameRaw || [firstRaw, lastRaw].filter(Boolean).join(" ")).trim();
  const tokens = fullName.split(/\s+/).filter(Boolean);
  const derivedFirst = tokens[0] ?? "";
  const derivedLast = tokens.slice(1).join(" ");
  const first = firstRaw.trim();
  const last = lastRaw.trim();
  const fl = fullName.toLowerCase();
  const firstBad = !!first && !fl.includes(first.toLowerCase());
  const lastBad = !!last && !fl.includes(last.toLowerCase());
  const finalFirst = first && !firstBad ? first : derivedFirst;
  const finalLast = last && !lastBad ? last : derivedLast;
  let warning: string | null = null;
  if (firstBad || lastBad) {
    const bad = [firstBad ? `First "${first}"` : "", lastBad ? `Last "${last}"` : ""].filter(Boolean).join(" / ");
    warning = `"${fullName}": ${bad} didn't match the Full Name (likely Excel autocomplete) — saved as ${finalFirst} ${finalLast}. Verify on the Employees tab.`;
  }
  return { fullName, first: finalFirst, last: finalLast, warning };
}

function newAssignmentId(): string {
  return `jra-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
function newEmployeeKey(i: number): string {
  return `emp-${Date.now().toString(36)}-${i}`;
}

/**
 * Commit a parsed roster onto a job.
 *
 * @param decisions  keyed by normalized full-name, for the ambiguous rows from
 *                   planEmployeeReconciliation. autoCreate rows are always
 *                   created. Rows with an existing employeeKey are linked as-is.
 */
export async function commitRosterImport(
  jobRequestId: string,
  parsed: ParsedRoster,
  decisions: Map<string, EmployeeDecision>,
  todayISO: string,
  approvedUpdates: ApprovedUpdate[] = [],
): Promise<ImportResult> {
  // ── Step 0: job-identity guard ──
  if (parsed.meta.jobRequestId !== jobRequestId) {
    throw new Error(
      `This sheet was exported for Job ${parsed.meta.jobNo || parsed.meta.jobRequestId} (${parsed.meta.eventName}). ` +
        `You're uploading to a different job. Open the right job or export a fresh template.`,
    );
  }

  const result: ImportResult = {
    employeesCreated: 0,
    employeesLinked: 0,
    employeesUpdated: 0,
    assignmentsUpserted: 0,
    assignmentsDeleted: 0,
    ownTimes: 0,
    skipped: [],
    tabsRead: 0,
    tabsIgnored: parsed.ignoredTabs,
    warnings: [],
  };

  // ── Step A: resolve employees (name → employee_key) ──
  const keyByName = new Map<string, string>(); // normName -> employee_key
  const toCreate: { record: any; name: string }[] = [];
  let createIdx = 0;

  for (const row of parsed.employees) {
    const nkey = normName(row.fullName);
    if (row.employeeKey) {
      keyByName.set(nkey, row.employeeKey);
      continue;
    }
    const decision = decisions.get(nkey);
    if (decision?.action === "link" && decision.linkKey) {
      keyByName.set(nkey, decision.linkKey);
      result.employeesLinked++;
      continue;
    }
    // create (explicit decision, or auto for novel names with no decision)
    const employeeKey = newEmployeeKey(createIdx++);
    keyByName.set(nkey, employeeKey);
    const nm = reconcileName(row.fullName, row.first, row.last);
    if (nm.warning) result.warnings.push(nm.warning);
    toCreate.push({
      name: row.fullName,
      record: {
        employee_key: employeeKey,
        full_name: nm.fullName,
        first_name: nm.first,
        last_name: nm.last,
        phone: row.phone || null,
        email: row.email || null,
        address: row.address || null,
        city: row.city || null,
        state_code: row.state || null,
        zip: row.zip || null,
        // No `type` column on employees — it's derived from employment_type
        // (≠ "Employee" ⇒ contractor), so leaving it unset is correct here.
        source: "roster-import",
        hire_date: todayISO,
        is_deleted: false,
      },
    });
  }

  if (toCreate.length > 0) {
    const { error } = await supabase.from("employees").insert(toCreate.map((t) => t.record));
    if (error) throw new Error(`Failed to create new employees: ${error.message}`);
    result.employeesCreated = toCreate.length;
  }

  // Apply coordinator-confirmed contact updates to existing employees.
  for (const u of approvedUpdates) {
    if (!u.employeeKey || Object.keys(u.set).length === 0) continue;
    const { error } = await supabase.from("employees").update(u.set).eq("employee_key", u.employeeKey);
    if (error) throw new Error(`Failed to update employee ${u.employeeKey}: ${error.message}`);
    result.employeesUpdated++;
  }

  // ── Step B: each day tab's rows → person-days ──
  // The role comes from the VISIBLE columns (Position/Specialty, Shift), not
  // the hidden ids — a coordinator can copy a row and change its dropdowns.
  // Hidden ids are only a fallback when the visible value is blank.
  const jobDays = await loadJobRequestDays(jobRequestId);
  const dayById = new Map(jobDays.map((d) => [d.id, d]));
  const shifts = await loadShifts(jobRequestId);
  const shiftByLabel = new Map(shifts.map((s) => [s.label.toLowerCase(), s.id]));
  const shiftIds = new Set(shifts.map((s) => s.id));

  const spcRes = await supabase.from("specialties").select("id, position_id");
  if (spcRes.error) throw spcRes.error;
  const posBySpecialty = new Map<string, string>();
  for (const s of spcRes.data ?? []) posBySpecialty.set(s.id, s.position_id);

  const ownedDays = new Set<string>();
  for (const t of parsed.dayTabs) {
    if (dayById.has(t.dayId)) ownedDays.add(t.dayId);
    else result.warnings.push(`Tab ${t.sheet} is for a day that's no longer on this job, so it was left out.`);
  }
  result.tabsRead = ownedDays.size;

  const skip = (r: ParsedCrewRow, reason: string) =>
    result.skipped.push({ sheet: r.sheet, dayId: r.dayId, rowNumber: r.rowNumber, employeeName: r.employeeName, reason });

  const rows: SheetCrewRow[] = [];
  for (const r of parsed.crew) {
    if (!ownedDays.has(r.dayId)) continue;
    const employeeKey = keyByName.get(normName(r.employeeName));
    if (!employeeKey) { skip(r, "employee not found on the Employees tab"); continue; }

    let shiftId = "";
    if (r.shiftLabel) {
      shiftId = shiftByLabel.get(r.shiftLabel.toLowerCase()) ?? "";
      if (!shiftId) { skip(r, `shift "${r.shiftLabel}" isn't on this job`); continue; }
    } else if (shiftIds.has(r.shiftId)) shiftId = r.shiftId;

    let specialtyId =
      parsed.roleByPosSpec.get(`${r.positionName.toLowerCase()}||${r.specialtyName.toLowerCase()}`) ||
      (r.specialtyName ? parsed.roleSpecByName.get(r.specialtyName.toLowerCase()) : "") ||
      r.specialtyId ||
      "";
    if (specialtyId && !posBySpecialty.has(specialtyId)) specialtyId = ""; // stale id
    if (!specialtyId) { skip(r, `"${r.specialtyName || "(blank)"}" is not a valid role`); continue; }

    rows.push({
      sheet: r.sheet,
      rowNumber: r.rowNumber,
      dayId: r.dayId,
      employeeKey,
      employeeName: r.employeeName,
      positionId: posBySpecialty.get(specialtyId) ?? "",
      specialtyId,
      shiftId,
      startTime: r.startTime,
      endTime: r.endTime,
      confirmed: r.confirmed,
      reminder: r.reminder,
      notes: r.notes,
    });
  }

  const existing = (await loadAssignmentsForRequest(jobRequestId)).filter((a) => ownedDays.has(a.jobRequestDayId));
  const plan = planSheetCrew(rows, existing, dayById, newAssignmentId);
  result.skipped.push(...plan.skipped);
  result.warnings.push(...plan.warnings);
  result.ownTimes = plan.ownTimes;

  // Remove who's gone first, so nobody's new row collides with an old one.
  for (const id of rowsToDelete(existing, plan.days)) {
    await deleteAssignment(id);
    result.assignmentsDeleted++;
  }
  for (const d of plan.days) {
    const saved = entriesOf(d);
    await savePersonDayAssignments(saved);
    result.assignmentsUpserted += saved.length;
  }

  return result;
}

// ─── Step C: re-export the fix-loop workbook ───────────────────────────────────

/** Build the post-import workbook: fresh committed state + any skipped rows
 *  added to their day's tab with the reason in the Status column. */
export async function buildReexportBlob(
  jobRequestId: string,
  source: RosterSource,
  exportedAtISO: string,
  skipped: ImportResult["skipped"],
): Promise<{ blob: Blob; filename: string }> {
  const data = await gatherRoster(jobRequestId, source);
  for (const s of skipped) {
    const tab = data.dayTabs.find((t) => t.dayId === s.dayId) ?? data.dayTabs[0];
    if (!tab) continue;
    if (tab.rows.length) tab.rows.push(null);
    tab.rows.push({
      count: "", positionName: "", specialtyName: "", shiftLabel: "", employeeName: s.employeeName,
      inTime: "", outTime: "", reminder: false, confirmed: false, notes: "",
      status: `⚠ skipped (row ${s.rowNumber}) — ${s.reason}`,
      assignmentId: "", positionId: "", specialtyId: "", shiftId: "",
    });
  }
  return rosterBlob(data, exportedAtISO, "_reviewed");
}
