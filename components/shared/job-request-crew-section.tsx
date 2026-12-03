"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { PayrollReadinessFlag } from "./payroll-readiness-flag";
import { supabase } from "@/lib/supabase/client";
import {
  loadJobRequestDays,
  loadCrewNeedsForRequest,
} from "@/lib/storage/job-request-days";
import {
  loadAssignmentsForRequest,
  upsertAssignment,
  deleteAssignment,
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
import { LazyEmployeePicker } from "./employee-picker";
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
        style={{ width: 92, flex: "0 0 auto", color: stored ? "#111" : "#9ca3af" }}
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
  const [assignmentsByDay, setAssignmentsByDay] = useState<Record<string, JobRequestAssignment[]>>({});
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

  async function reload() {
    if (!jobRequestId) { setDays([]); setAssignmentsByDay({}); setCrewNeedsByDay({}); setShifts([]); setLoading(false); return; }
    setLoading(true);
    try {
      const ds = await loadJobRequestDays(jobRequestId);
      setDays(ds);
      const [allAsg, allNeeds, shiftList] = await Promise.all([
        loadAssignmentsForRequest(jobRequestId),
        loadCrewNeedsForRequest(jobRequestId),
        loadShifts(jobRequestId),
      ]);
      setShifts(shiftList);
      const grouped: Record<string, JobRequestAssignment[]> = {};
      for (const d of ds) grouped[d.id] = [];
      for (const a of allAsg) {
        if (!grouped[a.jobRequestDayId]) grouped[a.jobRequestDayId] = [];
        grouped[a.jobRequestDayId].push(a);
      }
      setAssignmentsByDay(grouped);

      const groupedNeeds: Record<string, JobRequestCrewNeed[]> = {};
      for (const d of ds) groupedNeeds[d.id] = [];
      for (const n of allNeeds) {
        if (!groupedNeeds[n.jobRequestDayId]) groupedNeeds[n.jobRequestDayId] = [];
        groupedNeeds[n.jobRequestDayId].push(n);
      }
      setCrewNeedsByDay(groupedNeeds);

      setExpandedIds(ds.length <= 1 ? new Set(ds.map((d) => d.id)) : new Set());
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

  // #72: after Add, take the user to the row — it usually lands off-screen,
  // which made the button look like it did nothing (and invited a second click).
  const [focusAssignmentId, setFocusAssignmentId] = useState<string | null>(null);
  useEffect(() => {
    if (!focusAssignmentId) return;
    const row = document.querySelector<HTMLElement>(`[data-assignment-id="${focusAssignmentId}"]`);
    if (!row) return;
    row.scrollIntoView({ behavior: "smooth", block: "center" });
    // Highlight rather than focus: at rest the employee cell is a click-to-open
    // tile, so the first focusable input in the row is the Confirmed checkbox —
    // focusing that would let a stray Space tick it.
    row.style.transition = "background-color 0.3s";
    row.style.backgroundColor = "#fff3c4";
    setTimeout(() => { row.style.backgroundColor = ""; }, 1600);
    setFocusAssignmentId(null);
  }, [focusAssignmentId, assignmentsByDay]);

  async function addAssignment(dayId: string) {
    const existing = assignmentsByDay[dayId] ?? [];
    // #72: reuse an untouched blank row on this day instead of stacking another.
    const blank = existing.find((a) =>
      !a.employeeKey && !a.positionId && !a.specialtyId && !a.shiftId && !a.notes && !hasOverride(a));
    if (blank) { setFocusAssignmentId(blank.id); return; }
    const next: JobRequestAssignment = {
      id: newAssignmentId(),
      jobRequestDayId: dayId,
      confirmed: false,
      sortOrder: existing.length,
      // #106: a single-shift job fills its one shift in — the Shift column is
      // hidden below 2 shifts, so there is nothing to pick.
      shiftId: shifts.length === 1 ? shifts[0].id : undefined,
    };
    try {
      const persisted = await upsertAssignment(next);
      setAssignmentsByDay((cur) => ({ ...cur, [dayId]: [...(cur[dayId] ?? []), persisted] }));
      setFocusAssignmentId(persisted.id);
      onChanged?.();
    } catch (err: any) {
      flash(`Add failed: ${err?.message ?? err}`, false);
    }
  }

  async function patchAssignment(dayId: string, a: JobRequestAssignment, patch: Partial<JobRequestAssignment>) {
    const next = { ...a, ...patch };
    setAssignmentsByDay((cur) => ({
      ...cur,
      [dayId]: (cur[dayId] ?? []).map((x) => (x.id === a.id ? next : x)),
    }));
    try {
      await upsertAssignment(next);
      onChanged?.();
    } catch (err: any) {
      flash(`Save failed: ${err?.message ?? err}`, false);
    }
  }

  async function removeAssignment(dayId: string, a: JobRequestAssignment) {
    try {
      await deleteAssignment(a.id);
      setAssignmentsByDay((cur) => ({
        ...cur,
        [dayId]: (cur[dayId] ?? []).filter((x) => x.id !== a.id),
      }));
      onChanged?.();
    } catch (err: any) {
      flash(`Delete failed: ${err?.message ?? err}`, false);
    }
  }

  async function copyFromPreviousDay(dayId: string, prevDayId: string) {
    const prev = assignmentsByDay[prevDayId] ?? [];
    if (prev.length === 0) { flash("Previous day has no assignments to copy.", false); return; }
    if (!confirm(`Copy ${prev.length} crew assignment(s) from the previous day?`)) return;
    try {
      const created: JobRequestAssignment[] = [];
      for (const a of prev) {
        const copy: JobRequestAssignment = {
          ...a,
          id: newAssignmentId(),
          jobRequestDayId: dayId,
          confirmed: false,
          sortOrder: created.length,
          // Own times come from that day's roster sheet; the new day uses its own.
          plannedIn1: undefined, plannedOut1: undefined,
          plannedIn2: undefined, plannedOut2: undefined,
        };
        created.push(await upsertAssignment(copy));
      }
      setAssignmentsByDay((cur) => ({ ...cur, [dayId]: [...(cur[dayId] ?? []), ...created] }));
      flash(`Copied ${created.length} assignment(s).`);
      onChanged?.();
    } catch (err: any) {
      flash(`Copy failed: ${err?.message ?? err}`, false);
    }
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
      await reload();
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
        (result.employeesLinked ? `• ${result.employeesLinked} matched to existing people\n` : "");
      const warnBlock = result.warnings.length
        ? `\n⚠ Please check:\n` + result.warnings.map((w) => `• ${w}`).join("\n") + "\n"
        : "";
      const tail = result.skipped.length
        ? `\n⚠ ${result.skipped.length} row${result.skipped.length === 1 ? "" : "s"} need attention. ` +
          `A refreshed file "${filename}" was downloaded — open it and check the Status column on the Crew tab, fix those rows, then re-upload.`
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
          {days.length > 1 && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, fontSize: 12 }}>
              <span className="muted">{days.length} days</span>
              <button type="button" className="secondary" onClick={expandAll} style={{ fontSize: 11, padding: "2px 8px" }}>Expand all</button>
              <button type="button" className="secondary" onClick={collapseAll} style={{ fontSize: 11, padding: "2px 8px" }}>Collapse all</button>
            </div>
          )}

          {days.map((d, idx) => {
            const isExpanded = expandedIds.has(d.id);
            const crew = assignmentsByDay[d.id] ?? [];
            const needs = crewNeedsByDay[d.id] ?? [];
            const confirmedCount = crew.filter((c) => c.confirmed).length;
            const prev = idx > 0 ? days[idx - 1] : null;

            // Spec adherence per position: aggregate need + confirmed by
            // position id (NULL key for positionless rows).
            type Stat = { need: number; confirmed: number };
            const byPosition = new Map<string, Stat>();
            for (const n of needs) {
              const k = n.positionId || "(none)";
              const s = byPosition.get(k) ?? { need: 0, confirmed: 0 };
              s.need += n.quantity || 0;
              byPosition.set(k, s);
            }
            for (const a of crew.filter((x) => x.confirmed)) {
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
            return (
              <div key={d.id} style={{
                border: "1px solid var(--border, #e5e7eb)", borderRadius: 8,
                marginBottom: 10,
              }}>
                <button
                  type="button"
                  onClick={() => toggleExpanded(d.id)}
                  style={{
                    width: "100%", display: "flex", alignItems: "center", gap: 10,
                    background: isExpanded ? "var(--accent, #2563eb)" : "#f7f4ee",
                    color: isExpanded ? "#fff" : "#1a1a1a",
                    border: "none", borderRadius: isExpanded ? "8px 8px 0 0" : 8,
                    padding: "10px 14px", cursor: "pointer", textAlign: "left",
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
                    {totalNeed > 0 && (
                      <span>{totalConfirmed}/{totalNeed} spec filled</span>
                    )}
                    {totalNeed === 0 && crew.length > 0 && (
                      <span>{crew.length} assigned (no spec set)</span>
                    )}
                    {confirmedCount > 0 && totalNeed === 0 && (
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
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                      <span />{/* #96: "Confirmed = they've agreed to work it" moved to the column header's tooltip */}
                      <div style={{ display: "flex", gap: 6 }}>
                        {prev && (assignmentsByDay[prev.id]?.length ?? 0) > 0 && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={disabled}
                            onClick={() => copyFromPreviousDay(d.id, prev.id)}
                            style={{ fontSize: 11, padding: "2px 8px" }}
                            title="Copy yesterday's assignments to today"
                          >Copy ↑</button>
                        )}
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => addAssignment(d.id)}
                          style={{ fontSize: 11, padding: "2px 10px" }}
                        >+ Add Crew Member</button>
                      </div>
                    </div>

                    {crew.length === 0 ? (
                      <div className="muted" style={{ fontSize: 12, padding: "6px 0" }}>
                        No one assigned for this day yet.
                      </div>
                    ) : (
                      <table style={{ width: "100%", fontSize: 12 }}>
                        <thead>
                          <tr style={{ color: "#666", fontSize: 11 }}>
                            <th style={{ textAlign: "left" }}>Employee</th>
                            <th style={{ textAlign: "left" }}>Position</th>
                            <th style={{ textAlign: "left" }}>Specialty</th>
                            {shifts.length >= 2 && <th style={{ textAlign: "left", width: 120 }}>Shift</th>}
                            <th style={{ textAlign: "left", width: 90 }} title="They've agreed to work this day">Confirmed</th>
                            <th style={{ textAlign: "left" }}>Notes</th>
                            <th style={{ width: 30 }}></th>
                          </tr>
                        </thead>
                        <tbody>
                          {crew.map((a) => {
                            const spcOptions = a.positionId ? (specialtiesByPosition.get(a.positionId) ?? []) : [];
                            const plannedColSpan = 6 + (shifts.length >= 2 ? 1 : 0);
                            return (
                              <Fragment key={a.id}>
                              <tr data-assignment-id={a.id}>
                                <td>
                                  <LazyEmployeePicker
                                    employeeKey={a.employeeKey}
                                    disabled={disabled}
                                    onSelect={(emp) => patchAssignment(d.id, a, { employeeKey: emp.employeeKey })}
                                  />
                                  <PayrollReadinessFlag employeeKey={a.employeeKey} />
                                </td>
                                <td>
                                  <select
                                    disabled={disabled}
                                    value={a.positionId ?? ""}
                                    onChange={(e) => patchAssignment(d.id, a, {
                                      positionId: e.target.value || undefined,
                                      specialtyId: undefined,
                                    })}
                                  >
                                    <option value="">— Select —</option>
                                    {positions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                                  </select>
                                </td>
                                <td>
                                  <select
                                    disabled={disabled || !a.positionId}
                                    value={a.specialtyId ?? ""}
                                    onChange={(e) => patchAssignment(d.id, a, { specialtyId: e.target.value || undefined })}
                                  >
                                    <option value="">— Select —</option>
                                    {spcOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                  </select>
                                </td>
                                {shifts.length >= 2 && (
                                  <td>
                                    <select
                                      disabled={disabled}
                                      value={a.shiftId ?? ""}
                                      onChange={(e) => patchAssignment(d.id, a, { shiftId: e.target.value || undefined })}
                                      title="Optional. Leave blank for general/unspecified."
                                    >
                                      <option value="">— Any —</option>
                                      {shifts.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                                    </select>
                                  </td>
                                )}
                                <td>
                                  {/* The box is the only control — a static ✓
                                      beside it read as the status and made an
                                      unconfirmed row look like it had no
                                      control at all. Confirmation must be
                                      settable here, not seeded by the import. */}
                                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                                    <input
                                      type="checkbox"
                                      disabled={disabled}
                                      checked={a.confirmed}
                                      onChange={(e) => patchAssignment(d.id, a, { confirmed: e.target.checked })}
                                    />
                                  </label>
                                </td>
                                <td>
                                  <input
                                    disabled={disabled}
                                    value={a.notes ?? ""}
                                    onChange={(e) => patchAssignment(d.id, a, { notes: e.target.value })}
                                    placeholder="optional"
                                  />
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="secondary"
                                    disabled={disabled}
                                    onClick={() => removeAssignment(d.id, a)}
                                    style={{ color: "#a00", padding: "2px 6px", fontSize: 12 }}
                                  >✕</button>
                                </td>
                              </tr>
                              {/* Planned times — the "planned" side of Planned-vs-Actual.
                                  Optional per-worker schedule; a blank pair falls back to
                                  the matching day block. Pair 2 = meal-break return or a
                                  second shift.

                                  #39 → #69: `placeholder` is ignored on <input type="time">
                                  and Safari draws a fake 12:30 PM in an empty one, so each
                                  field now HOLDS the resolved time (grey when inherited) —
                                  see PlannedTimeInput. */}
                              <tr>
                                <td colSpan={plannedColSpan} style={{ paddingTop: 0, paddingBottom: 8 }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 11, color: "#666" }}>
                                    <span style={{ minWidth: 54 }}>Planned:</span>
                                    {/* #69/#96: grey = the day's schedule, dark = this
                                        person's own time, ↺ resets. The colour carries
                                        what the per-row hint text used to say. */}
                                    <PlannedTimeInput label="Planned in (pair 1)" disabled={disabled}
                                      stored={a.plannedIn1} inherited={d.startTime}
                                      onChange={(v) => patchAssignment(d.id, a, { plannedIn1: v })} />
                                    <span>–</span>
                                    <PlannedTimeInput label="Planned out (pair 1)" disabled={disabled}
                                      stored={a.plannedOut1} inherited={d.endTime}
                                      onChange={(v) => patchAssignment(d.id, a, { plannedOut1: v })} />
                                    <span style={{ opacity: 0.6, padding: "0 4px" }}>·</span>
                                    <span style={{ minWidth: 30 }}>back</span>
                                    <PlannedTimeInput label="Planned in (pair 2)" disabled={disabled}
                                      stored={a.plannedIn2} inherited={d.startTime2}
                                      onChange={(v) => patchAssignment(d.id, a, { plannedIn2: v })} />
                                    <span>–</span>
                                    <PlannedTimeInput label="Planned out (pair 2)" disabled={disabled}
                                      stored={a.plannedOut2} inherited={d.endTime2}
                                      onChange={(v) => patchAssignment(d.id, a, { plannedOut2: v })} />
                                  </div>
                                </td>
                              </tr>
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </>
      )}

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
