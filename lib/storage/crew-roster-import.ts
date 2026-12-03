/**
 * Crew-roster spreadsheet — IMPORT side.
 *
 * Reads back a workbook produced by crew-roster-export.ts and reconciles it
 * onto a job:
 *   Step 0  job-identity guard (stamp must match the job on screen)
 *   Step A  employees-first — name-match existing or create new (min: a name)
 *   Step B  assignment upsert/delete diff against current assignments
 *   Step C  re-export with per-row Status notes as the fix loop
 *
 * See docs/crew-roster-spreadsheet-spec.md.
 */

import { supabase } from "@/lib/supabase/client";
import {
  loadAssignmentsForRequest,
  upsertAssignment,
  deleteAssignment,
} from "./job-request-assignments";
import { loadJobRequestDays } from "./job-request-days";
import { loadShifts } from "./job-request-shifts";
import { parseSheetTime, resolveRowTimes } from "./crew-roster-times";
import {
  gatherRoster,
  writeRosterWorkbook,
  loadActiveEmployeeRows,
  type RosterEmployeeRow,
} from "./crew-roster-export";
import {
  SHEET,
  CREW_COL,
  EMP_COL,
  ROLE_COL,
  CONFIRMED_YES,
  type RosterMeta,
  type RosterSource,
} from "./crew-roster-schema";
import type { JobRequestAssignment } from "@/lib/store/types";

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
  rowNumber: number;
  eventDate: string;   // visible Date column, normalized YYYY-MM-DD — authoritative for day binding
  shiftLabel: string;  // visible Shift column — authoritative for shift binding
  positionName: string;
  specialtyName: string;
  employeeName: string;
  /** HH:MM; "" = blank cell, null = not readable as a time. */
  startTime: string | null;
  endTime: string | null;
  confirmed: boolean;
  notes: string;
  dayId: string;
  shiftId: string;
  specialtyId: string;
  positionId: string;
  assignmentId: string;
};

