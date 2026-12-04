"use client";

// TIMESHEET OF ACTUALS — the AFTER document (#46, artifact 3 of 3).
//
// The record of what was actually worked, possibly client-facing. Unlike the
// other two it reads from `timesheet_entries` (the actual times), not from crew
// assignments, so it only exists once time has been recorded.
//
// ── What makes this document different ─────────────────────────────────────
// It has NO blank signature blocks. The other sheet in this set is a form to be
// filled in; this one is a finished record, and a blank box on a record invites
// someone to write in it afterwards. Where a signature exists it is the REAL
// captured image from the kiosk (private bucket, short-lived signed URL). Where
// none exists the cell says so plainly rather than leaving a space.
//
// That distinction doubles as provenance: a signed row was captured at the
// kiosk by the worker; an unsigned row was typed by the office. The kiosk spec
// calls this out as its Phase 2 "provenance badge", and this document is where
// it first becomes visible. ⚠ It also OVERLAPS the kiosk spec's Phase 2
// "email the filled-in timesheet to the client as a PDF" — reconcile the two
// rather than building a second document.

import { Fragment, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { loadTimesheetForJobLive } from "@/lib/store/app-store";
import { loadShifts } from "@/lib/storage/job-request-shifts";
import { loadCaptures, signSignatureUrls, type TimesheetCapture } from "@/lib/storage/timesheet-captures";
import { formatClock } from "@/lib/time-utils";
import { nextDayFlags, sortForPrint, type PrintSort } from "@/lib/jobs/print-format";
import { dayHours, dayStatus, dayTimes, entriesOf, lineTwoEntry, pairEntries, type PersonDay } from "@/lib/timekeeping/person-day";
import type { JobRequest, JobRequestShift, TimeEntry, Specialty } from "@/lib/store/types";

function rowName(e: TimeEntry): string {
  const n = `${e.firstName ?? ""} ${e.lastName ?? ""}`.trim();
  return n || "(unnamed)";
}

/** A recorded time with "(+1)" when it fell on the day after the work date (#77). */
function timeCell(value: string | undefined, nextDay: boolean): string {
  const t = formatClock(value);
  if (!t) return "—";
  return nextDay ? `${t} (+1)` : t;
}

export function TimesheetActualsSheet({
  form,
  dayFilter = "all",
  sort = "last",
  includeNoShows = false,
}: {
  form: JobRequest;
  /** "all", or a single YYYY-MM-DD. */
  dayFilter?: string;
  /** Row order (#80) — shared with the other two documents. */
  sort?: PrintSort;
  /** #92: list no-shows under each day (names only). Off by default. */
  includeNoShows?: boolean;
}) {
  const [rows, setRows] = useState<TimeEntry[]>([]);
  const [captures, setCaptures] = useState<Map<string, TimesheetCapture>>(new Map());
  const [sigUrls, setSigUrls] = useState<Map<string, string>>(new Map());
  const [shifts, setShifts] = useState<JobRequestShift[]>([]);
  const [specialties, setSpecialties] = useState<Specialty[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!form.id) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [ts, shiftList, spcRes] = await Promise.all([
          loadTimesheetForJobLive(form.id),
          loadShifts(form.id, { includeInactive: true }),
          supabase.from("specialties").select("*").order("sort_order"),
        ]);
        if (cancelled) return;
        const entries = ts?.rows ?? [];
        setRows(entries);
        setShifts(shiftList);
        setSpecialties((spcRes.data ?? []).map((r: any) => ({
          id: r.id, positionId: r.position_id, name: r.name, sortOrder: r.sort_order, isActive: r.is_active,
        })));

        const caps = await loadCaptures(entries.map((r) => r.id));
        if (cancelled) return;
        setCaptures(caps);
        const paths: string[] = [];
        for (const c of caps.values()) {
          if (c.signatureIn1Path) paths.push(c.signatureIn1Path);
          if (c.signatureIn2Path) paths.push(c.signatureIn2Path);
        }
        const urls = await signSignatureUrls(paths);
        if (!cancelled) setSigUrls(urls);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [form.id]);

  const shiftsById = new Map(shifts.map((s) => [s.id, s]));
  const specialtiesById = new Map(specialties.map((s) => [s.id, s]));
  const anyShift = rows.some((r) => r.shiftId);

  // Group by work date, so the document reads day by day like the others.
  // One block per person, even with two positions or shifts (#125).
  const byDay = new Map<string, PersonDay[]>();
  const noShowsByDay = new Map<string, PersonDay[]>();
  for (const r of pairEntries(rows)) {
    const d = r.main.workDate || "(no date)";
    if (dayFilter !== "all" && d !== dayFilter) continue;
    // #92: a no-show is not hours worked — never a row on this record. When
    // the option is on they are named under the day instead.
    if (dayStatus(r) === "no_show") {
      if (includeNoShows) {
        if (!noShowsByDay.has(d)) noShowsByDay.set(d, []);
        noShowsByDay.get(d)!.push(r);
      }
      continue;
    }
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d)!.push(r);
  }
  for (const d of noShowsByDay.keys()) if (!byDay.has(d)) byDay.set(d, []);
  const dayKeys = Array.from(byDay.keys()).sort();

  function formatDay(iso: string): string {
    if (!iso || iso === "(no date)") return "No date";
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  }
  function fullAddress(): string {
    return [form.venueAddress, form.venueAddress2, form.city, form.state, form.venueZip]
      .filter(Boolean).join(", ");
  }

  /** A signature cell: the real image, or an honest statement that there isn't one. */
  function sigCell(cap: TimesheetCapture | undefined, slot: "in1" | "in2", hasTime: boolean) {
    const path = slot === "in1" ? cap?.signatureIn1Path : cap?.signatureIn2Path;
    const url = path ? sigUrls.get(path) : undefined;
    if (url) return <img src={url} alt="signature" className="tas-sig-img" />;
    // No blank box on a finished record — say what happened instead.
    return <span className="tas-nosig">{hasTime ? "entered by office" : ""}</span>;
  }

  const totalHours = [...byDay.values()].flat().reduce((s, d) => s + dayHours(d).totalHours, 0);

  /** Position or shift: once, or "line 1 / line 2" when they differ. */
  const both = (d: PersonDay, f: (r: TimeEntry) => string) =>
    Array.from(new Set(entriesOf(d).map(f).filter(Boolean))).join(" / ");
  const role = (r: TimeEntry) => [r.position, r.specialtyId ? specialtiesById.get(r.specialtyId)?.name : ""].filter(Boolean).join(" \u00b7 ");

  return (
    <div className="timesheet-actuals-sheet">
      <header className="tas-header">
        <img src="/branding/client-logo.png" alt="Amplified" className="tas-logo" />
        <div className="tas-title-block">
          <div className="tas-job-no">{form.jobNo || "(no job #)"}</div>
          <h1 className="tas-event-name">{form.eventName || "(no event name)"} — Timesheet</h1>
          <div className="tas-meta">
            <strong>{form.client || "—"}</strong>
            {form.venue && <span> · {form.venue}</span>}
            {fullAddress() && <span> · {fullAddress()}</span>}
          </div>
        </div>
      </header>

      {/* #96: one short line — provenance is shown per row ("entered by office"). */}
      <div className="tas-banner">RECORD OF HOURS WORKED — actual recorded times.</div>

      {loading ? (
        <div className="tas-empty">Loading…</div>
      ) : dayKeys.length === 0 ? (
        <div className="tas-empty">
          No timekeeping records for this job yet — nothing has been worked or entered.
        </div>
      ) : (
        dayKeys.map((dk) => {
          const dayRows = sortForPrint(byDay.get(dk)!, sort, ({ main: r }) => ({
            firstName: r.firstName ?? "",
            lastName: r.lastName ?? "",
            position: r.position ?? "",
            specialty: r.specialtyId ? specialtiesById.get(r.specialtyId)?.name ?? "" : "",
          }));
          const hoursOnDay = dayRows.reduce((s, d) => s + dayHours(d).totalHours, 0);
          return (
            <section key={dk} className="tas-day">
              <div className="tas-day-header">
                <h2>{formatDay(dk)}</h2>
                <div className="tas-day-meta">
                  {dayRows.length} crew · {hoursOnDay.toFixed(2)} hrs
                </div>
              </div>
              <table className="tas-table">
                <colgroup>
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "9%" }} />
                  <col style={{ width: "9%" }} />
                  <col style={{ width: "7%" }} />
                  <col style={{ width: "18%" }} />
                  <col style={{ width: "9%" }} />
                  <col style={{ width: "9%" }} />
                  <col style={{ width: "21%" }} />
                </colgroup>
                <thead>
                  <tr>
                    <th colSpan={2}>Name</th>
                    <th colSpan={2}>Position</th>
                    <th colSpan={1}>{anyShift ? "Shift" : ""}</th>
                    <th colSpan={3}>Hours</th>
                  </tr>
                  <tr>
                    <th className="tas-sig-th">Signature 1</th>
                    <th>Time IN 1</th><th>Time OUT 1</th><th>Meal 1</th>
                    <th className="tas-sig-th">Signature 2</th>
                    <th>Time IN 2</th><th>Time OUT 2</th><th>Meal 2</th>
                  </tr>
                </thead>
                  {dayRows.map((d) => {
                    const r = d.main;
                    const t = dayTimes(d);
                    const meal2 = lineTwoEntry(d).mealBreak2Minutes;
                    // Both signatures are kept under the main row.
                    const cap = captures.get(r.id);
                    const [n1, n2, n3, n4] = nextDayFlags(t.timeIn1, t.timeOut1, t.timeIn2, t.timeOut2);
                    return (
                      // Identity above, captured detail below — the same two-row
                      // shape as the sign-in sheet, so the form and the record
                      // read as the same document at different stages. Own tbody
                      // so the pair never splits across a page (#99).
                      <tbody key={r.id} className="print-person">
                        <tr className="tas-identity">
                          <td colSpan={2} className="tas-name">{rowName(r)}</td>
                          <td colSpan={2}>{both(d, role) || "\u2014"}</td>
                          <td colSpan={1}>{anyShift ? both(d, (x) => (x.shiftId && shiftsById.get(x.shiftId)?.label) || "") : ""}</td>
                          <td colSpan={3} className="tas-hours">{dayHours(d).totalHours.toFixed(2)} hrs</td>
                        </tr>
                        <tr className="tas-capture">
                          <td className="tas-sig">{sigCell(cap, "in1", !!t.timeIn1)}</td>
                          <td>{timeCell(t.timeIn1, n1)}</td>
                          <td>{timeCell(t.timeOut1, n2)}</td>
                          <td>{r.mealBreak1Minutes ? r.mealBreak1Minutes + "m" : "\u2014"}</td>
                          <td className="tas-sig">{sigCell(cap, "in2", !!t.timeIn2)}</td>
                          <td>{timeCell(t.timeIn2, n3)}</td>
                          <td>{timeCell(t.timeOut2, n4)}</td>
                          <td>{meal2 ? meal2 + "m" : "\u2014"}</td>
                        </tr>
                      </tbody>
                    );
                  })}
              </table>
              {(noShowsByDay.get(dk)?.length ?? 0) > 0 && (
                <div className="tas-noshows">
                  <strong>No show:</strong>{" "}
                  {noShowsByDay.get(dk)!.map((d) => rowName(d.main)).sort().join(", ")}
                </div>
              )}
            </section>
          );
        })
      )}

      {dayKeys.length > 0 && (
        <div className="tas-total">Total hours: <strong>{totalHours.toFixed(2)}</strong></div>
      )}

      <footer className="tas-footer">
        Printed {new Date().toLocaleString()} · Actual recorded times ·
        Amplified Operations Suite
      </footer>
    </div>
  );
}
