
"use client";

import Link from "next/link";
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { printWithTitle } from "@/lib/print-with-title";
import {
  getActiveJob, setActiveJob,
  loadJobRequests, loadTimesheets,
  loadTimesheetForJobLive,
  deleteTimesheetEntries,
  ensureTimesheetForJobRequest,
  upsertTimesheet, positionNames, loadEmployees, loadPositions, loadSpecialties,
  upsertEmployee,
  getPendingStaffEntriesByJobId,
  approveStaffEntry, rejectStaffEntry, setEntryApproved, setEntrySubmitted,
  setEntryPayrollExempt, saveStaffRowOrder, storedSpecialtyId,
} from "@/lib/store/app-store";
import { loadJobCrewSlots } from "@/lib/storage/job-request-assignments";
import { blankTimeEntry, computeTimeEntry, mealBreakOptions, summarizeTimesheet, timeOptions } from "@/lib/store/timekeeping";
import { formatClock } from "@/lib/time-utils";
import { resolvePlannedTimes } from "@/lib/jobs/planned-times";
import { nextDayFlags, PRINT_SORT_LABEL, sortForPrint, type PrintSort } from "@/lib/jobs/print-format";
import {
  copyDays, dayHours, dayLocked, dayStatus, dayTimes, editRole, editShared, editTimes, entriesOf, findPersonOnDay,
  flattenDays, hasTime, lineTwoEntry, linesPaySeparately, movePerson, pairEntries, personDayKey, replaceDay, workedEntries,
  type EditContext, type EditResult, type PersonDay, type RolePatch,
} from "@/lib/timekeeping/person-day";
import { startRowDrag } from "@/lib/timekeeping/row-drag";
import { LazyPick } from "./lazy-pick";
import { crewByPersonDay, crewDayPlan, placeInCrewOrder } from "@/lib/timekeeping/crew-day";
import type { EmployeeRecord, JobRequest, TimeEntry, Timesheet } from "@/lib/store/types";
import { EqualizerLoader } from "@/components/shared/equalizer-loader";
import { JobHealthBanner } from "@/components/shared/job-health-banner";
import { PayrollReadinessFlag } from "@/components/shared/payroll-readiness-flag";
import { EmployeePicker, LazyEmployeePicker, pushEmployeeIntoCache, type PickerEmployee } from "@/components/shared/employee-picker";
import { useUserRole } from "@/lib/auth/use-user-role";
import { canUseTimeclock, openTimeclock } from "@/lib/timeclock/open";
import { appendJobAuditLine } from "@/lib/jobs/job-notes-log";
import { useDayReplies } from "@/lib/crew-texts/replies-client";

// Picker selection — always anchored on job_requests ("job:<jobId>").
// The pre-rewrite "legacy:<jobSheetId>" mode was retired 2026-06-11 after the
// last sheet-only timesheet entries were linked to real jobs by SQL (see
// docs/data-integrity/legacy-jobsheet-timesheet-linking/).
type PickerValue = "" | `job:${string}`;

function parsePicker(v: PickerValue): { kind: "none" | "job"; key: string } {
  if (!v) return { kind: "none", key: "" };
  return { kind: "job", key: v.slice(4) };
}

/** Map rate-card TriggerOption text → integer hour threshold for the
 *  per-entry snapshot. "none"/""/"weekly40" → 0 (no bucket); numeric
 *  strings parse as the threshold; anything unrecognized → null = let
 *  computeTimeEntry use its legacy default.
 *  ⚠ SYNCED COPY: mirrored in amplified-staff/lib/calc/rate-resolution.ts.
 *  Mirror any change there. See amplified-staff/docs/v2-alignment-plan.md. */
