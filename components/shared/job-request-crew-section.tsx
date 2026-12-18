"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PayrollReadinessFlag } from "./payroll-readiness-flag";
import { useDayReplies } from "@/lib/crew-texts/replies-client";
import { supabase } from "@/lib/supabase/client";
import {
  loadJobRequestDays,
  loadCrewNeedsForRequest,
} from "@/lib/storage/job-request-days";
import {
  loadAssignmentsForRequest,
  deleteAssignment,
  savePersonDayAssignments,
  saveAssignmentOrder,
} from "@/lib/storage/job-request-assignments";
import { loadShifts } from "@/lib/storage/job-request-shifts";
import type {
  JobRequestDay,
  JobRequestAssignment,
  JobRequestCrewNeed,
  JobRequestShift,
  Position,
  Specialty,
} from "@/lib/store/types";
import { LazyEmployeePicker, type PickerEmployee } from "./employee-picker";
import { LazyPick } from "./lazy-pick";
import { startRowDrag } from "@/lib/timekeeping/row-drag";
import { entriesOf } from "@/lib/timekeeping/person-day";
import {
  copyCrewDays, editCrewPlanned, editCrewRole, editCrewShared, findCrewOnDay, orderCrewLines,
  moveCrewPerson, orderCrew, pairCrew, renumberCrew, replaceCrewDay,
  type CrewDay, type CrewEditResult, type CrewRolePatch, type PlannedPatch,
} from "@/lib/timekeeping/crew-day";
import { PRINT_SORT_LABEL, sortForPrint, type PrintSort } from "@/lib/jobs/print-format";
import { EqualizerLoader } from "./equalizer-loader";
import { buildRosterWorkbookBlob, loadActiveEmployeeRows } from "@/lib/storage/crew-roster-export";
import {
  parseRosterWorkbook,
  planEmployeeReconciliation,
  planContactUpdates,
  commitRosterImport,
  buildReexportBlob,
  CONTACT_FIELDS,
  type EmployeeMatch,
  type EmployeeDecision,
  type ParsedRoster,
  type ContactUpdate,
  type ApprovedUpdate,
} from "@/lib/storage/crew-roster-import";
import type { RosterSource } from "@/lib/storage/crew-roster-schema";
import { formatClockRange } from "@/lib/time-utils";

/** True when this assignment carries any planned time of its own — i.e. it is
 *  a real override rather than a row riding the day window. */
function hasOverride(a: JobRequestAssignment): boolean {
  return !!(a.plannedIn1 || a.plannedOut1 || a.plannedIn2 || a.plannedOut2);
}

/**
 * One planned-time field (#69).
 *
 * Shows the time this person is actually scheduled for: their own override in
 * dark text, or the day window's time in grey when they ride the default. The
 * inherited value is DISPLAY ONLY — nothing is written unless the field is
 * changed, so an untouched row keeps following the day window if it moves.
 *
 * Why a native picker holding a value rather than a placeholder: Safari ignores
 * `placeholder` on time inputs and draws a plausible "12:30 PM" in an empty one
 * (#39). With a value there is nothing for it to invent. When there is no
 * value at all (no override and no day time), the field is a plain text box
 * showing "—" until focused, for the same reason.
 */
function PlannedTimeInput({
  label, stored, inherited, disabled, onChange,
}: {
  label: string;
  stored?: string;
  inherited?: string;
  disabled: boolean;
  onChange: (v: string | undefined) => void;
}) {
  const [focused, setFocused] = useState(false);
  const shown = stored || inherited || "";
  const usePicker = !!shown || focused;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
      <input
        type={usePicker ? "time" : "text"}
        aria-label={label}
        disabled={disabled}
        value={shown}
        placeholder="—"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          const v = e.target.value || undefined;
          // Picking the day's own time is not an override — keep following the day.
          onChange(v && v === inherited ? undefined : v);
        }}
        title={stored ? "This person's own time" : inherited ? "From the day's schedule" : undefined}
        style={{ width: 118, flex: "0 0 auto", color: stored ? "#111" : "#9ca3af" }}
      />
      {stored && !disabled && (
        <button
          type="button"
          className="secondary"
          onClick={() => onChange(undefined)}
          title={inherited ? "Reset to the day's schedule" : "Clear"}
          aria-label={`Reset ${label}`}
          style={{ padding: "0 4px", fontSize: 11, lineHeight: 1.4 }}
        >↺</button>
      )}
    </span>
  );
}

// Global CSS sets input{width:100%}; checkboxes/radios must opt out or they
// stretch the row and shove the label to the far edge.
const checkInputStyle: React.CSSProperties = { width: "auto", flex: "0 0 auto", margin: 0 };

const menuItemStyle: React.CSSProperties = {
  display: "block", width: "100%", textAlign: "left", padding: "8px 12px",
  background: "none", border: "none", borderBottom: "1px solid #f0e9e0",
  cursor: "pointer", fontSize: 12, color: "#0366d6",
};