export type ParsedRoster = {
  meta: RosterMeta;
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

/** Read a date cell as YYYY-MM-DD regardless of whether Excel kept it as text
 *  or coerced it to a real date (e.g. after the coordinator copied the row). */
function cellDate(ws: any, row: number, col: number): string {
  const v = ws.getCell(row, col)?.value;
  if (v == null) return "";
  const norm = (x: any): string => {
    if (x instanceof Date) {
      return `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, "0")}-${String(x.getUTCDate()).padStart(2, "0")}`;
    }
    const s = String(x).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    return s;
  };
  if (typeof v === "object" && !(v instanceof Date) && "result" in v) return norm((v as any).result);
  return norm(v);
}

/** Read a time cell as HH:MM (see parseSheetTime). */
function cellTime(ws: any, row: number, col: number): string | null {
  const v = ws.getCell(row, col)?.value;
  if (v instanceof Date || typeof v === "number") return parseSheetTime(v);
  if (v && typeof v === "object" && "result" in v) return parseSheetTime((v as any).result);
  return parseSheetTime(cellStr(ws, row, col));
}

// ─── Parse ───────────────────────────────────────────────────────────────────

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

  const crewWs = wb.getWorksheet(SHEET.crew);
  const empWs = wb.getWorksheet(SHEET.employees);
  const roleWs = wb.getWorksheet(SHEET.validRoles);
  if (!crewWs || !empWs) throw new Error("Roster workbook is missing the Crew or Employees tab.");

  const roleByPosSpec = new Map<string, string>();
  const roleSpecByName = new Map<string, string>();
  if (roleWs) {
    roleWs.eachRow((row: any, n: number) => {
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
  empWs.eachRow((row: any, n: number) => {
    if (n === 1) return;
    const first = cellStr(empWs, n, EMP_COL.first).trim();
    const last = cellStr(empWs, n, EMP_COL.last).trim();
    // Full Name is what the Crew dropdown shows, but tolerate a coordinator who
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

  const crew: ParsedCrewRow[] = [];
  crewWs.eachRow((row: any, n: number) => {
    if (n === 1) return;
    crew.push({
      rowNumber: n,
      eventDate: cellDate(crewWs, n, CREW_COL.date),
      shiftLabel: cellStr(crewWs, n, CREW_COL.shift).trim(),
      positionName: cellStr(crewWs, n, CREW_COL.position).trim(),
      specialtyName: cellStr(crewWs, n, CREW_COL.specialty).trim(),
      employeeName: cellStr(crewWs, n, CREW_COL.employee).trim(),
      startTime: cellTime(crewWs, n, CREW_COL.start),
      endTime: cellTime(crewWs, n, CREW_COL.end),
      confirmed: cellStr(crewWs, n, CREW_COL.confirmed).trim().toLowerCase() === CONFIRMED_YES.toLowerCase(),
      notes: cellStr(crewWs, n, CREW_COL.notes).trim(),
      dayId: cellStr(crewWs, n, CREW_COL.dayId).trim(),
      shiftId: cellStr(crewWs, n, CREW_COL.shiftId).trim(),
      specialtyId: cellStr(crewWs, n, CREW_COL.specialtyId).trim(),
      positionId: cellStr(crewWs, n, CREW_COL.positionId).trim(),
      assignmentId: cellStr(crewWs, n, CREW_COL.assignmentId).trim(),
    });
  });

  return { meta, crew, employees, roleByPosSpec, roleSpecByName };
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
  skipped: { rowNumber: number; employeeName: string; reason: string }[];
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

  // ── Step B: build desired assignments + diff ──
  // Binding is driven by the VISIBLE columns (Date, Shift, Position/Specialty),
  // not the hidden ids — so a coordinator can copy a row to other days (Excel
  // copies the hidden cells too) and it still binds to the day the row shows.
  // Hidden ids are only a fallback when the visible value can't be resolved.
  const jobDays = await loadJobRequestDays(jobRequestId);
  const dayById = new Map(jobDays.map((d) => [d.id, d]));
  const jobDayIds = new Set(jobDays.map((d) => d.id));
  const dayByDate = new Map(jobDays.map((d) => [d.eventDate, d.id]));
  const shifts = await loadShifts(jobRequestId);
  const shiftByLabel = new Map(shifts.map((s) => [s.label.toLowerCase(), s.id]));

  // specialty -> position lookup for derivation + validation
  const spcRes = await supabase.from("specialties").select("id, position_id");
  if (spcRes.error) throw spcRes.error;
  const posBySpecialty = new Map<string, string>();
  for (const s of spcRes.data ?? []) posBySpecialty.set(s.id, s.position_id);

  const existing = await loadAssignmentsForRequest(jobRequestId);
  const existingBySig = new Map<string, JobRequestAssignment>();
  for (const a of existing) existingBySig.set(`${a.jobRequestDayId}::${a.shiftId || ""}::${a.employeeKey || ""}`, a);

  const desired: JobRequestAssignment[] = [];
  const desiredSig = new Set<string>(); // dayId|shift|employeeKey — dedupe + keep-detection
  let sortOrder = 0;

  for (const r of parsed.crew) {
    if (!r.employeeName) continue; // unfilled slot — nothing to create
    const employeeKey = keyByName.get(normName(r.employeeName));
    if (!employeeKey) {
      result.skipped.push({ rowNumber: r.rowNumber, employeeName: r.employeeName, reason: "employee not found on the Employees tab" });
      continue;
    }
    // Day: visible Date first (copy-paste safe), hidden day_id as fallback.
    // The VISIBLE Date is authoritative. If it's filled but isn't a day on this
    // job, stop and say so — don't silently fall back to the hidden day_id (that
    // would make a date edit look ignored). Only use the hidden id when the
    // visible Date is blank.
    let dayId = "";
    if (r.eventDate) dayId = dayByDate.get(r.eventDate) ?? "";
    else if (jobDayIds.has(r.dayId)) dayId = r.dayId;
    if (!dayId) {
      const reason = r.eventDate
        ? `date ${r.eventDate} isn't a day on this job — add it under Daily Requirements, or fix the date`
        : "row has no date";
      result.skipped.push({ rowNumber: r.rowNumber, employeeName: r.employeeName, reason });
      continue;
    }
    // Shift: visible label first, hidden shift_id only when no label is shown.
    let shiftId = "";
    if (r.shiftLabel) shiftId = shiftByLabel.get(r.shiftLabel.toLowerCase()) ?? "";
    else if (r.shiftId) shiftId = r.shiftId;
    // Specialty: visible (position,specialty) pair first, then specialty name,
    // then hidden id — so changing the dropdown on a copied row wins.
    let specialtyId =
      parsed.roleByPosSpec.get(`${r.positionName.toLowerCase()}||${r.specialtyName.toLowerCase()}`) ||
      (r.specialtyName ? parsed.roleSpecByName.get(r.specialtyName.toLowerCase()) : "") ||
      r.specialtyId ||
      "";
    if (specialtyId && !posBySpecialty.has(specialtyId)) specialtyId = ""; // stale id
    if (!specialtyId) {
      result.skipped.push({ rowNumber: r.rowNumber, employeeName: r.employeeName, reason: `"${r.specialtyName || "(blank)"}" is not a valid role` });
      continue;
    }
    const positionId = posBySpecialty.get(specialtyId) ?? "";
    const sig = `${dayId}::${shiftId || ""}::${employeeKey}`;
    if (desiredSig.has(sig)) {
      result.skipped.push({ rowNumber: r.rowNumber, employeeName: r.employeeName, reason: "duplicate (same day, shift, employee)" });
      continue;
    }
    desiredSig.add(sig);
    // Reuse the existing assignment's id when one already covers this slot
    // (idempotent update); otherwise mint a fresh id. The hidden assignment_id
    // is intentionally NOT trusted — a copied row carries a stale one.
    const id = existingBySig.get(sig)?.id || newAssignmentId();
    const times = resolveRowTimes(r.startTime, r.endTime, dayById.get(dayId) ?? {});
    if (times.plannedIn1 || times.plannedOut1) result.ownTimes++;
    if (times.warning) {
      result.warnings.push(`${r.employeeName}, ${[r.eventDate, r.shiftLabel].filter(Boolean).join(" ")}: ${times.warning}.`);
    }
    desired.push({
      id,
      jobRequestDayId: dayId,
      employeeKey,
      positionId: positionId || undefined,
      specialtyId,
      shiftId: shiftId || undefined,
      confirmed: r.confirmed,
      notes: r.notes || undefined,
      sortOrder: sortOrder++,
      plannedIn1: times.plannedIn1,
      plannedOut1: times.plannedOut1,
    });
  }

  // Existing assignments not present in the sheet (by slot signature) → delete.
  for (const a of existing) {
    const sig = `${a.jobRequestDayId}::${a.shiftId || ""}::${a.employeeKey || ""}`;
    if (!desiredSig.has(sig)) {
      await deleteAssignment(a.id);
      result.assignmentsDeleted++;
    }
  }

  for (const a of desired) {
    await upsertAssignment(a);
    result.assignmentsUpserted++;
  }

  return result;
}

// ─── Step C: re-export the fix-loop workbook ───────────────────────────────────

/** Build the post-import workbook: fresh committed state + any skipped rows
 *  appended with their reason in the Status column. */
export async function buildReexportBlob(
  jobRequestId: string,
  source: RosterSource,
  exportedAtISO: string,
  skipped: ImportResult["skipped"],
): Promise<{ blob: Blob; filename: string }> {
  const data = await gatherRoster(jobRequestId, source);
  // Append skipped rows so the coordinator can see + fix them.
  for (const s of skipped) {
    data.slots.push({
      eventDate: "", shiftLabel: "", call: "", start: "", end: "",
      specialtyName: "", positionName: "", employeeName: s.employeeName,
      confirmed: false, notes: "", status: `⚠ skipped — ${s.reason}`,
      dayId: "", shiftId: "", specialtyId: "", positionId: "", assignmentId: "",
    });
  }
  const wb = await writeRosterWorkbook(data, exportedAtISO);
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const safe = (data.job.jobNo || data.job.eventName || "roster").replace(/[^\w.-]+/g, "_");
  return { blob, filename: `crew-roster_${safe}_reviewed.xlsx` };
}
