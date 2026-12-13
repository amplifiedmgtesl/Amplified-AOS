"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import {
  loadJobRequestDays,
  loadCrewNeedsForRequest,
  upsertJobRequestDay,
  deleteJobRequestDay,
  upsertJobRequestCrewNeed,
  deleteJobRequestCrewNeed,
} from "@/lib/storage/job-request-days";
import { loadShifts } from "@/lib/storage/job-request-shifts";
import { timeOptions } from "@/lib/store/timekeeping";
import { formatClock, formatClockRange } from "@/lib/time-utils";
import { pickRateCardForJob } from "@/lib/store/quotes";
import type {
  JobRequestDay,
  JobRequestCrewNeed,
  JobRequestShift,
  Position,
  Specialty,
} from "@/lib/store/types";

const TIMES = timeOptions();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function nextDayISO(iso: string): string {
  if (!iso) return todayISO();
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

function newDayId(jobRequestId: string, eventDate: string): string {
  return `${jobRequestId}_d${eventDate.replace(/-/g, "")}`;
}

function newCrewNeedId(): string {
  return `jrcn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function JobRequestDaysSection({
  jobRequestId,
  disabled = false,
  onChange,
  hideHeader = false,
  jobStartDate,
}: {
  jobRequestId: string;
  disabled?: boolean;
  onChange?: () => void;
  hideHeader?: boolean;
  /**
   * The parent job's start date (request_date), used as the default
   * for the FIRST day added. Subsequent days default to "day-after-last".
   * Picker stays unrestricted so users can add setup/prep days before
   * the event date or buffer days after.
   */
  jobStartDate?: string;
}) {
  const [days, setDays] = useState<JobRequestDay[]>([]);
  const [crewByDayId, setCrewByDayId] = useState<Record<string, JobRequestCrewNeed[]>>({});
  const [shifts, setShifts] = useState<JobRequestShift[]>([]);
  const [positions, setPositions] = useState<Position[]>([]);
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  /** Set of specialty_id values covered by the applicable rate card.
   *  rate_card_profile_rows is keyed on specialty_id alone (no position_id),
   *  and each specialty belongs to exactly one position, so specialty_id is
   *  the natural matching key. Crew needs whose specialty isn't in here
   *  surface a "no rate card row" warning. */
  const [rateCardSpecialtyIds, setRateCardSpecialtyIds] = useState<Set<string>>(new Set());
  const [rateCardName, setRateCardName] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  // #7 (dev test 12/13): a new day is created only once its date, start and
  // end are all picked, in one save, so a day can't be left without times and
  // a double click can't create two days.
  const [newDayDraft, setNewDayDraft] = useState<{ date: string; start: string; end: string } | null>(null);
  const [addingDay, setAddingDay] = useState(false);

  // Load positions + specialties once.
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

  // Load the applicable rate card for this job and build a set of available
  // (position_id, specialty_id) pairs so the requirements UI can warn about
  // needs that won't have rates when a quote is generated. Honors the job's
  // pinned rate_card_profile_id override; falls back to auto-resolution.
  useEffect(() => {
    if (!jobRequestId) { setRateCardSpecialtyIds(new Set()); setRateCardName(""); return; }
    let cancelled = false;
    (async () => {
      try {
        const jobRes = await supabase
          .from("job_requests")
          .select("client_id, request_date, rate_card_profile_id")
          .eq("id", jobRequestId)
          .maybeSingle();
        if (cancelled || !jobRes.data) return;
        let cardId: string | null = null;
        let cardRows: any[] = [];
        if (jobRes.data.rate_card_profile_id) {
          // Pinned override
          const [profileRes, rowsRes] = await Promise.all([
            supabase.from("rate_card_profiles").select("*").eq("id", jobRes.data.rate_card_profile_id).maybeSingle(),
            supabase.from("rate_card_profile_rows").select("*").eq("profile_id", jobRes.data.rate_card_profile_id).order("sort_order"),
          ]);
          if (cancelled) return;
          if (profileRes.data) {
            cardId = profileRes.data.id;
            cardRows = rowsRes.data ?? [];
          }
        }
        if (!cardId) {
          const card = await pickRateCardForJob(
            jobRes.data.client_id,
            jobRes.data.request_date || jobStartDate || todayISO(),
          );
          if (cancelled || !card) return;
          cardId = card.id;
          cardRows = card.rows;
        }
        const profileRes = await supabase
          .from("rate_card_profiles")
          .select("name, client_name")
          .eq("id", cardId)
          .maybeSingle();
        if (cancelled) return;
        const specialtyIds = new Set<string>();
        for (const r of cardRows) {
          if (r.specialty_id) specialtyIds.add(r.specialty_id);
        }
        setRateCardSpecialtyIds(specialtyIds);
        setRateCardName(profileRes.data
          ? (profileRes.data.client_name
              ? `${profileRes.data.client_name} — ${profileRes.data.name}`
              : profileRes.data.name)
          : cardId);
      } catch (err) {
        console.error("[job-request-days-section] rate card lookup failed:", err);
      }
    })();
    return () => { cancelled = true; };
  }, [jobRequestId, jobStartDate]);

  async function reload() {
    if (!jobRequestId) { setDays([]); setCrewByDayId({}); setShifts([]); setLoading(false); return; }
    setLoading(true);
    try {
      const [ds, allCrew, shiftList] = await Promise.all([
        loadJobRequestDays(jobRequestId),
        loadCrewNeedsForRequest(jobRequestId),
        loadShifts(jobRequestId),
      ]);
      setDays(ds);
      setShifts(shiftList);
      const grouped: Record<string, JobRequestCrewNeed[]> = {};
      for (const d of ds) grouped[d.id] = [];
      for (const c of allCrew) {
        if (!grouped[c.jobRequestDayId]) grouped[c.jobRequestDayId] = [];
        grouped[c.jobRequestDayId].push(c);
      }
      setCrewByDayId(grouped);
      // Default-expand if 1 day; collapse all otherwise.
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

  function flash(text: string, ok = true) {
    setMsg({ text, ok });
    setTimeout(() => setMsg(null), 2500);
  }

  // ─── Day actions ───────────────────────────────────────────────────────────
  function openAddDay() {
    const lastDate = days.length > 0 ? days[days.length - 1].eventDate : (jobStartDate || todayISO());
    const proposed = days.length === 0 ? (jobStartDate || todayISO()) : nextDayISO(lastDate);
    setNewDayDraft({ date: proposed, start: "", end: "" });
  }

  async function addDay() {
    if (!newDayDraft || addingDay) return;
    const { date: proposed, start, end } = newDayDraft;
    if (!proposed || !start || !end) return;
    if (days.some((d) => d.eventDate === proposed)) {
      flash(`A day with date ${proposed} already exists.`, false);
      return;
    }
    const last = days.length > 0 ? days[days.length - 1] : null;
    const newDay: JobRequestDay = {
      id: newDayId(jobRequestId, proposed),
      jobRequestId,
      eventDate: proposed,
      startTime: start,
      endTime: end,
      sortOrder: days.length,
      expectedHours: 10,
      isHoliday: false,
      rateMode: last?.rateMode === "day" ? "day" : "hourly",
      dayRateHours: last?.rateMode === "day" ? last.dayRateHours : undefined,
    };
    setAddingDay(true);
    try {
      const persisted = await upsertJobRequestDay(newDay);
      setDays((cur) => [...cur, persisted].sort((a, b) => (a.eventDate || "").localeCompare(b.eventDate || "")));
      setCrewByDayId((cur) => ({ ...cur, [persisted.id]: [] }));
      setExpandedIds((cur) => { const n = new Set(cur); n.add(persisted.id); return n; });
      setNewDayDraft(null);
      onChange?.();
    } catch (err: any) {
      flash(`Add day failed: ${err?.message ?? err}`, false);
    } finally {
      setAddingDay(false);
    }
  }

  function toggleExpanded(id: string) {
    setExpandedIds((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }
  function expandAll() { setExpandedIds(new Set(days.map((d) => d.id))); }
  function collapseAll() { setExpandedIds(new Set()); }

  function dayLabel(d: JobRequestDay): string {
    const date = d.eventDate;
    const weekday = date ? new Date(date + "T00:00:00").toLocaleDateString(undefined, { weekday: "short" }) : "";
    return weekday ? `${weekday} ${date}` : date;
  }
  function daySummary(d: JobRequestDay, crewCount: number): string {
    const bits: string[] = [];
    if (d.isHoliday) bits.push("🎄 Holiday (2×)");
    if (d.callTime) bits.push(`call ${formatClock(d.callTime)}`);
    // Both blocks — a summary showing pair 1 alone misrepresents a two-block day.
    const pair1 = formatClockRange(d.startTime, d.endTime);
    const pair2 = formatClockRange(d.startTime2, d.endTime2);
    if (pair1) bits.push(pair1);
    if (pair2) bits.push(pair2);
    if (d.expectedHours) bits.push(`${d.expectedHours}h`);
    if (d.rateMode === "day") bits.push(`Day rate ${d.dayRateHours ?? "?"}h`);
    bits.push(`${crewCount} crew`);
    if (d.notes) bits.push(d.notes);
    return bits.join(" · ");
  }

  /** #68: timesheet rows link to a day by job + DATE, not by day id, so a
   *  deleted or re-dated day would orphan them (payroll's day-rate lookup then
   *  finds no day). Count them before allowing either. */
  async function timesheetRowsOn(date: string): Promise<number> {
    const { count, error } = await supabase
      .from("timesheet_entries")
      .select("id", { count: "exact", head: true })
      .eq("job_id", jobRequestId)
      .eq("work_date", date);
    if (error) throw error;
    return count ?? 0;
  }

  async function patchDay(d: JobRequestDay, patch: Partial<JobRequestDay>) {
    if (patch.eventDate !== undefined && patch.eventDate !== d.eventDate && d.eventDate) {
      try {
        const n = await timesheetRowsOn(d.eventDate);
        if (n > 0) {
          alert(`${d.eventDate} has ${n} timesheet row${n === 1 ? "" : "s"} — remove or move ${n === 1 ? "it" : "them"} in Timekeeping before changing the date.`);
          // Re-render so the date input snaps back to the stored value.
          setDays((cur) => cur.map((x) => (x.id === d.id ? { ...d } : x)));
          return;
        }
      } catch (err: any) {
        flash(`Couldn't check timesheet rows: ${err?.message ?? err}`, false);
        return;
      }
    }
    const next = { ...d, ...patch };
    setDays((cur) => cur.map((x) => (x.id === d.id ? next : x)));
    try {
      await upsertJobRequestDay(next);
      onChange?.();
    } catch (err: any) {
      flash(`Save failed: ${err?.message ?? err}`, false);
      // revert
      setDays((cur) => cur.map((x) => (x.id === d.id ? d : x)));
    }
  }

  async function removeDay(d: JobRequestDay) {
    // #68: hard stop when time has been recorded against this date; otherwise
    // the confirm names everything that goes with the day (assignments
    // cascade too — the old message only mentioned crew needs).
    let assigned = 0;
    try {
      const n = d.eventDate ? await timesheetRowsOn(d.eventDate) : 0;
      if (n > 0) {
        alert(`Can't remove ${d.eventDate} — it has ${n} timesheet row${n === 1 ? "" : "s"}. Remove or move ${n === 1 ? "it" : "them"} in Timekeeping first.`);
        return;
      }
      const { count, error } = await supabase
        .from("job_request_assignments")
        .select("id", { count: "exact", head: true })
        .eq("job_request_day_id", d.id);
      if (error) throw error;
      assigned = count ?? 0;
    } catch (err: any) {
      flash(`Couldn't check this day before removing it: ${err?.message ?? err}`, false);
      return;
    }
    const needs = (crewByDayId[d.id] ?? []).reduce((s, c) => s + (Number(c.quantity) || 0), 0);
    if (!confirm(`Remove ${d.eventDate}? This also removes ${needs} crew need${needs === 1 ? "" : "s"} and ${assigned} assigned crew.`)) return;
    try {
      await deleteJobRequestDay(d.id);
      setDays((cur) => cur.filter((x) => x.id !== d.id));
      setCrewByDayId((cur) => {
        const next = { ...cur };
        delete next[d.id];
        return next;
      });
      onChange?.();
    } catch (err: any) {
      flash(`Delete failed: ${err?.message ?? err}`, false);
    }
  }

  async function duplicatePreviousDay(d: JobRequestDay, prev: JobRequestDay) {
    // Copy times + crew needs from prev to d.
    const patch: Partial<JobRequestDay> = {
      callTime: prev.callTime,
      startTime: prev.startTime,
      endTime: prev.endTime,
      startTime2: prev.startTime2,
      endTime2: prev.endTime2,
      expectedHours: prev.expectedHours,
      rateMode: prev.rateMode,
      dayRateHours: prev.dayRateHours,
    };
    await patchDay(d, patch);
    const prevCrew = crewByDayId[prev.id] ?? [];
    for (const c of prevCrew) {
      const copy: JobRequestCrewNeed = {
        ...c,
        id: newCrewNeedId(),
        jobRequestDayId: d.id,
      };
      await upsertJobRequestCrewNeed(copy);
    }
    await reload();
  }

  // ─── Crew need actions ─────────────────────────────────────────────────────
  async function addCrewNeed(dayId: string) {
    const existing = crewByDayId[dayId] ?? [];
    // Default hours from the day's expected_hours so the user always sees a
    // concrete number on screen. They can override per row.
    const day = days.find((d) => d.id === dayId);
    const defaultHours = day?.expectedHours ?? 10;
    const need: JobRequestCrewNeed = {
      id: newCrewNeedId(),
      jobRequestDayId: dayId,
      quantity: 1,
      hours: defaultHours,
      sortOrder: existing.length,
    };
    try {
      const persisted = await upsertJobRequestCrewNeed(need);
      setCrewByDayId((cur) => ({ ...cur, [dayId]: [...(cur[dayId] ?? []), persisted] }));
    } catch (err: any) {
      flash(`Add crew need failed: ${err?.message ?? err}`, false);
    }
  }

  async function patchCrewNeed(dayId: string, c: JobRequestCrewNeed, patch: Partial<JobRequestCrewNeed>) {
    const next = { ...c, ...patch };
    setCrewByDayId((cur) => ({
      ...cur,
      [dayId]: (cur[dayId] ?? []).map((x) => (x.id === c.id ? next : x)),
    }));
    try {
      await upsertJobRequestCrewNeed(next);
    } catch (err: any) {
      flash(`Save failed: ${err?.message ?? err}`, false);
    }
  }

  async function removeCrewNeed(dayId: string, c: JobRequestCrewNeed) {
    try {
      await deleteJobRequestCrewNeed(c.id);
      setCrewByDayId((cur) => ({
        ...cur,
        [dayId]: (cur[dayId] ?? []).filter((x) => x.id !== c.id),
      }));
    } catch (err: any) {
      flash(`Delete failed: ${err?.message ?? err}`, false);
    }
  }

  // ─── Render ────────────────────────────────────────────────────────────────
  if (!jobRequestId) {
    return (
      <SectionFrame hideHeader={hideHeader}>
        <div className="muted" style={{ fontSize: 13, padding: "8px 0" }}>
          Save the job request first to start adding days and crew requirements.
        </div>
      </SectionFrame>
    );
  }

  return (
    <SectionFrame hideHeader={hideHeader}>
      {msg && (
        <div style={{
          background: msg.ok ? "#eef9ee" : "#fff3f3",
          border: `1px solid ${msg.ok ? "#b6e0b6" : "#e0a0a0"}`,
          color: msg.ok ? "#2e6b2e" : "#a00",
          borderRadius: 6, padding: "6px 12px", fontSize: 12, marginBottom: 8,
        }}>{msg.text}</div>
      )}

      {loading ? (
        <div className="muted" style={{ fontSize: 13 }}>Loading…</div>
      ) : (
        <>
          {days.length === 0 && (
            <div className="muted" style={{ fontSize: 13, padding: "4px 0 12px" }}>
              No days yet. Add the first day of the event to begin.
            </div>
          )}

          {days.length > 1 && (
            <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, fontSize: 12 }}>
              <span className="muted">{days.length} days</span>
              <button type="button" className="secondary" onClick={expandAll} style={{ fontSize: 11, padding: "2px 8px" }}>Expand all</button>
              <button type="button" className="secondary" onClick={collapseAll} style={{ fontSize: 11, padding: "2px 8px" }}>Collapse all</button>
            </div>
          )}

          {days.map((d, idx) => {
            const prev = idx > 0 ? days[idx - 1] : null;
            const crew = crewByDayId[d.id] ?? [];
            const isExpanded = expandedIds.has(d.id);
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
                  <span style={{ fontSize: 12, flex: 1, opacity: 0.85 }}>
                    {/* Round-3 re-test: people, not position rows (a qty-3 row is 3 crew). */}
                    {daySummary(d, crew.reduce((n, c) => n + (Number(c.quantity) || 0), 0))}
                  </span>
                </button>
                {isExpanded && (
                <div style={{ padding: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: "130px 110px 110px 110px 90px 1fr", gap: 8, alignItems: "end" }}>
                  <div>
                    <small>Date</small>
                    <input
                      type="date"
                      disabled={disabled}
                      value={d.eventDate}
                      onChange={(e) => patchDay(d, { eventDate: e.target.value })}
                    />
                  </div>
                  <div>
                    <small>Call Time</small>
                    <select disabled={disabled} value={d.callTime ?? ""} onChange={(e) => patchDay(d, { callTime: e.target.value })}>
                      {TIMES.map((t) => <option key={t} value={t}>{t ? formatClock(t) : "—"}</option>)}
                    </select>
                  </div>
                  <div>
                    <small>Start Time</small>
                    <select disabled={disabled} value={d.startTime ?? ""} onChange={(e) => patchDay(d, { startTime: e.target.value })}>
                      {TIMES.map((t) => <option key={t} value={t}>{t ? formatClock(t) : "—"}</option>)}
                    </select>
                  </div>
                  <div>
                    <small>End Time</small>
                    <select disabled={disabled} value={d.endTime ?? ""} onChange={(e) => patchDay(d, { endTime: e.target.value })}>
                      {TIMES.map((t) => <option key={t} value={t}>{t ? formatClock(t) : "—"}</option>)}
                    </select>
                  </div>
                  <div>
                    <small>Exp Hrs</small>
                    <input
                      type="number"
                      disabled={disabled}
                      value={d.expectedHours ?? 0}
                      onChange={(e) => patchDay(d, { expectedHours: Number(e.target.value || 0) })}
                    />
                  </div>
                  <div className="action-row" style={{ alignItems: "end", justifyContent: "flex-end", gap: 6 }}>
                    {prev && (
                      <button
                        type="button"
                        className="secondary"
                        disabled={disabled}
                        title="Copy times + crew from previous day"
                        onClick={() => duplicatePreviousDay(d, prev)}
                        style={{ padding: "4px 8px", fontSize: 11 }}
                      >Dup ↑</button>
                    )}
                    <button
                      type="button"
                      className="secondary"
                      disabled={disabled}
                      onClick={() => removeDay(d)}
                      title="Delete this day and its crew needs + assigned crew"
                      style={{ color: "#a00", padding: "4px 8px", fontSize: 12, marginLeft: 12 }}
                    >🗑 Delete day</button>
                  </div>
                </div>

                {/* Optional second block — the day-level default for a
                    work → meal → work schedule (e.g. back at 14:00). Same grid
                    template as the row above so "2nd Start / 2nd End" line up
                    directly under "Start Time / End Time". Flows to the Assigned
                    Crew fallback, copy planned→actual, and the sign-in sheet. */}
                <div style={{ display: "grid", gridTemplateColumns: "130px 110px 110px 110px 90px 1fr", gap: 8, alignItems: "end", marginTop: 6 }}>
                  <div style={{ alignSelf: "center" }}>
                    <label
                      style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, cursor: disabled ? "not-allowed" : "pointer" }}
                      title="Flag this day as a holiday — all work hours bill at 2× the regular rate when this quote/invoice is generated."
                    >
                      <input
                        type="checkbox"
                        disabled={disabled}
                        checked={!!d.isHoliday}
                        onChange={(e) => patchDay(d, { isHoliday: e.target.checked })}
                      />
                      🎄 Holiday
                    </label>
                  </div>
                  <div style={{ textAlign: "right", alignSelf: "center" }}
                       title="Second block (e.g. after lunch). Leave blank for a single-block day.">
                    <small className="muted">2nd block</small>
                  </div>
                  <div>
                    <small>2nd Start</small>
                    <select disabled={disabled} value={d.startTime2 ?? ""} onChange={(e) => patchDay(d, { startTime2: e.target.value })}>
                      {TIMES.map((t) => <option key={t} value={t}>{t ? formatClock(t) : "—"}</option>)}
                    </select>
                  </div>
                  <div>
                    <small>2nd End</small>
                    <select disabled={disabled} value={d.endTime2 ?? ""} onChange={(e) => patchDay(d, { endTime2: e.target.value })}>
                      {TIMES.map((t) => <option key={t} value={t}>{t ? formatClock(t) : "—"}</option>)}
                    </select>
                  </div>
                  {/* #105: how this day is paid. Payroll reads it for every
                      role the quote doesn't price per specialty, so it must
                      always have an answer — the DB refuses a NULL. */}
                  <div style={{ gridColumn: "5 / 7", display: "flex", gap: 8, alignItems: "end" }}>
                    <div style={{ width: 110 }}
                         title="Day Rate pays each worker a flat block of hours for the day, however long they work. Hourly pays clock time.">
                      <small>Rate</small>
                      <select
                        disabled={disabled}
                        value={d.rateMode === "day" ? "day" : "hourly"}
                        onChange={(e) => {
                          if (e.target.value === "day") {
                            const exp = Number(d.expectedHours) || 0;
                            patchDay(d, { rateMode: "day", dayRateHours: d.dayRateHours ?? (exp > 0 && exp <= 24 ? exp : 10) });
                          } else {
                            patchDay(d, { rateMode: "hourly", dayRateHours: undefined });
                          }
                        }}
                      >
                        <option value="hourly">Hourly</option>
                        <option value="day">Day Rate</option>
                      </select>
                    </div>
                    {d.rateMode === "day" && (
                      <div style={{ width: 90 }}
                           title="Hours the day rate pays each worker. Separate from Exp Hrs — changing Exp Hrs never changes pay.">
                        <small>Day Rate Hrs</small>
                        <DayRateHoursInput
                          disabled={disabled}
                          value={d.dayRateHours}
                          onCommit={(h) => patchDay(d, { dayRateHours: h })}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Round-3 re-test #2: day notes get a full-width row — they
                    were squeezed into a ~70px column between Exp Hrs and Holiday. */}
                <div style={{ marginTop: 6 }}>
                  <small>Notes</small>
                  <input
                    disabled={disabled}
                    value={d.notes ?? ""}
                    onChange={(e) => patchDay(d, { notes: e.target.value })}
                    placeholder="e.g. Load-in day"
                    style={{ width: "100%" }}
                  />
                </div>

                <div style={{ marginTop: 10, paddingLeft: 8, borderLeft: "2px solid var(--border, #e5e7eb)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <strong style={{ fontSize: 12, opacity: 0.75 }}>Crew Needed ({crew.length})</strong>
                    <button
                      type="button"
                      className="secondary"
                      disabled={disabled}
                      onClick={() => addCrewNeed(d.id)}
                      style={{ fontSize: 11, padding: "2px 8px" }}
                    >+ Add Position</button>
                  </div>
                  {crew.length === 0 ? (
                    <div className="muted" style={{ fontSize: 12, padding: "4px 0" }}>
                      No crew positions specified for this day yet.
                    </div>
                  ) : (
                    <table style={{ width: "100%", fontSize: 12 }}>
                      <thead>
                        <tr>
                          <th style={{ textAlign: "left" }}>Position</th>
                          <th style={{ textAlign: "left" }}>Specialty</th>
                          {shifts.length >= 2 && <th style={{ textAlign: "left", width: 120 }}>Shift</th>}
                          <th style={{ textAlign: "left", width: 60 }}>Qty</th>
                          <th style={{ textAlign: "left", width: 70 }}>Hours</th>
                          <th style={{ textAlign: "right", width: 80 }}>Total Hrs</th>
                          <th style={{ textAlign: "left" }}>Notes</th>
                          <th style={{ width: 24, textAlign: "center" }} title="Rate card">⚠</th>
                          <th style={{ width: 30 }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {crew.map((c) => {
                          const spcOptions = c.positionId ? (specialtiesByPosition.get(c.positionId) ?? []) : [];
                          // Match on specialty_id alone — rate_card_profile_rows
                          // is keyed on specialty (which implies position 1:1).
                          const hasRate = !!c.specialtyId && rateCardSpecialtyIds.has(c.specialtyId);
                          // Only warn when specialty is fully picked. Position-only
                          // rows are incomplete data entry, not a rate card mismatch.
                          const showWarning = !!c.specialtyId && rateCardSpecialtyIds.size > 0 && !hasRate;
                          return (
                            <tr key={c.id} style={showWarning ? { background: "#fff8e1" } : undefined}>
                              <td>
                                <select
                                  disabled={disabled}
                                  value={c.positionId ?? ""}
                                  onChange={(e) => patchCrewNeed(d.id, c, {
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
                                  disabled={disabled || !c.positionId}
                                  value={c.specialtyId ?? ""}
                                  onChange={(e) => patchCrewNeed(d.id, c, { specialtyId: e.target.value || undefined })}
                                >
                                  <option value="">— Select —</option>
                                  {spcOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                                </select>
                              </td>
                              {shifts.length >= 2 && (
                                <td>
                                  <select
                                    disabled={disabled}
                                    value={c.shiftId ?? ""}
                                    onChange={(e) => patchCrewNeed(d.id, c, { shiftId: e.target.value || undefined })}
                                    title="Optional. Leave blank for general/unspecified."
                                  >
                                    <option value="">— Any —</option>
                                    {shifts.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                                  </select>
                                </td>
                              )}
                              <td>
                                <input
                                  type="number"
                                  min={0}
                                  disabled={disabled}
                                  value={c.quantity}
                                  onChange={(e) => patchCrewNeed(d.id, c, { quantity: Number(e.target.value || 0) })}
                                />
                              </td>
                              <td>
                                <input
                                  type="number"
                                  min={0}
                                  step={0.5}
                                  disabled={disabled}
                                  value={c.hours ?? d.expectedHours ?? 0}
                                  onChange={(e) => patchCrewNeed(d.id, c, { hours: Number(e.target.value || 0) })}
                                  title="Hours per crew member for this position on this day. Defaults from the day's expected hours."
                                />
                              </td>
                              <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                                {((c.quantity || 0) * (c.hours ?? d.expectedHours ?? 0)).toFixed(1)}
                              </td>
                              <td>
                                <input
                                  disabled={disabled}
                                  value={c.notes ?? ""}
                                  onChange={(e) => patchCrewNeed(d.id, c, { notes: e.target.value })}
                                  placeholder="optional"
                                />
                              </td>
                              <td style={{ textAlign: "center" }}>
                                {showWarning ? (
                                  <span
                                    title={`Not in rate card "${rateCardName}". A quote line for this position will have $0 rates until you add it to the rate card or change the rate card on the quote.`}
                                    style={{ color: "#a86200", fontSize: 14, cursor: "help" }}
                                  >⚠</span>
                                ) : null}
                              </td>
                              <td>
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={disabled}
                                  onClick={() => removeCrewNeed(d.id, c)}
                                  style={{ color: "#a00", padding: "2px 6px", fontSize: 12 }}
                                >✕</button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
                </div>
                )}
              </div>
            );
          })}

          {newDayDraft ? (
            <div className="action-row" style={{ alignItems: "flex-end", gap: 8 }}>
              <div>
                <small>Date</small>
                <input type="date" value={newDayDraft.date} disabled={addingDay}
                  onChange={(e) => setNewDayDraft({ ...newDayDraft, date: e.target.value })} />
              </div>
              <div>
                <small>Start Time</small>
                <select aria-label="New day start time" value={newDayDraft.start} disabled={addingDay}
                  onChange={(e) => setNewDayDraft({ ...newDayDraft, start: e.target.value })}>
                  {TIMES.map((t) => <option key={t} value={t}>{t ? formatClock(t) : "—"}</option>)}
                </select>
              </div>
              <div>
                <small>End Time</small>
                <select aria-label="New day end time" value={newDayDraft.end} disabled={addingDay}
                  onChange={(e) => setNewDayDraft({ ...newDayDraft, end: e.target.value })}>
                  {TIMES.map((t) => <option key={t} value={t}>{t ? formatClock(t) : "—"}</option>)}
                </select>
              </div>
              <button type="button" onClick={addDay}
                disabled={addingDay || !newDayDraft.date || !newDayDraft.start || !newDayDraft.end}
                title={!newDayDraft.start || !newDayDraft.end ? "Pick a start and end time first" : undefined}>
                {addingDay ? "Adding…" : "Add"}
              </button>
              <button type="button" className="secondary" disabled={addingDay} onClick={() => setNewDayDraft(null)}>Cancel</button>
            </div>
          ) : (
            <button type="button" disabled={disabled} onClick={openAddDay}>
              + Add Day
            </button>
          )}
        </>
      )}
    </SectionFrame>
  );
}

/** Day Rate Hrs box. Saves on blur / Enter, and only a value the DB accepts
 *  (more than 0, at most 24) — saving every keystroke would send the blank
 *  in-between states, which the day-rate check refuses. Anything else snaps
 *  back to the stored value. */
function DayRateHoursInput({ value, disabled, onCommit }: {
  value: number | undefined;
  disabled: boolean;
  onCommit: (hours: number) => void;
}) {
  const [draft, setDraft] = useState(value == null ? "" : String(value));
  useEffect(() => { setDraft(value == null ? "" : String(value)); }, [value]);
  function commit() {
    const h = Number(draft);
    if (draft.trim() !== "" && Number.isFinite(h) && h > 0 && h <= 24) {
      if (h !== value) onCommit(h);
    } else {
      setDraft(value == null ? "" : String(value));
    }
  }
  return (
    <input
      type="number"
      min={0.5}
      max={24}
      step={0.5}
      disabled={disabled}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
    />
  );
}

function SectionFrame({ children, hideHeader = false }: { children: React.ReactNode; hideHeader?: boolean }) {
  return (
    <div style={hideHeader
      ? { marginTop: 4 }
      : { marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--border, #e5e7eb)" }
    }>
      {!hideHeader && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <h3 style={{ margin: 0, fontSize: 14 }}>Days &amp; Crew Requirements</h3>
        </div>
      )}
      {children}
    </div>
  );
}
