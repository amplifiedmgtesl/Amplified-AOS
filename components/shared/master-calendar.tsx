
"use client";

import { useMemo, useState, useEffect } from "react";
import { combinedCalendarEvents, parseHour } from "@/lib/store/calendar";
import { ALL_DAY, eventsToIcs, eventTitle, googleCalendarLink } from "@/lib/calendar/export";
import { deleteEventById, loadEventProfiles, saveEventProfile, upsertManualEvent } from "@/lib/store/app-store";
import { supabase } from "@/lib/supabase/client";
import type { CalendarEvent } from "@/lib/store/types";
import { formatClock } from "@/lib/time-utils";
import { expandJobDays, jobIdOf, type JobDay, type ShownEvent } from "@/lib/calendar/job-days";

const DAY_COLS = "job_request_id, event_date, start_time, end_time, start_time2, end_time2";
const toJobDay = (r: any): JobDay => ({
  jobRequestId: r.job_request_id, eventDate: r.event_date,
  startTime: r.start_time, endTime: r.end_time, startTime2: r.start_time2, endTime2: r.end_time2,
});

/** #15: Add to Google for a job day asks "This day" or "All N days"; all days
 *  is one calendar file with an event per day (Google's link adds only one). */
function GoogleAdd({ day, all }: { day: ShownEvent; all: CalendarEvent | undefined }) {
  const [open, setOpen] = useState(false);
  const [allDays, setAllDays] = useState<ShownEvent[] | null>(null);
  const jobId = all ? jobIdOf(all) : undefined;
  if (!day.jobEventId || !all || !jobId) {
    return <a className="badge" href={googleCalendarLink(day)} target="_blank" rel="noreferrer">Add to Google Calendar</a>;
  }
  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !allDays) {
      const { data } = await supabase.from("job_request_days").select(DAY_COLS).eq("job_request_id", jobId).order("event_date");
      setAllDays(expandJobDays([all!], (data ?? []).map(toJobDay)));
    }
  }
  return (
    <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <button type="button" className="badge" onClick={toggle} aria-expanded={open}>Add to Google Calendar ▾</button>
      {open && <>
        <a className="badge" href={googleCalendarLink(day)} target="_blank" rel="noreferrer">This day</a>
        <button type="button" className="badge" disabled={!allDays || allDays.length < 2}
          title="Downloads one calendar file with every day. Open it to add them all."
          onClick={() => allDays && downloadIcs(allDays, (all!.eventName || "job").replace(/[^\w-]+/g, "-"))}>
          {allDays ? `All ${allDays.length} days` : "All days…"}
        </button>
      </>}
    </span>
  );
}

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function pad(n: number) { return String(n).padStart(2, "0"); }
function toDateKey(d: Date) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function monthMatrix(current: Date) {
  const first = new Date(current.getFullYear(), current.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - first.getDay());
  return Array.from({ length: 42 }).map((_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
}


function downloadIcs(events: CalendarEvent[], name: string) {
  const url = URL.createObjectURL(new Blob([eventsToIcs(events)], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `amplified-calendar-${name}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

/** A meeting, a payroll date: typed into the calendar, no client, no job. */
const isNonJob = (e: CalendarEvent) => e.source === "manual_calendar" && !e.client && !e.clientId;

function timeText(e: CalendarEvent): string {
  if (e.startTime === ALL_DAY) return ALL_DAY;
  return [formatClock(e.startTime), formatClock(e.endTime)].filter(Boolean).join(" to ");
}
function whenText(e: CalendarEvent): string {
  const dates = e.endDate && e.endDate !== e.startDate ? `${e.startDate} – ${e.endDate}` : e.startDate;
  return [dates, timeText(e)].filter(Boolean).join(" · ");
}

type EventDraft = {
  id: string | null; title: string; startDate: string; endDate: string;
  allDay: boolean; startTime: string; endTime: string; venue: string; notes: string;
};
const newDraft = (date: string): EventDraft => ({
  id: null, title: "", startDate: date, endDate: date, allDay: false, startTime: "09:00", endTime: "10:00", venue: "", notes: "",
});

function EventForm({ draft, onChange, onSave, onDelete, onClose, saved }: {
  draft: EventDraft; onChange: (d: EventDraft) => void; onSave: () => void; onDelete: () => void; onClose: () => void;
  /** The event as stored, when editing — what the Google link sends. */
  saved: CalendarEvent | null;
}) {
  const set = (patch: Partial<EventDraft>) => onChange({ ...draft, ...patch });
  return (
    <div className="modal-backdrop hide-print" onClick={onClose}>
      <form className="modal-panel" style={{ width: "min(520px,95vw)" }} onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); onSave(); }}>
        <h2 className="section-title">{draft.id ? "Event" : "Add Event"}</h2>
        <div className="grid" style={{ gap: 12 }}>
          <label><small>Title</small>
            <input required autoFocus value={draft.title} onChange={(e) => set({ title: e.target.value })} placeholder="Crew leader meeting" />
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <label><small>Starts</small>
              <input type="date" required value={draft.startDate}
                onChange={(e) => set({ startDate: e.target.value, endDate: draft.endDate < e.target.value ? e.target.value : draft.endDate })} />
            </label>
            <label><small>Ends</small>
              <input type="date" required min={draft.startDate} value={draft.endDate} onChange={(e) => set({ endDate: e.target.value })} />
            </label>
            {!draft.allDay && <>
              <label><small>From</small>
                <input type="time" required value={draft.startTime} onChange={(e) => set({ startTime: e.target.value })} />
              </label>
              <label><small>To</small>
                <input type="time" required value={draft.endTime} onChange={(e) => set({ endTime: e.target.value })} />
              </label>
            </>}
          </div>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input type="checkbox" checked={draft.allDay} onChange={(e) => set({ allDay: e.target.checked })} /> All day
          </label>
          <label><small>Location</small><input value={draft.venue} onChange={(e) => set({ venue: e.target.value })} /></label>
          <label><small>Notes</small><textarea value={draft.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        </div>
        <div className="action-row" style={{ marginTop: 16 }}>
          <button type="submit">Save</button>
          {saved && <a className="badge" href={googleCalendarLink(saved)} target="_blank" rel="noreferrer">Add to Google Calendar</a>}
          {saved && <button type="button" className="secondary" onClick={onDelete}>Delete</button>}
          <button type="button" className="secondary" onClick={onClose} style={{ marginLeft: "auto" }}>Cancel</button>
        </div>
      </form>
    </div>
  );
}

function HoverCard({ e, job, onOpen, onDelete }: { e: ShownEvent; job: CalendarEvent | undefined; onOpen: () => void; onDelete: () => void }) {
  return (
    <div className="hover-card" style={{ display: "block" }} onClick={(evt) => evt.stopPropagation()}>
      <strong>{eventTitle(e)}</strong>
      {isNonJob(e) ? (
        e.venue && <div className="muted" style={{ marginTop: 6 }}>{e.venue}</div>
      ) : <>
        <div className="muted" style={{ marginTop: 6 }}>{e.venue || "-"}</div>
        <div className="muted">{e.venueAddress || "-"}</div>
        <div className="muted">{e.cityState || "-"}</div>
      </>}
      <div className="muted">{whenText(e)}</div>
      {e.googleMapsLink ? <div className="muted" style={{ marginTop: 6, wordBreak: "break-all" }}>{e.googleMapsLink}</div> : null}
      <div className="action-row" style={{ marginTop: 10 }}>
        <button className="secondary" onClick={onOpen}>{isNonJob(e) ? "Edit" : "Open Job Profile"}</button>
        <GoogleAdd day={e} all={job} />
        <button className="secondary" onClick={onDelete}>Delete</button>
      </div>
    </div>
  );
}

export default function MasterCalendar() {
  const [mode, setMode] = useState<"month" | "day">("month");
  const [current, setCurrent] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(toDateKey(new Date()));
  const [refreshKey, setRefreshKey] = useState(0);
  const [hoveredEventId, setHoveredEventId] = useState("");
  const events = useMemo(() => combinedCalendarEvents(), [refreshKey]);
  const [selectedEventId, setSelectedEventId] = useState("");
  const selectedEvent = events.find((e) => e.id === selectedEventId) || null;
  // #15: the job day that was clicked, for "This day".
  const [selectedDay, setSelectedDay] = useState<ShownEvent | null>(null);
  const [jobDays, setJobDays] = useState<JobDay[]>([]);
  const jobById = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const profiles = loadEventProfiles();
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [clientIdDraft, setClientIdDraft] = useState("");
  const [clientNameDraft, setClientNameDraft] = useState("");

  useEffect(() => {
    supabase.from("clients").select("id, name").eq("is_active", true).order("name")
      .then(({ data }) => setClients((data ?? []).map((r: any) => ({ id: r.id, name: r.name }))));
  }, []);

  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [profileNotesDraft, setProfileNotesDraft] = useState("");

  const monthDays = monthMatrix(current);
  // #15: the job days in the weeks on screen (and the picked day), so each job
  // shows on every day it runs.
  const rangeFrom = toDateKey(monthDays[0]) < selectedDate ? toDateKey(monthDays[0]) : selectedDate;
  const rangeTo = toDateKey(monthDays[41]) > selectedDate ? toDateKey(monthDays[41]) : selectedDate;
  useEffect(() => {
    let cancelled = false;
    supabase.from("job_request_days").select(DAY_COLS).gte("event_date", rangeFrom).lte("event_date", rangeTo)
      .then(({ data }) => { if (!cancelled) setJobDays((data ?? []).map(toJobDay)); });
    return () => { cancelled = true; };
  }, [rangeFrom, rangeTo, refreshKey]);
  const shownEvents = useMemo(() => expandJobDays(events, jobDays), [events, jobDays]);
  const monthEventsByDay = useMemo(() => {
    const m = new Map<string, ShownEvent[]>();
    shownEvents.forEach((e) => {
      const key = e.startDate || "";
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(e);
    });
    return m;
  }, [shownEvents]);

  // "Showing" is the month or the day on screen, not every event ever saved.
  const monthKey = toDateKey(current).slice(0, 7);
  const shownMonth = useMemo(() => shownEvents.filter((e) => (e.startDate || "").startsWith(monthKey)), [shownEvents, monthKey]);
  const defaultDate = () => { const today = toDateKey(new Date()); return today.startsWith(monthKey) ? today : `${monthKey}-01`; };
  const dayEvents = useMemo(() => shownEvents.filter((e) => (e.startDate || "") === selectedDate), [shownEvents, selectedDate]);

  const shown = mode === "day" ? dayEvents : shownMonth;

  function saveDraft() {
    if (!draft) return;
    const existing = draft.id ? events.find((e) => e.id === draft.id) : undefined;
    const row: CalendarEvent = {
      ...(existing ?? { source: "manual_calendar", client: "", cityState: "", status: "event" }),
      id: draft.id ?? `manual-${Date.now()}`,
      eventName: draft.title.trim(),
      venue: draft.venue.trim(),
      startDate: draft.startDate,
      endDate: draft.endDate,
      startTime: draft.allDay ? ALL_DAY : draft.startTime,
      endTime: draft.allDay ? "" : draft.endTime,
      notes: draft.notes,
    };
    upsertManualEvent(row);
    setDraft(null);
    setSelectedDate(row.startDate);
    setCurrent(new Date(`${row.startDate}T00:00:00`));
    setRefreshKey((x) => x + 1);
  }

  function openJobProfile(shownEvent: ShownEvent) {
    setSelectedDay(shownEvent.jobEventId ? shownEvent : null);
    const event = (shownEvent.jobEventId && jobById.get(shownEvent.jobEventId)) || shownEvent;
    if (isNonJob(event)) {
      const allDay = event.startTime === ALL_DAY;
      setHoveredEventId("");
      setDraft({
        id: event.id, title: event.eventName, startDate: event.startDate, endDate: event.endDate || event.startDate, allDay,
        startTime: allDay ? "09:00" : event.startTime, endTime: allDay ? "10:00" : event.endTime,
        venue: event.venue, notes: event.notes,
      });
      return;
    }
    setSelectedEventId(event.id);
    setProfileNotesDraft(profiles[event.id]?.notes || event.notes || "");
    setClientIdDraft(event.clientId ?? "");
    setClientNameDraft(event.client ?? "");
  }

  const isEditableSource = (src?: string) => src === "manual_calendar" || src === "uploaded_master_calendar";

  function saveClientToEvent() {
    if (!selectedEvent || !isEditableSource(selectedEvent.source)) return;
    const updated: CalendarEvent = { ...selectedEvent, clientId: clientIdDraft || undefined, client: clientNameDraft };
    upsertManualEvent(updated);
    setRefreshKey((x) => x + 1);
  }

  function saveSelectedProfile(files: FileList | null) {
    if (!selectedEvent) return;
    const prior = profiles[selectedEvent.id]?.attachmentNames || [];
    const names = files ? [...prior, ...Array.from(files).map((f) => f.name)] : prior;
    saveEventProfile(selectedEvent.id, { notes: profileNotesDraft, attachmentNames: names });
    setRefreshKey((x) => x + 1);
  }

  function handleDelete(eventId: string) {
    // Soft delete (sets is_deleted=true), but still confirm — the event
    // disappears from every view and any linked_job_request_id pointer
    // stops resolving in the calendar UI.
    if (!confirm("Delete this calendar event?")) return;
    deleteEventById(eventId);
    if (selectedEventId === eventId) setSelectedEventId("");
    if (hoveredEventId === eventId) setHoveredEventId("");
    setDraft(null);
    setRefreshKey((x) => x + 1);
  }

  return (
    <div className="grid">
      <div className="card hide-print">
        <h2 className="section-title">Calendar Controls</h2>
        <div className="action-row">
          <button className={mode === "month" ? "" : "secondary"} onClick={() => setMode("month")}>Month</button>
          <button className={mode === "day" ? "" : "secondary"} onClick={() => setMode("day")}>Day</button>
          <button className="secondary" onClick={() => setCurrent(new Date(current.getFullYear(), current.getMonth() - 1, 1))}>Prev</button>
          <button className="secondary" onClick={() => setCurrent(new Date(current.getFullYear(), current.getMonth() + 1, 1))}>Next</button>
          <input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} style={{ width: 180 }} />
          <button onClick={() => setDraft(newDraft(mode === "day" ? selectedDate : defaultDate()))}>+ Add Event</button>
          <button
            className="secondary"
            disabled={shown.length === 0}
            onClick={() => downloadIcs(shown, mode === "day" ? selectedDate : monthKey)}
            title="One file with every event showing. In Google Calendar on a computer: Settings → Import & export → Import."
          >
            Download for Google Calendar ({shown.length})
          </button>
        </div>
      </div>

{mode === "month" ? (
        <div className="calendar-shell calendar-shell-open">
          <div className="calendar-toolbar">
            <strong>{current.toLocaleString("en-US", { month:"long", year:"numeric" })}</strong>
            <div className="muted">Hover any event for details. Click any event to open the job profile popup.</div>
          </div>
          <div className="month-grid">
            {dayNames.map((n) => <div key={n} className="day-name">{n}</div>)}
            {monthDays.map((d, idx) => {
              const key = toDateKey(d);
              const items = monthEventsByDay.get(key) || [];
              const outside = d.getMonth() !== current.getMonth();
              return (
                <div key={idx} className={`month-cell ${outside ? "outside" : ""}`} onClick={() => { setSelectedDate(key); setMode("day"); }}>
                  <div className="cell-date">{d.getDate()}</div>
                  {items.slice(0, 4).map((e) => (
                    <div
                      key={e.id}
                      className={`event-pill${isNonJob(e) ? " event-nonjob" : ""}`}
                      onMouseEnter={(evt) => { evt.stopPropagation(); setHoveredEventId(e.id); }}
                      onMouseLeave={(evt) => { evt.stopPropagation(); setHoveredEventId((cur) => cur === e.id ? "" : cur); }}
                      onClick={(evt) => { evt.stopPropagation(); openJobProfile(e); }}
                      style={{ position: "relative" }}
                    >
                      {eventTitle(e)}
                      {hoveredEventId === e.id ? <HoverCard e={e} job={e.jobEventId ? jobById.get(e.jobEventId) : undefined} onOpen={() => openJobProfile(e)} onDelete={() => handleDelete(e.jobEventId ?? e.id)} /> : null}
                    </div>
                  ))}
                  {items.length > 4 ? <div className="muted">+{items.length - 4} more</div> : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="calendar-shell calendar-shell-open">
          <div className="calendar-toolbar">
            <strong>{selectedDate}</strong>
            <div className="muted">{dayEvents.length} events</div>
          </div>
          <div className="time-grid">
            <div className="time-labels">
              {Array.from({ length: 24 }).map((_, h) => <div key={h} className="time-label">{`${pad(h)}:00`}</div>)}
            </div>
            <div className="day-columns">
              <div className="day-lane">
                {dayEvents.map((e) => {
                  const allDay = e.startTime === ALL_DAY;
                  const sh = allDay ? 0 : parseHour(e.startTime || "08:00");
                  const eh = allDay ? 1 : Math.max(sh + 1, parseHour(e.endTime || ""));
                  const top = sh * 64 + 4;
                  const height = Math.max(56, (eh - sh) * 64 - 8);
                  return (
                    <div
                      key={e.id}
                      className={`event-block${isNonJob(e) ? " event-nonjob" : ""}`}
                      style={{ top, height, position: "absolute" }}
                      onMouseEnter={() => setHoveredEventId(e.id)}
                      onMouseLeave={() => setHoveredEventId((cur) => cur === e.id ? "" : cur)}
                      onClick={() => openJobProfile(e)}
                    >
                      <div><strong>{eventTitle(e)}</strong></div>
                      <div className="tiny">{e.venue || ""} {e.cityState ? `— ${e.cityState}` : ""}</div>
                      <div className="tiny">{timeText(e)}</div>
                      {hoveredEventId === e.id ? <HoverCard e={e} job={e.jobEventId ? jobById.get(e.jobEventId) : undefined} onOpen={() => openJobProfile(e)} onDelete={() => handleDelete(e.jobEventId ?? e.id)} /> : null}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {draft && (
        <EventForm draft={draft} onChange={setDraft} onSave={saveDraft} onClose={() => setDraft(null)}
          saved={draft.id ? events.find((e) => e.id === draft.id) ?? null : null}
          onDelete={() => draft.id && handleDelete(draft.id)} />
      )}

      {selectedEvent ? (
        <div className="modal-backdrop hide-print" onClick={() => setSelectedEventId("")}>
          <div className="modal-panel" onClick={(evt) => evt.stopPropagation()}>
            <div className="action-row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
              <h2 className="section-title" style={{ margin: 0 }}>Job Profile</h2>
              <button className="secondary" onClick={() => setSelectedEventId("")}>Close</button>
            </div>

            <div className="grid3">
              <div className="list-card">
                <strong>Client</strong>
                {isEditableSource(selectedEvent.source) ? (
                  <div style={{ marginTop: 4, display: "flex", flexDirection: "column", gap: 4 }}>
                    <select
                      value={clientIdDraft}
                      onChange={(e) => {
                        const c = clients.find((c) => c.id === e.target.value);
                        setClientIdDraft(e.target.value);
                        if (c) setClientNameDraft(c.name);
                        else if (!e.target.value) setClientNameDraft("");
                      }}
                      style={{ fontSize: 12 }}
                    >
                      <option value="">— Freeform —</option>
                      {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    {clientIdDraft ? (
                      <div className="muted" style={{ fontSize: 12 }}>{clientNameDraft}</div>
                    ) : (
                      <input
                        value={clientNameDraft}
                        onChange={(e) => setClientNameDraft(e.target.value)}
                        placeholder="Type client name…"
                        style={{ fontSize: 12 }}
                      />
                    )}
                  </div>
                ) : (
                  <div className="muted">{selectedEvent.client || "-"}</div>
                )}
              </div>
              <div className="list-card"><strong>Event</strong><div className="muted">{selectedEvent.eventName || "-"}</div></div>
              <div className="list-card"><strong>Venue</strong><div className="muted">{selectedEvent.venue || "-"}</div></div>
            </div>

            <div className="grid3" style={{ marginTop: 12 }}>
              <div className="list-card"><strong>Venue Address</strong><div className="muted">{selectedEvent.venueAddress || "-"}</div></div>
              <div className="list-card"><strong>City / State</strong><div className="muted">{selectedEvent.cityState || "-"}</div></div>
              <div className="list-card"><strong>Time</strong><div className="muted">{whenText(selectedEvent)}</div></div>
            </div>

            <div style={{ marginTop: 16 }}>
              <small>Job Notes</small>
              <textarea value={profileNotesDraft} onChange={(e) => setProfileNotesDraft(e.target.value)} />
            </div>

            <div style={{ marginTop: 12 }}>
              <small>Drawings / Files</small>
              <input type="file" multiple onChange={(e) => saveSelectedProfile(e.target.files)} />
              <div className="muted" style={{ marginTop: 8 }}>{(profiles[selectedEvent.id]?.attachmentNames || []).join(", ") || "No files attached yet."}</div>
            </div>

            <div className="action-row" style={{ marginTop: 16 }}>
              <button onClick={() => { saveSelectedProfile(null); if (isEditableSource(selectedEvent.source)) saveClientToEvent(); }}>Save Job Profile</button>
              {selectedEvent.googleMapsLink ? <a className="badge" href={selectedEvent.googleMapsLink} target="_blank" rel="noreferrer">Open Google Maps</a> : null}
              {selectedDay && selectedDay.jobEventId === selectedEvent.id
                ? <GoogleAdd day={selectedDay} all={selectedEvent} />
                : <a className="badge" href={googleCalendarLink(selectedEvent)} target="_blank" rel="noreferrer">Add to Google Calendar</a>}
              <button className="secondary" onClick={() => handleDelete(selectedEvent.id)}>Delete Event</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