// Must match normName() in crew-roster-import.ts so decision keys line up.
function normNameKey(s: string): string {
  return s.toLowerCase().trim().replace(/\s+/g, " ");
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function newAssignmentId(): string {
  return `jra-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// Same choices as Timekeeping (#124): "My order" is the dragged order, saved
// for everyone; the others only change what is on screen. Remembered per device.
type CrewSort = "mine" | PrintSort;
const CREW_SORT_KEY = "aos.crew.sort";
const CREW_SORT_LABEL: Record<CrewSort, string> = { mine: "My order", ...PRINT_SORT_LABEL };
const parseCrewSort = (v: string | null): CrewSort => (v === "last" || v === "first" || v === "position" ? v : "mine");

type Name = { firstName: string; lastName: string };
const nameText = (n: Name | undefined) => (n ? `${n.firstName} ${n.lastName}`.trim() : "");

/** Names for the people on the job, for find and sort (the rows carry only the key). */
async function loadNames(keys: string[]): Promise<Map<string, Name>> {
  const out = new Map<string, Name>();
  for (let i = 0; i < keys.length; i += 300) {
    const { data, error } = await supabase.from("employees")
      .select("employee_key, first_name, last_name, full_name").in("employee_key", keys.slice(i, i + 300));
    if (error) throw error;
    for (const r of (data ?? []) as any[]) {
      const parts = String(r.full_name ?? "").trim().split(/\s+/);
      out.set(r.employee_key, {
        firstName: r.first_name || parts[0] || "",
        lastName: r.last_name || parts.slice(1).join(" ") || "",
      });
    }
  }
  return out;
}

export function JobRequestCrewSection({
  jobRequestId,
  disabled = false,
  hideHeader = false,
  onChanged,
}: {
  jobRequestId: string;
  disabled?: boolean;
  hideHeader?: boolean;
  /** Fired after any assignment is added, changed, removed or copied, so the
   *  parent can re-run the job health check (payroll readiness). */
  onChanged?: () => void;
}) {
  const [days, setDays] = useState<JobRequestDay[]>([]);
  // Every assignment on the job, all days. A person's day = a main row plus, when
  // line 2 is a different role, a linked row (#125/#126).
  const [rows, setRows] = useState<JobRequestAssignment[]>([]);
  const [names, setNames] = useState<Map<string, Name>>(new Map());
  /** Crew who acknowledged the current PPE version (null = no PPE list yet). */
  const [ppeAcked, setPpeAcked] = useState<Set<string> | null>(null);
  const [replyKey, setReplyKey] = useState(0);
  const replies = useDayReplies(jobRequestId, replyKey);
  const todayIso = useMemo(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }, []);
  const [shifts, setShifts] = useState<JobRequestShift[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [crewNeedsByDay, setCrewNeedsByDay] = useState<Record<string, JobRequestCrewNeed[]>>({});
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ text: string; ok: boolean; sticky?: boolean } | null>(null);
  const msgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  // ─── Roster spreadsheet round-trip ───────────────────────────────────────
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rosterBusy, setRosterBusy] = useState(false);
  const [rosterStatus, setRosterStatus] = useState("Working…");
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  // Pending name-variation decisions surfaced after an import parse.
  const [pendingImport, setPendingImport] = useState<{
    parsed: ParsedRoster;
    ambiguous: EmployeeMatch[];
    autoCreateCount: number;
    // employee normName -> chosen action
    choices: Record<string, EmployeeDecision>;
    // contact-field edits to existing employees, awaiting confirmation
    contactUpdates: ContactUpdate[];
    // `${employeeKey}::${field}` -> apply this change?
    approvedFields: Record<string, boolean>;
  } | null>(null);

  // Load positions + specialties once. Employees are loaded by EmployeePicker
  // on first focus (search-on-type, scales to thousands).
  useEffect(() => {
    Promise.all([
      supabase.from("positions").select("*").eq("is_active", true).order("sort_order"),
      supabase.from("specialties").select("*").eq("is_active", true).order("sort_order"),
    ]).then(([posRes, spcRes]) => {
      setPositions((posRes.data ?? []).map((r: any) => ({
        id: r.id, name: r.name, sortOrder: r.sort_order, isActive: r.is_active,
      })));
      setSpecialties((spcRes.data ?? []).map((r: any) => ({
        id: r.id, positionId: r.position_id, name: r.name, sortOrder: r.sort_order, isActive: r.is_active,
      })));
    });
  }, []);

  async function reload(keepOpen = false) {
    if (!jobRequestId) { setDays([]); setRows([]); setCrewNeedsByDay({}); setShifts([]); setLoading(false); return; }
    if (!keepOpen) setLoading(true);
    try {
      const ds = await loadJobRequestDays(jobRequestId);
      setDays(ds);
      const [allAsg, allNeeds, shiftList] = await Promise.all([
        loadAssignmentsForRequest(jobRequestId),
        loadCrewNeedsForRequest(jobRequestId),
        loadShifts(jobRequestId),
      ]);
      setShifts(shiftList);
      setRows(allAsg);
      const crewKeys = Array.from(new Set(allAsg.map((a) => a.employeeKey).filter(Boolean) as string[]));
      setNames(await loadNames(crewKeys));
      setReplyKey((k) => k + 1);
      const { data: pv } = await supabase.from("ppe_versions").select("version").order("version", { ascending: false }).limit(1);
      const version = (pv ?? [])[0]?.version as number | undefined;
      if (version && crewKeys.length) {
        const { data: acks } = await supabase.from("ppe_acks").select("employee_key").eq("version", version).in("employee_key", crewKeys);
        setPpeAcked(new Set(((acks ?? []) as any[]).map((r) => r.employee_key)));
      } else setPpeAcked(version ? new Set() : null);

      const groupedNeeds: Record<string, JobRequestCrewNeed[]> = {};
      for (const d of ds) groupedNeeds[d.id] = [];
      for (const n of allNeeds) {
        if (!groupedNeeds[n.jobRequestDayId]) groupedNeeds[n.jobRequestDayId] = [];
        groupedNeeds[n.jobRequestDayId].push(n);
      }
      setCrewNeedsByDay(groupedNeeds);

      if (!keepOpen) setExpandedIds(ds.length <= 1 ? new Set(ds.map((d) => d.id)) : new Set());
    } catch (err: any) {
      setMsg({ text: `Load failed: ${err?.message ?? err}`, ok: false });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void reload(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [jobRequestId]);

  const specialtiesByPosition = useMemo(() => {
    const map = new Map<string, Specialty[]>();
    for (const s of specialties) {
      const list = map.get(s.positionId) ?? [];
      list.push(s);
      map.set(s.positionId, list);
    }
    return map;
  }, [specialties]);

  function flash(text: string, ok = true, sticky = false) {
    if (msgTimerRef.current) { clearTimeout(msgTimerRef.current); msgTimerRef.current = null; }
    setMsg({ text, ok, sticky });
    // Errors stay until dismissed; successes auto-clear.
    if (!sticky && ok) msgTimerRef.current = setTimeout(() => setMsg(null), 2500);
  }

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }
  function expandAll()   { setExpandedIds(new Set(days.map((d) => d.id))); }
  function collapseAll() { setExpandedIds(new Set()); }

  // ─── People, filter, sort ────────────────────────────────────────────────
  const ordered = useMemo(() => orderCrew(rows), [rows]);
  const peopleByDay = useMemo(() => {
    const m = new Map<string, CrewDay[]>();
    for (const d of pairCrew(ordered)) {
      const list = m.get(d.main.jobRequestDayId) ?? [];
      list.push(d);
      m.set(d.main.jobRequestDayId, list);
    }
    return m;
  }, [ordered]);
  const positionNameById = useMemo(() => new Map(positions.map((p) => [p.id, p.name])), [positions]);
  const specialtyNameById = useMemo(() => new Map(specialties.map((sp) => [sp.id, sp.name])), [specialties]);
  const shiftLabelById = useMemo(() => new Map(shifts.map((sh) => [sh.id, sh.label])), [shifts]);
  const positionsInUse = useMemo(() => {
    const ids = new Set(rows.map((r) => r.positionId).filter(Boolean) as string[]);
    return positions.filter((p) => ids.has(p.id));
  }, [rows, positions]);

  const [nameFilter, setNameFilter] = useState("");
  const [positionFilter, setPositionFilter] = useState("");
  const [crewSort, setCrewSort] = useState<CrewSort>("mine");
  useEffect(() => {
    try { setCrewSort(parseCrewSort(localStorage.getItem(CREW_SORT_KEY))); } catch { /* storage unavailable */ }
  }, []);
  function changeCrewSort(next: CrewSort) {
    setCrewSort(next);
    try { localStorage.setItem(CREW_SORT_KEY, next); } catch { /* storage unavailable */ }
  }
  useEffect(() => { setNameFilter(""); setPositionFilter(""); }, [jobRequestId]);
  const filterOn = !!(nameFilter.trim() || positionFilter);
  const canReorder = crewSort === "mine" && !filterOn && !disabled;
  const personName = (d: CrewDay) => nameText(names.get(d.main.employeeKey ?? ""));
  function visibleFor(dayId: string): CrewDay[] {
    const all = peopleByDay.get(dayId) ?? [];
    const words = nameFilter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = !filterOn ? all : all.filter((d) =>
      words.every((w) => personName(d).toLowerCase().includes(w))
      && (!positionFilter || entriesOf(d).some((r) => r.positionId === positionFilter)));
    return crewSort === "mine" ? shown : sortForPrint(shown, crewSort, (d) => ({
      ...(names.get(d.main.employeeKey ?? "") ?? { firstName: "", lastName: "" }),
      position: positionNameById.get(d.main.positionId || "") ?? "",
      specialty: specialtyNameById.get(d.main.specialtyId || "") ?? "",
    }));
  }

  /** Open the person's day, clear the filter, and scroll to them. */
  const [highlightId, setHighlightId] = useState<string | null>(null);
  function revealPerson(d: CrewDay) {
    setNameFilter(""); setPositionFilter("");
    setExpandedIds((prev) => new Set(prev).add(d.main.jobRequestDayId));
    setHighlightId(d.main.id);
    window.setTimeout(() => {
      document.querySelector(`tbody[data-person="${CSS.escape(d.main.id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 150);
    window.setTimeout(() => setHighlightId((cur) => (cur === d.main.id ? null : cur)), 2500);
  }

  // ─── Saving ──────────────────────────────────────────────────────────────
  /** Show the edit at once, then save the person's row(s). On a refusal the
   *  job is reloaded so the screen shows what is really stored. */
  async function saveDay(mainId: string, { day, removedId }: CrewEditResult) {
    setRows((cur) => replaceCrewDay(cur, mainId, day));
    try {
      await savePersonDayAssignments(entriesOf(day), removedId);
      onChanged?.();
    } catch (err: any) {
      flash(`Save failed: ${err?.message ?? err}`, false);
      void reload(true);
    }
  }
  const newIdCtx = { newId: newAssignmentId };
  // #10: after any role or time edit, line 1 is the block worked first.
  const inOrder = (day: CrewDay) => orderCrewLines(day, days.find((x) => x.id === day.main.jobRequestDayId) ?? {});
  const setRole = (d: CrewDay, line: 1 | 2, patch: CrewRolePatch) => {
    const r = editCrewRole(d, line, patch, newIdCtx);
    // #12: picking a shift that has default times fills that line's planned
    // times; the person's times can still be changed afterwards.
    const sh = patch.shiftId ? shifts.find((x) => x.id === patch.shiftId) : undefined;
    const filled = sh && (sh.startTime || sh.endTime)
      ? editCrewPlanned(r.day, line === 1
        ? { ...(sh.startTime ? { plannedIn1: sh.startTime } : {}), ...(sh.endTime ? { plannedOut1: sh.endTime } : {}) }
        : { ...(sh.startTime ? { plannedIn2: sh.startTime } : {}), ...(sh.endTime ? { plannedOut2: sh.endTime } : {}) })
      : r.day;
    return saveDay(d.main.id, { ...r, day: inOrder(filled) });
  };
  const setPlanned = (d: CrewDay, patch: PlannedPatch) => saveDay(d.main.id, { day: inOrder(editCrewPlanned(d, patch)), removedId: null });
  const setShared = (d: CrewDay, patch: Parameters<typeof editCrewShared>[1]) =>
    saveDay(d.main.id, { day: editCrewShared(d, patch), removedId: null });

  const nextOrder = (dayId: string) =>
    rows.filter((r) => r.jobRequestDayId === dayId).reduce((n, r) => Math.max(n, r.sortOrder + 1), 0);

  function changePerson(d: CrewDay, emp: PickerEmployee) {
    // One entry per person per day: a second role goes on line 2.
    const clash = findCrewOnDay(rows, emp.employeeKey, d.main.jobRequestDayId, d.main.id);
    if (clash) {
      alert(`${emp.fullName} is already on this day. Use line 2 for a second position or shift.`);
      revealPerson(clash);
      return;
    }
    setNames((cur) => new Map(cur).set(emp.employeeKey, {
      firstName: emp.firstName || emp.fullName.split(" ")[0] || "",
      lastName: emp.lastName || emp.fullName.split(" ").slice(1).join(" ") || "",
    }));
    void setShared(d, { employeeKey: emp.employeeKey });
  }

  async function addAssignment(dayId: string) {
    // #72: reuse an untouched blank row on this day instead of stacking another.
    const blank = rows.find((a) => a.jobRequestDayId === dayId && !a.linkedToId
      && !a.employeeKey && !a.positionId && !a.specialtyId && !a.notes && !hasOverride(a)
      && (!a.shiftId || shifts.length === 1));
    if (blank) { revealPerson({ main: blank, linked: null }); return; }
    const next: JobRequestAssignment = {
      id: newAssignmentId(),
      jobRequestDayId: dayId,
      confirmed: false,
      sortOrder: nextOrder(dayId),
      // #106: a single-shift job fills its one shift in — the Shift column is
      // hidden below 2 shifts, so there is nothing to pick.
      shiftId: shifts.length === 1 ? shifts[0].id : undefined,
    };
    try {
      await savePersonDayAssignments([next]);
      setRows((cur) => [...cur, next]);
      setExpandedIds((prev) => new Set(prev).add(dayId));
      setNameFilter(""); setPositionFilter("");
      revealPerson({ main: next, linked: null });
      onChanged?.();
    } catch (err: any) {
      flash(`Add failed: ${err?.message ?? err}`, false);
    }
  }

  async function removePerson(d: CrewDay) {
    const ids = new Set(entriesOf(d).map((r) => r.id));
    try {
      await deleteAssignment(d.main.id);   // the linked row goes with it
      setRows((cur) => cur.filter((x) => !ids.has(x.id)));
      onChanged?.();
    } catch (err: any) {
      flash(`Delete failed: ${err?.message ?? err}`, false);
    }
  }

  async function copyFromPreviousDay(dayId: string, prevDayId: string) {
    const prev = peopleByDay.get(prevDayId) ?? [];
    if (prev.length === 0) { flash("Previous day has no assignments to copy.", false); return; }
    if (!confirm(`Copy ${prev.length} crew member(s) from the previous day?`)) return;
    const { rows: created, alreadyThere } = copyCrewDays(prev, rows, dayId, () => newAssignmentId(), nextOrder(dayId));
    try {
      if (created.length) await savePersonDayAssignments(created);
      setRows((cur) => [...cur, ...created]);
      const people = created.filter((r) => !r.linkedToId).length;
      flash(`Copied ${people} crew member(s).` + (alreadyThere.length
        ? ` Already on this day: ${alreadyThere.map((d) => personName(d) || "(no name)").join(", ")}.` : ""));
      onChanged?.();
    } catch (err: any) {
      flash(`Copy failed: ${err?.message ?? err}`, false);
      void reload(true);
    }
  }

  // Move someone, both lines, to another day of the job.
  const [moveModal, setMoveModal] = useState<null | { mainId: string; dayId: string }>(null);
  function moveToDay() {
    if (!moveModal) return;
    const d = pairCrew(rows).find((x) => x.main.id === moveModal.mainId);
    if (!d || !moveModal.dayId || moveModal.dayId === d.main.jobRequestDayId) { setMoveModal(null); return; }
    const clash = findCrewOnDay(rows, d.main.employeeKey, moveModal.dayId, d.main.id);
    if (clash) { alert(`${personName(d) || "This person"} is already on that day.`); return; }
    const order = nextOrder(moveModal.dayId);
    const moved = editCrewShared(d, { jobRequestDayId: moveModal.dayId });
    const day: CrewDay = {
      main: { ...moved.main, sortOrder: order },
      linked: moved.linked && { ...moved.linked, sortOrder: order + 1 },
    };
    void saveDay(d.main.id, { day, removedId: null });
    setMoveModal(null);
    revealPerson(day);
  }

  // #128: drag to reorder, both lines together, within the day.
  function reorder(mainId: string, beforeId: string | null) {
    const movedList = moveCrewPerson(ordered, mainId, beforeId);
    if (movedList === ordered) return;
    const dayId = rows.find((r) => r.id === mainId)?.jobRequestDayId;
    const { rows: next, changed } = renumberCrew(movedList, dayId);
    setRows(next);
    void saveAssignmentOrder(changed).catch((err: any) => {
      flash(`Couldn't save the order: ${err?.message ?? err}`, false);
      void reload(true);
    });
  }
  function nudge(d: CrewDay, people: CrewDay[], step: "up" | "down" | "top") {
    const i = people.findIndex((x) => x.main.id === d.main.id);
    if (step === "down") { if (i < people.length - 1) reorder(d.main.id, people[i + 2]?.main.id ?? null); return; }
    if (i > 0) reorder(d.main.id, people[step === "top" ? 0 : i - 1].main.id);
  }

  async function doExport(source: RosterSource) {
    setExportMenuOpen(false);
    setRosterStatus("Building the roster file…");
    setRosterBusy(true);
    try {
      const { blob, filename } = await buildRosterWorkbookBlob(jobRequestId, source, new Date().toISOString());
      downloadBlob(blob, filename);
      flash(`Exported ${filename}.`);
    } catch (err: any) {
      flash(`Export failed: ${err?.message ?? err}`, false);
    } finally {
      setRosterBusy(false);
    }
  }

  async function onPickImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-picking the same file
    if (!file) return;
    setRosterStatus("Reading the spreadsheet…");
    setRosterBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = await parseRosterWorkbook(buffer);
      if (parsed.meta.jobRequestId !== jobRequestId) {
        throw new Error(
          `This sheet is for Job ${parsed.meta.jobNo || parsed.meta.jobRequestId} (${parsed.meta.eventName}); you're on a different job.`,
        );
      }
      setRosterStatus("Checking employees…");
      const existing = await loadActiveEmployeeRows();
      const plan = await planEmployeeReconciliation(parsed, existing);
      const contactUpdates = planContactUpdates(parsed, existing);
      if (plan.ambiguous.length === 0 && contactUpdates.length === 0) {
        await finalizeImport(parsed, {}, []);
      } else {
        // Default every ambiguous row to its top candidate (link) — friction
        // is on choosing "create new", which the coordinator must opt into.
        const choices: Record<string, EmployeeDecision> = {};
        for (const m of plan.ambiguous) {
          choices[normNameKey(m.parsed.fullName)] = { action: "link", linkKey: m.candidates[0].employeeKey };
        }
        // Contact edits default to applied (checked); coordinator can uncheck.
        const approvedFields: Record<string, boolean> = {};
        for (const u of contactUpdates) for (const c of u.changes) approvedFields[`${u.employeeKey}::${c.field}`] = true;
        setPendingImport({
          parsed, ambiguous: plan.ambiguous, autoCreateCount: plan.autoCreate.length,
          choices, contactUpdates, approvedFields,
        });
      }
    } catch (err: any) {
      flash(`Import failed: ${err?.message ?? err}`, false);
    } finally {
      setRosterBusy(false);
    }
  }

  async function finalizeImport(
    parsed: ParsedRoster,
    choices: Record<string, EmployeeDecision>,
    approvedUpdates: ApprovedUpdate[],
  ) {
    setRosterStatus("Importing — saving crew & employees…");
    setRosterBusy(true);
    try {
      const decisions = new Map<string, EmployeeDecision>(Object.entries(choices));
      const result = await commitRosterImport(jobRequestId, parsed, decisions, new Date().toISOString().slice(0, 10), approvedUpdates);
      // Re-export the reviewed workbook (the fix loop).
      const { blob, filename } = await buildReexportBlob(
        jobRequestId, parsed.meta.source, new Date().toISOString(), result.skipped,
      );
      downloadBlob(blob, filename);
      await reload(true);
      const bits = [
        `${result.assignmentsUpserted} loaded`,
        result.assignmentsDeleted ? `${result.assignmentsDeleted} removed` : "",
        result.employeesCreated ? `${result.employeesCreated} new` : "",
        result.skipped.length ? `${result.skipped.length} need fixing — see downloaded sheet` : "",
      ].filter(Boolean);
      flash(bits.join(" · "), result.skipped.length === 0);

      // Unmissable completion notice. Always hand back the refreshed workbook;
      // only ask them to open it when something needs attention.
      const summary =
        `Import complete.\n\n` +
        `• ${result.assignmentsUpserted} crew loaded\n` +
        (result.ownTimes ? `• ${result.ownTimes} with their own start/end times\n` : "") +
        (result.assignmentsDeleted ? `• ${result.assignmentsDeleted} removed\n` : "") +
        (result.employeesCreated ? `• ${result.employeesCreated} new employee${result.employeesCreated === 1 ? "" : "s"} added\n` : "") +
        (result.employeesUpdated ? `• ${result.employeesUpdated} employee contact${result.employeesUpdated === 1 ? "" : "s"} updated\n` : "") +
        (result.employeesLinked ? `• ${result.employeesLinked} matched to existing people\n` : "") +
        (result.tabsIgnored.length ? `• Left alone (not AOS day tabs): ${result.tabsIgnored.join(", ")}\n` : "");
      const warnBlock = result.warnings.length
        ? `\n⚠ Please check:\n` + result.warnings.map((w) => `• ${w}`).join("\n") + "\n"
        : "";
      const tail = result.skipped.length
        ? `\n⚠ ${result.skipped.length} row${result.skipped.length === 1 ? "" : "s"} need attention. ` +
          `A refreshed file "${filename}" was downloaded — open it and check the Status column on each day's tab, fix those rows, then re-upload.`
        : `\nEverything imported cleanly${result.warnings.length ? " (aside from the notes above)" : " — no review needed"}. A refreshed copy "${filename}" was downloaded for your records.`;
      window.alert(summary + warnBlock + tail);
    } catch (err: any) {
      flash(`Import failed: ${err?.message ?? err}`, false);
    } finally {
      setRosterBusy(false);
      setPendingImport(null);
    }
  }

  // Build approved contact updates from the checkbox state, then finalize.
  function confirmPendingImport() {
    if (!pendingImport) return;
    const colByField: Record<string, string> = Object.fromEntries(CONTACT_FIELDS.map((f) => [f.key, f.col]));
    const approvedUpdates: ApprovedUpdate[] = pendingImport.contactUpdates
      .map((u) => {
        const set: Record<string, string> = {};
        for (const c of u.changes) {
          if (pendingImport.approvedFields[`${u.employeeKey}::${c.field}`]) set[colByField[c.field]] = c.to;
        }
        return { employeeKey: u.employeeKey, set };
      })
      .filter((u) => Object.keys(u.set).length > 0);
    void finalizeImport(pendingImport.parsed, pendingImport.choices, approvedUpdates);
  }

  function dayLabel(d: JobRequestDay): string {
    const date = d.eventDate;
    const wd = date ? new Date(date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short" }) : "";
    return wd ? `${wd} ${date}` : date;
  }

  if (!jobRequestId) {
    return (
      <SectionFrame hideHeader={hideHeader}>
        <div className="muted" style={{ fontSize: 13, padding: "8px 0" }}>
          Save the job request first to start assigning crew.
        </div>
      </SectionFrame>
    );
  }

  return (
    <SectionFrame hideHeader={hideHeader} overlay={rosterBusy ? <EqualizerLoader label={rosterStatus} /> : null}>
      {msg && (
        <div style={{
          background: msg.ok ? "#eef9ee" : "#fff3f3",
          border: `1px solid ${msg.ok ? "#b6e0b6" : "#e0a0a0"}`,
          color: msg.ok ? "#2e6b2e" : "#a00",
          borderRadius: 6, padding: "6px 12px", fontSize: 12, marginBottom: 8,
          display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10,
        }}>
          <span style={{ whiteSpace: "pre-wrap" }}>{msg.text}</span>
          {!msg.ok && (
            <button
              type="button"
              onClick={() => { if (msgTimerRef.current) clearTimeout(msgTimerRef.current); setMsg(null); }}
              title="Dismiss"
              style={{ background: "none", border: "none", color: "#a00", cursor: "pointer", fontSize: 14, lineHeight: 1, padding: 0 }}
            >✕</button>
          )}
        </div>
      )}

      {/* Roster spreadsheet round-trip toolbar */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
        <div style={{ position: "relative" }}>
          <button
            type="button"
            disabled={rosterBusy}
            onClick={() => setExportMenuOpen((o) => !o)}
            style={{ fontSize: 12, padding: "4px 10px" }}
            title="Download an Excel roster template for coordinators"
          >
            {rosterBusy ? "Working…" : "Export Roster ▾"}
          </button>
          {exportMenuOpen && (
            <div style={{
              position: "absolute", top: "100%", left: 0, zIndex: 50, marginTop: 2,
              background: "#fff", border: "1px solid #d7c6aa", borderRadius: 8,
              boxShadow: "0 6px 20px rgba(0,0,0,0.18)", minWidth: 220, overflow: "hidden",
            }}>
              <button type="button" className="link" style={menuItemStyle} onClick={() => doExport("requirements")}>
                From job requirements
              </button>
              <button type="button" className="link" style={menuItemStyle} onClick={() => doExport("quote")}>
                From active quote
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          disabled={rosterBusy || disabled}
          onClick={() => fileInputRef.current?.click()}
          style={{ fontSize: 12, padding: "4px 10px" }}
          title="Upload a filled roster workbook to populate crew assignments"
        >
          Import Roster
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx"
          style={{ display: "none" }}
          onChange={onPickImportFile}
        />
        <span className="muted" style={{ fontSize: 11 }}>
          Coordinators fill the Employee column, then re-upload.
        </span>
      </div>

      {loading ? (
        <div className="muted" style={{ fontSize: 13 }}>Loading…</div>
      ) : days.length === 0 ? (
        <div className="muted" style={{ fontSize: 13, padding: "4px 0 12px" }}>
          No days defined yet. Add days under the Daily Requirements tab first.
        </div>
      ) : (
        <>
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, fontSize: 12, flexWrap: "wrap" }}>
            {days.length > 1 && <>
              <span className="muted">{days.length} days</span>
              <button type="button" className="secondary" onClick={expandAll} style={{ fontSize: 11, padding: "2px 8px" }}>Expand all</button>
              <button type="button" className="secondary" onClick={collapseAll} style={{ fontSize: 11, padding: "2px 8px" }}>Collapse all</button>
            </>}
            {rows.length > 0 && <>
              <span style={{ flex: 1 }} />
              <input type="search" value={nameFilter} onChange={(e) => setNameFilter(e.target.value)}
                placeholder="Find a name" aria-label="Find a name" className="input-tight" style={{ width: 150 }} />
              <select value={positionFilter} onChange={(e) => setPositionFilter(e.target.value)}
                aria-label="Show position" className="input-tight" style={{ width: "auto" }}>
                <option value="">All positions</option>
                {positionsInUse.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <select value={crewSort} onChange={(e) => changeCrewSort(parseCrewSort(e.target.value))}
                aria-label="Sort crew" title="My order is the order you drag people into" className="input-tight" style={{ width: "auto" }}>
                {(Object.keys(CREW_SORT_LABEL) as CrewSort[]).map((k) => (
                  <option key={k} value={k}>{k === "mine" ? CREW_SORT_LABEL[k] : `Sort: ${CREW_SORT_LABEL[k]}`}</option>
                ))}
              </select>
            </>}
          </div>

          {days.map((d, idx) => {
            const people = peopleByDay.get(d.id) ?? [];
            const shown = visibleFor(d.id);
            // While filtering, the days with a match open by themselves.
            const isExpanded = filterOn ? shown.length > 0 : expandedIds.has(d.id);
            const crew = people.flatMap(entriesOf);
            const needs = crewNeedsByDay[d.id] ?? [];
            const confirmedIds = new Set(people.filter((p) => p.main.confirmed).flatMap((p) => entriesOf(p).map((r) => r.id)));
            const confirmedCount = people.filter((p) => p.main.confirmed).length;
            const prev = idx > 0 ? days[idx - 1] : null;

            // Spec adherence per position: aggregate need + confirmed by
            // position id (NULL key for positionless rows). Each line with its
            // own role is a seat; Confirmed belongs to the person.
            type Stat = { need: number; confirmed: number };
            const byPosition = new Map<string, Stat>();
            for (const n of needs) {
              const k = n.positionId || "(none)";
              const s = byPosition.get(k) ?? { need: 0, confirmed: 0 };
              s.need += n.quantity || 0;
              byPosition.set(k, s);
            }
            for (const a of crew.filter((x) => confirmedIds.has(x.id))) {
              const k = a.positionId || "(none)";
              const s = byPosition.get(k) ?? { need: 0, confirmed: 0 };
              s.confirmed += 1;
              byPosition.set(k, s);
            }
            let totalNeed = 0, totalConfirmed = 0, deficit = 0, extras = 0;
            for (const s of byPosition.values()) {
              totalNeed += s.need;
              totalConfirmed += Math.min(s.need, s.confirmed); // counts only spec-fulfilling
              if (s.confirmed < s.need) deficit += s.need - s.confirmed;
              if (s.confirmed > s.need) extras += s.confirmed - s.need;
            }
            // Read-only day window (both blocks), from Daily Requirements. Shown
            // in the header + panel because <input type="time"> ignores
            // placeholder, so the per-worker defaults aren't otherwise visible.
            const dwin1 = formatClockRange(d.startTime, d.endTime);
            const dwin2 = formatClockRange(d.startTime2, d.endTime2);
            const dayWindow = [dwin1, dwin2].filter(Boolean).join(" · ");
            // #38: a day with no window at all silently blanks every planned
            // surface downstream (Expected on the printed sheet, the fallback
            // below, copy planned → actual). Warn here; don't block — jobs
            // legitimately exist as leads before the schedule is known.
            const noDayWindow = !dayWindow;
            const showShift = shifts.length >= 2;
            return (
              <div key={d.id} style={{
                border: "1px solid var(--border, #e5e7eb)", borderRadius: 8,
                marginBottom: 10,
              }}>
                <button
                  type="button"
                  onClick={() => toggleExpanded(d.id)}
                  disabled={filterOn}
                  style={{
                    width: "100%", display: "flex", alignItems: "center", gap: 10,
                    background: isExpanded ? "var(--accent, #2563eb)" : "#f7f4ee",
                    color: isExpanded ? "#fff" : "#1a1a1a",
                    border: "none", borderRadius: isExpanded ? "8px 8px 0 0" : 8,
                    padding: "10px 14px", cursor: filterOn ? "default" : "pointer", textAlign: "left",
                    borderBottom: isExpanded ? "1px solid var(--border, #e5e7eb)" : "none",
                  }}
                >
                  <span style={{ fontSize: 12, opacity: 0.85, width: 12 }}>{isExpanded ? "▾" : "▸"}</span>
                  <strong style={{ fontSize: 14, minWidth: 140 }}>{dayLabel(d)}</strong>
                  {dayWindow && (
                    <span style={{ fontSize: 12, opacity: 0.9, whiteSpace: "nowrap" }} title="Planned day window (set on Daily Requirements)">
                      🕐 {dayWindow}
                    </span>
                  )}
                  <span style={{ fontSize: 12, flex: 1, opacity: 0.9, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                    {filterOn && <span>{shown.length} of {people.length} crew</span>}
                    {!filterOn && totalNeed > 0 && (
                      <span>{totalConfirmed}/{totalNeed} spec filled</span>
                    )}
                    {!filterOn && totalNeed === 0 && people.length > 0 && (
                      <span>{people.length} assigned (no spec set)</span>
                    )}
                    {!filterOn && confirmedCount > 0 && totalNeed === 0 && (
                      <span>· {confirmedCount} confirmed</span>
                    )}
                    {deficit > 0 && (
                      <span style={{
                        background: isExpanded ? "rgba(255,255,255,0.2)" : "#fef3e8",
                        color: isExpanded ? "#fff" : "#9a3412",
                        borderRadius: 999, padding: "1px 8px", fontWeight: 700,
                      }}>−{deficit} short</span>
                    )}
                    {extras > 0 && (
                      <span style={{
                        background: isExpanded ? "rgba(255,255,255,0.2)" : "#eef5ff",
                        color: isExpanded ? "#fff" : "#1e3a8a",
                        borderRadius: 999, padding: "1px 8px", fontWeight: 700,
                      }}>+{extras} extra</span>
                    )}
                    {replies.label(d.eventDate) && (
                      <span title="Answers to the evening-before text" style={{
                        background: "#fff", color: "#b91c1c",
                        borderRadius: 999, padding: "1px 8px", fontWeight: 700,
                      }}>{replies.label(d.eventDate)}</span>
                    )}
                  </span>
                </button>

                {isExpanded && (
                  <div style={{ padding: 10 }}>
                    <div style={{
                      fontSize: 11, marginBottom: 8, padding: "5px 9px",
                      background: noDayWindow ? "#fef3e8" : "#f7f4ee",
                      border: `1px solid ${noDayWindow ? "#f0b27a" : "var(--border, #e5e7eb)"}`,
                      borderRadius: 6, display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap",
                    }}>
                      <strong style={{ opacity: 0.7 }}>Planned day window:</strong>
                      {/* #96: the rule lives in the tooltip and the help guide, not on screen. */}
                      {dayWindow
                        ? <span title="Crew times shown in grey come from this window. Change a crew member's time to override it.">{dayWindow}</span>
                        : <span style={{ color: "#9a3412" }}
                                title="Without a day window the printed sheets have no expected times and Copy planned → actual has nothing to copy.">
                            <strong>none set</strong> — add times on Daily Requirements.
                          </span>}
                    </div>
                    <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", marginBottom: 6, gap: 6 }}>
                      {prev && (peopleByDay.get(prev.id)?.length ?? 0) > 0 && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={disabled}
                          onClick={() => copyFromPreviousDay(d.id, prev.id)}
                          style={{ fontSize: 11, padding: "2px 8px" }}
                          title="Copy the previous day's crew to this day (anyone already here is skipped)"
                        >Copy ↑</button>
                      )}
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => addAssignment(d.id)}
                        style={{ fontSize: 11, padding: "2px 10px" }}
                      >+ Add Crew Member</button>
                    </div>

                    {people.length === 0 ? (
                      <div className="muted" style={{ fontSize: 12, padding: "6px 0" }}>
                        No one assigned for this day yet.
                      </div>
                    ) : (
                      <div className="crew-grid-wrap">
                      <table className="crew-grid line-table" style={{ width: "100%", fontSize: 12 }}>
                        <thead>
                          <tr style={{ color: "#666", fontSize: 11 }}>
                            <th style={{ textAlign: "left" }}>Employee</th>
                            <th title="Line 2 is the same as line 1 unless you change it">#</th>
                            <th style={{ textAlign: "left" }}>Position</th>
                            <th style={{ textAlign: "left" }}>Specialty</th>
                            {showShift && <th style={{ textAlign: "left" }}>Shift</th>}
                            <th style={{ textAlign: "left" }} title="Grey = the day's schedule; dark = this person's own time">Planned In</th>
                            <th style={{ textAlign: "left" }}>Planned Out</th>
                            <th title="They've agreed to work this day">Confirmed</th>
                            <th title="The evening-before text: sent 12 hours before their arrival. Shows their answer.">Evening before</th>
                            <th style={{ textAlign: "left" }}>Notes</th>
                            <th></th>
                          </tr>
                        </thead>
                        {shown.map((p, i) => {
                          const { main } = p;
                          const two = p.linked ?? main;
                          const name = personName(p) || "this row";
                          const rowClass = `line-band-${i % 4}`;
                          // Line 2 needs a person and line 1's position first.
                          const line2Off = disabled || !main.employeeKey || !main.positionId;

                          const roleCells = (line: 1 | 2) => {
                            const r = line === 1 ? main : two;
                            const off = line === 1 ? disabled : line2Off;
                            const follows = (same: boolean) => line === 2 && same;
                            const tip = line === 2 && !off ? "Same as line 1 unless you change it" : undefined;
                            const spcOptions = r.positionId ? (specialtiesByPosition.get(r.positionId) ?? []) : [];
                            // #11 (dev test 12/13): the same rule as Timekeeping and the
                            // Time Clock — a person's line needs its position, its
                            // specialty (when the position has them) and, on a job with
                            // two or more shifts, its shift before times can be planned.
                            const gaps = !main.employeeKey ? [] : [
                              ...(!r.positionId ? ["position"] : []),
                              ...(r.positionId && spcOptions.length > 0 && !r.specialtyId ? ["specialty"] : []),
                              ...(showShift && !r.shiftId ? ["shift"] : []),
                            ];
                            return (
                              <>
                                <td className="c-line">{line}</td>
                                <td className="c-pos-td">
                                  <LazyPick ariaLabel={`Position, line ${line}, ${name}`}
                                    value={r.positionId || ""}
                                    text={positionNameById.get(r.positionId || "") ?? ""}
                                    options={positions}
                                    blank={line === 1 ? "— pick —" : undefined}
                                    disabled={off} title={tip}
                                    missing={line === 1 && !!main.employeeKey && !r.positionId}
                                    follows={follows((two.positionId || null) === (main.positionId || null))}
                                    onChange={(v) => {
                                      const positionId = v || undefined;
                                      const keep = r.specialtyId && specialties.some((sp) => sp.id === r.specialtyId && sp.positionId === positionId);
                                      void setRole(p, line, {
                                        positionId,
                                        specialtyId: line === 2 && positionId === main.positionId ? main.specialtyId : keep ? r.specialtyId : undefined,
                                      });
                                    }} />
                                </td>
                                <td className="c-spec-td">
                                  <LazyPick ariaLabel={`Specialty, line ${line}, ${name}`}
                                    value={r.specialtyId || ""}
                                    text={specialtyNameById.get(r.specialtyId || "") ?? ""}
                                    options={spcOptions}
                                    blank={r.positionId && spcOptions.length > 0 ? "— required —" : "—"}
                                    missing={!!main.employeeKey && gaps.includes("specialty")}
                                    disabled={off || !r.positionId}
                                    title={tip ?? (!r.positionId ? "Pick a position first" : undefined)}
                                    follows={follows((two.positionId || null) === (main.positionId || null) && (two.specialtyId || null) === (main.specialtyId || null))}
                                    onChange={(v) => void setRole(p, line, { specialtyId: v || undefined })} />
                                </td>
                                {showShift && (
                                  <td>
                                    <LazyPick ariaLabel={`Shift, line ${line}, ${name}`}
                                      value={r.shiftId || ""}
                                      text={shiftLabelById.get(r.shiftId || "") ?? ""}
                                      options={shifts.map((sh) => ({ id: sh.id, name: sh.label }))}
                                      blank={line === 1 ? "— required —" : undefined}
                                      missing={gaps.includes("shift")}
                                      disabled={off} title={tip}
                                      follows={follows((two.shiftId || null) === (main.shiftId || null))}
                                      onChange={(v) => void setRole(p, line, { shiftId: v || undefined })} />
                                  </td>
                                )}
                                {/* Planned times — the "planned" side of Planned-vs-Actual.
                                    Line 1 = In/Out 1 (the day's first block), line 2 =
                                    In/Out 2 (its second block). #39/#69: each field HOLDS
                                    the resolved time, grey when it's the day's. */}
                                <td className={gaps.length ? "time-blocked" : undefined} title={gaps.length ? `Set ${gaps.join(", ")} first` : undefined}>
                                  <PlannedTimeInput label={`Planned in, line ${line}, ${name}`} disabled={disabled || gaps.length > 0}
                                    stored={line === 1 ? main.plannedIn1 : two.plannedIn2}
                                    inherited={line === 1 ? d.startTime : d.startTime2}
                                    onChange={(v) => void setPlanned(p, line === 1 ? { plannedIn1: v } : { plannedIn2: v })} />
                                </td>
                                <td className={gaps.length ? "time-blocked" : undefined} title={gaps.length ? `Set ${gaps.join(", ")} first` : undefined}>
                                  <PlannedTimeInput label={`Planned out, line ${line}, ${name}`} disabled={disabled || gaps.length > 0}
                                    stored={line === 1 ? main.plannedOut1 : two.plannedOut2}
                                    inherited={line === 1 ? d.endTime : d.endTime2}
                                    onChange={(v) => void setPlanned(p, line === 1 ? { plannedOut1: v } : { plannedOut2: v })} />
                                </td>
                              </>
                            );
                          };

                          return (
                            <tbody key={main.id}
                              className={`line-employee${highlightId === main.id ? " line-highlight" : ""}`}
                              data-day={d.id} data-person={main.id} data-assignment-id={main.id}>
                              <tr className={`line-row ${rowClass}${!main.employeeKey ? " line-unlinked" : ""}`}>
                                <td rowSpan={2} className="name-cell">
                                  <div className="name-row">
                                    <span className="name-tools">
                                      <button type="button" className="drag-handle" disabled={!canReorder}
                                        aria-label={`Move ${name}. Use the up and down arrow keys.`}
                                        title={canReorder ? "Drag to reorder" : "Choose My order and clear the filter to reorder"}
                                        onPointerDown={(e) => startRowDrag(e, reorder)}
                                        onKeyDown={(e) => {
                                          const step = e.key === "ArrowUp" ? "up" : e.key === "ArrowDown" ? "down" : e.key === "Home" ? "top" : null;
                                          if (step) { e.preventDefault(); nudge(p, shown, step); }
                                        }}>⠿</button>
                                    </span>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <LazyEmployeePicker
                                        employeeKey={main.employeeKey}
                                        displayName={personName(p) || undefined}
                                        disabled={disabled}
                                        onSelect={(emp) => changePerson(p, emp)}
                                      />
                                      <div className="name-actions">
                                        <button type="button" className="icon-btn" disabled={!canReorder || i === 0}
                                          onClick={() => nudge(p, shown, "top")} title="Move to the top of the day" aria-label={`Move ${name} to the top`}>⤒</button>
                                        <button type="button" className="icon-btn" disabled={disabled || days.length < 2}
                                          onClick={() => setMoveModal({ mainId: main.id, dayId: "" })}
                                          title="Move to another day" aria-label={`Move ${name} to another day`}>📅</button>
                                        <PayrollReadinessFlag employeeKey={main.employeeKey} />
                                        {main.employeeKey && d.eventDate >= todayIso && !main.bookedTextAt && (
                                          <span className="hide-print" title="They haven't had the You're booked text or email. Send it from the Messages tab."
                                            style={{ marginLeft: 6, color: "#a0620a", fontSize: 11, fontStyle: "italic", whiteSpace: "nowrap" }}>not told yet</span>
                                        )}
                                        {main.employeeKey && d.eventDate >= todayIso && ppeAcked && !ppeAcked.has(main.employeeKey) && (
                                          <span className="hide-print" title="They haven't read and acknowledged the current PPE list"
                                            style={{ marginLeft: 6, color: "#a0620a", fontSize: 11, fontStyle: "italic", whiteSpace: "nowrap" }}>no PPE ack</span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                {roleCells(1)}
                                <td rowSpan={2} className="check-cell">
                                  {/* The box is the only control — confirmation must be
                                      settable here, not seeded by the import. */}
                                  <input type="checkbox" aria-label={`Confirmed, ${name}`} disabled={disabled}
                                    checked={main.confirmed} onChange={(e) => void setShared(p, { confirmed: e.target.checked })} />
                                </td>
                                <td rowSpan={2} className="check-cell">
                                  {main.coming === "yes" ? <div style={{ color: "#166534", fontSize: 12, fontWeight: 600 }} title="Replied YES to the evening-before text">✓ coming</div>
                                    : main.coming === "no" ? <div style={{ color: "#b91c1c", fontSize: 12, fontWeight: 600 }} title="Replied NO to the evening-before text">✗ not coming</div>
                                    : main.dayTextAt ? <div style={{ color: "#b45309", fontSize: 12, fontWeight: 600 }} title={`Texted ${new Date(main.dayTextAt).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}; no answer yet`}>no reply</div>
                                    : <span className="muted" title="Not sent yet">·</span>}
                                </td>
                                <td rowSpan={2}>
                                  {/* #4 (dev test 12/13): a box as tall as both lines, so a
                                      note can run to a few lines. */}
                                  <textarea className="notes-input notes-box" disabled={disabled} aria-label={`Notes, ${name}`}
                                    rows={3} value={main.notes ?? ""} placeholder="optional"
                                    onChange={(e) => void setShared(p, { notes: e.target.value })} />
                                </td>
                                <td rowSpan={2}>
                                  <div className="status-cell">
                                    <button type="button" className="secondary" disabled={disabled}
                                      onClick={() => removePerson(p)} title="Remove this person from the day"
                                      style={{ color: "#a00" }}>Delete</button>
                                  </div>
                                </td>
                              </tr>
                              <tr className={`line-row line-row-end ${rowClass}`}>
                                {roleCells(2)}
                              </tr>
                            </tbody>
                          );
                        })}
                      </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}

      {moveModal && (() => {
        const p = pairCrew(rows).find((x) => x.main.id === moveModal.mainId);
        if (!p) return null;
        return (
          <div onClick={() => setMoveModal(null)} style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 3000,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}>
            <form onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); moveToDay(); }}
              style={{ width: "min(360px, 95vw)", background: "#fff", borderRadius: 12, padding: 18, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
              <h3 style={{ marginTop: 0, fontSize: 16 }}>Move {personName(p) || "this row"} to</h3>
              <select required autoFocus value={moveModal.dayId} aria-label="Day"
                onChange={(e) => setMoveModal({ ...moveModal, dayId: e.target.value })} style={{ width: "100%" }}>
                <option value="">— pick a day —</option>
                {days.filter((x) => x.id !== p.main.jobRequestDayId).map((x) => <option key={x.id} value={x.id}>{dayLabel(x)}</option>)}
              </select>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
                <button type="button" className="secondary" onClick={() => setMoveModal(null)}>Cancel</button>
                <button type="submit" disabled={!moveModal.dayId}>Move</button>
              </div>
            </form>
          </div>
        );
      })()}

      {pendingImport && (
        <div
          onClick={() => !rosterBusy && setPendingImport(null)}
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 3000,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(640px, 95vw)", maxHeight: "90vh", overflow: "auto",
              background: "#fff", borderRadius: 12, boxShadow: "0 20px 60px rgba(0,0,0,0.3)", padding: 18,
            }}
          >
            <h3 style={{ marginTop: 0, fontSize: 16 }}>Confirm import</h3>
            {pendingImport.ambiguous.length > 0 && (
              <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
                <strong>Some new names look like existing people.</strong> Pick the existing person, or choose to
                create a new employee. New names with no match{pendingImport.autoCreateCount > 0 ? ` (${pendingImport.autoCreateCount})` : ""} are added automatically.
              </p>
            )}
            {pendingImport.ambiguous.map((m) => {
              const key = normNameKey(m.parsed.fullName);
              const choice = pendingImport.choices[key];
              const setChoice = (d: EmployeeDecision) =>
                setPendingImport((cur) => cur ? { ...cur, choices: { ...cur.choices, [key]: d } } : cur);
              return (
                <div key={key} style={{ border: "1px solid #eee", borderRadius: 8, padding: 10, marginBottom: 10 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
                    Sheet name: “{m.parsed.fullName}”
                  </div>
                  {m.candidates.map((c) => (
                    <label key={c.employeeKey} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "3px 0" }}>
                      <input
                        type="radio"
                        name={`match-${key}`}
                        style={checkInputStyle}
                        checked={choice?.action === "link" && choice.linkKey === c.employeeKey}
                        onChange={() => setChoice({ action: "link", linkKey: c.employeeKey })}
                      />
                      <span>
                        Use <strong>{c.fullName}</strong>
                        <span className="muted">
                          {[c.phone, c.email, [c.city, c.state].filter(Boolean).join(", ")].filter(Boolean).length
                            ? " · " + [c.phone, c.email, [c.city, c.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")
                            : ""}
                        </span>
                      </span>
                    </label>
                  ))}
                  <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "3px 0", color: "#a05a00" }}>
                    <input
                      type="radio"
                      name={`match-${key}`}
                      style={checkInputStyle}
                      checked={choice?.action === "create"}
                      onChange={() => setChoice({ action: "create" })}
                    />
                    <span>Create new employee “{m.parsed.fullName}”</span>
                  </label>
                </div>
              );
            })}

            {pendingImport.contactUpdates.length > 0 && (
              <div style={{ marginTop: pendingImport.ambiguous.length > 0 ? 16 : 0 }}>
                <p className="muted" style={{ fontSize: 12, marginTop: 0 }}>
                  <strong>Contact updates for existing people.</strong> The sheet differs from what's on file.
                  Check the ones to apply (unchecked = keep what's in the database). Names aren't changed here.
                </p>
                {pendingImport.contactUpdates.map((u) => (
                  <div key={u.employeeKey} style={{ border: "1px solid #eee", borderRadius: 8, padding: 10, marginBottom: 10 }}>
                    <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>{u.fullName}</div>
                    {u.changes.map((c) => {
                      const fkey = `${u.employeeKey}::${c.field}`;
                      return (
                        <label key={fkey} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 12, padding: "3px 0" }}>
                          <input
                            type="checkbox"
                            style={{ ...checkInputStyle, marginTop: 2 }}
                            checked={!!pendingImport.approvedFields[fkey]}
                            onChange={(e) =>
                              setPendingImport((cur) => cur
                                ? { ...cur, approvedFields: { ...cur.approvedFields, [fkey]: e.target.checked } }
                                : cur)
                            }
                          />
                          <span>
                            <strong>{c.label}:</strong>{" "}
                            <span className="muted">{c.from || "(blank)"}</span> → {c.to}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button type="button" className="secondary" disabled={rosterBusy} onClick={() => setPendingImport(null)}>
                Cancel
              </button>
              <button
                type="button"
                disabled={rosterBusy}
                onClick={confirmPendingImport}
              >
                {rosterBusy ? "Importing…" : "Import"}
              </button>
            </div>
          </div>
        </div>
      )}
    </SectionFrame>
  );
}

function SectionFrame({ children, hideHeader = false, overlay }: { children: React.ReactNode; hideHeader?: boolean; overlay?: React.ReactNode }) {
  return (
    <div style={{
      position: "relative",
      ...(hideHeader
        ? { marginTop: 4 }
        : { marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--border, #e5e7eb)" }),
    }}>
      {!hideHeader && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 14 }}>Assigned Crew</h3>
        </div>
      )}
      {children}
      {overlay}
    </div>
  );
}