function triggerToInt(v: string | null | undefined): number | null {
  if (v == null) return null;
  if (v === "none" || v === "" || v === "weekly40") return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const TIMES = timeOptions();
// POSITIONS is loaded from the store at render time so it stays live

/**
 * Lazy time-of-day select. At rest it's a plain text cell ("08:00" or blank);
 * on click it mounts the full <select> with all 288 5-minute slots. Same
 * pattern as LazyEmployeePicker — for a 525-row print, the at-rest text
 * IS the print value and the heavy option list never materializes.
 *
 * Saves ~600,000 <option> DOM nodes on a Carolina-sized expanded timesheet.
 */
function LazyTimeSelect({
  value,
  options,
  onChange,
  disabled,
  ariaLabel,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [active, setActive] = useState(false);
  if (active) {
    return (
      <select
        className="input-tight"
        autoFocus
        aria-label={ariaLabel}
        value={value}
        disabled={disabled}
        onChange={(e) => { onChange(e.target.value); setActive(false); }}
        onBlur={() => setActive(false)}
        style={{ minWidth: 80 }}
      >
        {/* Labels are 12h for reading; the VALUE stays 24h "HH:MM", which is
            what onChange writes and what storage holds. #41 — display and
            storage are deliberately different here. */}
        {options.map((t) => <option key={t} value={t}>{t === "" ? "— clear —" : formatClock(t)}</option>)}
      </select>
    );
  }
  return (
    <div
      onClick={() => { if (!disabled) setActive(true); }}
      className="hide-print"
      style={{
        cursor: disabled ? "default" : "pointer",
        padding: "3px 6px",
        border: `1px solid ${disabled ? "transparent" : "var(--line, #d7c6aa)"}`,
        borderRadius: 4,
        background: disabled ? "transparent" : "#fff",
        fontSize: 12,
        // 76, not 60: "10:45 PM" is wider than "22:45" and was wrapping.
        minWidth: 76,
        whiteSpace: "nowrap",
        textAlign: "center",
      }}
      aria-label={ariaLabel}
      // #20: undefined (not "") when disabled — an empty title hides the
      // cell's "Set position… first" hint that should show instead.
      title={disabled ? undefined : "Click to set time"}
    >
      {value ? formatClock(value) : <span style={{ color: "#bbb" }}>—</span>}
    </div>
  );
}

// ─── Dev-only perf logger ────────────────────────────────────────────────────
// Captures timestamps + arbitrary data through the load lifecycle so we can
// see exactly where the wall-clock seconds are going. No-op in production.
// Read the captured trace from the console with `window.__tkPerf`.
const TK_PERF_ON = typeof process !== "undefined"
  && process.env.NEXT_PUBLIC_VERCEL_ENV !== "production";
type TkPerfEvent = { t: number; dt: number; label: string; data?: any };
function tkPerf(label: string, data?: any) {
  if (!TK_PERF_ON) return;
  if (typeof window === "undefined") return;
  const w = window as any;
  const now = performance.now();
  if (!w.__tkPerf) w.__tkPerf = [] as TkPerfEvent[];
  const arr: TkPerfEvent[] = w.__tkPerf;
  const last = arr.length ? arr[arr.length - 1].t : now;
  const evt: TkPerfEvent = { t: now, dt: Math.round(now - last), label, data };
  arr.push(evt);
  // Compact console line so it shows up in the live log too.
  // eslint-disable-next-line no-console
  console.log(`[tk-perf +${evt.dt}ms] ${label}`, data ?? "");
}
function tkPerfReset(reason: string) {
  if (!TK_PERF_ON || typeof window === "undefined") return;
  (window as any).__tkPerf = [];
  tkPerf(`▶ reset: ${reason}`);
}
// Downloadable trace — triggers a Save As dialog so we get a real OS file.
// Callable from the console (`window.__tkPerfDownload()`) or from the
// "📥 perf log" link rendered in the header below.
function tkPerfDownload(filename?: string) {
  if (!TK_PERF_ON || typeof window === "undefined") return;
  const arr: TkPerfEvent[] = (window as any).__tkPerf ?? [];
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const name = filename ?? `tk-perf-${ts}.json`;
  const body = JSON.stringify({
    capturedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    href: location.href,
    eventCount: arr.length,
    events: arr,
  }, null, 2);
  const blob = new Blob([body], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  // eslint-disable-next-line no-console
  console.log(`[tk-perf] downloaded ${name} (${arr.length} events)`);
}
if (TK_PERF_ON && typeof window !== "undefined") {
  (window as any).__tkPerfDownload = tkPerfDownload;
}

// #124: how the crew is listed. "mine" is the order people were added in, or
// dragged into (#128); the others only change what is on screen.
type CrewSort = "mine" | PrintSort;
const CREW_SORT_KEY = "aos.timekeeping.sort";
const CREW_SORT_LABEL: Record<CrewSort, string> = { mine: "My order", ...PRINT_SORT_LABEL };
const parseCrewSort = (v: string | null): CrewSort => (v === "last" || v === "first" || v === "position" ? v : "mine");

const personName = (r: TimeEntry) => [r.firstName, r.lastName].filter(Boolean).join(" ") || r.email || "(unnamed)";

export default function Timekeeping({ hideBillAlways: hideBillAlwaysProp = false }: { hideBillAlways?: boolean }) {
  // Coordinators and payroll use the admin timekeeping screen but must not
  // see billing data — same treatment as the crew-leader portal's
  // hideBillAlways. Payroll works the pay side; client bill rates are not
  // theirs to see (they're also walled off from Quotes/Invoices/Rate Card).
  const viewerRole = useUserRole();
  const hideBillAlways = hideBillAlwaysProp
    || viewerRole === "coordinator"
    || viewerRole === "payroll";
  const POSITIONS = positionNames();
  // Phase 3: master tables for cascading Position → Specialty selects.
  // Loaded once and shared across rows.
  const allPositions = useMemo(() => loadPositions().filter((p) => p.isActive !== false), []);
  const allSpecialties = useMemo(() => loadSpecialties().filter((s) => s.isActive !== false), []);
  const positionNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of allPositions) m.set(p.id, p.name);
    return m;
  }, [allPositions]);
  const specialtyNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of allSpecialties) m.set(s.id, s.name);
    return m;
  }, [allSpecialties]);
  // For a given positionId, the valid specialties. Used to populate the
  // Specialty dropdown and to invalidate an obsolete specialty selection
  // when the user changes Position.
  function specialtiesFor(positionId: string | null | undefined) {
    if (!positionId) return [];
    return allSpecialties.filter((s) => s.positionId === positionId);
  }
  /** Set of positionIds that have at least one specialty defined in the
   *  master. Used by the approval gate to skip the specialty requirement
   *  for positions where no choice exists (e.g. office-only roles). */
  const positionsRequiringSpecialty = useMemo(() => {
    const s = new Set<string>();
    for (const sp of allSpecialties) if (sp.positionId) s.add(sp.positionId);
    return s;
  }, [allSpecialties]);
  function requiresSpecialty(positionId: string | null | undefined): boolean {
    return !!positionId && positionsRequiringSpecialty.has(positionId);
  }
  const [refreshKey, setRefreshKey] = useState(0);
  const jobRequests = useMemo(() => loadJobRequests(), [refreshKey]);
  const timesheets = useMemo(() => loadTimesheets(), [refreshKey]);
  // NOTE: the legacy in-memory `employees` array used to be passed to the
  // per-row autofill. That's been replaced by the EmployeePicker pattern
  // (module-level cache in employee-picker.tsx), so we no longer need to
  // memoize the full directory here. `loadEmployees()` is still called
  // inline by addCrewFromJob() for one-off name lookups.
  const [pendingEntries, setPendingEntries] = useState<import("@/lib/store/types").TimeEntry[]>([]);

  // Picker state. Initial value: prefer the last picked job (sticky state).
  // If none, default to the most recent job_request that already has a
  // timesheet linked to it.
  const initialPicker: PickerValue = (() => {
    const lastJobId = getActiveJob();
    if (lastJobId && jobRequests.some((j) => j.id === lastJobId)) return `job:${lastJobId}`;
    const firstLinked = timesheets.find((t) => t.jobId);
    if (firstLinked?.jobId) return `job:${firstLinked.jobId}`;
    return "";
  })();
  const [picker, setPicker] = useState<PickerValue>(initialPicker);
  const { kind: pickerKind, key: pickerKey } = parsePicker(picker);
  // True between the user picking a new job and the new timesheet finishing
  // its first heavy render. Without this, React batches setPicker +
  // setTimesheet into one render, so the loading overlay never paints between
  // the click and the (slow) re-render of the new timesheet's 400+ rows.
  const [isSwitchingJob, setIsSwitchingJob] = useState(false);
  /** Defer the picker update so the spinner gets a paint frame first. */
  function changePicker(next: PickerValue) {
    if (next === picker) return;
    tkPerfReset(`changePicker → ${next}`);
    setIsSwitchingJob(true);
    tkPerf("setIsSwitchingJob(true) called");
    // Two RAFs guarantees the overlay paints before the heavy render starts.
    requestAnimationFrame(() => {
      tkPerf("RAF #1 fired");
      requestAnimationFrame(() => {
        tkPerf("RAF #2 fired → setPicker(next)");
        setPicker(next);
      });
    });
  }

  const [timesheet, setTimesheet] = useState<Timesheet | null>(null);
  const [dayFilter, setDayFilter] = useState<string>("all");
  // Staff-finalization filter (migration 20260614a). Lets the crew leader collapse
  // the grid to just the workers who haven't marked their time final yet.
  // Bulk selection (admin only — gated on !hideBillAlways at render time).
  // Cleared whenever the picker switches timesheets so we never act on
  // entries from a different job.
  // #125: holds PEOPLE — the main row's id — so both lines are always acted on.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busyBatch, setBusyBatch] = useState<null | "approve" | "reject" | "delete">(null);
  // Clear selection on timesheet swap.
  useEffect(() => { setSelectedIds(new Set()); }, [timesheet?.id]);
  // Per-day collapse state on the editing view. Print mode forces all expanded
  // (via @media print) and hides the day-separator header rows.
  //
  // Stored as user OVERRIDES, not the absolute state — keyed by day with an
  // explicit boolean. The default (`dayGroups.length > 1` → all collapsed) is
  // applied inline by `isDayCollapsed()` whenever a day isn't in the map.
  // This avoids the prior bug where a useEffect set the collapse AFTER the
  // first render, so the first paint always rendered every row in every day —
  // catastrophic on big jobs like the 525-row Ohio Country Fest.
  const [collapsedOverrides, setCollapsedOverrides] = useState<Map<string, boolean>>(new Map());
  // Reset overrides when the active timesheet changes — fresh job, fresh defaults.
  useEffect(() => { setCollapsedOverrides(new Map()); }, [timesheet?.id]);
  // Convenience alias for the in-memory rows of the active timesheet.
  const allRows = useMemo(() => timesheet?.rows ?? [], [timesheet]);
  // #125: what is on screen — one per person per day, two stored rows at most.
  const allPeople = useMemo(() => pairEntries(allRows), [allRows]);

  // #124: find / sort. The filter resets with the job; the sort is remembered
  // on this device. Neither changes the saved order.
  const [nameFilter, setNameFilter] = useState("");
  const [positionFilter, setPositionFilter] = useState("");
  const [crewSort, setCrewSort] = useState<CrewSort>("mine");
  const [printing, setPrinting] = useState(false);   // a printed sheet is always complete
  useEffect(() => {
    try { setCrewSort(parseCrewSort(localStorage.getItem(CREW_SORT_KEY))); } catch { /* storage unavailable */ }
  }, []);
  function changeCrewSort(next: CrewSort) {
    setCrewSort(next);
    try { localStorage.setItem(CREW_SORT_KEY, next); } catch { /* storage unavailable */ }
  }
  useEffect(() => { setNameFilter(""); setPositionFilter(""); }, [timesheet?.id]);
  // Never act on someone the filter is hiding.
  useEffect(() => { setSelectedIds(new Set()); }, [nameFilter, positionFilter]);
  const filterOn = !printing && !!(nameFilter.trim() || positionFilter);
  const visiblePeople = useMemo(() => {
    const words = nameFilter.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = !filterOn ? allPeople : allPeople.filter((d) => {
      const name = `${d.main.firstName ?? ""} ${d.main.lastName ?? ""}`.toLowerCase();
      return words.every((w) => name.includes(w))
        && (!positionFilter || entriesOf(d).some((r) => r.positionId === positionFilter));
    });
    return crewSort === "mine" ? shown : sortForPrint(shown, crewSort, (d) => ({
      firstName: d.main.firstName ?? "",
      lastName: d.main.lastName ?? "",
      position: positionNameById.get(d.main.positionId || "") || d.main.position || "",
      specialty: specialtyNameById.get(d.main.specialtyId || "") ?? "",
    }));
  }, [allPeople, filterOn, nameFilter, positionFilter, crewSort, positionNameById, specialtyNameById]);
  /** Positions actually on this timesheet, for the filter. */
  const positionsInUse = useMemo(() => {
    const ids = new Set(allRows.map((r) => r.positionId).filter(Boolean) as string[]);
    return allPositions.filter((p) => ids.has(p.id));
  }, [allRows, allPositions]);

  useEffect(() => {
    tkPerf("picker useEffect entered", { pickerKind, pickerKey });
    setDayFilter("all");
    if (pickerKind === "none") { setTimesheet(null); setIsSwitchingJob(false); return; }
    if (pickerKind !== "job") { requestAnimationFrame(() => setIsSwitchingJob(false)); return; }

    const jobId = pickerKey;
    const jr = jobRequests.find((j) => j.id === jobId);
    if (!jr) { setIsSwitchingJob(false); return; }
    // Remember the user's last-picked job for next visit
    setActiveJob(jobId);
    const title = `${jr.jobNo ? jr.jobNo + " — " : ""}${jr.eventName || "Job"}`;

    // Per-job LIVE load (replaces the global cache read). getTimesheetByJobId()
    // read an in-memory cache of ALL timesheet_entries that PostgREST caps at
    // 1000 rows, so large/active jobs silently lost rows on the grid (POTUS
    // showed 23 of 136) — saved entries looked missing and got re-entered as
    // duplicates. One job is well under the cap: load it straight from the DB,
    // always complete and always current. `cancelled` guards a rapid job swap.
    let cancelled = false;
    loadTimesheetForJobLive(jobId)
      .then((live) => {
        if (cancelled) return;
        if (live) {
          setTimesheet(live);
          tkPerf("loadTimesheetForJobLive returned", { rowCount: live.rows.length });
        } else {
          // No header yet — lazily create one so staff approval has somewhere
          // to land. The DB call de-dupes if a row already exists.
          return ensureTimesheetForJobRequest(jobId, { jobTitle: title }).then((id) => {
            if (!cancelled) setTimesheet({ id, jobId, jobSheetId: "", title, hideBillColumns: false, rows: [] });
          });
        }
      })
      .catch((e) => console.error("[timekeeping] live load failed:", e))
      .finally(() => { if (!cancelled) requestAnimationFrame(() => setIsSwitchingJob(false)); });

    return () => { cancelled = true; };
  }, [picker, refreshKey]);

  // Group rows by workDate (with a "no-date" bucket for blank ones), days
  // sorted ascending. The editing UI renders one collapsible card per day.
  const dayGroups = useMemo(() => {
    const map = new Map<string, PersonDay[]>();
    for (const d of visiblePeople) {
      const k = d.main.workDate || "no-date";
      const list = map.get(k) ?? [];
      list.push(d);
      map.set(k, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      if (a === "no-date") return 1;
      if (b === "no-date") return -1;
      return a.localeCompare(b);
    });
  }, [visiblePeople]);
  /** Every day on the sheet, filter or not, with its headcount. */
  const headcountByDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of allPeople) {
      const k = d.main.workDate || "no-date";
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [allPeople]);
  const dayKeys = useMemo(() => Array.from(headcountByDay.keys()).sort((a, b) =>
    a === "no-date" ? 1 : b === "no-date" ? -1 : a.localeCompare(b)), [headcountByDay]);

  // While filtering, days start open (that's the point of searching) and keep
  // their own open/closed state, so clearing the filter puts things back.
  const [filterOverrides, setFilterOverrides] = useState<Map<string, boolean>>(new Map());
  useEffect(() => { setFilterOverrides(new Map()); }, [filterOn, timesheet?.id]);
  const dayOverrides = filterOn ? filterOverrides : collapsedOverrides;
  const setDayOverrides = filterOn ? setFilterOverrides : setCollapsedOverrides;

  // Effective collapsed state for a given day:
  //   1. If the user explicitly toggled it → honor that override.
  //   2. Otherwise apply the default: multi-day → collapsed, single-day → expanded.
  function isDayCollapsed(day: string): boolean {
    const explicit = dayOverrides.get(day);
    if (explicit !== undefined) return explicit;
    return !filterOn && dayKeys.length > 1;
  }
  // When the user expands a day with many rows, the actual collapse-toggle
  // state change triggers a heavy React render (each row tbody mounts its
  // own selects + autofill). The browser doesn't paint between the click
  // and that heavy render, so the operator just sees nothing happen for
  // a second or two. Defer the toggle behind two RAFs so the loading
  // overlay paints first, exactly the same trick we use on job-switch.
  const [expandingDayKey, setExpandingDayKey] = useState<string | null>(null);
  function setDayCollapsed(day: string, collapsed: boolean) {
    setDayOverrides((prev) => {
      const next = new Map(prev);
      next.set(day, collapsed);
      return next;
    });
  }
  function toggleDay(day: string) {
    if (isDayCollapsed(day)) {
      // collapsed → expanded: show the spinner, then expand after a paint.
      setExpandingDayKey(day);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        setDayCollapsed(day, false);
      }));
    } else {
      // expanded → collapsed: cheap, do it immediately.
      setDayCollapsed(day, true);
    }
  }
  // Clear the expanding flag once the expand commit has happened (one frame
  // after the override flipped to false). Keeps the spinner up through the
  // entire heavy render, then hides it.
  useEffect(() => {
    if (expandingDayKey === null) return;
    // "__all__" sentinel = expand all. Done when every day's override is false.
    const done = expandingDayKey === "__all__"
      ? dayGroups.length > 0 && dayGroups.every(([d]) => dayOverrides.get(d) === false)
      : !isDayCollapsed(expandingDayKey);
    if (!done) return;
    const id = requestAnimationFrame(() => setExpandingDayKey(null));
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandingDayKey, dayOverrides, dayGroups]);

  function expandAll() {
    // Defer the same way — expanding all days at once is the heaviest
    // possible render, so we definitely want the spinner first.
    setExpandingDayKey("__all__");
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const m = new Map<string, boolean>();
      for (const [d] of dayGroups) m.set(d, false);
      setDayOverrides(m);
    }));
  }
  function collapseAll() {
    const m = new Map<string, boolean>();
    for (const [d] of dayGroups) m.set(d, true);
    setDayOverrides(m);
  }

  useEffect(() => {
    if (pickerKind === "job") {
      getPendingStaffEntriesByJobId(pickerKey).then(setPendingEntries);
    } else {
      setPendingEntries([]);
    }
  }, [picker, refreshKey]);

  // The selected job_request (canonical) — drives header display in "job" mode.
  const currentJob: JobRequest | null = useMemo(
    () => (pickerKind === "job" ? jobRequests.find((j) => j.id === pickerKey) || null : null),
    [picker, jobRequests],
  );
  // Evening-before answers: not coming / no reply marks and day counts.
  const replies = useDayReplies(currentJob?.id, refreshKey);
  const headerTitle = currentJob
    ? `${currentJob.jobNo ? currentJob.jobNo + " — " : ""}${currentJob.eventName || ""} — ${currentJob.client || ""}`.replace(/ — $/, "")
    : "No job selected";
  const headerClient = currentJob?.client || "";
  const summary = useMemo(() => summarizeTimesheet(timesheet), [timesheet]);
  const approvedSummary = useMemo(
    () => summarizeTimesheet(timesheet, (r) => r.status === "approved"),
    [timesheet]
  );

  function persist(next: Timesheet) {
    setTimesheet(next);
    upsertTimesheet(next);
    // NOTE: do NOT setRefreshKey here — that would trigger a useEffect that
    // reloads the timesheet from cache, potentially racing with the state update.
    // refreshKey is only incremented by explicit user actions (job sheet change).
  }

  // ─── Editing one person's day (#125) ───────────────────────────────────────
  // Every edit goes through lib/timekeeping/person-day.ts, which keeps the one
  // or two stored rows right: splitting line 2 off when its position, specialty
  // or shift differs, and folding it back when it matches again.
  const editCtx: EditContext = {
    resolveSpecialty: storedSpecialtyId,
    // Re-snapshot bill rates + OT/DT thresholds whenever the specialty changes
    // (migration 20260606a's per-entry snapshot). "+ Add Crew Member" rows have
    // no specialty until it's picked in the grid, so this is the only moment
    // they can be priced. Without it they keep blank rates and NULL thresholds
    // forever, and computeTimeEntry reads NULL as "no OT bucket" — silently
    // billing a 14-hour day as 14 straight hours. (Connor, MYCHEMIC 2026-08-24.)
    reprice: (r) => {
      const rc = r.specialtyId ? rateCardBySpecialty.get(r.specialtyId) : undefined;
      return rc ? {
        ...r,
        billStdRate: rc.hourly, billOtRate: rc.otRate, billDtRate: rc.dtRate,
        billOtAfter: rc.otAfter, billDtAfter: rc.dtAfter,
      } : r;
    },
    newId: () => newRowId("line2"),
  };
  const rowIdCounter = useRef(0);
  function newRowId(prefix: string): string {
    return `${prefix}-${Date.now()}-${rowIdCounter.current++}`;
  }

  function saveDay(mainId: string, r: EditResult) {
    if (!timesheet) return;
    // Line 2 folded back in: its row has to be gone BEFORE the main row is saved
    // holding both pairs, or the database refuses (it would count twice). Both
    // calls are queued in this order.
    if (r.removedId) void deleteTimesheetEntries([r.removedId]).then(reportFailedDelete);
    persist({ ...timesheet, rows: replaceDay(timesheet.rows, mainId, r.day) });
  }
  const setRole = (d: PersonDay, line: 1 | 2, patch: RolePatch) => saveDay(d.main.id, editRole(d, line, patch, editCtx));
  const setTimes = (d: PersonDay, patch: Parameters<typeof editTimes>[1]) =>
    saveDay(d.main.id, { day: editTimes(d, patch), removedId: null });

  function reportFailedDelete(res: Awaited<ReturnType<typeof deleteTimesheetEntries>>) {
    if (!res.error && res.skipped.length === 0) return;
    const why = res.skipped[0]?.reason;
    alert(why
      ? `Can't delete: this entry is ${why}. Unlock it (or void/supersede the invoice) first.`
      : "This could not be deleted from the database.");
    setRefreshKey((k) => k + 1);
  }

  /** Open the person's day, clear any filter, and scroll to them. */
  const [highlightId, setHighlightId] = useState<string | null>(null);
  function revealPerson(d: PersonDay) {
    setNameFilter(""); setPositionFilter("");
    setCollapsedOverrides((prev) => new Map(prev).set(d.main.workDate || "no-date", false));
    setHighlightId(d.main.id);
    window.setTimeout(() => {
      document.querySelector(`tbody[data-person="${CSS.escape(d.main.id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 150);
    window.setTimeout(() => setHighlightId((cur) => (cur === d.main.id ? null : cur)), 4000);
  }

  function changePerson(d: PersonDay, emp: PickerEmployee) {
    if (!timesheet) return;
    const clash = findPersonOnDay(timesheet.rows, emp.employeeKey, d.main.workDate, d.main.id);
    if (clash) {
      alert(`${emp.fullName} is already on ${d.main.workDate}.`);
      revealPerson(clash);
      return;
    }
    const next = editShared(d, {
      employeeKey: emp.employeeKey,
      firstName: emp.firstName || emp.fullName.split(" ")[0] || "",
      lastName: emp.lastName || emp.fullName.split(" ").slice(1).join(" ") || "",
      phone: emp.phone || "",
      email: emp.email || "",
    });
    // #88: swapping the person on a row with no time (a no-show's replacement)
    // must not push it into the approval queue — it's Planned until time lands.
    const restatus = (r: TimeEntry): TimeEntry =>
      r.status === "approved" ? r : { ...r, status: hasTime(r) ? "submitted" : "planned" };
    saveDay(d.main.id, { day: { main: restatus(next.main), linked: next.linked && restatus(next.linked) }, removedId: null });
  }

  // Start/End Date came off the line (the day heading has the date, and the end
  // date is worked out from the times), so moving someone is its own action.
  const [moveModal, setMoveModal] = useState<null | { mainId: string; date: string }>(null);
  function moveToDay() {
    if (!timesheet || !moveModal?.date) return;
    const d = allPeople.find((x) => x.main.id === moveModal.mainId);
    if (!d) { setMoveModal(null); return; }
    const clash = findPersonOnDay(timesheet.rows, d.main.employeeKey, moveModal.date, d.main.id);
    if (clash) { alert(`${personName(d.main)} is already on ${moveModal.date}.`); return; }
    const isHol = holidayDateSet.has(moveModal.date);
    const day = editShared(d, {
      workDate: moveModal.date, endDate: moveModal.date,
      isHoliday: isHol, holidayMultiplier: isHol ? effectiveHolidayMultiplier : null,
    });
    saveDay(d.main.id, { day, removedId: null });
    setMoveModal(null);
    // A new latest day becomes the one open by default; keep this one open too.
    setCollapsedOverrides((prev) => new Map(prev).set(d.main.workDate || "no-date", false));
    revealPerson(day);
  }

  // #128: drag to reorder, both lines together, within the day.
  const canReorder = crewSort === "mine" && !filterOn;
  function reorder(mainId: string, beforeId: string | null) {
    if (!timesheet) return;
    const rows = movePerson(timesheet.rows, mainId, beforeId);
    if (rows === timesheet.rows) return;
    const before = new Map(timesheet.rows.map((r, i) => [r.id, i]));
    persist({ ...timesheet, rows });
    // The sheet save skips staff-app rows, so their place is saved on its own.
    void saveStaffRowOrder(rows
      .map((r, i) => ({ r, i }))
      .filter(({ r, i }) => r.userId && before.get(r.id) !== i)
      .map(({ r, i }) => ({ id: r.id, sortOrder: i })));
  }
  function nudge(d: PersonDay, people: PersonDay[], step: "up" | "down" | "top") {
    const i = people.findIndex((x) => x.main.id === d.main.id);
    if (step === "down") { if (i < people.length - 1) reorder(d.main.id, people[i + 2]?.main.id ?? null); return; }
    if (i > 0) reorder(d.main.id, people[step === "top" ? 0 : i - 1].main.id);
  }

  // Payroll 5hr-minimum exemption. Bypasses persist()/updateRow on purpose:
  // that path re-upserts the whole timesheet and skips staff-submitted rows
  // entirely (see syncTimesheet), so the flag would silently vanish on
  // exactly the rows that need it. Local state is updated directly and the
  // single column is written on its own.
  const [exemptSavingIds, setExemptSavingIds] = useState<Set<string>>(new Set());
  // Both halves of the day unless one line is named; a half already in a
  // payroll run is fixed.
  function setDayPayrollExempt(rows: TimeEntry[], exempt: boolean) {
    if (!timesheet) return;
    for (const { id } of rows.filter((r) => !r.payrollRunId)) {
      const applyLocal = (value: boolean) => setTimesheet((ts) => ts
        ? { ...ts, rows: ts.rows.map((r) => r.id === id ? { ...r, payrollDailyRulesExempt: value } : r) }
        : ts);
      applyLocal(exempt);
      setExemptSavingIds((s) => new Set(s).add(id));
      void setEntryPayrollExempt(id, exempt).then((failure) => {
        setExemptSavingIds((s) => { const n = new Set(s); n.delete(id); return n; });
        if (failure) {
          applyLocal(!exempt);
          alert(`Could not set the 5-hour-minimum exemption.\n\n${failure}`);
        }
      });
    }
  }

  // Add someone to the employee master from a picker. The insert is awaited so
  // the employee_key exists before a timesheet row references it — racing it
  // rolled back whole autosave batches.
  async function createEmployee(typedName: string): Promise<PickerEmployee> {
    const parts = typedName.trim().split(/\s+/);
    const firstName = parts[0] ?? "";
    const lastName  = parts.slice(1).join(" ");
    const fullName  = [firstName, lastName].filter(Boolean).join(" ") || typedName.trim();
    const newEmployee: EmployeeRecord = {
      employeeKey: `emp-${Date.now()}`,
      fullName, firstName, lastName,
      type: "contractor",  // default; user can change in Maintenance
      // Today's hire date puts them in HR's onboarding backlog.
      hireDate: new Date().toISOString().slice(0, 10),
    };
    const { error } = await upsertEmployee(newEmployee);
    if (error) throw error;
    setRefreshKey((k) => k + 1);
    const picked: PickerEmployee = { employeeKey: newEmployee.employeeKey, fullName, firstName, lastName, email: "", phone: "" };
    pushEmployeeIntoCache(picked);
    return picked;
  }

  // True while the "+ Add Crew Member" modal is open. We use a modal-first
  // flow so the operator MUST pick an employee before the row exists —
  // otherwise we end up with blank rows (the Carolina cleanup found 20 of
  // these on a single job, all needing manual deletion later).
  const [addCrewModalOpen, setAddCrewModalOpen] = useState(false);
  // Date chosen in the "+ Add Crew Member" modal — pre-filled by addManualCrew,
  // editable by the operator, and applied to the new row by addRowForEmployee.
  const [addCrewDate, setAddCrewDate] = useState<string>("");
  function addRowForEmployee(emp: PickerEmployee) {
    if (!timesheet) return;
    const date = addCrewDate || undefined;
    // #125: one entry per person per day.
    const clash = findPersonOnDay(timesheet.rows, emp.employeeKey, date);
    if (clash) {
      alert(`${emp.fullName} is already on ${date}. Use line 2 for a second position or shift.`);
      revealPerson(clash);
      return;
    }
    // Same name under another employee record: probably the same person.
    const sameName = allPeople.find((d) => (d.main.workDate || undefined) === date
      && d.main.employeeKey !== emp.employeeKey
      && personName(d.main).trim().toLowerCase() === emp.fullName.trim().toLowerCase());
    if (sameName && !confirm(`${emp.fullName} is already on ${date ?? "this day"} under a different employee record. Add anyway?`)) {
      revealPerson(sameName);
      return;
    }
    const isHol = !!date && holidayDateSet.has(date);
    const base = blankTimeEntry(newRowId("manual"));
    persist({
      ...timesheet,
      rows: [...timesheet.rows, computeTimeEntry({
        ...base,
        workDate: date,
        endDate: date,
        isHoliday: isHol,
        holidayMultiplier: isHol ? effectiveHolidayMultiplier : null,
        employeeKey: emp.employeeKey,
        firstName: emp.firstName || emp.fullName.split(" ")[0] || "",
        lastName:  emp.lastName  || emp.fullName.split(" ").slice(1).join(" ") || "",
        phone: emp.phone || "",
        email: emp.email || "",
        shiftId: onlyShiftId,   // #106: single-shift job — nothing to pick
        // Round-3 re-test #19: no time yet, so it's Planned (like Add Crew
        // from Job) — not a 0-hour row waiting in Review's Pending list.
        // promoteWorkedStatus flips it to submitted when time lands.
        status: "planned",
      })],
    });
  }

  // Seeds one entry per PERSON per day from the job's crew assignments (#125).
  // Someone assigned to two shifts that day gets line 1 for the first and line 2
  // for the second — it used to add them twice. Re-running the button only adds
  // what's missing.
  const [addingCrew, setAddingCrew] = useState(false);
  // #8 (dev test 12/13): a short note that fades, so a clean Add Crew from Job
  // says what it did instead of nothing.
  const [note, setNote] = useState("");
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNote = (text: string) => {
    setNote(text);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => setNote(""), 4000);
  };
  const [copyingPlanned, setCopyingPlanned] = useState(false);
  // Phase 2: shift label lookup for the selected job, so per-row chips can
  // show which shift each entry belongs to. Loaded once per job switch.
  const [shiftLabelById, setShiftLabelById] = useState<Map<string, string>>(new Map());
  /** True when the current job has at least one shift defined. The approve
   *  gate uses this to require shift_id on every row — payroll's daily
   *  rules group by shift, so a missing shift breaks the 5hr-min calc on
   *  multi-shift days. */
  const jobHasShifts = shiftLabelById.size > 0;
  // #106: shift is only REQUIRED when the job has 2+ shifts — payroll's daily
  // rules group by (employee, date, shift), so the choice only matters when
  // there is more than one. A single-shift job fills its one shift in
  // automatically (import + manual add), so nobody has to pick it.
  const shiftRequired = shiftLabelById.size >= 2;
  const onlyShiftId: string | null = shiftLabelById.size === 1 ? Array.from(shiftLabelById.keys())[0] : null;
  /** #106: what this row is missing before time may be recorded on it. */
  function missingRole(r: { positionId?: string | null; specialtyId?: string | null; shiftId?: string | null }): string[] {
    const gaps: string[] = [];
    if (!r.positionId) gaps.push("position");
    if (r.positionId && requiresSpecialty(r.positionId) && !r.specialtyId) gaps.push("specialty");
    if (shiftRequired && !r.shiftId) gaps.push("shift");
    return gaps;
  }
  // Phase 4: per-date holiday lookup for the selected job. Maps YYYY-MM-DD
  // to {isHoliday: true} for days the planner flagged. Drives auto-seeding
  // of isHoliday on new rows + the day-group "🎄 Holiday" badge.
  const [holidayDateSet, setHolidayDateSet] = useState<Set<string>>(new Set());
  const [jobHolidayMultiplier, setJobHolidayMultiplier] = useState<number | null>(null);
  // Live bill rates per specialty for THIS job — resolved by following the
  // job's most recent quote to its rate_card_profile_id, then loading the
  // rate-card rows. The timekeeping grid displays these read-only so the
  // operator sees the rate that will actually be billed when the invoice
  // pulls labor actuals (see lib/store/invoices.ts:686 — bill rates come
  // from the rate card keyed by specialty_id, NOT from the timesheet row).
  type RateCardRate = {
    hourly: number;
    otRate: number;
    dtRate: number;
    /** Threshold in hours. 0 = no bucket, NULL = use legacy default. */
    otAfter: number | null;
    dtAfter: number | null;
  };
  const [rateCardBySpecialty, setRateCardBySpecialty] = useState<Map<string, RateCardRate>>(new Map());
  useEffect(() => {
    if (pickerKind !== "job") {
      setShiftLabelById(new Map());
      setHolidayDateSet(new Set());
      setJobHolidayMultiplier(null);
      setRateCardBySpecialty(new Map());
      return;
    }
    tkPerf("job-meta useEffect entered (3 parallel queries)");
    import("@/lib/supabase/client").then(({ supabase }) => {
      tkPerf("supabase client imported");
      // Shifts
      supabase.from("job_request_shifts").select("id, label").eq("job_request_id", pickerKey)
        .then(({ data, error }) => {
          if (error) { console.error("[timekeeping] load shifts:", error); return; }
          const m = new Map<string, string>();
          for (const r of (data ?? []) as any[]) m.set(r.id, r.label ?? "");
          tkPerf("shifts query resolved → setShiftLabelById", { count: m.size });
          setShiftLabelById(m);
        });
      // Holiday days
      supabase.from("job_request_days").select("event_date, is_holiday").eq("job_request_id", pickerKey).eq("is_holiday", true)
        .then(({ data, error }) => {
          if (error) { console.error("[timekeeping] load holiday days:", error); return; }
          const s = new Set<string>();
          for (const r of (data ?? []) as any[]) if (r.event_date) s.add(String(r.event_date));
          tkPerf("holiday-days query resolved → setHolidayDateSet", { count: s.size });
          setHolidayDateSet(s);
        });
      // Resolve the multiplier + rate card profile via the job's most recent
      // quote (the V2 snapshot pattern locks the rate card to the quote, so
      // this is the source of truth for what will be billed).
      // ⚠ SYNCED COPY: this quote→(job chain, #57)→rate-card→specialty resolution is mirrored in
      // the staff app at amplified-staff/lib/calc/rate-resolution.ts
      // (resolveEntryRates). Mirror any change there so staff timesheets price the
      // same way. See amplified-staff/docs/v2-alignment-plan.md.
      supabase.from("quotes")
        .select("holiday_multiplier, rate_card_profile_id")
        .eq("job_request_id", pickerKey)
        .order("created_at", { ascending: false })
        .limit(1)
        .then(({ data, error }) => {
          if (error) { console.error("[timekeeping] load quote:", error); return; }
          const q = data?.[0] as any;
          const v = q?.holiday_multiplier;
          tkPerf("multiplier query resolved → setJobHolidayMultiplier", { value: v });
          setJobHolidayMultiplier(v == null ? null : Number(v));
          // #57: a job with no quote used to get an EMPTY map here, so every
          // row fell back to invented $35/52/70. A job must be runnable with no
          // quote (#55), so fall back to the same chain the quote itself uses:
          // the job's pinned card, else the client card effective on the start
          // date, else the master default (resolveRateCardForJob).
          const quoteRcId: string | undefined = q?.rate_card_profile_id;
          const rcIdPromise: Promise<string | undefined> = quoteRcId
            ? Promise.resolve(quoteRcId)
            : import("@/lib/store/quotes")
                .then(({ resolveRateCardForJob }) => resolveRateCardForJob(pickerKey))
                .then((card) => {
                  if (card && v == null) setJobHolidayMultiplier(card.holidayMultiplier);
                  return card?.id;
                })
                .catch((e) => { console.error("[timekeeping] resolve rate card for job:", e); return undefined; });
          void rcIdPromise.then((rcId) => {
          if (!rcId) {
            tkPerf("no rate card resolved for job", {});
            setRateCardBySpecialty(new Map());
            return;
          }
          // Pull the rate-card rows for this snapshot, build a per-specialty
          // map for the row render to look up.
          supabase.from("rate_card_profile_rows")
            .select("specialty_id, hourly, ot_rate, dt_rate, ot_after, dt_after")
            .eq("profile_id", rcId)
            .then(({ data: rows, error: rowsErr }) => {
              if (rowsErr) { console.error("[timekeeping] load rate card rows:", rowsErr); return; }
              const m = new Map<string, RateCardRate>();
              for (const r of (rows ?? []) as any[]) {
                if (!r.specialty_id) continue;
                m.set(r.specialty_id, {
                  hourly: Number(r.hourly ?? 0),
                  otRate: Number(r.ot_rate ?? 0),
                  dtRate: Number(r.dt_rate ?? 0),
                  // Map TriggerOption text → int snapshot. "none"/""/"weekly40"
                  // → 0 (no bucket); numeric strings parse as the threshold;
                  // anything else → null = fall back to legacy default.
                  otAfter: triggerToInt(r.ot_after),
                  dtAfter: triggerToInt(r.dt_after),
                });
              }
              tkPerf("rate card rows resolved → setRateCardBySpecialty", { count: m.size });
              setRateCardBySpecialty(m);
            });
          });
        });
    });
  }, [picker]);
  const effectiveHolidayMultiplier = jobHolidayMultiplier ?? 2.0;
  async function addCrewFromJob() {
    if (!timesheet || pickerKind !== "job") return;
    setAddingCrew(true);
    try {
      const slots = await loadJobCrewSlots(pickerKey);
      if (slots.length === 0) {
        // Name the job: the usual cause is being on a different job than you think.
        const jobLabel = [currentJob?.jobNo, currentJob?.eventName].filter(Boolean).join(" — ") || "This job";
        alert(`${jobLabel}\n\nNo crew is assigned to this job yet. Check that it's the right job, or add crew on its Assigned Crew tab.`);
        return;
      }
      // ⚠ People are matched by employee_key, so two `employees` records for the
      // same human still look like two people. On Neon Nights 2026-08-12 that let
      // one click silently append four people who were already on the day under
      // their other record. The real fix is merging the records; until then the
      // confirm below names who is landing on a day already in use.
      // #106: on a single-shift job a missing shift MEANS the one shift, on both
      // sides — otherwise rows imported before auto-fill (shift NULL) wouldn't
      // match new ones (shift filled) and would import twice.
      const shiftKey = (s: string | null | undefined) => s || onlyShiftId || "";
      const positions = loadPositions();
      const employees = loadEmployees();
      // Unfilled crew slots carry no employee. They used to become a
      // nameless row that reads as real time once approved — and because
      // the dedupe key treats "no employee" as just another key, only the
      // FIRST unfilled slot per day/shift ever landed, so even the count
      // was arbitrary. Skip them and say how many were skipped.
      const unfilled = slots.filter((s) => !s.employeeKey).length;
      // #71: hard stop per day — a day with no time window has no schedule for
      // the kiosk, the printed sheets or Copy planned → actual to work from.
      // Days that do have times still import; the refused days are named.
      const noWindowDays = Array.from(new Set(
        slots
          .filter((s) => !(s.startTime && s.endTime) && !(s.startTime2 && s.endTime2))
          .map((s) => s.eventDate)
          .filter(Boolean),
      )).sort();
      const additions: TimeEntry[] = [];      // new people's rows
      const added: PersonDay[] = [];
      const secondLines: PersonDay[] = [];    // people already here who gained line 2
      const notAdded: string[] = [];          // a shift that has nowhere to go
      const newMain = (slot: (typeof slots)[number]): TimeEntry => {
        const emp = employees.find((e) => e.employeeKey === slot.employeeKey) ?? null;
        const isHol = holidayDateSet.has(slot.eventDate);
        // Bill rates + OT/DT thresholds come from the rate card (migration
        // 20260606a), keyed by specialty.
        const rc = slot.specialtyId ? rateCardBySpecialty.get(slot.specialtyId) : undefined;
        return computeTimeEntry({
          ...blankTimeEntry(newRowId("crew")),
          // #73: no invented default — a slot with no position imports blank, and
          // approval already refuses rows missing their position/specialty.
          position: positions.find((p) => p.id === slot.positionId)?.name || "",
          positionId: slot.positionId,
          specialtyId: slot.specialtyId,
          firstName: emp?.firstName || emp?.fullName?.split(" ")?.[0] || "",
          lastName:  emp?.lastName  || emp?.fullName?.split(" ")?.slice(1).join(" ") || "",
          phone: emp?.phone || "",
          email: emp?.email || "",
          employeeKey: slot.employeeKey,
          workDate: slot.eventDate || undefined,
          endDate:  slot.eventDate || undefined,
          // Actual times start BLANK — the scheduled window is "planned", not
          // "actual" (Planned-vs-Actual redesign §5.3). A no-show left untouched
          // is correctly 0 hours, not scheduled hours. Use "Copy planned →
          // actual" to pull the plan into these columns on demand.
          timeIn1:  "",
          timeOut1: "",
          shiftId: slot.shiftId || onlyShiftId,
          isHoliday: isHol,
          holidayMultiplier: isHol ? effectiveHolidayMultiplier : null,
          // #54: 'planned', not 'submitted' — nobody has worked it yet.
          // promoteWorkedStatus() flips it the instant any time lands.
          status: "planned",
          ...(rc ? {
            billStdRate: rc.hourly,
            billOtRate:  rc.otRate,
            billDtRate:  rc.dtRate,
            billOtAfter: rc.otAfter,
            billDtAfter: rc.dtAfter,
          } : {}),
        });
      };
      const withLineTwo = (d: PersonDay, slot: (typeof slots)[number]): PersonDay => editRole(d, 2, {
        position: positions.find((p) => p.id === slot.positionId)?.name || "",
        positionId: slot.positionId,
        specialtyId: slot.specialtyId,
        shiftId: slot.shiftId || onlyShiftId,
      }, editCtx).day;

      // #126: Assigned Crew already holds one person per day, with line 2 as
      // its own linked assignment — copy main → main and linked → linked.
      const crewDays = crewByPersonDay(slots.filter((s) => !noWindowDays.includes(s.eventDate)));
      const onSheet = new Map<string, PersonDay[]>();
      for (const d of allPeople) {
        const key = personDayKey(d.main.employeeKey, d.main.workDate);
        if (key) onSheet.set(key, [...(onSheet.get(key) ?? []), d]);
      }
      for (const [key, crew] of crewDays) {
        const here = onSheet.get(key) ?? [];
        if (here.length === 0) {
          let d: PersonDay = { main: newMain(crew.main), linked: null };
          if (crew.linked) d = withLineTwo(d, crew.linked);
          added.push(d);
          additions.push(...entriesOf(d));
          continue;
        }
        // Already on the day: only a second role can still be added, on a free line 2.
        if (!crew.linked) continue;
        const d = here[0];
        // A crew line with no shift matches the same position on any shift
        // (shifts are often picked on the timesheet afterwards).
        const hasRole = entriesOf(d).some((r) => (!crew.linked!.shiftId || shiftKey(r.shiftId) === shiftKey(crew.linked!.shiftId))
          && (r.positionId || null) === (crew.linked!.positionId || null));
        if (hasRole) continue;
        const free = here.length === 1 && !d.linked && !d.main.userId && !dayLocked(d)
          && !d.main.timeIn2 && !d.main.timeOut2 && missingRole(d.main).length === 0;
        const next = free ? withLineTwo(d, crew.linked) : null;
        // Only report line 2 as filled when it was actually filled just now.
        if (next?.linked) secondLines.push(next);
        else notAdded.push(`${personName(d.main)}, ${crew.linked.eventDate}${crew.linked.shiftLabel ? `, ${crew.linked.shiftLabel}` : ""}`);
      }
      const notAddedNote = notAdded.length > 0
        ? `\n\nNot added — this person's two lines are already used:\n${notAdded.slice(0, 8).map((t) => `  • ${t}`).join("\n")}${notAdded.length > 8 ? `\n  …and ${notAdded.length - 8} more` : ""}`
        : "";
      const changed = added.length + secondLines.length;
      if (changed === 0 && noWindowDays.length > 0) {
        alert(`Can't add crew for ${noWindowDays.join(", ")} — ${noWindowDays.length === 1 ? "that day has" : "those days have"} no start/end times. Set them on the Job Request → Daily Requirements tab first.`);
        return;
      }
      if (changed === 0) {
        alert((unfilled > 0
          ? `Nothing to add. ${unfilled} crew assignment${unfilled === 1 ? " has" : "s have"} no employee picked yet — set those on the Job Request → Assigned Crew tab. Everyone else is already on this timesheet.`
          : notAdded.length > 0 ? "Nothing to add." : `All ${slots.length} crew assignments are already on this timesheet.`) + notAddedNote);
        return;
      }
      // The guard that was missing. This button appends silently, so on a
      // day that already has time it is the one click that can quietly
      // double a finished day. Name every row landing on such a day so a
      // duplicate under a second employee record is visible before it's
      // written, not a week later on review.
      const datesWithRows = new Set(
        timesheet.rows.map((r) => r.workDate).filter(Boolean) as string[]
      );
      const ontoUsedDays = added.map((d) => d.main).filter((a) => a.workDate && datesWithRows.has(a.workDate));
      if (ontoUsedDays.length > 0) {
        const byDate = new Map<string, string[]>();
        for (const a of ontoUsedDays) {
          const name = `${a.firstName} ${a.lastName}`.trim() || "(no name)";
          byDate.set(a.workDate!, [...(byDate.get(a.workDate!) ?? []), name]);
        }
        const summary = [...byDate.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([d, names]) => `${d} (already has time entered)\n    ${names.join("\n    ")}`)
          .join("\n\n");
        const ok = window.confirm(
          `Add ${added.length} ${added.length === 1 ? "person" : "people"} from this job's crew assignments?\n\n`
          + `${ontoUsedDays.length} would go onto days that already have entries:\n\n${summary}\n\n`
          + `Check these people aren't already on those days under a different employee record.`
          + (unfilled > 0
            ? `\n\n${unfilled} assignment${unfilled === 1 ? "" : "s"} with no employee picked will be skipped.`
            : "")
        );
        if (!ok) return;
      } else if (unfilled > 0) {
        alert(`Skipping ${unfilled} crew assignment${unfilled === 1 ? "" : "s"} with no employee picked yet — set those on the Job Request → Assigned Crew tab.`);
      }
      const updated = secondLines.reduce((rows, d) => replaceDay(rows, d.main.id, d), timesheet.rows);
      // #5: new people land where they sit on Assigned Crew; nobody already
      // on the sheet moves.
      persist({ ...timesheet, rows: placeInCrewOrder(updated, added.map((d) => entriesOf(d)), [...crewDays.keys()]) });
      if (noWindowDays.length === 0 && secondLines.length === 0 && notAdded.length === 0) {
        const dates = Array.from(new Set(added.map((d) => d.main.workDate).filter(Boolean) as string[])).sort();
        showNote(`Added ${added.length} ${added.length === 1 ? "person" : "people"}${dates.length ? ` to ${dates.length > 3 ? `${dates.length} days` : dates.join(", ")}` : ""}.`);
      }
      if (noWindowDays.length > 0 || secondLines.length > 0 || notAdded.length > 0) {
        alert([
          `Added ${added.length} ${added.length === 1 ? "person" : "people"}.`,
          secondLines.length > 0 ? `Filled in line 2 for ${secondLines.map((d) => personName(d.main)).join(", ")}.` : "",
          noWindowDays.length > 0 ? `Not added: ${noWindowDays.join(", ")} — no start/end times. Set them on Daily Requirements, then run Add Crew from Job again.` : "",
        ].filter(Boolean).join("\n") + notAddedNote);
      }
    } catch (e) {
      console.error("[timekeeping] addCrewFromJob failed:", e);
      alert("Couldn't load crew assignments — see console for details.");
    } finally {
      setAddingCrew(false);
    }
  }

  // Copy planned → actual (Planned-vs-Actual redesign §5.4). Pulls each row's
  // planned times from its crew assignment into the ACTUAL time columns, on
  // demand — the deliberate replacement for the old silent import-time copy.
  // Per-assignment planned times win; each side falls back to the day window.
  // Only fills rows whose actual times are all blank (never clobbers entered
  // actuals) and never touches locked (approved) rows.
  //
  // #98 (round 3): this records SCHEDULED time as WORKED time, so it is an
  // exception, not a shortcut. Round-3 review call 15: selected rows only, a
  // batch-bar button counted like Approve (no whole-day scope). Needs a
  // reason, and every run appends a who/when/why line to the job's Notes
  // (interim audit — #108). #106: rows missing position / specialty / shift
  // are skipped, same as typing time into them is blocked.
  const [copyModal, setCopyModal] = useState<null | { reason: string }>(null);
  /** Rows "Copy Planned N" counts. Planned-times availability needs the crew
   *  slots (async), so rows with no plan are only reported after the run. */
  function isCopyEligible(d: PersonDay): boolean {
    const status = dayStatus(d);
    if (status === "approved" || status === "no_show" || !d.main.employeeKey) return false;
    if (entriesOf(d).some(hasTime)) return false;
    return missingRole(d.main).length === 0 && missingRole(lineTwoEntry(d)).length === 0;
  }
  async function copyPlannedToActual(reason: string) {
    if (!timesheet || pickerKind !== "job") return;
    const trimmedReason = reason.trim();
    if (!trimmedReason) { alert("A reason is required."); return; }
    setCopyingPlanned(true);
    try {
      const slots = await loadJobCrewSlots(pickerKey);
      // Index planned data by the same (employee|date|shift) grain the grid
      // uses; a single-shift job treats a missing shift as its one shift.
      const shiftKey = (s: string | null | undefined) => s || onlyShiftId || "";
      const crewDays = crewByPersonDay(slots);
      let filled = 0, skippedFilled = 0, skippedLocked = 0, noPlan = 0, noRole = 0, skippedNoShow = 0;
      const filledDays = new Set<string>();
      const nextRows = flattenDays(allPeople.map((d) => {
        if (!selectedIds.has(d.main.id)) return d;
        const status = dayStatus(d);
        if (status === "approved") { skippedLocked++; return d; }
        if (status === "no_show") { skippedNoShow++; return d; }
        if (entriesOf(d).some(hasTime)) { skippedFilled++; return d; }
        if (!isCopyEligible(d)) { noRole++; return d; }
        // Shared resolver with the print documents and the kiosk — all have to
        // resolve "expected" identically. The slot row carries both the
        // assignment's planned_* and its day's window.
        const crew = crewDays.get(personDayKey(d.main.employeeKey, d.main.workDate));
        const s = crew ? crewDayPlan(crew) : null;
        const plan = s && resolvePlannedTimes(s, s);
        if (!plan || plan.isEmpty) { noPlan++; return d; }
        filled++;
        if (d.main.workDate) filledDays.add(d.main.workDate);
        return editTimes(d, {
          timeIn1: plan.pair1.in ?? "", timeOut1: plan.pair1.out ?? "",
          timeIn2: plan.pair2.in ?? "", timeOut2: plan.pair2.out ?? "",
        });
      }));
      const skipped = [
        skippedFilled ? `${skippedFilled} already had times` : "",
        skippedLocked ? `${skippedLocked} approved (locked)` : "",
        noRole ? `${noRole} missing position/specialty/shift` : "",
        skippedNoShow ? `${skippedNoShow} marked No Show` : "",
        noPlan ? `${noPlan} with no planned times` : "",
      ].filter(Boolean);
      if (filled === 0) {
        alert(`Nothing copied${skipped.length ? ` — ${skipped.join(", ")}` : ""}.`);
        return;
      }
      persist({ ...timesheet, rows: nextRows });
      setCopyModal(null);
      setSelectedIds(new Set());
      const where = Array.from(filledDays).sort().join(", ");
      const failure = await appendJobAuditLine(
        pickerKey,
        `Copied planned → actual — ${where}, ${filled} row${filled === 1 ? "" : "s"} — "${trimmedReason}"`,
      );
      alert(
        `Copied planned times into ${filled} row${filled === 1 ? "" : "s"}.` +
        (skipped.length ? `\nSkipped: ${skipped.join(", ")}.` : "") +
        (failure ? `\n\n⚠ The note on the job could not be written (${failure}). Add the reason to the job's notes manually.` : ""),
      );
    } catch (e) {
      console.error("[timekeeping] copyPlannedToActual failed:", e);
      alert("Couldn't copy planned times — see console for details.");
    } finally {
      setCopyingPlanned(false);
    }
  }

  // Copy every PERSON from the previous day-group into the given day. New rows
  // get fresh ids, workDate/endDate retargeted to the target day, invoice /
  // payroll / staff-app state cleared, and holiday flags recomputed from the
  // target day. Actual times start BLANK and the row is 'planned' — copying
  // one day's actual times onto another day would invent hours nobody
  // recorded (same rule as Add Crew from Job). Mirrors the "Copy ↑" button on
  // job-request crew assignments.
  function duplicateDay(sourceDay: string, targetDay: string) {
    if (!timesheet) return;
    const source = allPeople.filter((d) => (d.main.workDate || "no-date") === sourceDay);
    if (source.length === 0) {
      alert(`${sourceDay} has no entries to copy.`);
      return;
    }
    const isHol = targetDay !== "no-date" && holidayDateSet.has(targetDay);
    const { rows: copies, alreadyThere } = copyDays(source, timesheet.rows, {
      workDate: targetDay === "no-date" ? undefined : targetDay,
      isHoliday: isHol,
      holidayMultiplier: isHol ? effectiveHolidayMultiplier : null,
    }, () => newRowId("dup"));
    const n = source.length - alreadyThere.length;
    if (n === 0) {
      alert(`Everyone on ${sourceDay} is already on ${targetDay}.`);
      return;
    }
    const skippedNote = alreadyThere.length > 0 ? ` ${alreadyThere.length} already there will be skipped.` : "";
    if (!confirm(`Copy ${n} ${n === 1 ? "person" : "people"} from ${sourceDay} to ${targetDay}? Times start blank.${skippedNote}`)) return;
    persist({ ...timesheet, rows: [...timesheet.rows, ...copies] });
    // Force-expand the target day so the operator sees the freshly-copied
    // rows immediately.
    if (isDayCollapsed(targetDay)) {
      setCollapsedOverrides((prev) => {
        const next = new Map(prev);
        next.set(targetDay, false);
        return next;
      });
    }
  }

  // Spawn a brand-new day by cloning this day's entries onto a date the
  // operator picks. Defaults the prompt to the day after `sourceDay`.
  function copyDayToNewDate(sourceDay: string) {
    if (sourceDay === "no-date") return;
    const defaultNext = (() => {
      const d = new Date(sourceDay + "T00:00:00");
      d.setDate(d.getDate() + 1);
      return d.toISOString().slice(0, 10);
    })();
    const input = prompt(`Copy this day's entries to which date? (YYYY-MM-DD)`, defaultNext);
    if (!input) return;
    const target = input.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(target)) {
      alert("Please enter a date in YYYY-MM-DD format.");
      return;
    }
    if (target === sourceDay) {
      alert("Target date is the same as the source day.");
      return;
    }
    duplicateDay(sourceDay, target);
  }

  // Opens the picker modal — the row is created in addRowForEmployee()
  // only after the operator commits a choice. This replaces the legacy
  // "+ Add Blank Row" path that created rows with no employee linked.
  function addManualCrew() {
    if (!timesheet) return;
    // Pre-fill the modal's date: the open day if exactly one dated day is
    // expanded, else the earliest expanded day, else the sheet's first day,
    // else today. The operator can change it before picking the person.
    const expandedDated = dayGroups
      .filter(([d]) => d !== "no-date" && !isDayCollapsed(d))
      .map(([d]) => d);
    const datedDays = dayKeys.filter((d) => d !== "no-date");
    const seed = expandedDated[0] ?? datedDays[0] ?? new Date().toISOString().slice(0, 10);
    setAddCrewDate(seed);
    setAddCrewModalOpen(true);
  }

  // #92: mark / undo No Show on a Planned row. Plain Yes/No (round-3 review
  // call 15 — no reason box); a who/when line goes on the job's Notes
  // (interim audit, #108).
  async function toggleNoShow(d: PersonDay) {
    if (!timesheet) return;
    const { workDate } = d.main;
    const name = personName(d.main);
    const marking = dayStatus(d) === "planned";
    if (!marking && dayStatus(d) !== "no_show") return;
    const question = marking
      ? `Mark ${name} as a No Show on ${workDate ?? "(no date)"}?`
      : `Undo No Show for ${name} on ${workDate ?? "(no date)"}? They go back to Planned.`;
    if (!confirm(question)) return;
    saveDay(d.main.id, { day: editShared(d, { status: marking ? "no_show" : "planned" }), removedId: null });
    if (pickerKind === "job") {
      const text = `${marking ? "No Show" : "Undo No Show"} — ${name}, ${workDate ?? "(no date)"}`;
      const failure = await appendJobAuditLine(pickerKey, text);
      if (failure) alert(`Status changed, but the note on the job could not be written (${failure}).`);
    }
  }

  /** Take people off the sheet, both lines. persist() only saves who's left, so
   *  the rows are also deleted from the database, which refuses approved /
   *  invoice-bound / payroll-locked ones. */
  function removePeople(people: PersonDay[]): Promise<void> {
    if (!timesheet || people.length === 0) return Promise.resolve();
    const ids = people.flatMap(entriesOf).map((r) => r.id);
    const gone = new Set(ids);
    persist({ ...timesheet, rows: timesheet.rows.filter((r) => !gone.has(r.id)) });
    return deleteTimesheetEntries(ids).then(reportFailedDelete);
  }
  function removePerson(d: PersonDay) {
    if (!confirm(`Delete ${personName(d.main)} from ${d.main.workDate ?? "this day"}? This permanently removes the entry.`)) return;
    void removePeople([d]);
  }

  async function handleApprove(entry: import("@/lib/store/types").TimeEntry) {
    if (!timesheet) return;
    // Block approval if specialty isn't picked — payroll resolves pay rates
    // by (job, specialty), so an approved row without specialty_id will get
    // $0 pay rates and require operator override. Cheaper to fix here.
    // Skip the check for positions that have NO specialties in the master
    // (e.g. office-only roles where there's nothing to pick).
    if (requiresSpecialty(entry.positionId) && !entry.specialtyId) {
      alert(
        "Specialty is required to approve this entry.\n\n" +
        "Pick the specific role (e.g. Climber vs Up Rigger) from the Specialty " +
        "dropdown — payroll uses it to look up the pay rate."
      );
      return;
    }
    // Block approval if the job has shifts defined and this row has no
    // shift_id. Payroll's daily rules group by shift — a missing shift
    // means an unbumped 5hr-min day or wrong grouping.
    if (shiftRequired && !entry.shiftId) {
      alert(
        "Shift is required to approve this entry.\n\n" +
        "Pick the shift (Load In, Steel, Production Load Out, etc.) from the " +
        "Shift dropdown — payroll groups daily rules by shift."
      );
      return;
    }
    await approveStaffEntry(entry.id, timesheet.id);
    setPendingEntries((prev) => prev.filter((e) => e.id !== entry.id));
    // Also add to in-memory timesheet so it appears in the grid immediately
    persist({ ...timesheet, rows: [...timesheet.rows, { ...entry, status: "approved" }] });
  }

  async function handleReject(entryId: string) {
    // Used by the "Staff Submissions Pending Review" panel below the grid
    // (separate from the bulk-select flow on the grid itself).
    await rejectStaffEntry(entryId);
    setPendingEntries((prev) => prev.filter((e) => e.id !== entryId));
  }

  // ─── Bulk actions (admin only) ─────────────────────────────────────────────
  // All of them act on the ticked PEOPLE the filter is showing. Approve and
  // reject touch only the halves that were worked (workedEntries), so a second
  // shift nobody worked stays Planned instead of becoming an approved zero.
  function toggleRowSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  const allShownSelected = visiblePeople.length > 0 && visiblePeople.every((d) => selectedIds.has(d.main.id));
  function toggleAllRowsSelected() {
    setSelectedIds(allShownSelected ? new Set() : new Set(visiblePeople.map((d) => d.main.id)));
  }
  const selectedPeople = useMemo(() => visiblePeople.filter((d) => selectedIds.has(d.main.id)), [visiblePeople, selectedIds]);
  const notWorked = (d: PersonDay) => dayStatus(d) === "planned" || dayStatus(d) === "no_show";
  const invoiced = (d: PersonDay) => entriesOf(d).some((r) => r.invoiceLineId);
  const canApprove = (d: PersonDay) => !!d.main.employeeKey && dayStatus(d) !== "approved" && !notWorked(d);
  // #92: never reject someone who wasn't there — nobody worked it.
  const canReject  = (d: PersonDay) => !!d.main.employeeKey && dayStatus(d) !== "rejected" && !notWorked(d) && !invoiced(d);
  const canUnlock  = (d: PersonDay) => dayLocked(d) && !invoiced(d);
  const people = (k: number) => `${k} ${k === 1 ? "person" : "people"}`;
  const nameList = (ds: PersonDay[], note?: (d: PersonDay) => string) =>
    ds.slice(0, 5).map((d) => `  • ${personName(d.main)} ${d.main.workDate ?? ""}${note ? ` (${note(d)})` : ""}`).join("\n")
    + (ds.length > 5 ? `\n  …and ${ds.length - 5} more` : "");

  async function setStatusFor(ids: Set<string>, status: string, write: (id: string) => Promise<void>) {
    if (!timesheet) return;
    for (const id of ids) {
      try { await write(id); }
      catch (e) { console.error(`[timekeeping] batch ${status} row failed:`, id, e); }
    }
    persist({ ...timesheet, rows: timesheet.rows.map((r) => ids.has(r.id) ? { ...r, status } : r) });
    setSelectedIds(new Set());
  }

  async function handleApproveSelected() {
    if (!timesheet) return;
    const chosen = selectedPeople.filter((d) => d.main.employeeKey && dayStatus(d) !== "approved");
    if (chosen.length === 0) return;
    // Payroll resolves pay by (job, specialty) and groups its daily rules by
    // shift, so a worked half missing either can't be approved. Positions with
    // no specialties in the master pass through.
    const gaps = (d: PersonDay) => Array.from(new Set(workedEntries(d).flatMap((r) =>
      missingRole(r).filter((g) => g !== "position"))));
    const stillPlanned = chosen.filter(notWorked);          // #54: no time, nothing to approve
    const incomplete = chosen.filter((d) => !notWorked(d) && gaps(d).length > 0);
    const targets = chosen.filter((d) => !notWorked(d) && gaps(d).length === 0);
    if (stillPlanned.length > 0 || incomplete.length > 0) {
      const reasons = [
        stillPlanned.length > 0 ? `${people(stillPlanned.length)} still Planned or No Show (no time recorded):\n${nameList(stillPlanned)}` : "",
        incomplete.length > 0 ? `${people(incomplete.length)} missing a specialty or shift:\n${nameList(incomplete, (d) => gaps(d).join(", "))}` : "",
      ].filter(Boolean);
      const msg = `These won't be approved:\n\n${reasons.join("\n\n")}\n\n` +
        (targets.length > 0
          ? `Approve the other ${people(targets.length)}?`
          : `Record the time and fill in the missing fields first, then approve.`);
      if (targets.length === 0) { alert(msg); return; }
      if (!confirm(msg)) return;
    }
    if (targets.length === 0) return;
    setBusyBatch("approve");
    try {
      await setStatusFor(new Set(targets.flatMap(workedEntries).filter((r) => r.status !== "approved").map((r) => r.id)), "approved", setEntryApproved);
    } finally { setBusyBatch(null); }
  }
  async function handleRejectSelected() {
    if (!timesheet) return;
    // Invoice-bound rows can't change status (DB trigger). Skip and say so.
    const billed = selectedPeople.filter((d) => invoiced(d) && !notWorked(d));
    const targets = selectedPeople.filter(canReject);
    if (targets.length === 0) return;
    const lockedNote = billed.length > 0 ? `\n\n${people(billed.length)} already invoiced will be skipped (unlink from the invoice first).` : "";
    if (!confirm(`Reject ${people(targets.length)}?${lockedNote}`)) return;
    setBusyBatch("reject");
    try {
      await setStatusFor(new Set(targets.flatMap(workedEntries).map((r) => r.id)), "rejected", rejectStaffEntry);
    } finally { setBusyBatch(null); }
  }
  // Unlock approved rows back to 'submitted' so they can be edited. Invoice-bound
  // ones are excluded — unlink them in the invoice draft first.
  async function handleUnlockSelected() {
    if (!timesheet) return;
    const targets = selectedPeople.filter(canUnlock);
    if (targets.length === 0) return;
    if (!confirm(`Unlock ${people(targets.length)} for edit? Each goes back to Pending — the prior approval is lost.`)) return;
    setBusyBatch("approve"); // reuse spinner state visually
    try {
      await setStatusFor(new Set(targets.flatMap(entriesOf).filter((r) => r.status === "approved").map((r) => r.id)), "submitted", setEntrySubmitted);
    } finally { setBusyBatch(null); }
  }
  // Per-action counts for the batch buttons, so each label says what a click
  // will do. Buttons disable at 0. #91: Planned people stay selectable here
  // (Delete needs them) but never count for approve / reject.
  const eligible = {
    copy:    selectedPeople.filter(isCopyEligible).length,
    approve: selectedPeople.filter(canApprove).length,
    reject:  selectedPeople.filter(canReject).length,
    unlock:  selectedPeople.filter(canUnlock).length,
    delete:  selectedPeople.filter((d) => !dayLocked(d)).length,
  };
  // Row selection: admins for the batch bar; everyone else only on a job
  // timesheet, where the bar offers just "Copy Planned N" (review call 15).
  const canSelectRows = !hideBillAlways || pickerKind === "job";
  function handleDeleteSelected() {
    if (!timesheet || selectedPeople.length === 0) return;
    const deletable = selectedPeople.filter((d) => !dayLocked(d));
    const locked = selectedPeople.length - deletable.length;
    if (deletable.length === 0) {
      alert("Everyone selected is approved and can't be deleted. Unlock them first.");
      return;
    }
    const skippedNote = locked > 0 ? `\n\n${people(locked)} approved will be skipped (unlock first to delete).` : "";
    if (!confirm(`Delete ${people(deletable.length)} from the timesheet? This permanently removes them.${skippedNote}`)) return;
    setSelectedIds(new Set());
    void removePeople(deletable);
  }

  // What's on screen: with a filter on, the totals are for the people showing.
  const totals = useMemo(() => visiblePeople.map(dayHours).reduce((acc, h) => {
    acc.stdHours += h.stdHours; acc.otHours += h.otHours; acc.dtHours += h.dtHours;
    acc.totalHours += h.totalHours; acc.billTotal += h.billTotal;
    return acc;
  }, { stdHours:0, otHours:0, dtHours:0, totalHours:0, billTotal:0 }), [visiblePeople]);

  const availableDays = useMemo(() => dayKeys.filter((d) => d !== "no-date"), [dayKeys]);

  // (allRows is declared earlier — used by both day grouping and the table render.)

  if (TK_PERF_ON) {
    tkPerf("render() — building VDOM", {
      rowCount: allRows.length,
      dayGroupCount: dayGroups.length,
      hasTimesheet: !!timesheet,
      isSwitchingJob,
      shiftLabelCount: shiftLabelById.size,
      holidayDayCount: holidayDateSet.size,
      multiplier: jobHolidayMultiplier,
    });
  }
  // After commit, log how long the browser took to actually paint after this
  // render. Combined with the render() event above, the gap = commit + paint.
  useEffect(() => {
    tkPerf("post-commit (browser painted)");
  });

  // Show a music-themed overlay while the timesheet for the selected job is
  // being fetched (ensureTimesheetForJobRequest can take a beat on cold load)
  // and during any long-running batch action.
  const isLoadingTimesheet = pickerKind !== "none" && timesheet === null;
  const isExpanding = expandingDayKey !== null;
  const isBusy = isLoadingTimesheet || isSwitchingJob || isExpanding || addingCrew || busyBatch !== null;
  const busyLabel = (isLoadingTimesheet || isSwitchingJob)
    ? "Loading the set list…"
    : isExpanding
      ? (expandingDayKey === "__all__"
          ? "Bringing the whole crew on stage…"
          : "Bringing the crew on stage…")
      : addingCrew
      ? "Calling the crew to the stage…"
      : busyBatch === "approve"
        ? "Cueing approvals…"
        : busyBatch === "reject"
          ? "Sending rejections backstage…"
          : busyBatch === "delete"
            ? "Striking the set…"
            : "Working…";

  return (
    <div className="grid" style={{ position: "relative" }}>
      {isBusy && <EqualizerLoader label={busyLabel} />}
      <div className="card hide-print">
        <h2 className="section-title" style={{ display: "flex", alignItems: "center", gap: 12 }}>
          Timekeeping Control Center
          {TK_PERF_ON && (
            <button
              type="button"
              onClick={() => tkPerfDownload()}
              title="Download the dev-only perf trace as JSON (Save As dialog)"
              style={{
                fontSize: 11, padding: "2px 8px",
                background: "#fff7e0", color: "#7a5a1a",
                border: "1px solid #e0c070", borderRadius: 6, cursor: "pointer",
                fontWeight: 600,
              }}
            >📥 perf log</button>
          )}
        </h2>
        <div className="grid4">
          <div>
            <small>Job</small>
            <select value={picker} onChange={(e) => changePicker(e.target.value as PickerValue)}>
              <option value="">Select a job</option>
              <optgroup label="Jobs">
                {jobRequests
                  .slice()
                  .filter((j) => j.status !== "cancelled")
                  .sort((a, b) => (b.requestDate || "").localeCompare(a.requestDate || ""))
                  .map((j) => (
                    <option key={j.id} value={`job:${j.id}`}>
                      {j.jobNo || j.eventName || "(untitled)"}
                    </option>
                  ))}
              </optgroup>
            </select>
            {/* Round-3 re-test #11: a way back to the job. Office view only —
                the crew-leader (/lead) view has no job pages. */}
            {pickerKind === "job" && pickerKey && !hideBillAlwaysProp && (
              <Link href={`/job-requests/${encodeURIComponent(pickerKey)}`} style={{ fontSize: 12, display: "inline-block", marginTop: 4 }}>
                Open job →
              </Link>
            )}
          </div>
          {/* #96: the text-only "Linked Invoice / Quote Detail" card was removed,
              and this card's description became the button tooltip. */}
          {!hideBillAlways && (
            <div className="list-card" title="Hides STD / OT / DT / TOTAL BILL when sharing this view with someone who shouldn't see billing data">
              <strong>Bill Columns</strong>
              <div className="action-row" style={{ marginTop: 8 }}>
                <button
                  className="secondary"
                  onClick={() => timesheet && persist({
                    ...timesheet,
                    hideBillColumns: !hideBillAlways && !timesheet.hideBillColumns,
                  })}
                >
                  {timesheet?.hideBillColumns ? "Show Bill Columns" : "Hide Bill Columns"}
                </button>
              </div>
            </div>
          )}
          <div style={{
            border: "1px solid var(--line, #d7c6aa)",
            borderRadius: 12,
            padding: "10px 14px",
            background: "var(--cream, #fbf6ee)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}>
            <strong style={{ fontSize: 12, opacity: 0.75 }}>📄 Print / Export</strong>
            {availableDays.length > 0 && (
              <div>
                <small>Print which day?</small>
                <select value={dayFilter} onChange={(e) => setDayFilter(e.target.value)}>
                  <option value="all">All days{availableDays.length > 1 ? ` (${availableDays.length})` : ""}</option>
                  {availableDays.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
            )}
            <button onClick={() => {
              // Expand all days first so collapsed-day rows are in the DOM
              // (we conditionally skip rendering them when collapsed for perf).
              // Then wait through two RAFs + a settle delay so React has fully
              // committed the row mount before window.print() fires — the
              // previous 50ms timeout was too short on big jobs (Carolina has
              // 525 rows) and Chrome would error with "Print preview failed".
              const prevOverrides = new Map(collapsedOverrides);
              const expanded = new Map<string, boolean>();
              for (const d of dayKeys) expanded.set(d, false);
              setExpandingDayKey("__all__");  // show overlay during prep
              setPrinting(true);              // everyone prints, whatever the filter
              setCollapsedOverrides(expanded);
              requestAnimationFrame(() => requestAnimationFrame(() => {
                // 2 RAFs guarantees React has committed; the 400ms settle
                // gives the browser time to lay out the new DOM nodes before
                // we hand the document over to the print engine.
                setTimeout(() => {
                  setExpandingDayKey(null);
                  // #15: job number + document + day; no event/client name.
                  printWithTitle([
                    currentJob?.jobNo || headerTitle,
                    "Timesheet",
                    dayFilter !== "all" ? dayFilter : "All days",
                  ]);
                  setTimeout(() => { setCollapsedOverrides(prevOverrides); setPrinting(false); }, 1000);
                }, 400);
              }));
            }}>Download / Print PDF</button>
          </div>
        </div>
        {pickerKind === "job" && !jobHasShifts && timesheet && (
          <div style={{
            marginTop: 12,
            padding: "8px 12px",
            background: "#fdf3d8",
            border: "1px solid #d8a800",
            borderRadius: 4,
            fontSize: 13,
          }}>
            <strong>⚠ No shifts defined on this job.</strong>
            <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>
              The Shift dropdown is hidden because there's nothing to pick.
              Payroll's 5-hour daily minimum will group by
              position instead of by shift. Multi-shift days
              (morning call + load-out) won't get separate 5-hour minimums.
              Open the job request and set up shifts on the <strong>Shifts</strong> tab
              before approving these timesheets.
            </div>
          </div>
        )}
        <div className="action-row" style={{ marginTop: 12 }}>
          <button
            onClick={addCrewFromJob}
            disabled={!timesheet || addingCrew}
            title="Add everyone on the job's Assigned Crew tab, one entry per person per day. Times start blank — enter the times actually worked."
          >
            {addingCrew ? "Loading…" : "Add Crew from Job"}
          </button>
          <button className="secondary" onClick={addManualCrew} disabled={!timesheet}>+ Add Crew Member</button>
          {note && <span className="fade-note" role="status">{note}</span>}
          {canUseTimeclock(viewerRole) && (
            <button
              className="secondary"
              onClick={() => openTimeclock(currentJob?.id)}
              title="Open the on-site Time Clock in its own tab, on this job"
            >
              ⏱️ Time Clock
            </button>
          )}
          {timesheet && timesheet.rows.length > 0 && (
            <>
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
              <button className="secondary" onClick={expandAll} style={{ fontSize: 12, padding: "4px 10px" }}>Expand all</button>
              <button className="secondary" onClick={collapseAll} style={{ fontSize: 12, padding: "4px 10px" }}>Collapse all</button>
            </>
          )}
        </div>
        {/* Batch action bar — appears when one or more rows are ticked. Copy
            Planned for anyone on a job timesheet; the rest admin only. */}
        {canSelectRows && selectedIds.size > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, padding: "6px 12px",
                        background: "#eaf2fb", border: "1px solid #b6c8e0", borderRadius: 8, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 13 }}>{selectedIds.size} selected</strong>
            {pickerKind === "job" && (
              // #98: an exception with a required reason, not a primary action.
              <button
                className="secondary"
                onClick={() => setCopyModal({ reason: "" })}
                disabled={!!busyBatch || copyingPlanned || eligible.copy === 0}
                title={eligible.copy === 0 ? "No one selected can take planned times (already have times, approved, No Show, or missing position/specialty/shift)" : `Copy planned to ${eligible.copy} of ${selectedIds.size}`}
                style={{ padding: "4px 12px", fontSize: 12 }}
              >
                {copyingPlanned ? "Copying…" : `Copy Planned ${eligible.copy}`}
              </button>
            )}
            {!hideBillAlways && (<>
            <button
              onClick={handleApproveSelected}
              disabled={!!busyBatch || eligible.approve === 0}
              title={eligible.approve === 0 ? "No one selected can be approved" : `Approve ${eligible.approve} of ${selectedIds.size}`}
              style={{ padding: "4px 12px", fontSize: 12 }}
            >
              {busyBatch === "approve" ? "Approving…" : `Approve ${eligible.approve}`}
            </button>
            <button
              className="secondary"
              onClick={handleRejectSelected}
              disabled={!!busyBatch || eligible.reject === 0}
              title={eligible.reject === 0 ? "No one selected can be rejected (if already invoiced, unlink the invoice line first)" : `Reject ${eligible.reject} of ${selectedIds.size}`}
              style={{ padding: "4px 12px", fontSize: 12, color: "#a00", borderColor: "#e0a0a0" }}
            >
              {busyBatch === "reject" ? "Rejecting…" : `Reject ${eligible.reject}`}
            </button>
            <button
              className="secondary"
              onClick={handleUnlockSelected}
              disabled={!!busyBatch || eligible.unlock === 0}
              title={eligible.unlock === 0 ? "No one selected is approved and not yet invoiced" : `Unlock ${people(eligible.unlock)} for editing`}
              style={{ padding: "4px 12px", fontSize: 12 }}
            >
              🔓 Unlock {eligible.unlock}
            </button>
            <button
              className="danger"
              onClick={handleDeleteSelected}
              disabled={!!busyBatch || eligible.delete === 0}
              title={eligible.delete === 0 ? "Everyone selected is approved. Unlock first to delete." : `Delete ${eligible.delete} of ${selectedIds.size}`}
              style={{ padding: "4px 12px", fontSize: 12 }}
            >
              {busyBatch === "delete" ? "Deleting…" : `Delete ${eligible.delete}`}
            </button>
            </>)}
            <button className="secondary" onClick={() => setSelectedIds(new Set())} disabled={!!busyBatch} style={{ padding: "4px 10px", fontSize: 12 }}>
              Clear
            </button>
          </div>
        )}
      </div>

      {dayFilter !== "all" && (
        <style>{`
          @media print {
            /* Hide every part of every OTHER day — rows, the day-separator
               banner, and the print-pagebreak marker. Without this, the
               markers still fire and produce blank pages of empty
               separators between the visible day's data. */
            .timesheet-grid tbody.line-employee[data-day]:not([data-day="${dayFilter}"]),
            .timesheet-grid tbody.day-separator[data-day]:not([data-day="${dayFilter}"]),
            .timesheet-grid tbody.print-pagebreak[data-day]:not([data-day="${dayFilter}"]) {
              display: none !important;
            }
          }
        `}</style>
      )}

      <JobHealthBanner
        jobRequestId={currentJob?.id}
        categories={["rate_card", "job", "crew", "timesheet", "payroll"]}
        pageContext="timesheet"
        refreshKey={(timesheet?.rows ?? []).map((r) => r.employeeKey ?? "").join("|")}
      />

      <div className="invoice-shell">
        <div className="timesheet-pdf-header">
          <div className="pdf-logo-wrap pdf-logo-wrap--small">
            <img src="/branding/client-logo.png" alt="Logo" className="pdf-logo pdf-logo--small" />
          </div>
          <div className="pdf-title-wrap pdf-title-wrap--left">
            <h2 className="pdf-title pdf-title--compact">Timekeeping Sheet</h2>
            <div className="pdf-subtitle pdf-subtitle--event">
              {headerTitle}
            </div>
          </div>
        </div>

        {!timesheet ? (
          <div className="muted">Select a job to begin timekeeping.</div>
        ) : (
          <>
            <div style={{ overflowX: "auto" }}>
              {(() => {
                const showBill = !hideBillAlways && !timesheet.hideBillColumns;
                // #125: everyone has the same two lines. Name, day totals and
                // Status span both. Sign IN is on the printed sheet only (CSS),
                // so it isn't counted in the on-screen widths below.
                const leftCols = jobHasShifts ? 8 : 7;   // Name … Meal
                const totalCols = leftCols + 4 + (showBill ? 4 : 0) + 1;
                return (
              <table className="timesheet-grid line-table">
                {/* Widths apply in print only — app/globals.css. */}
                <colgroup className={jobHasShifts ? "has-shifts" : undefined}>
                  <col className="c-name" /><col className="c-line" /><col className="c-pos" /><col className="c-spec" />
                  {jobHasShifts && <col className="c-shift" />}
                  <col className="c-sign" /><col className="c-in" /><col className="c-out" /><col className="c-meal" />
                  {Array.from({ length: showBill ? 9 : 5 }, (_, i) => <col key={i} className="col-hidden" />)}
                </colgroup>
                <thead>
                  <tr>
                    <th>
                      {canSelectRows && allPeople.length > 0 && (
                        <input
                          type="checkbox"
                          aria-label={filterOn ? "Select everyone showing" : "Select everyone"}
                          checked={allShownSelected}
                          ref={(el) => { if (el) el.indeterminate = !allShownSelected && selectedPeople.length > 0; }}
                          onChange={toggleAllRowsSelected}
                          style={{ marginRight: 8 }}
                        />
                      )}
                      Name
                    </th>
                    <th aria-label="Line"></th>
                    <th>Position</th>
                    <th>Specialty</th>
                    {jobHasShifts && <th>Shift</th>}
                    <th className="sig-box-th">Sign IN</th>
                    <th>In</th><th>Out</th><th>Meal</th>
                    <th className="hide-print">STD</th>
                    <th className="hide-print">OT</th>
                    <th className="hide-print">DT</th>
                    <th className="hide-print">Total</th>
                    {showBill ? <>
                      <th className="hide-print" title="Billing rate (not pay). Pay lives on the Payroll screen.">STD BILL</th>
                      <th className="hide-print" title="Billing rate (not pay). Pay lives on the Payroll screen.">OT BILL</th>
                      <th className="hide-print" title="Billing rate (not pay). Pay lives on the Payroll screen.">DT BILL</th>
                      <th className="hide-print" title="Billing total = hours × billing rates. Pay total lives on the Payroll screen.">TOTAL BILL</th>
                    </> : null}
                    <th className="hide-print">Status</th>
                  </tr>
                </thead>
                {filterOn && visiblePeople.length === 0 && (
                  <tbody><tr><td colSpan={totalCols} className="muted" style={{ textAlign: "center" }}>No one matches.</td></tr></tbody>
                )}
                {dayGroups.map(([day, dayPeople], dayGroupIdx) => {
                  const isCollapsed = isDayCollapsed(day);
                  const prevDayKey = dayKeys[dayKeys.indexOf(day) - 1] ?? null;
                  const dayLabel = day === "no-date"
                    ? "(no date)"
                    : (() => {
                        const d = new Date(day + "T00:00:00");
                        const wd = d.toLocaleDateString(undefined, { weekday: "short" });
                        return `${wd} ${day}`;
                      })();
                  const statusMix = dayPeople.reduce((acc, d) => {
                    const st = dayStatus(d) ?? "submitted";
                    acc[st] = (acc[st] || 0) + 1;
                    return acc;
                  }, {} as Record<string, number>);
                  // Phase 4: day is "holiday" if the planner flagged its
                  // job_request_days row OR every entry on the day has
                  // isHoliday=true (handles legacy + manually-set rows).
                  const dayIsHoliday = (day !== "no-date" && holidayDateSet.has(day))
                    || (dayPeople.length > 0 && dayPeople.every((d) => !!d.main.isHoliday));
                  return (
                  <Fragment key={day}>
                    {/* Print page break — fires before every day except the
                        first. The marker tr is display:none on screen so the
                        editing grid is unaffected; on print it has zero
                        height + a page-break-before. Carries data-day so the
                        day-filter style block can hide it when the operator
                        chose a specific day (otherwise we'd page-break
                        between empty separators of hidden days). */}
                    {dayGroupIdx > 0 && (
                      <tbody className="print-pagebreak" data-day={day}>
                        <tr className="print-pagebreak">
                          <td></td>
                        </tr>
                      </tbody>
                    )}
                    <tbody className="day-separator" data-day={day}>
                      <tr onClick={() => toggleDay(day)} style={{ cursor: "pointer" }}>
                        <td colSpan={totalCols} style={{
                          padding: "10px 14px",
                          background: isCollapsed ? "#f7f4ee" : (dayIsHoliday ? "#7a4a00" : "var(--accent, #2563eb)"),
                          color: isCollapsed ? "inherit" : "#fff",
                          borderBottom: "2px solid #333",
                        }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                            <span style={{ fontSize: 14, width: 14 }}>{isCollapsed ? "▸" : "▾"}</span>
                            <strong style={{ fontSize: 14 }}>{dayLabel}</strong>
                            {dayIsHoliday && (
                              <span style={{ fontSize: 12, fontWeight: 700, padding: "2px 8px", background: "#fff7e0", color: "#7a5a1a", borderRadius: 8 }}>
                                🎄 Holiday · {Number(effectiveHolidayMultiplier)}× rate
                              </span>
                            )}
                            <span style={{ fontSize: 12, opacity: 0.85 }}>
                              · {filterOn
                                ? `${dayPeople.length} of ${headcountByDay.get(day)} crew`
                                : `${dayPeople.length} crew member${dayPeople.length === 1 ? "" : "s"}`}
                            </span>
                            <span style={{ fontSize: 12, opacity: 0.85 }}>
                              {statusMix.planned ? `· ${statusMix.planned} planned ` : ""}
                              {statusMix.no_show ? `· ${statusMix.no_show} no show ` : ""}
                              {statusMix.approved ? `· ${statusMix.approved} approved ` : ""}
                              {statusMix.submitted ? `· ${statusMix.submitted} pending ` : ""}
                              {statusMix.rejected ? `· ${statusMix.rejected} rejected ` : ""}
                            </span>
                            {day !== "no-date" && replies.label(day) && (
                              <span style={{ fontSize: 12, fontWeight: 700, padding: "2px 8px", background: "#fff", color: "#b91c1c", borderRadius: 8 }} title="Answers to the evening-before text">
                                {replies.label(day)}
                              </span>
                            )}
                            <span style={{ marginLeft: "auto", display: "flex", gap: 6, position: "sticky", right: 10 }}>
                              {prevDayKey && prevDayKey !== "no-date" && day !== "no-date" && (
                                <button
                                  type="button"
                                  className="hide-print"
                                  onClick={(e) => { e.stopPropagation(); duplicateDay(prevDayKey, day); }}
                                  title={`Copy everyone from ${prevDayKey} to ${day}`}
                                  style={{
                                    fontSize: 11,
                                    padding: "3px 10px",
                                    background: isCollapsed ? "#fff" : "rgba(255,255,255,0.18)",
                                    color: isCollapsed ? "#1a1a1a" : "#fff",
                                    border: isCollapsed ? "1px solid #d7c6aa" : "1px solid rgba(255,255,255,0.4)",
                                    borderRadius: 6,
                                    cursor: "pointer",
                                  }}
                                >Copy ↑ prev day</button>
                              )}
                              {day !== "no-date" && dayPeople.length > 0 && (
                                <button
                                  type="button"
                                  className="hide-print"
                                  onClick={(e) => { e.stopPropagation(); copyDayToNewDate(day); }}
                                  title="Copy this day's crew to a new date"
                                  style={{
                                    fontSize: 11,
                                    padding: "3px 10px",
                                    background: isCollapsed ? "#fff" : "rgba(255,255,255,0.18)",
                                    color: isCollapsed ? "#1a1a1a" : "#fff",
                                    border: isCollapsed ? "1px solid #d7c6aa" : "1px solid rgba(255,255,255,0.4)",
                                    borderRadius: 6,
                                    cursor: "pointer",
                                  }}
                                >Copy → new day…</button>
                              )}
                            </span>
                          </div>
                        </td>
                      </tr>
                    </tbody>
                    {!isCollapsed && dayPeople.map((d, i) => {
                      const { main, linked } = d;
                      const two = lineTwoEntry(d);
                      const name = personName(main);
                      const status = dayStatus(d);
                      const hours = dayHours(d);
                      const times = dayTimes(d);
                      const [, out1Next, in2Next, out2Next] = nextDayFlags(times.timeIn1, times.timeOut1, times.timeIn2, times.timeOut2);
                      // An approved row can't change (the database refuses), so
                      // who, when and what are fixed once either half is approved.
                      const locked = dayLocked(d);
                      const lockTitle = locked ? "Approved — unlock to change" : undefined;
                      const billed = entriesOf(d).some((r) => r.invoiceLineId);
                      const band = `line-band-${i % 4}`;
                      const rowClass = `${band}${locked ? " line-locked" : ""}`;

                      // Position / specialty / shift cells. Line 2 shows line 1's
                      // until one is changed, and can't be blank — picking line
                      // 1's again puts it back.
                      const roleCells = (line: 1 | 2) => {
                        const r = line === 1 ? main : two;
                        const off = locked || (line === 2 && (!!main.userId || missingRole(main).length > 0));
                        const follows = (same: boolean) => line === 2 && same;
                        const tip = lockTitle ?? (line === 2 ? (off ? undefined : "Same as line 1 unless you change it") : undefined);
                        const needsSpec = requiresSpecialty(r.positionId);
                        return (
                          <>
                            <td className="c-line">{line}</td>
                            <td className="c-pos-td">
                              <LazyPick ariaLabel={`Position, line ${line}, ${name}`}
                                value={r.positionId || ""}
                                text={positionNameById.get(r.positionId || "") || (r.position && !r.positionId ? `${r.position} (legacy)` : "")}
                                options={allPositions}
                                blank={line === 1 ? "— pick —" : undefined}
                                disabled={off} title={tip}
                                missing={line === 1 && !r.positionId && !locked}
                                follows={follows((two.positionId || null) === (main.positionId || null))}
                                onChange={(v) => {
                                  const positionId = v || null;
                                  // Keep the specialty only if it belongs to the new
                                  // position. Line 2 back on line 1's position takes
                                  // line 1's specialty too.
                                  const keep = r.specialtyId && allSpecialties.some((sp) => sp.id === r.specialtyId && sp.positionId === positionId);
                                  setRole(d, line, {
                                    positionId,
                                    position: (positionId && positionNameById.get(positionId)) || r.position,
                                    specialtyId: line === 2 && positionId === main.positionId ? main.specialtyId : keep ? r.specialtyId : null,
                                  });
                                }} />
                            </td>
                            <td className="c-spec-td">
                              <LazyPick ariaLabel={`Specialty, line ${line}, ${name}`}
                                value={r.specialtyId || ""}
                                text={specialtyNameById.get(r.specialtyId || "") || ""}
                                options={specialtiesFor(r.positionId)}
                                blank={!r.positionId ? "—" : needsSpec ? "— required —" : "— n/a —"}
                                disabled={off || !needsSpec}
                                title={tip ?? (!r.positionId ? "Pick a position first" : undefined)}
                                missing={needsSpec && !r.specialtyId && !locked}
                                follows={follows((two.positionId || null) === (main.positionId || null) && (two.specialtyId || null) === (main.specialtyId || null))}
                                onChange={(v) => setRole(d, line, { specialtyId: v || null })} />
                            </td>
                            {jobHasShifts && (
                              <td>
                                <LazyPick ariaLabel={`Shift, line ${line}, ${name}`}
                                  value={r.shiftId || ""}
                                  text={shiftLabelById.get(r.shiftId || "") || ""}
                                  options={Array.from(shiftLabelById, ([id, label]) => ({ id, name: label }))}
                                  blank={line === 1 ? (shiftRequired ? "— required —" : "—") : undefined}
                                  disabled={off} title={tip}
                                  missing={shiftRequired && !r.shiftId && !locked}
                                  follows={follows((two.shiftId || null) === (main.shiftId || null))}
                                  onChange={(v) => setRole(d, line, { shiftId: v || null })} />
                              </td>
                            )}
                          </>
                        );
                      };

                      // Sign IN (print) / In / Out / Meal for a line.
                      const timeCells = (line: 1 | 2) => {
                        const r = line === 1 ? main : two;
                        const approved = r.status === "approved";
                        // #106: no time without a role.
                        const gaps = approved ? [] : missingRole(r);
                        const inKey = line === 1 ? "timeIn1" as const : "timeIn2" as const;
                        const outKey = line === 1 ? "timeOut1" as const : "timeOut2" as const;
                        const meal = (line === 1 ? main.mealBreak1Minutes ?? main.lunchMinutes : two.mealBreak2Minutes) ?? 0;
                        const cell = (k: typeof inKey | typeof outKey, label: string, nextDay: boolean) => (
                          <td className={gaps.length ? "time-blocked" : undefined} title={gaps.length ? `Set ${gaps.join(", ")} first` : undefined}>
                            <span className="time-cell">
                              <LazyTimeSelect ariaLabel={`${label}, line ${line}, ${name}`} value={times[k]} options={TIMES}
                                disabled={approved || gaps.length > 0} onChange={(v) => setTimes(d, { [k]: v })} />
                              <span className="print-time">{formatClock(times[k])}</span>
                              {nextDay && times[k] && <sup title="The next day">+1</sup>}
                            </span>
                          </td>
                        );
                        return (
                          <>
                            <td className="sig-box"></td>
                            {cell(inKey, "Time in", line === 2 && in2Next)}
                            {cell(outKey, "Time out", line === 1 ? out1Next : out2Next)}
                            <td>
                              <select className="input-tight meal-select" aria-label={`Meal minutes, line ${line}, ${name}`} disabled={approved} value={meal}
                                onChange={(e) => setTimes(d, line === 1
                                  ? { mealBreak1Minutes: Number(e.target.value) }
                                  : { mealBreak2Minutes: Number(e.target.value) })}>
                                {mealBreakOptions(meal).map((t) => <option key={t} value={t}>{t}</option>)}
                              </select>
                              <span className="print-time">{meal}</span>
                            </td>
                          </>
                        );
                      };

                      // Bill rates are the job's rate card, read-only; a row whose
                      // specialty isn't on the card shows what was stored on it.
                      // One set unless line 2 has its own position.
                      const rateCells = (r: TimeEntry, span: 1 | 2) => {
                        const rc = r.specialtyId ? rateCardBySpecialty.get(r.specialtyId) : undefined;
                        const title = rc
                          ? "Live rate from this job's rate card (read-only — change on the rate card)"
                          : "Fallback rate stored on the row — no rate-card match for this specialty";
                        const style = { fontSize: 11, color: rc ? "#1a1a1a" : "#888", fontStyle: rc ? "normal" : "italic" } as const;
                        const otTitle = r.isHoliday ? "Inert on holiday rows — bill uses base × multiplier" : title;
                        // #57: no rate is shown as TBD, never as an invented number.
                        return (
                          <>
                            <td rowSpan={span} className="hide-print" style={style} title={title}>{(rc?.hourly ?? r.billStdRate) || "TBD"}</td>
                            <td rowSpan={span} className="hide-print" style={style} title={otTitle}>{(rc?.otRate ?? r.billOtRate) || "TBD"}</td>
                            <td rowSpan={span} className="hide-print" style={style} title={otTitle}>{(rc?.dtRate ?? r.billDtRate) || "TBD"}</td>
                          </>
                        );
                      };
                      const rateTbd = entriesOf(d).some((r) => r.totalHours > 0
                        && !((r.specialtyId ? rateCardBySpecialty.get(r.specialtyId)?.hourly : undefined) ?? r.billStdRate));

                      return (
                    <tbody
                      key={main.id}
                      className={`line-employee${highlightId === main.id ? " line-highlight" : ""}`}
                      data-day={main.workDate || "no-date"}
                      data-person={main.id}
                    >
                    <tr className={`line-row ${rowClass}${!main.employeeKey ? " line-unlinked" : ""}`}>
                      <td rowSpan={2} className="name-cell">
                        <div className="name-row">
                          <span className="hide-print name-tools">
                            {canSelectRows && (
                              <input type="checkbox" aria-label={`Select ${name}`} checked={selectedIds.has(main.id)}
                                onChange={() => toggleRowSelected(main.id)} disabled={!!busyBatch} />
                            )}
                            <button type="button" className="drag-handle" disabled={!canReorder}
                              aria-label={`Move ${name}. Use the up and down arrow keys.`}
                              title={canReorder ? "Drag to reorder" : "Choose My order and clear the filter to reorder"}
                              onPointerDown={(e) => startRowDrag(e, reorder)}
                              onKeyDown={(e) => {
                                const step = e.key === "ArrowUp" ? "up" : e.key === "ArrowDown" ? "down" : e.key === "Home" ? "top" : null;
                                if (step) { e.preventDefault(); nudge(d, dayPeople, step); }
                              }}>⠿</button>
                          </span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            {locked ? (
                              <strong className="hide-print" style={{ fontSize: 13 }}>{name}</strong>
                            ) : (
                              <div className="hide-print">
                                <LazyEmployeePicker
                                  employeeKey={main.employeeKey}
                                  displayName={[main.firstName, main.lastName].filter(Boolean).join(" ") || undefined}
                                  fallbackName={!main.employeeKey ? ([main.firstName, main.lastName].filter(Boolean).join(" ") || undefined) : undefined}
                                  onSelect={(emp) => changePerson(d, emp)}
                                  onCreateInline={createEmployee}
                                />
                                {!main.employeeKey ? <div className="unlinked-hint">⚠ Link an employee to enable this row</div> : null}
                              </div>
                            )}
                            {(() => {
                              const mark = replies.mark(main.workDate, main.employeeKey);
                              if (!mark) return null;
                              return mark === "no"
                                ? <span className="hide-print" style={{ fontSize: 11, fontWeight: 700, color: "#b91c1c" }} title="Answered NO to the evening-before text">✗ not coming</span>
                                : <span className="hide-print" style={{ fontSize: 11, fontWeight: 600, color: "#b45309" }} title="No answer to the evening-before text yet">no reply</span>;
                            })()}
                            <span className="print-time print-name">{name}</span>
                            <span className="print-time print-date">{main.workDate || ""}</span>
                            <div className="hide-print name-actions">
                              <button type="button" className="icon-btn" disabled={!canReorder || i === 0}
                                onClick={() => nudge(d, dayPeople, "top")} title="Move to the top of the day" aria-label={`Move ${name} to the top`}>⤒</button>
                              <button type="button" className="icon-btn" disabled={locked || !!main.userId}
                                onClick={() => setMoveModal({ mainId: main.id, date: main.workDate || "" })}
                                title={lockTitle ?? "Move to another day"} aria-label={`Move ${name} to another day`}>📅</button>
                              <span className="record-id" title="Timesheet entry id">{main.id}</span>
                              <PayrollReadinessFlag employeeKey={main.employeeKey} />
                            </div>
                          </div>
                        </div>
                      </td>
                      {roleCells(1)}
                      {timeCells(1)}
                      <td rowSpan={2} className="hide-print">{hours.stdHours.toFixed(2)}</td>
                      <td rowSpan={2} className="hide-print">{hours.otHours.toFixed(2)}</td>
                      <td rowSpan={2} className="hide-print">{hours.dtHours.toFixed(2)}</td>
                      <td rowSpan={2} className="hide-print"><strong>{hours.totalHours.toFixed(2)}</strong></td>
                      {showBill && <>
                        {rateCells(main, linked ? 1 : 2)}
                        <td rowSpan={2} className="hide-print">{rateTbd
                          ? <span style={{ color: "#9a3412" }} title="No rate for this specialty on the job's rate card">Rate TBD</span>
                          : `$${hours.billTotal.toFixed(2)}`}</td>
                      </>}
                      <td rowSpan={2} className="hide-print">
                        <div className="status-cell">
                          {main.employeeKey && status === "approved" && (
                            <span className="badge pill-green" title={billed ? "Approved AND billed onto an invoice line — unlink invoice first to change anything" : "Approved — unlock to edit"}>
                              {billed ? "🔒 Billed" : "🔒 Approved"}
                            </span>
                          )}
                          {main.employeeKey && status === "rejected" && (
                            <span className="badge" style={{ background: "#fde8e8", color: "#c0392b" }}>Rejected</span>
                          )}
                          {main.employeeKey && status === "submitted" && (
                            <span className="badge" style={{ background: "#e8f0fe", color: "#1a56c4" }}>Pending</span>
                          )}
                          {/* #87: same colours as Timesheet Review's Planned badge. */}
                          {main.employeeKey && status === "planned" && (
                            <span className="badge" style={{ background: "#f1eefb", color: "#4a3a8a" }} title="Scheduled, no time recorded yet">Planned</span>
                          )}
                          {/* #92: never paid or billed. A late punch or typed time
                              lifts it back to Pending. */}
                          {main.employeeKey && status === "no_show" && (
                            <span className="badge" style={{ background: "#fdecea", color: "#7a1f1f" }} title="Marked as a no-show — not paid or billed">No Show</span>
                          )}
                          {status === "submitted" && main.staffFinalized && (
                            <span className="badge" style={{ background: "#e8f7e8", color: "#1a5a1a" }}
                                  title={main.staffFinalizedAt ? `Staff marked final ${new Date(main.staffFinalizedAt).toLocaleString()}` : "Staff marked their time final"}>
                              ✓ Staff done
                            </span>
                          )}
                          {/* Holiday is a property of the day (job_request_days),
                              never of one person — hence read-only. */}
                          {main.workDate && holidayDateSet.has(main.workDate) && (
                            <span className="badge" style={{ background: "#fff7e0", color: "#7a5a1a" }}
                                  title="This day is flagged as a holiday — pay multiplier applied. Change the day flag on the job's daily requirements.">
                              🎄 Holiday {Number(effectiveHolidayMultiplier)}×
                            </span>
                          )}
                          {/* Payroll 5-hour-minimum exemption (20260804a). Editable
                              while approved — it's usually set after the fact —
                              and fixed once the entry is in a payroll run. */}
                          {/* Lines in different pay groups each get their own
                              minimum, so each gets its own box (12/06, Connor:
                              minimum met on line 1, actual hours on line 2). */}
                          {(() => {
                            const groups = linesPaySeparately(d) ? [[d.main], [d.linked!]] : [entriesOf(d)];
                            const box = (rows: TimeEntry[], label: string, text: string) => (
                              <label key={rows[0].id} className="exempt"
                                style={rows.every((r) => r.payrollRunId) ? { color: "#999", cursor: "not-allowed" } : undefined}
                                title={rows.every((r) => r.payrollRunId)
                                  ? `Locked by payroll run ${rows[0].payrollRunId} — its hours are already calculated. Void the run to change this.`
                                  : "Pays exact hours worked — no 5-hour minimum (late arrival, or the minimum was already met on the other line)."}>
                                <input
                                  type="checkbox"
                                  checked={rows.every((r) => r.payrollDailyRulesExempt)}
                                  disabled={rows.every((r) => r.payrollRunId) || rows.some((r) => exemptSavingIds.has(r.id))}
                                  onChange={(e) => setDayPayrollExempt(rows, e.target.checked)}
                                  aria-label={label}
                                />
                                {text}
                              </label>
                            );
                            return groups.length === 1
                              ? box(groups[0], "No 5hr min", "No 5hr min")
                              : <span className="exempt">No 5hr min {groups.map((rows, n) => box(rows, `No 5hr min, line ${n + 1}`, String(n + 1)))}</span>;
                          })()}
                          {!hideBillAlways && main.employeeKey && (status === "planned" || status === "no_show") && (
                            <button type="button" className="secondary" disabled={!!busyBatch} onClick={() => void toggleNoShow(d)}>
                              {status === "no_show" ? "Undo No Show" : "No Show"}
                            </button>
                          )}
                          <button type="button" className="secondary" onClick={() => removePerson(d)} disabled={locked}
                            title={locked ? "Unlock this entry first to delete it" : "Remove this person from the day"}>
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                    <tr className={`line-row line-row-end ${rowClass}`}>
                      {roleCells(2)}
                      {timeCells(2)}
                      {showBill && linked && rateCells(linked, 1)}
                    </tr>
                    </tbody>
                      );
                    })}
                  </Fragment>
                  );
                })}
                <tfoot className="hide-print">
                  <tr>
                    <th colSpan={leftCols}>{filterOn ? `Totals — ${visiblePeople.length} of ${allPeople.length} entries` : "Totals"}</th>
                    <th>{totals.stdHours.toFixed(2)}</th>
                    <th>{totals.otHours.toFixed(2)}</th>
                    <th>{totals.dtHours.toFixed(2)}</th>
                    <th>{totals.totalHours.toFixed(2)}</th>
                    {showBill ? <><th></th><th></th><th></th><th>${totals.billTotal.toFixed(2)}</th></> : null}
                    <th></th>
                  </tr>
                </tfoot>
              </table>
                );
              })()}
            </div>

            <div className="hide-print" style={{ marginTop: 16 }}>
              <h3 className="section-title">Labor Summary for Quotes</h3>
              <p className="muted" style={{ fontSize: 12, marginTop: -6, marginBottom: 8 }}>
                All entries on this job, regardless of approval status — useful for validating actuals vs. the quote.
              </p>
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead><tr><th>Position</th><th>Specialty</th><th title="One per person per day">Person-days</th><th>STD Hours</th><th>OT Hours</th><th>DT Hours</th><th>Total Hours</th>{!hideBillAlways && <th>Total Bill</th>}</tr></thead>
                  <tbody>
                    {summary.length === 0 ? (
                      <tr><td colSpan={hideBillAlways ? 7 : 8} className="muted" style={{ textAlign: "center" }}>No entries.</td></tr>
                    ) : summary.map((r) => (
                      <tr key={`${r.positionId ?? r.position}|${r.specialtyId ?? ""}`}>
                        <td>{r.position}</td>
                        <td>{(r.specialtyId && specialtyNameById.get(r.specialtyId)) || "—"}</td>
                        <td>{r.workers}</td>
                        <td>{r.stdHours.toFixed(2)}</td>
                        <td>{r.otHours.toFixed(2)}</td>
                        <td>{r.dtHours.toFixed(2)}</td>
                        <td>{r.totalHours.toFixed(2)}</td>
                        {!hideBillAlways && <td>${r.billTotal.toFixed(2)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="hide-print" style={{ marginTop: 16 }}>
              <h3 className="section-title">Labor Summary for Invoices</h3>
              <p className="muted" style={{ fontSize: 12, marginTop: -6, marginBottom: 8 }}>
                Approved entries only — this is what "Pull labor actuals from timesheets" uses on the invoice.
              </p>
              <div style={{ overflowX: "auto" }}>
                <table>
                  <thead><tr><th>Position</th><th>Specialty</th><th title="One per person per day">Person-days</th><th>STD Hours</th><th>OT Hours</th><th>DT Hours</th><th>Total Hours</th>{!hideBillAlways && <th>Total Bill</th>}</tr></thead>
                  <tbody>
                    {approvedSummary.length === 0 ? (
                      <tr><td colSpan={hideBillAlways ? 7 : 8} className="muted" style={{ textAlign: "center" }}>No approved entries yet.</td></tr>
                    ) : approvedSummary.map((r) => (
                      <tr key={`${r.positionId ?? r.position}|${r.specialtyId ?? ""}`}>
                        <td>{r.position}</td>
                        <td>{(r.specialtyId && specialtyNameById.get(r.specialtyId)) || "—"}</td>
                        <td>{r.workers}</td>
                        <td>{r.stdHours.toFixed(2)}</td>
                        <td>{r.otHours.toFixed(2)}</td>
                        <td>{r.dtHours.toFixed(2)}</td>
                        <td>{r.totalHours.toFixed(2)}</td>
                        {!hideBillAlways && <td>${r.billTotal.toFixed(2)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      {!hideBillAlways && pendingEntries.length > 0 && (
        <div className="card hide-print">
          <h3 className="section-title">⏳ Staff Submissions Pending Review ({pendingEntries.length})</h3>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Name</th><th>Position</th><th>Start Date</th><th>Time In</th><th>Time Out</th>
                  <th>Meal Break</th><th>STD</th><th>OT</th><th>DT</th><th>Total Hrs</th><th>Action</th>
                </tr>
              </thead>
              <tbody>
                {pendingEntries.map((entry) => (
                  <tr key={entry.id}>
                    <td>{entry.firstName} {entry.lastName}</td>
                    <td>{entry.position}</td>
                    <td>{(entry as any).workDate || "—"}</td>
                    <td>{formatClock(entry.timeIn1) || "—"}{entry.timeIn2 ? <div style={{ fontSize: 11, opacity: 0.7 }}>{formatClock(entry.timeIn2)}</div> : null}</td>
                    <td>{formatClock(entry.timeOut1) || "—"}{entry.timeOut2 ? <div style={{ fontSize: 11, opacity: 0.7 }}>{formatClock(entry.timeOut2)}</div> : null}</td>
                    <td>{((entry.mealBreak1Minutes ?? entry.lunchMinutes ?? 0) + (entry.mealBreak2Minutes ?? 0))}m</td>
                    <td>{entry.stdHours.toFixed(2)}</td>
                    <td>{entry.otHours.toFixed(2)}</td>
                    <td>{entry.dtHours.toFixed(2)}</td>
                    <td><strong>{entry.totalHours.toFixed(2)}</strong></td>
                    <td>
                      <div className="action-row">
                        <button onClick={() => handleApprove(entry)}>✓ Approve</button>
                        <button className="secondary" onClick={() => handleReject(entry.id)}>✗ Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* "+ Add Crew Member" modal — picker first, row second. */}
      {copyModal && timesheet && (
        <div
          onClick={() => !copyingPlanned && setCopyModal(null)}
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)",
            zIndex: 3000, display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(460px, 95vw)", background: "#fff", borderRadius: 12,
              boxShadow: "0 20px 60px rgba(0,0,0,0.3)", padding: 18,
            }}
          >
            <h3 style={{ margin: "0 0 12px", fontSize: 16 }}>Copy planned to {people(eligible.copy)}</h3>
            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 12, color: "#666", display: "block", marginBottom: 4 }}>Reason (required — added to the job notes)</label>
              <textarea
                value={copyModal.reason}
                onChange={(e) => setCopyModal({ ...copyModal, reason: e.target.value })}
                placeholder="e.g. Kiosk down, times confirmed with crew chief"
                rows={3}
                style={{ width: "100%" }}
                autoFocus
              />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button type="button" className="secondary" onClick={() => setCopyModal(null)} disabled={copyingPlanned}>Cancel</button>
              <button
                type="button"
                disabled={copyingPlanned || !copyModal.reason.trim()}
                onClick={() => void copyPlannedToActual(copyModal.reason)}
              >
                {copyingPlanned ? "Copying…" : "Copy"}
              </button>
            </div>
          </div>
        </div>
      )}
      {moveModal && (() => {
        const d = allPeople.find((x) => x.main.id === moveModal.mainId);
        return d && (
          <div className="modal-backdrop" onClick={() => setMoveModal(null)}>
            <form className="modal-panel" style={{ width: "min(340px,95vw)" }} onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => { e.preventDefault(); moveToDay(); }}>
              <h3 style={{ margin: "0 0 12px", fontSize: 16 }}>Move {personName(d.main)}</h3>
              <label style={{ fontSize: 12, color: "#666" }}>New date
                <input type="date" required autoFocus value={moveModal.date}
                  onChange={(e) => setMoveModal({ ...moveModal, date: e.target.value })} style={{ width: "100%" }} />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 14 }}>
                <button type="button" className="secondary" onClick={() => setMoveModal(null)}>Cancel</button>
                <button type="submit" disabled={!moveModal.date || moveModal.date === d.main.workDate}>Move</button>
              </div>
            </form>
          </div>
        );
      })()}
      {addCrewModalOpen && (
        <div
          onClick={() => setAddCrewModalOpen(false)}
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)",
            zIndex: 3000, display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "min(480px, 95vw)", background: "#fff", borderRadius: 12,
              boxShadow: "0 20px 60px rgba(0,0,0,0.3)", padding: 18,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>+ Add Crew Member</h3>
              <button type="button" onClick={() => setAddCrewModalOpen(false)} style={{ background: "transparent", border: "none", fontSize: 18, cursor: "pointer" }} title="Cancel (esc)">✕</button>
            </div>
            <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
              Pick the work date, then the person who worked. A new timesheet row will be
              added for them on that day. Searching by name not finding the person? Type
              their full name then use &ldquo;+ Create employee&rdquo; to add them inline.
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ fontSize: 12, color: "#666", display: "block", marginBottom: 4 }}>Work date</label>
              <input type="date" value={addCrewDate} onChange={(e) => setAddCrewDate(e.target.value)} style={{ width: "100%" }} />
            </div>
            <EmployeePicker
              employeeKey={null}
              defaultOpen
              onSelect={(emp) => {
                addRowForEmployee(emp);
                setAddCrewModalOpen(false);
              }}
              onCreateInline={createEmployee}
            />
          </div>
        </div>
      )}
    </div>
  );
}
