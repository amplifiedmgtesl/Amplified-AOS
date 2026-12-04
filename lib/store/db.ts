/**
 * lib/store/db.ts
 *
 * In-memory cache synchronized with Supabase.
 *
 * Design:
 *  - Reads are synchronous (from cache) — existing components need no changes.
 *  - Writes update the cache immediately, then fire-and-forget to Supabase.
 *  - Call initStore() once on app startup (see components/layout/store-provider.tsx).
 */

import { supabase } from "../supabase/client";
import type {
  CalendarEvent,
  QuoteDraft,
  InvoiceDraft,
  JobRequest,
  JobSheet,
  Timesheet,
  EmployeeRecord,
  JobCostingDraft,
  Position,
  Specialty,
  Client,
} from "./types";
import { DEFAULT_RATE_ROWS, type RateCardProfile, type RateRow } from "../rates/defaults";

// ─── Cache ────────────────────────────────────────────────────────────────────

interface Cache {
  initialized: boolean;
  manualEvents: CalendarEvent[];
  deletedEventIds: string[];
  eventProfiles: Record<string, { notes: string; attachmentNames: string[] }>;
  quotes: QuoteDraft[];
  invoiceDrafts: InvoiceDraft[];
  jobRequests: JobRequest[];
  jobSheets: JobSheet[];
  timesheets: Timesheet[];
  employees: EmployeeRecord[];
  deletedEmployeeKeys: string[];
  jobCostingDrafts: JobCostingDraft[];
  rateRows: RateRow[];
  terms: string;
  clientName: string;
  rateCardProfiles: RateCardProfile[];
  positions: Position[];
  specialties: Specialty[];
  clients: Client[];
}

const _cache: Cache = {
  initialized: false,
  manualEvents: [],
  deletedEventIds: [],
  eventProfiles: {},
  quotes: [],
  invoiceDrafts: [],
  jobRequests: [],
  jobSheets: [],
  timesheets: [],
  employees: [],
  deletedEmployeeKeys: [],
  jobCostingDrafts: [],
  rateRows: DEFAULT_RATE_ROWS,
  terms: "",
  clientName: "",
  rateCardProfiles: [],
  positions: [],
  specialties: [],
  clients: [],
};

export function isInitialized(): boolean {
  return _cache.initialized;
}

// ─── Initialization ───────────────────────────────────────────────────────────

let _initPromise: Promise<void> | null = null;

export function initStore(): Promise<void> {
  if (_initPromise) return _initPromise;
  _initPromise = _loadAll().catch((err) => {
    console.error("[db] initStore failed:", err);
    // Still mark initialized so the app doesn't hang; data will be empty.
    _cache.initialized = true;
  });
  return _initPromise;
}

// Supabase caps queries at 1000 rows by default — page through all employees.
async function fetchAllEmployees(): Promise<{ data: any[] | null; error: any }> {
  const PAGE = 1000;
  let all: any[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await supabase
      .from("employees")
      .select("*")
      .range(from, from + PAGE - 1);
    if (error) return { data: null, error };
    all = all.concat(data ?? []);
    if (!data || data.length < PAGE) break;
    from += PAGE;
  }
  return { data: all, error: null };
}

async function _loadAll() {
  const { data: { user } } = await supabase.auth.getUser();
  console.log("[db] loading as user:", user?.email ?? "NULL (unauthenticated)");
  if (!user) {
    console.warn("[db] No authenticated user — all queries will return empty due to RLS.");
    _cache.initialized = true;
    return;
  }
  const [
    eventsRes,
    quotesRes,
    invoicesRes,
    quoteLinesRes,
    invoiceLinesRes,
    jobRequestsRes,
    jobSheetsRes,
    jobSheetWorkersRes,
    timesheetsRes,
    entriesRes,
    employeesRes,
    jobCostingRes,
    rateProfilesRes,
    rateProfileRowsRes,
    rateStateRes,
    positionsRes,
    specialtiesRes,
    clientsRes,
  ] = await Promise.all([
    supabase.from("calendar_events").select("*"),
    supabase.from("quotes").select("*"),
    supabase.from("invoices").select("*"),
    supabase.from("quote_lines").select("*").order("sort_order"),
    supabase.from("invoice_lines").select("*").order("sort_order"),
    supabase.from("job_requests").select("*"),
    supabase.from("job_sheets").select("*"),
    supabase.from("job_sheet_workers").select("*").order("sort_order"),
    supabase.from("timesheets").select("id, job_sheet_id, job_id, title, hide_pay_columns"),
    supabase.from("timesheet_entries").select("*").not("timesheet_id", "is", null),
    fetchAllEmployees(),
    supabase.from("job_costing_drafts").select("*"),
    supabase.from("rate_card_profiles").select("*"),
    supabase.from("rate_card_profile_rows").select("*").order("sort_order"),
    supabase.from("app_rate_state").select("*"),
    supabase.from("positions").select("*").eq("is_active", true).order("sort_order"),
    supabase.from("specialties").select("*").eq("is_active", true).order("sort_order"),
    supabase.from("clients").select("*").eq("is_active", true).order("name"),
  ]);

  const events = eventsRes.data ?? [];
  _cache.manualEvents = events.filter((r: any) => !r.is_deleted).map(rowToCalendarEvent);
  _cache.deletedEventIds = events.filter((r: any) => r.is_deleted).map((r: any) => r.id);
  _cache.eventProfiles = {};
  for (const r of events) {
    if (r.profile_notes || (r.profile_attachment_names?.length ?? 0) > 0) {
      _cache.eventProfiles[r.id] = {
        notes: r.profile_notes ?? "",
        attachmentNames: r.profile_attachment_names ?? [],
      };
    }
  }

  const quoteLinesByQuoteId = new Map<string, any[]>();
  for (const l of (quoteLinesRes.data ?? [])) {
    if (!quoteLinesByQuoteId.has(l.quote_id)) quoteLinesByQuoteId.set(l.quote_id, []);
    quoteLinesByQuoteId.get(l.quote_id)!.push(l);
  }
  _cache.quotes = (quotesRes.data ?? []).map((r) => rowToQuote(r, quoteLinesByQuoteId.get(r.id) ?? []));


  const invoiceLinesByInvoiceId = new Map<string, any[]>();
  for (const l of (invoiceLinesRes.data ?? [])) {
    if (!invoiceLinesByInvoiceId.has(l.invoice_id)) invoiceLinesByInvoiceId.set(l.invoice_id, []);
    invoiceLinesByInvoiceId.get(l.invoice_id)!.push(l);
  }
  _cache.invoiceDrafts = (invoicesRes.data ?? []).map((r) => rowToInvoice(r, invoiceLinesByInvoiceId.get(r.id) ?? []));
  _cache.jobRequests = (jobRequestsRes.data ?? []).map(rowToJobRequest);
  // Group workers by job_sheet_id and attach
  const workersByJobSheetId = new Map<string, any[]>();
  for (const w of (jobSheetWorkersRes.data ?? [])) {
    const jsid = w.job_sheet_id;
    if (!workersByJobSheetId.has(jsid)) workersByJobSheetId.set(jsid, []);
    workersByJobSheetId.get(jsid)!.push(w);
  }
  _cache.jobSheets = (jobSheetsRes.data ?? []).map((r: any) => rowToJobSheet(r, workersByJobSheetId.get(r.id) ?? []));
  // Group entries by timesheet_id and attach as rows
  const entriesByTimesheetId = new Map<string, any[]>();
  for (const e of (entriesRes.data ?? [])) {
    const tid = e.timesheet_id;
    if (!entriesByTimesheetId.has(tid)) entriesByTimesheetId.set(tid, []);
    entriesByTimesheetId.get(tid)!.push(e);
  }
  _cache.timesheets = (timesheetsRes.data ?? []).map((r: any) => rowToTimesheet(r, entriesByTimesheetId.get(r.id) ?? []));

  const emps = employeesRes.data ?? [];
  _cache.employees = emps.filter((r: any) => !r.is_deleted).map(rowToEmployee);
  _cache.deletedEmployeeKeys = emps.filter((r: any) => r.is_deleted).map((r: any) => r.employee_key);

  _cache.jobCostingDrafts = (jobCostingRes.data ?? []).map(rowToJobCosting);

  // Positions and specialties must be in cache BEFORE rate card profiles
  // because rowToRateRow resolves position/specialty names from cache.
  _cache.positions = (positionsRes.data ?? []).map(rowToPosition);
  _cache.specialties = (specialtiesRes.data ?? []).map(rowToSpecialty);
  _cache.clients = (clientsRes.data ?? []).map(rowToClient);

  const profileRowsByProfileId = new Map<string, any[]>();
  for (const r of (rateProfileRowsRes.data ?? [])) {
    if (!profileRowsByProfileId.has(r.profile_id)) profileRowsByProfileId.set(r.profile_id, []);
    profileRowsByProfileId.get(r.profile_id)!.push(r);
  }
  _cache.rateCardProfiles = (rateProfilesRes.data ?? []).map((r) =>
    rowToRateCardProfile(r, profileRowsByProfileId.get(r.id) ?? [])
  );

  const rateStateMap: Record<string, any> = {};
  for (const r of rateStateRes.data ?? []) rateStateMap[r.key] = r.value;
  // rate_rows intentionally not read — app_rate_state is deprecated for rows; use named profiles
  if (rateStateMap["terms"]) _cache.terms = rateStateMap["terms"];
  if (rateStateMap["client_name"]) _cache.clientName = rateStateMap["client_name"];

  _cache.initialized = true;
}

// ─── Sync helpers ─────────────────────────────────────────────────────────────

function sync(table: string, row: object): Promise<{ error: unknown | null }> {
  // Hot-fix (2026-04-29): return the underlying promise so callers that need
  // to know whether the save succeeded (e.g. saveInvoiceDraft, which navigates
  // away on success) can await before deciding next steps. Existing
  // fire-and-forget callers don't await; they get the same behavior as before.
  return supabase
    .from(table)
    .upsert(row)
    .then(({ error }) => {
      if (error) {
        const msg = JSON.stringify({
          message: (error as any).message ?? null,
          code: (error as any).code ?? null,
          details: (error as any).details ?? null,
          hint: (error as any).hint ?? null,
        });
        console.error(`[db] sync error on ${table}: ${msg}`);
        try { console.error("[db] sync error row:", JSON.stringify(row)); } catch {}
        notifyOnNetworkBlock(error);
      }
      return { error: error ?? null };
    }) as unknown as Promise<{ error: unknown | null }>;
}

let networkBlockWarned = false;
function notifyOnNetworkBlock(error: unknown) {
  if (typeof window === "undefined" || networkBlockWarned) return;
  const m = String((error as any)?.message || "");
  const isLoadFailed = m.includes("Load failed") || m.includes("Failed to fetch") || m.includes("NetworkError");
  const hasNoPostgresCode = !((error as any)?.code);
  if (isLoadFailed && hasNoPostgresCode) {
    networkBlockWarned = true;
    alert(
      "Save blocked at the network layer (no response from the database).\n\n"
      + "This is usually Safari's privacy/tracking protection blocking cross-origin writes. "
      + "Open the app in Chrome or Edge instead — saves will work there.\n\n"
      + "(If you're already in Chrome/Edge, check for ad/privacy blocker extensions or VPN/proxy interference.)"
    );
  }
}

function syncRateState(key: string, value: unknown) {
  supabase
    .from("app_rate_state")
    .upsert({ key, value })
    .then(({ error }) => {
      if (error) console.error("[db] rate state sync error:", error);
    });
}

// ─── Calendar Events ──────────────────────────────────────────────────────────

export function getManualEvents() { return _cache.manualEvents; }
export function getDeletedEventIds() { return _cache.deletedEventIds; }
export function getEventProfiles() { return _cache.eventProfiles; }

export function setManualEvents(rows: CalendarEvent[]) {
  _cache.manualEvents = rows;
  for (const r of rows) sync("calendar_events", calendarEventToRow(r, false));
}

export function upsertManualEvent(row: CalendarEvent) {
  _cache.manualEvents = [..._cache.manualEvents.filter((r) => r.id !== row.id), row];
  sync("calendar_events", calendarEventToRow(row, false));
}

export function deleteEventById(id: string) {
  if (!_cache.deletedEventIds.includes(id)) _cache.deletedEventIds.push(id);
  _cache.manualEvents = _cache.manualEvents.filter((e) => e.id !== id);
  supabase
    .from("calendar_events")
    .update({ is_deleted: true })
    .eq("id", id)
    .then(({ error }) => { if (error) console.error("[db] deleteEvent error:", error); });
}

export function undeleteAllEvents() {
  _cache.deletedEventIds = [];
  supabase
    .from("calendar_events")
    .update({ is_deleted: false })
    .then(({ error }) => { if (error) console.error("[db] undeleteEvents error:", error); });
}

export function saveEventProfile(eventId: string, data: { notes: string; attachmentNames: string[] }) {
  _cache.eventProfiles[eventId] = data;
  supabase
    .from("calendar_events")
    .update({ profile_notes: data.notes, profile_attachment_names: data.attachmentNames })
    .eq("id", eventId)
    .then(({ error }) => { if (error) console.error("[db] saveEventProfile error:", error); });
}

// ─── Quotes ───────────────────────────────────────────────────────────────────

export function getQuotes() { return _cache.quotes; }

// ─── Quote write paths retired ────────────────────────────────────────────────
// upsertQuote, setQuotes, the quote_draft_workspaces helpers, and the
// rowToWorkspace/workspaceToRow conversions all moved out as part of the
// quote rewrite (2026-05-05 cleanup). All quote writes go through
// lib/store/quotes.ts now (async, direct to Supabase, freeze-trigger backed).
// _cache.quotes is still hydrated by initStore for legacy invoice-builder
// reads via getQuotes() / loadQuotes(); that goes away with Phase C.

// ─── Invoices ─────────────────────────────────────────────────────────────────

export function getInvoiceDrafts() { return _cache.invoiceDrafts; }

export function setInvoiceDrafts(rows: InvoiceDraft[]) {
  _cache.invoiceDrafts = rows;
  for (const r of rows) {
    sync("invoices", invoiceToRow(r));
    syncInvoiceLines(r.id, r.lines);
  }
}

export function upsertInvoiceDraft(row: InvoiceDraft): Promise<{ error: unknown | null }> {
  // Hot-fix (2026-04-29): collision guard, mirroring upsertQuote. Refuse to
  // overwrite an existing invoice row whose content belongs to a different
  // client OR references a different source quote. This is the safety net
  // against the invoice-side analogue of Connor's bug — if any code path
  // ever produces a colliding invoice id, a save that would clobber another
  // client's billing data (or repoint it to a different quote) is blocked
  // here at the DB-write boundary. Same-client/same-quote edits (the normal
  // 'edit invoice' flow from invoice-builder.tsx) pass through unchanged.
  const existing = _cache.invoiceDrafts.find((r) => r.id === row.id);
  if (existing) {
    const existingClientKey = (existing.clientId || existing.client || "").trim().toLowerCase();
    const incomingClientKey = (row.clientId || row.client || "").trim().toLowerCase();
    const clientChanged = existingClientKey && incomingClientKey && existingClientKey !== incomingClientKey;
    const quoteChanged = (existing.quoteId || "") !== (row.quoteId || "")
      && existing.quoteId && row.quoteId;
    if (clientChanged || quoteChanged) {
      const reason = clientChanged
        ? `belongs to a different client ("${existing.client}" → "${row.client}")`
        : `references a different source quote ("${existing.quoteId}" → "${row.quoteId}")`;
      const msg = `Invoice ID collision: row "${row.id}" already exists and ${reason}. Refusing to overwrite. Reload the page and try again.`;
      console.error(msg, { existing, attempted: row });
      if (typeof window !== "undefined") alert(msg);
      throw new Error(msg);
    }
  }
  _cache.invoiceDrafts = [..._cache.invoiceDrafts.filter((r) => r.id !== row.id), row];
  // Hot-fix (2026-04-29): return a Promise that resolves with the first error
  // from either the invoices upsert or the invoice_lines sync. Lets the
  // caller (saveInvoiceDraft) await before navigating, so a Safari network
  // block actually blocks navigation instead of silently failing post-redirect.
  return Promise.all([
    sync("invoices", invoiceToRow(row)),
    syncInvoiceLinesAwaitable(row.id, row.lines),
  ]).then(([a, b]) => ({ error: a.error || b.error }));
}

function syncInvoiceLinesAwaitable(invoiceId: string, lines: import("./types").QuoteLine[]): Promise<{ error: unknown | null }> {
  return supabase
    .from("invoice_lines")
    .delete()
    .eq("invoice_id", invoiceId)
    .then(({ error }) => {
      if (error) {
        const msg = JSON.stringify({
          message: (error as any).message ?? null,
          code: (error as any).code ?? null,
          details: (error as any).details ?? null,
          hint: (error as any).hint ?? null,
          invoiceId,
        });
        console.error(`[db] delete invoice_lines error: ${msg}`);
        notifyOnNetworkBlock(error);
        return { error };
      }
      if (lines.length === 0) return { error: null };
      return supabase
        .from("invoice_lines")
        .insert(lines.map((l, i) => invoiceLineToRow(invoiceId, l, i)))
        .then(({ error: e2 }) => {
          if (e2) {
            const msg = JSON.stringify({
              message: (e2 as any).message ?? null,
              code: (e2 as any).code ?? null,
              details: (e2 as any).details ?? null,
              hint: (e2 as any).hint ?? null,
              invoiceId,
              lineCount: lines.length,
            });
            console.error(`[db] insert invoice_lines error: ${msg}`);
            notifyOnNetworkBlock(e2);
            return { error: e2 };
          }
          return { error: null };
        }) as unknown as Promise<{ error: unknown | null }>;
    }) as unknown as Promise<{ error: unknown | null }>;
}

// ─── Job Requests ─────────────────────────────────────────────────────────────

export function getJobRequests() { return _cache.jobRequests; }

export function setJobRequests(rows: JobRequest[]) {
  _cache.jobRequests = rows;
  for (const r of rows) sync("job_requests", jobRequestToRow(r));
}

export function upsertJobRequest(row: JobRequest) {
  _cache.jobRequests = [..._cache.jobRequests.filter((r) => r.id !== row.id), row];
  sync("job_requests", jobRequestToRow(row));
}

export async function deleteJobRequest(id: string): Promise<string | null> {
  const row = _cache.jobRequests.find((r) => r.id === id);
  if (!row) return null;
  // Block delete if any non-superseded quote (draft or frozen) references this job.
  // Replaces the old job_requests.linked_quote_id check now that the column is dropped.
  const { count, error: countErr } = await supabase
    .from("quotes")
    .select("id", { count: "exact", head: true })
    .eq("job_request_id", id)
    .or("status.is.null,status.neq.superseded");
  if (countErr) return countErr.message;
  if ((count ?? 0) > 0) return "Cannot delete — a quote has been built from this job request.";
  const { error } = await supabase.from("job_requests").delete().eq("id", id);
  if (error) return error.message;
  _cache.jobRequests = _cache.jobRequests.filter((r) => r.id !== id);
  return null;
}

// ─── Job Sheets (decommissioned 2026-06-11 — read-only history) ──────────────
// The job_sheets/job_sheet_workers tables are kept as inert history. They are
// still loaded into the cache so legacy timesheets, job-costing drafts, the
// dashboard, and employee job-history can label old records. All write paths
// (setJobSheets/upsertJobSheet/syncJobSheet) were removed with the screens.

export function getJobSheets() { return _cache.jobSheets; }

// ─── Timesheets ───────────────────────────────────────────────────────────────

export function getTimesheets() { return _cache.timesheets; }

export function setTimesheets(rows: Timesheet[]) {
  _cache.timesheets = rows;
  for (const r of rows) syncTimesheet(r);
}

export function upsertTimesheet(row: Timesheet) {
  _cache.timesheets = [..._cache.timesheets.filter((r) => r.id !== row.id), row];
  syncTimesheet(row);
}

/**
 * Save ONE person's entry — its one or two rows (#125) — and wait for the
 * result (#101, kiosk punches).
 *
 * upsertTimesheet re-upserts every row on the sheet in the background, so a
 * single punch rewrote the whole timesheet and a failure was only an alert.
 * A punch must touch only the punched row and must KNOW whether it saved,
 * because the worker has just signed for it.
 *
 * Refuses staff-app-owned rows (user_id set): the whole-sheet sync silently
 * skipped those, so a kiosk punch on one used to report success while writing
 * nothing (#44). Returns an error message, or null on success.
 */
export async function saveTimesheetEntries(t: Timesheet, entryIds: string[]): Promise<string | null> {
  const payload: ReturnType<typeof timesheetEntryToRow>[] = [];
  for (const id of entryIds) {
    const idx = t.rows.findIndex((r) => r.id === id);
    if (idx < 0) return "entry not found on this timesheet";
    const entry = t.rows[idx];
    if (entry.userId) return "this entry is managed in the staff app";
    payload.push(timesheetEntryToRow(entry, t.id, t.jobId ?? null, entry.sortOrder ?? idx));
  }
  if (payload.length === 0) return "entry not found on this timesheet";
  const { error } = await supabase.from("timesheet_entries").upsert(payload, { onConflict: "id" });
  if (error) return error.message;
  _cache.timesheets = [..._cache.timesheets.filter((r) => r.id !== t.id), t];
  return null;
}

// ─── Staff timesheet submission review ────────────────────────────────────────

export async function approveStaffEntry(entryId: string, timesheetId: string): Promise<void> {
  const { error } = await supabase
    .from("timesheet_entries")
    .update({ timesheet_id: timesheetId, status: "approved", updated_at: new Date().toISOString() })
    .eq("id", entryId);
  if (error) console.error("[db] approveStaffEntry:", error);
}

export async function rejectStaffEntry(entryId: string): Promise<void> {
  const { error } = await supabase
    .from("timesheet_entries")
    .update({ status: "rejected", updated_at: new Date().toISOString() })
    .eq("id", entryId);
  if (error) console.error("[db] rejectStaffEntry:", error);
}

export interface StaffEntryReviewRow {
  id: string;
  /** #125: set on a line-2 row — pair with lib/timekeeping/person-day.ts. */
  linkedToId: string | null;
  workDate: string | null;
  position: string;
  firstName: string;
  lastName: string;
  email: string;
  employeeKey: string | null;
  userId: string | null;
  jobSheetId: string | null;
  jobId: string | null;          // Phase 1: canonical job_requests link
  invoiceLineId: string | null;  // Phase C: super-frozen when set (no status changes)
  timesheetId: string | null;
  jobClient: string;
  jobEventName: string;
  jobDate: string;
  /** #107: needed so Review applies the same approval checks as the grid. */
  positionId: string | null;
  specialtyId: string | null;
  shiftId: string | null;
  timeIn1: string;
  timeOut1: string;
  timeIn2: string;
  timeOut2: string;
  mealBreak1Minutes: number;
  mealBreak2Minutes: number;
  stdHours: number;
  otHours: number;
  dtHours: number;
  totalHours: number;
  /** Billing total for the entry (hours × bill rates). NOT pay. Renamed
   *  from `totalPay` to match the rate-column rename in migration
   *  20260528b — pay rates live on payroll_run_entries, not here. */
  billTotal: number;
  status: string | null;
  notes: string;
  updatedAt: string;
  /** Set when the entry is currently included in a (non-voided) payroll run.
   *  Surfaces a lock badge in the review UI; further status changes are
   *  blocked on the run side until the run is voided. */
  payrollRunId: string | null;
}

// Run an `.in()` lookup in chunks — thousands of ids in one GET overflow the
// URL, and a single response is still capped at 1000 rows.
async function selectInChunks(table: string, columns: string, column: string, ids: string[]): Promise<{ data: any[]; error: any }> {
  const CHUNK = 200;
  let all: any[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await supabase.from(table).select(columns).in(column, ids.slice(i, i + CHUNK));
    if (error) return { data: all, error };
    all = all.concat(data ?? []);
  }
  return { data: all, error: null };
}

export async function getAllStaffReviewEntries(): Promise<StaffEntryReviewRow[]> {
  // Supabase caps a select at 1000 rows; timesheet_entries is well past that,
  // so a single query silently dropped everything but the 1000 most recently
  // updated entries. Page through all of them.
  const PAGE = 1000;
  let data: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data: page, error } = await supabase
      .from("timesheet_entries")
      .select(`
        id, work_date, position, position_id, specialty_id, shift_id, first_name, last_name, email, employee_key, user_id, linked_to_id,
        job_sheet_id, job_id, invoice_line_id, timesheet_id, time_in1, time_out1, time_in2, time_out2,
        meal_break_1_minutes, meal_break_2_minutes,
        std_hours, ot_hours, dt_hours, total_hours, bill_total,
        status, notes, updated_at
      `)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) { console.error("[db] getAllStaffReviewEntries:", error); return []; }
    data = data.concat(page ?? []);
    if (!page || page.length < PAGE) break;
  }

  // Lookup: which entries are currently in a payroll run? Used to badge
  // them as locked in the review UI.
  const entryIds = data.map((r: any) => r.id);
  const payrollRunByEntry = new Map<string, string>();
  if (entryIds.length > 0) {
    const { data: pre, error: preErr } = await selectInChunks("payroll_run_entries", "timesheet_entry_id, payroll_run_id", "timesheet_entry_id", entryIds);
    if (preErr) { console.error("[db] getAllStaffReviewEntries payroll lookup:", preErr); }
    for (const r of pre) payrollRunByEntry.set((r as any).timesheet_entry_id, (r as any).payroll_run_id);
  }

  const jobIds = Array.from(new Set(data.map((r: any) => r.job_sheet_id).filter(Boolean))) as string[];
  const jobMap = new Map<string, { client: string; eventName: string; date: string }>();
  if (jobIds.length > 0) {
    const { data: jobs, error: jobsErr } = await selectInChunks("job_sheets", "id, client, event_name, date", "id", jobIds);
    if (jobsErr) { console.error("[db] getAllStaffReviewEntries jobs:", jobsErr); }
    for (const j of jobs as any[]) {
      jobMap.set(j.id, { client: j.client ?? "", eventName: j.event_name ?? "", date: j.date ?? "" });
    }
  }

  return data.map((r: any) => ({
    id: r.id,
    workDate: r.work_date ?? null,
    position: r.position ?? "",
    positionId: r.position_id ?? null,
    specialtyId: r.specialty_id ?? null,
    shiftId: r.shift_id ?? null,
    firstName: r.first_name ?? "",
    lastName: r.last_name ?? "",
    email: r.email ?? "",
    employeeKey: r.employee_key ?? null,
    linkedToId: r.linked_to_id ?? null,
    userId: r.user_id ?? null,
    jobSheetId: r.job_sheet_id ?? null,
    jobId: r.job_id ?? null,
    invoiceLineId: r.invoice_line_id ?? null,
    timesheetId: r.timesheet_id ?? null,
    jobClient: r.job_sheet_id ? jobMap.get(r.job_sheet_id)?.client ?? "" : "",
    jobEventName: r.job_sheet_id ? jobMap.get(r.job_sheet_id)?.eventName ?? "" : "",
    jobDate: r.job_sheet_id ? jobMap.get(r.job_sheet_id)?.date ?? "" : "",
    timeIn1: r.time_in1 ?? "",
    timeOut1: r.time_out1 ?? "",
    timeIn2: r.time_in2 ?? "",
    timeOut2: r.time_out2 ?? "",
    mealBreak1Minutes: Number(r.meal_break_1_minutes ?? 0),
    mealBreak2Minutes: Number(r.meal_break_2_minutes ?? 0),
    stdHours: Number(r.std_hours ?? 0),
    otHours: Number(r.ot_hours ?? 0),
    dtHours: Number(r.dt_hours ?? 0),
    totalHours: Number(r.total_hours ?? 0),
    billTotal: Number(r.bill_total ?? 0),
    status: r.status ?? null,
    notes: r.notes ?? "",
    updatedAt: r.updated_at ?? "",
    payrollRunId: payrollRunByEntry.get(r.id) ?? null,
  }));
}

export async function setEntryApproved(entryId: string): Promise<void> {
  const { error } = await supabase
    .from("timesheet_entries")
    .update({ status: "approved", updated_at: new Date().toISOString() })
    .eq("id", entryId);
  if (error) console.error("[db] setEntryApproved:", error);
}

// Phase 1 follow-up: flip an approved entry back to 'submitted' so it
// becomes editable again. Used by the bulk "Unlock for edit" action on
// the timekeeping grid. The freeze trigger (20260525d) permits this
// transition unless the entry is invoice-bound — caller pre-filters.
export async function setEntrySubmitted(entryId: string): Promise<void> {
  const { error } = await supabase
    .from("timesheet_entries")
    .update({ status: "submitted", updated_at: new Date().toISOString() })
    .eq("id", entryId);
  if (error) console.error("[db] setEntrySubmitted:", error);
}

// Canonical job_id-anchored helpers. The jobSheetId-keyed twins were removed
// with the Job Sheets decommission (2026-06-11).

export async function getPendingStaffEntriesByJobId(jobId: string): Promise<import("./types").TimeEntry[]> {
  const { data, error } = await supabase
    .from("timesheet_entries")
    .select("*")
    .eq("job_id", jobId)
    .is("timesheet_id", null)
    .eq("status", "submitted")
    .order("updated_at");
  if (error) { console.error("[db] getPendingStaffEntriesByJobId:", error); return []; }
  return (data ?? []).map(rowToTimeEntry);
}

export async function getApprovedEntriesForJobByJobId(jobId: string): Promise<import("./types").TimeEntry[]> {
  const { data, error } = await supabase
    .from("timesheet_entries")
    .select("*")
    .eq("job_id", jobId)
    .eq("status", "approved");
  if (error) { console.error("[db] getApprovedEntriesForJobByJobId:", error); return []; }
  return (data ?? []).map(rowToTimeEntry);
}

export async function getEntryCountsForJobByJobId(jobId: string): Promise<{ approved: number; pending: number }> {
  const [approved, pending] = await Promise.all([
    supabase.from("timesheet_entries").select("id", { count: "exact", head: true }).eq("job_id", jobId).eq("status", "approved"),
    supabase.from("timesheet_entries").select("id", { count: "exact", head: true }).eq("job_id", jobId).or("status.eq.submitted,status.is.null"),
  ]);
  if (approved.error) console.error("[db] getEntryCountsForJobByJobId (approved):", approved.error);
  if (pending.error)  console.error("[db] getEntryCountsForJobByJobId (pending):", pending.error);
  return { approved: approved.count ?? 0, pending: pending.count ?? 0 };
}

/**
 * Create-or-fetch a timesheet for a job_request.
 *
 * Lookup order:
 *   1. Existing timesheet with this job_id (handles backfilled rows that
 *      still carry their legacy `timesheet-jobsheet-…` id).
 *   2. Otherwise insert a new row with a job_id-derived id.
 */
export async function ensureTimesheetForJobRequest(
  jobId: string,
  opts: { jobTitle?: string } = {},
): Promise<string> {
  // 1. Reuse an existing timesheet already linked to this job.
  const existing = await supabase
    .from("timesheets")
    .select("id")
    .eq("job_id", jobId)
    .limit(1)
    .maybeSingle();
  if (existing.error) { console.error("[db] ensureTimesheetForJobRequest lookup:", existing.error); }
  if (existing.data?.id) return existing.data.id;

  // 2. None yet — create one. Stable id derived from job_id.
  const id = `timesheet-job-${jobId}`;
  const payload: Record<string, unknown> = {
    id,
    job_id: jobId,
    title: opts.jobTitle || "Timekeeping Sheet",
    hide_pay_columns: false,
  };
  const { error } = await supabase
    .from("timesheets")
    .upsert(payload, { onConflict: "id" });
  if (error) { console.error("[db] ensureTimesheetForJobRequest:", error); throw error; }
  return id;
}

// Live, per-job load of a timesheet + its entries — bypasses the global
// in-memory cache. `_loadAll` reads ALL timesheet_entries in one PostgREST
// query, which is capped at 1000 rows; once the table grew past that, large or
// recently-edited jobs silently lost rows on the timekeeping grid (POTUS showed
// 23 of 136), so saved entries looked missing and operators re-entered them,
// minting duplicates. A single job is far under the cap — query it straight
// from the DB so the grid is always complete and always fresh.
export async function loadTimesheetForJobLive(jobId: string): Promise<Timesheet | null> {
  // Header lives in the small `timesheets` table — reuse the cached row if this
  // session already has it, otherwise look it up live.
  const cached = _cache.timesheets.find((t) => t.jobId === jobId);
  let headerRow: any = cached
    ? { id: cached.id, job_sheet_id: cached.jobSheetId, job_id: cached.jobId, title: cached.title, hide_pay_columns: cached.hideBillColumns }
    : null;
  if (!headerRow) {
    const { data, error } = await supabase
      .from("timesheets")
      .select("id, job_sheet_id, job_id, title, hide_pay_columns")
      .eq("job_id", jobId)
      .maybeSingle();
    if (error) { console.error("[db] loadTimesheetForJobLive header:", error); return null; }
    headerRow = data ?? null;
  }
  if (!headerRow) return null;

  const { data: entries, error } = await supabase
    .from("timesheet_entries")
    .select("*")
    .eq("timesheet_id", headerRow.id)
    .order("sort_order", { ascending: true });
  if (error) { console.error("[db] loadTimesheetForJobLive entries:", error); return null; }

  const ts = rowToTimesheet(headerRow, entries ?? []);
  // Heal the shared cache too, so any other screen reading getTimesheets() for
  // this job sees the full, fresh set instead of the truncated one.
  _cache.timesheets = [..._cache.timesheets.filter((t) => t.id !== ts.id), ts];
  return ts;
}

export type DeleteEntriesResult = {
  deleted: string[];
  skipped: { id: string; reason: "approved" | "invoice-bound" | "payroll-locked" }[];
  error: unknown | null;
};

// Hard-delete timesheet entries by id. The grid's delete buttons previously only
// dropped rows from the local array + re-upserted the survivors via syncTimesheet
// — no DELETE was ever issued, so "deleted" rows persisted in the DB and
// reappeared on reload (which is why blank/duplicate cruft accumulated and manual
// cleanup never stuck).
//
// Lock enforcement lives HERE, checked against the live DB, on purpose — not in
// the client (a grid row may not carry payroll state, and "approved implies
// locked" is an unstated invariant) and not solely on the freeze trigger (it
// only blocks invoice-bound DELETEs, and its column list has drifted out of sync
// with the schema). We never delete a row that is approved, invoice-bound, or in
// a payroll run; those are returned in `skipped` so the UI can report + reload.
//
// #125: a person's two rows go together. Pass both ids; if either is refused,
// neither is deleted.
export function deleteTimesheetEntries(ids: string[]): Promise<DeleteEntriesResult> {
  return enqueueTimesheetWrite(() => deleteTimesheetEntriesNow(ids));
}

async function deleteTimesheetEntriesNow(ids: string[]): Promise<DeleteEntriesResult> {
  if (ids.length === 0) return { deleted: [], skipped: [], error: null };

  const { data: rows, error: readErr } = await supabase
    .from("timesheet_entries")
    .select("id, status, invoice_line_id, linked_to_id")
    .in("id", ids);
  if (readErr) { console.error("[db] deleteTimesheetEntries lock read:", readErr); return { deleted: [], skipped: [], error: readErr }; }

  const { data: pay, error: payErr } = await supabase
    .from("payroll_run_entries")
    .select("timesheet_entry_id")
    .in("timesheet_entry_id", ids);
  if (payErr) { console.error("[db] deleteTimesheetEntries payroll read:", payErr); return { deleted: [], skipped: [], error: payErr }; }
  const payrollLocked = new Set((pay ?? []).map((r: any) => r.timesheet_entry_id));

  const skipped: DeleteEntriesResult["skipped"] = [];
  const deletable: string[] = [];
  for (const r of (rows ?? []) as any[]) {
    if (r.status === "approved")       skipped.push({ id: r.id, reason: "approved" });
    else if (r.invoice_line_id)        skipped.push({ id: r.id, reason: "invoice-bound" });
    else if (payrollLocked.has(r.id))  skipped.push({ id: r.id, reason: "payroll-locked" });
    else deletable.push(r.id);
  }
  // A refused row holds back the other half of the same person's day.
  const groupOf = new Map(((rows ?? []) as any[]).map((r) => [r.id as string, (r.linked_to_id ?? r.id) as string]));
  const refusedGroups = new Map(skipped.map((x) => [groupOf.get(x.id), x.reason] as const));
  for (let i = deletable.length - 1; i >= 0; i--) {
    const reason = refusedGroups.get(groupOf.get(deletable[i]));
    if (reason) { skipped.push({ id: deletable[i], reason }); deletable.splice(i, 1); }
  }
  if (deletable.length === 0) return { deleted: [], skipped, error: null };

  const { error } = await supabase.from("timesheet_entries").delete().in("id", deletable);
  if (error) { console.error("[db] deleteTimesheetEntries:", error); return { deleted: [], skipped, error }; }
  return { deleted: deletable, skipped, error: null };
}

/** Flip the payroll daily-rules exemption on one job.
 *
 *  A targeted UPDATE rather than a field on the job form, because the form
 *  disables every input once the job leaves 'lead' status
 *  (`isLocked` in job-detail.tsx) — and the job this exists for, Connor's
 *  standing internal/generic job, is long past 'lead'. Routing it through
 *  the form would render a checkbox that can never be ticked.
 *
 *  Returns null on success, or a human-readable reason it failed. */
export async function setJobPayrollExempt(
  jobId: string,
  exempt: boolean,
): Promise<string | null> {
  const { error } = await supabase
    .from("job_requests")
    .update({ payroll_daily_rules_exempt: exempt })
    .eq("id", jobId);
  if (error) {
    console.error("[db] setJobPayrollExempt:", error);
    return "Could not save the change — try again.";
  }
  _cache.jobRequests = _cache.jobRequests.map((j) =>
    j.id === jobId ? { ...j, payrollDailyRulesExempt: exempt } : j
  );
  return null;
}

/** Flip the payroll daily-rules exemption on one timesheet entry.
 *
 *  Deliberately a targeted UPDATE rather than a field on the grid's
 *  autosave path. syncTimesheet only upserts AOS-managed rows
 *  (`user_id IS NULL`), so routing this through it would silently drop the
 *  change on every staff-submitted entry — and late arrivals, which are
 *  exactly what this flag is for, are frequently staff-submitted. A
 *  single-column update also avoids re-writing hours on an invoice-bound
 *  row, which the freeze trigger would reject.
 *
 *  Refuses entries already snapshotted into a payroll run: the run carries
 *  its own copy of the flag and its pay hours are already computed, so a
 *  late flip here would disagree with what's being paid. Void the run (or
 *  remove the entry from it) to change it.
 *
 *  Returns null on success, or a human-readable reason it was refused. */
export async function setEntryPayrollExempt(
  entryId: string,
  exempt: boolean,
): Promise<string | null> {
  const { data: existing, error: readErr } = await supabase
    .from("timesheet_entries")
    .select("id, payroll_run_id")
    .eq("id", entryId)
    .maybeSingle();
  if (readErr) {
    console.error("[db] setEntryPayrollExempt read:", readErr);
    return "Could not read the entry — try again.";
  }
  if (!existing) return "That entry no longer exists — reload the page.";
  if ((existing as any).payroll_run_id) {
    return `Locked by payroll run ${(existing as any).payroll_run_id}. Void the run to change this.`;
  }

  const { error } = await supabase
    .from("timesheet_entries")
    .update({ payroll_daily_rules_exempt: exempt })
    .eq("id", entryId);
  if (error) {
    console.error("[db] setEntryPayrollExempt update:", error);
    return "Could not save the change — try again.";
  }

  // Keep the shared cache in step so other screens reading getTimesheets()
  // don't show a stale value until the next full load.
  _cache.timesheets = _cache.timesheets.map((t) =>
    t.rows.some((r) => r.id === entryId)
      ? { ...t, rows: t.rows.map((r) => r.id === entryId ? { ...r, payrollDailyRulesExempt: exempt } : r) }
      : t
  );
  return null;
}

// ─── Timesheet write queue ────────────────────────────────────────────────────
// Every grid save rewrites the whole sheet, and saves used to run at the same
// time. With #125 that could double someone's hours: change line 2's shift and
// straight back, and the older save could land AFTER the delete and bring the
// second row back with its times. So saves and deletes run one at a time, in
// the order they were made. A save still waiting is replaced by a newer one for
// the same sheet, so fast typing doesn't build up a backlog.
type QueuedWrite = { sheetId: string | null; run: () => Promise<void> };
const timesheetWrites: QueuedWrite[] = [];
let timesheetWriteRunning = false;

function warnUnsaved(e: BeforeUnloadEvent) { e.preventDefault(); e.returnValue = ""; }

async function runTimesheetWrites() {
  if (timesheetWriteRunning) return;
  timesheetWriteRunning = true;
  if (typeof window !== "undefined") window.addEventListener("beforeunload", warnUnsaved);
  try {
    for (let next = timesheetWrites.shift(); next; next = timesheetWrites.shift()) {
      try { await next.run(); } catch (e) { console.error("[db] timesheet write failed:", e); }
    }
  } finally {
    timesheetWriteRunning = false;
    if (typeof window !== "undefined") window.removeEventListener("beforeunload", warnUnsaved);
  }
}

/** Run after every save already waiting; resolves with the result. */
function enqueueTimesheetWrite<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    timesheetWrites.push({ sheetId: null, run: () => fn().then(resolve, reject) });
    void runTimesheetWrites();
  });
}

/** Save the order of staff-app rows, which the sheet save deliberately skips
 *  (#128). Only the order is written. */
export function saveStaffRowOrder(rows: { id: string; sortOrder: number }[]): Promise<void> {
  if (rows.length === 0) return Promise.resolve();
  return enqueueTimesheetWrite(async () => {
    for (const r of rows) {
      const { error } = await supabase.from("timesheet_entries").update({ sort_order: r.sortOrder }).eq("id", r.id);
      if (error) console.error("[db] saveStaffRowOrder:", error);
    }
  });
}

function syncTimesheet(t: Timesheet) {
  // Upsert header (no rows column). job_sheet_id is no longer written —
  // legacy timesheets keep their stored value (upsert only touches the
  // columns provided here).
  supabase
    .from("timesheets")
    .upsert({
      id: t.id,
      job_id: t.jobId ?? null,
      title: t.title,
      // DB column kept as hide_pay_columns to avoid an extra migration;
      // the TS field is hideBillColumns since these are bill rates.
      hide_pay_columns: t.hideBillColumns,
    })
    .then(({ error }) => { if (error) console.error("[db] syncTimesheet header error:", error); });

  // Sync only AOS-managed entries (user_id IS NULL).
  // Staff-submitted entries (user_id set) are managed by their own approval flow.
  // The row's place in the WHOLE list is its saved order, so staff rows in
  // between keep their place too.
  const entryRows = t.rows
    .map((r, idx) => (r.userId ? null : timesheetEntryToRow(r, t.id, t.jobId ?? null, idx)))
    .filter((r): r is NonNullable<typeof r> => r !== null);
  if (entryRows.length === 0) return;

  const run = async () => {
    const { error } = await supabase.from("timesheet_entries").upsert(entryRows, { onConflict: "id" });
    if (error) {
      console.error("[db] syncTimesheet upsert entries error:", error);
      notifyTimesheetSaveError(error);
    } else {
      // A clean save re-arms the warning so a NEW failure later
      // in the session still alerts.
      timesheetSaveErrorWarned = false;
    }
  };
  const last = timesheetWrites[timesheetWrites.length - 1];
  if (last && last.sheetId === t.id) last.run = run;
  else timesheetWrites.push({ sheetId: t.id, run });
  void runTimesheetWrites();
}

// One alert per failure streak — the entries upsert re-fires on every edit,
// and a persistent failure (e.g. an FK violation) would otherwise stack an
// alert per keystroke. Postgres rejects the WHOLE batch on one bad row, so
// this is always worth interrupting the operator for: rows they believe are
// saved are not. (2026-06-11: Brent lost 39 of 59 entries this way, silently.)
let timesheetSaveErrorWarned = false;
function notifyTimesheetSaveError(error: unknown) {
  if (typeof window === "undefined" || timesheetSaveErrorWarned) return;
  timesheetSaveErrorWarned = true;
  const code = (error as any)?.code ? ` (code ${(error as any).code})` : "";
  // #125: the database refused the shape of the sheet — normally because someone
  // else changed the same people on another screen. Retrying won't help.
  if ((error as any)?.code === "23505" || (error as any)?.code === "23514") {
    alert(
      "⚠ Timesheet NOT saved" + code + ".\n\n"
      + "Someone else changed this timesheet while you had it open. Reload the page, "
      + "then make your last change again."
    );
    return;
  }
  alert(
    "⚠ Timesheet entries FAILED to save to the database" + code + ".\n\n"
    + "The rows on screen are NOT saved — if you leave this page they will be lost.\n\n"
    + "Try editing any row to retrigger the save. If this message keeps appearing, "
    + "screenshot it and contact IT before closing the tab."
  );
}

// ─── Employees ────────────────────────────────────────────────────────────────

export function getEmployees() { return _cache.employees; }
export function getDeletedEmployeeKeys() { return _cache.deletedEmployeeKeys; }

// setEmployees (bulk fire-and-forget) was removed 2026-06-12: it had no
// callers, and its un-awaited per-row sync was the same FK-race shape that
// lost Brent's entries. Use upsertEmployee (awaitable) or bulkUpsertEmployees.

export function upsertEmployee(input: EmployeeRecord): Promise<{ error: unknown | null }> {
  // The DB normalizes employment_type to Employee/Contractor on every write
  // (20261012a); mirror that here so the cache doesn't show a blank type the
  // database no longer has.
  const isEmployee = ["employee", "w2", "w-2", "w 2", "staff"].includes((input.employmentType ?? "").trim().toLowerCase());
  const row: EmployeeRecord = isEmployee
    ? { ...input, employmentType: "Employee", type: "staff" }
    : { ...input, employmentType: "Contractor", type: "contractor" };
  _cache.employees = [..._cache.employees.filter((r) => r.employeeKey !== row.employeeKey), row];
  // Returns the sync promise so callers that are about to write rows
  // referencing this employee_key (FK) can await the insert commit first.
  // Timekeeping's inline-create raced this against the timesheet_entries
  // upsert and lost entire autosave batches to 23503 (2026-06-11, Brent).
  return sync("employees", employeeToRow(row, false));
}

/** Update just these columns (Onboarding screen) — never a full-row upsert
 *  from a possibly stale cache copy. Keeps the cache entry in step. */
export async function patchEmployeeFields(
  employeeKey: string,
  patch: { email?: string; phone?: string; employmentType?: "Employee" | "Contractor"; fullName?: string; firstName?: string; lastName?: string },
): Promise<{ error: unknown | null }> {
  const row: Record<string, unknown> = {};
  if (patch.fullName !== undefined) row.full_name = patch.fullName.trim();
  if (patch.firstName !== undefined) row.first_name = patch.firstName.trim();
  if (patch.lastName !== undefined) row.last_name = patch.lastName.trim();
  if (patch.email !== undefined) row.email = patch.email.trim() || null;
  if (patch.phone !== undefined) row.phone = patch.phone.trim() || null;
  if (patch.employmentType !== undefined) row.employment_type = patch.employmentType;
  const { error } = await supabase.from("employees").update(row).eq("employee_key", employeeKey);
  if (error) return { error };
  _cache.employees = _cache.employees.map((e) => e.employeeKey !== employeeKey ? e : {
    ...e,
    ...(patch.fullName !== undefined ? { fullName: patch.fullName.trim() } : {}),
    ...(patch.firstName !== undefined ? { firstName: patch.firstName.trim() } : {}),
    ...(patch.lastName !== undefined ? { lastName: patch.lastName.trim() } : {}),
    ...(patch.email !== undefined ? { email: patch.email.trim() } : {}),
    ...(patch.phone !== undefined ? { phone: patch.phone.trim() } : {}),
    ...(patch.employmentType !== undefined
      ? { employmentType: patch.employmentType, type: patch.employmentType === "Employee" ? "staff" as const : "contractor" as const }
      : {}),
  });
  return { error: null };
}

/** Merge two employee records with the merge_employee DB function (admins
 *  only; moves all history, backs up and deletes the duplicate), then drop
 *  the duplicate from the cache and reload the kept record. */
export async function mergeEmployees(dupKey: string, keepKey: string): Promise<{ error: string | null; result?: any }> {
  const { data, error } = await supabase.rpc("merge_employee", { p_dup: dupKey, p_keep: keepKey });
  if (error) return { error: error.message };
  _cache.employees = _cache.employees.filter((e) => e.employeeKey !== dupKey);
  const { data: kept } = await supabase.from("employees").select("*").eq("employee_key", keepKey).maybeSingle();
  if (kept) _cache.employees = [..._cache.employees.filter((e) => e.employeeKey !== keepKey), rowToEmployee(kept)];
  return { error: null, result: data };
}

export function markEmployeeDeleted(employeeKey: string) {
  if (!_cache.deletedEmployeeKeys.includes(employeeKey)) _cache.deletedEmployeeKeys.push(employeeKey);
  _cache.employees = _cache.employees.filter((e) => e.employeeKey !== employeeKey);
  supabase
    .from("employees")
    .update({ is_deleted: true })
    .eq("employee_key", employeeKey)
    .then(({ error }) => { if (error) console.error("[db] markEmployeeDeleted error:", error); });
}

export async function bulkUpsertEmployees(rows: EmployeeRecord[]): Promise<{ inserted: number; errors: number }> {
  const BATCH = 100;
  let inserted = 0;
  let errors = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH).map((r) => employeeToRow(r, false));
    const { error, data } = await supabase.from("employees").upsert(batch, { onConflict: "employee_key" }).select("employee_key");
    if (error) {
      console.error("[db] bulkUpsertEmployees batch error:", error);
      errors += batch.length;
    } else {
      inserted += data?.length ?? batch.length;
    }
  }
  // Reload cache from Supabase so the UI reflects the full set
  const { data } = await fetchAllEmployees();
  if (data) {
    _cache.employees = data.filter((r: any) => !r.is_deleted).map(rowToEmployee);
    _cache.deletedEmployeeKeys = data.filter((r: any) => r.is_deleted).map((r: any) => r.employee_key);
  }
  return { inserted, errors };
}

// ─── Job Costing ──────────────────────────────────────────────────────────────

export function getJobCostingDrafts() { return _cache.jobCostingDrafts; }

export function setJobCostingDrafts(rows: JobCostingDraft[]) {
  _cache.jobCostingDrafts = rows;
  for (const r of rows) sync("job_costing_drafts", jobCostingToRow(r));
}

export function upsertJobCostingDraft(row: JobCostingDraft) {
  _cache.jobCostingDrafts = [..._cache.jobCostingDrafts.filter((r) => r.id !== row.id), row];
  sync("job_costing_drafts", jobCostingToRow(row));
}

// ─── Rate Card ────────────────────────────────────────────────────────────────

export function getRateRows() { return _cache.rateRows; }
export function getTerms() { return _cache.terms; }
export function getClientName() { return _cache.clientName; }
export function getRateCardProfiles() { return _cache.rateCardProfiles; }

export function setRateRows(rows: RateRow[]) {
  _cache.rateRows = rows;
  // app_rate_state write intentionally removed — deprecated for rate rows
}

export function setTerms(value: string) {
  _cache.terms = value;
  syncRateState("terms", value);
}

export function setClientName(value: string) {
  _cache.clientName = value;
  syncRateState("client_name", value);
}

export function upsertRateCardProfile(profile: RateCardProfile) {
  const next = [..._cache.rateCardProfiles.filter((r) => r.id !== profile.id), profile].sort(
    (a, b) => a.clientName.localeCompare(b.clientName)
  );
  _cache.rateCardProfiles = next;
  sync("rate_card_profiles", rateCardProfileToRow(profile));
  syncRateCardProfileRows(profile);
}

/** Copy a rate card for one job: same bill + pay rates, the job's client,
 *  and NO effective date (a dated client card can be picked by Auto for every
 *  unpinned job of that client). Pins the copy to the job when `jobId` is
 *  given. Awaited end to end so the pin never points at a missing card.
 *  Returns the new card id, or an error message. */
export async function copyRateCardForJob(opts: {
  sourceId: string;
  clientId: string | null;
  clientName: string;
  name: string;
  jobId?: string;
}): Promise<{ id: string } | { error: string }> {
  const [profRes, rowsRes, namesRes] = await Promise.all([
    supabase.from("rate_card_profiles").select("*").eq("id", opts.sourceId).maybeSingle(),
    supabase.from("rate_card_profile_rows").select("*").eq("profile_id", opts.sourceId).order("sort_order"),
    supabase.from("rate_card_profiles").select("name").eq("client_name", opts.clientName),
  ]);
  if (profRes.error || !profRes.data) return { error: "Could not read the rate card to copy." };
  if (rowsRes.error) return { error: "Could not read the rate card's rows." };
  const src = profRes.data;
  // Unique name per client (DB constraint: client_id + lower(name) + effective_date).
  const taken = new Set((namesRes.data ?? []).map((r: any) => String(r.name ?? "").trim().toLowerCase()));
  let name = opts.name.trim();
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${opts.name.trim()} (${n})`;
  const id = `ratecard-${Date.now()}`;
  const now = new Date().toISOString();
  const { error: insErr } = await supabase.from("rate_card_profiles").insert({
    id,
    client_id: opts.clientId,
    client_name: opts.clientName,
    name,
    effective_date: null,
    rows: src.rows,
    terms: src.terms,
    holiday_multiplier: src.holiday_multiplier ?? 2.0,
    created_at: now,
    updated_at: now,
  });
  if (insErr) {
    console.error("[db] copyRateCardForJob profile:", insErr);
    return { error: "Could not create the copy — try again." };
  }
  const newRows = (rowsRes.data ?? []).map((r: any, idx: number) => {
    const { id: _old, profile_id: _p, created_at: _c, updated_at: _u, ...rest } = r;
    return { ...rest, id: `${id}_${idx}`, profile_id: id };
  });
  if (newRows.length > 0) {
    const { error: rowErr } = await supabase.from("rate_card_profile_rows").insert(newRows);
    if (rowErr) {
      console.error("[db] copyRateCardForJob rows:", rowErr);
      await supabase.from("rate_card_profiles").delete().eq("id", id);
      return { error: "Could not copy the rate card's rows — try again." };
    }
  }
  const created = rowToRateCardProfile(
    { ...src, id, client_id: opts.clientId, client_name: opts.clientName, name, effective_date: null, created_at: now, updated_at: now },
    newRows,
  );
  _cache.rateCardProfiles = [..._cache.rateCardProfiles, created].sort(
    (a, b) => a.clientName.localeCompare(b.clientName),
  );
  if (opts.jobId) {
    const { error: pinErr } = await supabase
      .from("job_requests")
      .update({ rate_card_profile_id: id })
      .eq("id", opts.jobId);
    if (pinErr) {
      console.error("[db] copyRateCardForJob pin:", pinErr);
      return { error: "Copy made, but it couldn't be set on the job — pick it in Rate card and save." };
    }
    _cache.jobRequests = _cache.jobRequests.map((j) =>
      j.id === opts.jobId ? { ...j, rateCardProfileId: id } : j,
    );
  }
  return { id };
}

/** Jobs using a rate card: pinned to it, or quoted on it. `quoted` counts
 *  the ones past Lead or with a quote — changing the card changes their rates. */
export async function getRateCardUsage(profileId: string): Promise<{ jobs: number; quoted: number } | null> {
  const [jobsRes, quotesRes] = await Promise.all([
    supabase.from("job_requests").select("id, status").eq("rate_card_profile_id", profileId),
    supabase.from("quotes").select("job_request_id, linked_job_request_id").eq("rate_card_profile_id", profileId),
  ]);
  if (jobsRes.error || quotesRes.error) return null;
  const all = new Set<string>();
  const quoted = new Set<string>();
  for (const j of jobsRes.data ?? []) {
    all.add(j.id);
    if (j.status && j.status !== "lead") quoted.add(j.id);
  }
  for (const q of quotesRes.data ?? []) {
    const jid = q.job_request_id ?? q.linked_job_request_id;
    if (!jid) continue;
    all.add(jid);
    quoted.add(jid);
  }
  return { jobs: all.size, quoted: quoted.size };
}

function syncRateCardProfileRows(profile: RateCardProfile) {
  supabase
    .from("rate_card_profile_rows")
    .delete()
    .eq("profile_id", profile.id)
    .then(() => {
      const rows = profile.rows
        .filter((row) => row.specialtyId)
        .map((row, idx) => ({
          id: `${profile.id}_${idx}`,
          profile_id: profile.id,
          specialty_id: row.specialtyId!,
          hourly:    row.hourly,
          day:       row.day,
          ot_rate:   row.otRate,
          dt_rate:   row.dtRate,
          // Pay rates — admin-only, never rendered to client. Default 0.
          pay_hourly:  row.payHourly  ?? 0,
          pay_ot_rate: row.payOtRate ?? 0,
          pay_dt_rate: row.payDtRate ?? 0,
          ot_after:  row.otAfter,
          dt_after:  row.dtAfter,
          travel:    row.travel,
          show:      row.show,
          sort_order: idx,
        }));
      if (rows.length > 0) {
        supabase.from("rate_card_profile_rows").insert(rows).then(({ error }) => {
          if (error) console.error("[db] syncRateCardProfileRows insert error:", error.message);
        });
      }
    });
}

// ─── Row → Type mappers ───────────────────────────────────────────────────────

function rowToCalendarEvent(r: any): CalendarEvent {
  return {
    id: r.id,
    source: r.source ?? "",
    clientId: r.client_id ?? undefined,
    client: r.client ?? "",
    eventName: r.event_name ?? "",
    venue: r.venue ?? "",
    venueAddress: r.venue_address ?? undefined,
    city: r.city ?? undefined,
    state: r.state ?? undefined,
    cityState: r.city_state ?? "",
    googleMapsLink: r.google_maps_link ?? undefined,
    startDate: r.start_date ?? "",
    endDate: r.end_date ?? "",
    startTime: r.start_time ?? "",
    endTime: r.end_time ?? "",
    notes: r.notes ?? "",
    status: r.status ?? "",
    lead: r.lead ?? undefined,
    hands: r.hands ?? undefined,
    linkedJobRequestId: r.linked_job_request_id ?? undefined,
  };
}

function rowToQuote(r: any, lineRows: any[] = []): QuoteDraft {
  return {
    id: r.id,
    clientId: r.client_id ?? undefined,
    client: r.client ?? "",
    eventName: r.event_name ?? "",
    venue: r.venue ?? "",
    cityState: r.city_state ?? "",
    startDate: r.start_date ?? "",
    endDate: r.end_date ?? "",
    startTime: r.start_time ?? "",
    endTime: r.end_time ?? "",
    total: r.total ?? 0,
    deposit: r.deposit ?? 0,
    depositPct: r.deposit_pct ?? undefined,
    status: r.status ?? null,
    notes: r.notes ?? "",
    lines: lineRows.map(rowToQuoteLine),
    terms: r.terms ?? "",
    linkedJobRequestId: r.linked_job_request_id ?? undefined,
    linkedJobSheetId: r.linked_job_sheet_id ?? undefined,
    timesheetSummary: r.timesheet_summary ?? undefined,
    signatureName: r.signature_name ?? undefined,
    signedAt: r.signed_at ?? undefined,
    signedBy: r.signed_by ?? undefined,
    rateCardProfileId: r.rate_card_profile_id ?? undefined,
    holidayMultiplier: r.holiday_multiplier != null ? Number(r.holiday_multiplier) : 2.0,
    preparedByName: r.prepared_by_name ?? undefined,
    preparedByTitle: r.prepared_by_title ?? undefined,
    // New fields from quote rewrite Phase A:
    isDraft: r.is_draft ?? true,
    jobRequestId: r.job_request_id ?? undefined,
    parentQuoteId: r.parent_quote_id ?? undefined,
    quoteNo: r.quote_no ?? undefined,
    revisionNo: r.revision_no ?? 1,
    issuedAt: r.issued_at ?? undefined,
    issuedBy: r.issued_by ?? undefined,
    supersededAt: r.superseded_at ?? undefined,
    supersededBy: r.superseded_by ?? undefined,
    createdAt: r.created_at ?? undefined,
    updatedAt: r.updated_at ?? undefined,
    createdBy: r.created_by ?? undefined,
    updatedBy: r.updated_by ?? undefined,
  };
}

function rowToInvoice(r: any, lineRows: any[] = []): InvoiceDraft {
  return {
    id: r.id,
    quoteId: r.quote_id ?? "",
    invoiceNo: r.invoice_no ?? "",
    issueDate: r.issue_date ?? "",
    dueDate: r.due_date ?? "",
    poNo: r.po_no ?? "",
    billTo: r.bill_to ?? "",
    clientId: r.client_id ?? undefined,
    client: r.client ?? "",
    eventName: r.event_name ?? "",
    venue: r.venue ?? "",
    cityState: r.city_state ?? "",
    lines: lineRows.map(rowToInvoiceLine),
    subtotal: r.subtotal ?? 0,
    deposit: r.deposit ?? 0,
    amountDue: r.amount_due ?? 0,
    terms: r.terms ?? "",
    notes: r.notes ?? "",
    status: r.status ?? null,
    paidAmount: r.paid_amount ?? 0,
    rateCardProfileId: r.rate_card_profile_id ?? undefined,
    holidayMultiplier: r.holiday_multiplier != null ? Number(r.holiday_multiplier) : 2.0,
    linkedJobSheetId: r.linked_job_sheet_id ?? undefined,
    timesheetSummary: r.timesheet_summary ?? undefined,
    // Phase C rewrite columns
    isDraft: r.is_draft ?? true,
    invoiceType: r.invoice_type ?? undefined,
    jobRequestId: r.job_request_id ?? undefined,
    sourceQuoteId: r.source_quote_id ?? undefined,
    sourceQuoteCode: r.source_quote_code ?? undefined,
    parentInvoiceId: r.parent_invoice_id ?? undefined,
    coveredDates: r.covered_dates ?? undefined,
    revisionNo: r.revision_no ?? 1,
    depositApplied: r.deposit_applied ?? 0,
    creditsApplied: r.credits_applied ?? 0,
    issuedAt: r.issued_at ?? undefined,
    issuedBy: r.issued_by ?? undefined,
    sentAt: r.sent_at ?? undefined,
    sentBy: r.sent_by ?? undefined,
    paidAt: r.paid_at ?? undefined,
    paidBy: r.paid_by ?? undefined,
    supersededAt: r.superseded_at ?? undefined,
    supersededBy: r.superseded_by ?? undefined,
    voidedAt: r.voided_at ?? undefined,
    voidedBy: r.voided_by ?? undefined,
    voidReason: r.void_reason ?? undefined,
    createdAt: r.created_at ?? undefined,
    updatedAt: r.updated_at ?? undefined,
    createdBy: r.created_by ?? undefined,
    updatedBy: r.updated_by ?? undefined,
  };
}

function rowToJobRequest(r: any): JobRequest {
  return {
    id: r.id,
    clientId: r.client_id ?? undefined,
    client: r.client ?? "",
    eventName: r.event_name ?? "",
    venue: r.venue ?? "",
    venueAddress: r.venue_address ?? "",
    venueAddress2: r.venue_address_2 ?? undefined,
    venueZip: r.venue_zip ?? undefined,
    city: r.city ?? "",
    state: r.state ?? "",
    cityState: r.city_state ?? "",
    receivedDate: r.received_date ?? "",
    requestDate: r.request_date ?? "",
    endDate: r.end_date ?? undefined,
    startTime: r.start_time ?? "",
    endTime: r.end_time ?? "",
    expectedHours: r.expected_hours ?? undefined,
    addToCalendar: r.add_to_calendar ?? undefined,
    status: r.status ?? "",
    notes: r.notes ?? "",
    attachmentNames: r.attachment_names ?? [],
    packetNotes: r.packet_notes ?? "",
    jobNo: r.job_no ?? undefined,
    eventAbbr: r.event_abbr ?? undefined,
    rateCardProfileId: r.rate_card_profile_id ?? undefined,
    payrollDailyRulesExempt: !!r.payroll_daily_rules_exempt,
  };
}

function rowToJobSheet(r: any, workerRows: any[] = []): JobSheet {
  return {
    id: r.id,
    sourceEventId: r.source_event_id ?? undefined,
    title: r.title ?? "",
    client: r.client ?? "",
    eventName: r.event_name ?? "",
    venue: r.venue ?? "",
    venueAddress: r.venue_address ?? undefined,
    city: r.city ?? undefined,
    state: r.state ?? undefined,
    cityState: r.city_state ?? "",
    googleMapsLink: r.google_maps_link ?? undefined,
    date: r.date ?? "",
    callTime: r.call_time ?? "",
    notes: r.notes ?? "",
    attachmentNames: r.attachment_names ?? [],
    workers: workerRows.map(rowToJobSheetWorker),
  };
}

function rowToJobSheetWorker(r: any): import("./types").JobSheetWorker {
  return {
    employeeKey: r.employee_key ?? "",
    fullName: r.full_name ?? "",
    firstName: r.first_name ?? "",
    lastName: r.last_name ?? "",
    stateCode: r.state_code ?? "",
    phone: r.phone ?? "",
    email: r.email ?? "",
    role: r.role ?? "",
    confirmed: r.confirmed ?? false,
  };
}

function rowToTimesheet(r: any, entries: any[]): Timesheet {
  return {
    id: r.id,
    jobSheetId: r.job_sheet_id ?? "",
    jobId: r.job_id ?? null,
    title: r.title ?? "",
    hideBillColumns: r.hide_pay_columns ?? false,
    rows: entries
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map(rowToTimeEntry),
  };
}

function rowToTimeEntry(r: any): import("./types").TimeEntry {
  return {
    id: r.id,
    position: r.position ?? "",
    firstName: r.first_name ?? "",
    lastName: r.last_name ?? "",
    phone: r.phone ?? "",
    email: r.email ?? "",
    workDate: r.work_date ?? undefined,
    endDate:  r.end_date  ?? undefined,
    timeIn1: r.time_in1 ?? "",
    timeOut1: r.time_out1 ?? "",
    timeIn2: r.time_in2 ?? "",
    timeOut2: r.time_out2 ?? "",
    lunchMinutes: r.lunch_minutes ?? 30,
    mealBreak1Minutes: r.meal_break_1_minutes ?? undefined,
    mealBreak2Minutes: r.meal_break_2_minutes ?? undefined,
    stdHours: Number(r.std_hours ?? 0),
    otHours: Number(r.ot_hours ?? 0),
    dtHours: Number(r.dt_hours ?? 0),
    totalHours: Number(r.total_hours ?? 0),
    // Billing rates — renamed from std_rate/ot_rate/dt_rate/total_pay in
    // migration 20260528b. NOT pay rates. #57: a missing rate reads as 0
    // ("Rate TBD" on screen), never as an invented $35/52/70.
    billStdRate: Number(r.bill_std_rate ?? 0) || 0,
    billOtRate: Number(r.bill_ot_rate ?? 0) || 0,
    billDtRate: Number(r.bill_dt_rate ?? 0) || 0,
    billOtAfter: r.bill_ot_after == null ? null : Number(r.bill_ot_after),
    billDtAfter: r.bill_dt_after == null ? null : Number(r.bill_dt_after),
    billTotal: Number(r.bill_total ?? 0),
    employeeKey: r.employee_key ?? null,
    linkedToId: r.linked_to_id ?? null,
    userId: r.user_id ?? null,
    status: r.status ?? null,
    sortOrder: r.sort_order ?? 0,
    createdAt: r.created_at ?? undefined,
    jobId: r.job_id ?? null,
    invoiceLineId: r.invoice_line_id ?? null,
    shiftId: r.shift_id ?? null,
    positionId: r.position_id ?? null,
    specialtyId: r.specialty_id ?? null,
    isHoliday: !!r.is_holiday,
    holidayMultiplier: r.holiday_multiplier == null ? null : Number(r.holiday_multiplier),
    // Staff-app finalization signal (read-only here; the staff app writes it,
    // AOS never clobbers it — timesheetEntryToRow omits the column).
    staffFinalized: !!r.staff_finalized,
    staffFinalizedAt: r.staff_finalized_at ?? null,
    // Payroll daily-rules exemption. Like staff_finalized, this is read here
    // but NOT written by timesheetEntryToRow — it has its own targeted write
    // (setEntryPayrollExempt) so it also works on staff-submitted rows, which
    // syncTimesheet deliberately skips.
    payrollDailyRulesExempt: !!r.payroll_daily_rules_exempt,
    payrollRunId: r.payroll_run_id ?? null,
  };
}

/** When an entry has a position_id but no specialty_id, fall back to
 *  the first `show=true` specialty under that position from the cached
 *  catalog. Prevents the orphan-line $0 bug seen on Connor's CCMF job
 *  where entries with NULL specialty_id couldn't resolve to a rate-card
 *  row at invoice-pull time and silently billed nothing.
 *
 *  Rate-neutral for jobs whose rate card has identical rates across all
 *  specialties under a position (the common case). Operators can still
 *  override via the cascading dropdown. */
export function defaultSpecialtyIdForPosition(positionId: string | null | undefined): string | null {
  if (!positionId) return null;
  const candidates = _cache.specialties
    .filter((s) => s.positionId === positionId && s.isActive !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return candidates[0]?.id ?? null;
}

function timesheetEntryToRow(
  e: import("./types").TimeEntry,
  timesheetId: string,
  jobId: string | null,
  sortOrder: number,
) {
  // Auto-fill specialty_id when missing. If the operator didn't pick
  // one (manual row add, legacy import path, etc.) we default rather
  // than letting NULL flow through to invoice-pull time.
  // NOTE: job_sheet_id is no longer written (Job Sheets decommissioned
  // 2026-06-11). Existing legacy entries keep their stored value because
  // the upsert's conflict-update only touches the columns listed here.
  const resolvedSpecialtyId =
    e.specialtyId ?? defaultSpecialtyIdForPosition(e.positionId ?? null);
  return {
    id: e.id,
    timesheet_id: timesheetId,
    job_id: jobId,
    shift_id: e.shiftId ?? null,
    position_id: e.positionId ?? null,
    specialty_id: resolvedSpecialtyId,
    is_holiday: !!e.isHoliday,
    holiday_multiplier: e.holidayMultiplier ?? null,
    employee_key: e.employeeKey ?? null,
    linked_to_id: e.linkedToId ?? null,   // #125: line 2's own row
    user_id: e.userId ?? null,
    position: e.position,
    first_name: e.firstName,
    last_name: e.lastName,
    phone: e.phone,
    email: e.email,
    work_date: e.workDate ?? null,
    end_date:  e.endDate  ?? null,
    time_in1: e.timeIn1,
    time_out1: e.timeOut1,
    time_in2: e.timeIn2,
    time_out2: e.timeOut2,
    // Keep legacy lunch_minutes synced with meal_break_1_minutes during the soak
    lunch_minutes: e.mealBreak1Minutes ?? e.lunchMinutes,
    meal_break_1_minutes: e.mealBreak1Minutes ?? null,
    meal_break_2_minutes: e.mealBreak2Minutes ?? null,
    std_hours: e.stdHours,
    ot_hours: e.otHours,
    dt_hours: e.dtHours,
    total_hours: e.totalHours,
    bill_std_rate: e.billStdRate,
    bill_ot_rate:  e.billOtRate,
    bill_dt_rate:  e.billDtRate,
    bill_ot_after: e.billOtAfter ?? null,
    bill_dt_after: e.billDtAfter ?? null,
    bill_total:    e.billTotal,
    sort_order: sortOrder,
    status: e.status ?? null,
    updated_at: new Date().toISOString(),
  };
}

function rowToEmployee(r: any): EmployeeRecord {
  return {
    employeeKey: r.employee_key,
    employeeId: r.employee_id ?? undefined,
    fullName: r.full_name ?? "",
    firstName: r.first_name ?? "",
    lastName: r.last_name ?? "",
    payrollName: r.payroll_name ?? undefined,
    preferredName: r.preferred_name ?? undefined,
    status: r.status ?? undefined,
    workerCategory: r.worker_category ?? undefined,
    positionStatus: r.position_status ?? undefined,
    employmentType: r.employment_type ?? undefined,
    type: r.employment_type === "Employee" ? "staff" : "contractor",
    city: r.city ?? undefined,
    state: r.state ?? undefined,
    stateCode: r.state_code ?? undefined,
    zip: r.zip ?? undefined,
    email: r.email ?? undefined,
    phone: r.phone ?? undefined,
    address: r.address ?? undefined,  // street address; legacy full address lives in r.address_donotuse (not mapped)
    notes: r.notes ?? undefined,
    profilePicture: r.profile_picture ?? undefined,
    source: r.source ?? undefined,
    hireDate: r.hire_date ?? undefined,
    // Pay-rate override (admin-only, never client-facing). NULL = use rate card.
    payStdRate: r.pay_std_rate == null ? null : Number(r.pay_std_rate),
    payOtRate:  r.pay_ot_rate  == null ? null : Number(r.pay_ot_rate),
    payDtRate:  r.pay_dt_rate  == null ? null : Number(r.pay_dt_rate),
    ripplingEmployeeId: r.rippling_employee_id == null ? null : Number(r.rippling_employee_id),
    appliedAt: r.applied_at ? String(r.applied_at).slice(0, 10) : undefined,
    jotformSubmissionId: r.jotform_submission_id ?? undefined,
    smsConsent: r.sms_consent ?? null,
    paychexWorkerId: r.paychex_worker_id ?? undefined,
    paychexInvitedAt: r.paychex_invited_at ?? undefined,
    applicationContact: r.application_contact ?? null,
  };
}

function rowToJobCosting(r: any): JobCostingDraft {
  return {
    id: r.id,
    title: r.title ?? "",
    client: r.client ?? "",
    eventName: r.event_name ?? "",
    venue: r.venue ?? "",
    cityState: r.city_state ?? "",
    linkedJobRequestId: r.linked_job_request_id ?? undefined,
    linkedQuoteId: r.linked_quote_id ?? undefined,
    linkedJobSheetId: r.linked_job_sheet_id ?? undefined,
    linkedTimesheetId: r.linked_timesheet_id ?? undefined,
    linkedRateCardProfileId: r.linked_rate_card_profile_id ?? undefined,
    payrollBurden: r.payroll_burden ?? 0.15,
    overheadPerHour: r.overhead_per_hour ?? 3,
    targetMargin: r.target_margin ?? 0.25,
    otPayMultiplier: r.ot_pay_multiplier ?? 1.5,
    dtPayMultiplier: r.dt_pay_multiplier ?? 2.0,
    otBillMultiplier: r.ot_bill_multiplier ?? 1.5,
    dtBillMultiplier: r.dt_bill_multiplier ?? 2.0,
    minimumHours: r.minimum_hours ?? 5,
    billedExpenses: r.billed_expenses ?? 0,
    rentals: r.rentals ?? 0,
    passThroughMarkupRevenue: r.pass_through_markup_revenue ?? 0,
    actualTravel: r.actual_travel ?? 0,
    actualHotels: r.actual_hotels ?? 0,
    actualPerDiem: r.actual_per_diem ?? 0,
    actualEquipment: r.actual_equipment ?? 0,
    actualOtherCosts: r.actual_other_costs ?? 0,
    actualRevenueCollected: r.actual_revenue_collected ?? 0,
    estimatedJobCost: r.estimated_job_cost ?? 0,
    lines: r.lines ?? [],
    createdAt: r.created_at ?? new Date().toISOString(),
    updatedAt: r.updated_at ?? new Date().toISOString(),
  };
}

function rowToRateRow(pr: any): RateRow {
  const specialty = _cache.specialties.find((s) => s.id === pr.specialty_id);
  const position = specialty ? _cache.positions.find((p) => p.id === specialty.positionId) : null;
  return {
    specialtyId: pr.specialty_id,
    department: position?.name ?? "",
    position:   position?.name ?? "",
    specialty:  specialty?.name ?? "",
    hourly:   pr.hourly   ?? 0,
    day:      pr.day      ?? 0,
    otRate:   pr.ot_rate  ?? 0,
    dtRate:   pr.dt_rate  ?? 0,
    // Pay rates (admin-only, never client-facing). Default 0 means "not set".
    payHourly: Number(pr.pay_hourly  ?? 0),
    payOtRate: Number(pr.pay_ot_rate ?? 0),
    payDtRate: Number(pr.pay_dt_rate ?? 0),
    // OT/DT premium is opt-in per role. NULL on either column means
    // "no bucket at this tier." Old hardcoded 8/12 defaults were removed
    // 2026-06-06 — they were a silent footgun.
    otAfter:  (pr.ot_after ?? "none") as import("../rates/defaults").TriggerOption,
    dtAfter:  (pr.dt_after ?? "none") as import("../rates/defaults").TriggerOption,
    travel:   pr.travel   ?? 0,
    show:     pr.show     ?? true,
  };
}

function rowToRateCardProfile(r: any, profileRows: any[]): RateCardProfile {
  const rows = profileRows.length > 0
    ? profileRows.map(rowToRateRow)
    : (r.rows ?? []);   // fallback to JSONB for profiles not yet migrated
  return {
    id: r.id,
    clientId: r.client_id ?? undefined,
    clientName: r.client_name ?? "",
    name: r.name ?? "Standard",
    effectiveDate: r.effective_date ?? undefined,
    rows,
    terms: r.terms ?? "",
    holidayMultiplier: r.holiday_multiplier != null ? Number(r.holiday_multiplier) : 2.0,
    createdAt: r.created_at ?? new Date().toISOString(),
    updatedAt: r.updated_at ?? new Date().toISOString(),
  };
}

// ─── Type → Row mappers ───────────────────────────────────────────────────────

function calendarEventToRow(e: CalendarEvent, isDeleted: boolean) {
  const profile = _cache.eventProfiles[e.id];
  return {
    id: e.id,
    source: e.source,
    client_id: e.clientId ?? null,
    client: e.client,
    event_name: e.eventName,
    venue: e.venue,
    venue_address: e.venueAddress ?? null,
    city: e.city ?? null,
    state: e.state ?? null,
    city_state: e.cityState,
    google_maps_link: e.googleMapsLink ?? null,
    start_date: e.startDate,
    end_date: e.endDate,
    start_time: e.startTime,
    end_time: e.endTime,
    notes: e.notes,
    status: e.status,
    lead: e.lead ?? null,
    hands: e.hands ?? null,
    linked_job_request_id: e.linkedJobRequestId ?? null,
    is_deleted: isDeleted,
    profile_notes: profile?.notes ?? null,
    profile_attachment_names: profile?.attachmentNames ?? [],
  };
}

function rowToQuoteLine(r: any): import("./types").QuoteLine {
  return {
    serviceKey:   r.service_key  ?? "",
    qty:          r.qty          ?? 0,
    crewCount:    r.crew_count   ?? r.qty ?? 1,
    hours:        r.hours        ?? 0,
    otHours:      r.ot_hours     ?? 0,
    dtHours:      r.dt_hours     ?? 0,
    travel:       r.travel       ?? 0,
    baseHourly:   r.base_hourly  ?? 0,
    baseDay:      r.base_day     ?? 0,
    otRate:       r.ot_rate      ?? 0,
    dtRate:       r.dt_rate      ?? 0,
    rule:         r.rule         ?? "",
    total:        r.total        ?? 0,
    positionId:   r.position_id  ?? undefined,
    specialtyId:  r.specialty_id ?? undefined,
    department:   r.department   ?? undefined,
    specialty:    r.specialty    ?? undefined,
    shiftId:      r.shift_id     ?? undefined,
    quoteDate:    r.quote_date   ?? undefined,
    endDate:      r.end_date     ?? undefined,
    startTime:    r.start_time   ?? undefined,
    endTime:      r.end_time     ?? undefined,
    rateMode:     r.rate_mode    ?? undefined,
  };
}

function rowToInvoiceLine(r: any): import("./types").QuoteLine {
  return rowToQuoteLine(r);
}

function invoiceLineToRow(invoiceId: string, l: import("./types").QuoteLine, index: number) {
  return {
    id:            `${invoiceId}_${index}`,
    invoice_id:    invoiceId,
    sort_order:    index,
    service_key:   l.serviceKey,
    qty:           l.qty,
    hours:         l.hours,
    travel:        l.travel,
    base_hourly:   l.baseHourly,
    base_day:      l.baseDay,
    ot_rate:       l.otRate,
    dt_rate:       l.dtRate,
    rule:          l.rule,
    total:         l.total,
    position_id:   l.positionId  ?? null,
    specialty_id:  l.specialtyId ?? null,
    department:    l.department  ?? null,
    specialty:     l.specialty   ?? null,
    shift_id:      l.shiftId     ?? null,
    quote_date:    l.quoteDate   ?? null,
    end_date:      l.endDate     ?? null,
    start_time:    l.startTime   ?? null,
    end_time:      l.endTime     ?? null,
    rate_mode:     l.rateMode    ?? null,
  };
}

function syncInvoiceLines(invoiceId: string, lines: import("./types").QuoteLine[]) {
  supabase
    .from("invoice_lines")
    .delete()
    .eq("invoice_id", invoiceId)
    .then(({ error }) => {
      if (error) {
        const msg = JSON.stringify({
          message: (error as any).message ?? null,
          code: (error as any).code ?? null,
          details: (error as any).details ?? null,
          hint: (error as any).hint ?? null,
          invoiceId,
        });
        console.error(`[db] delete invoice_lines error: ${msg}`);
        return;
      }
      if (lines.length === 0) return;
      supabase
        .from("invoice_lines")
        .insert(lines.map((l, i) => invoiceLineToRow(invoiceId, l, i)))
        .then(({ error: e2 }) => {
          if (e2) {
            const msg = JSON.stringify({
              message: (e2 as any).message ?? null,
              code: (e2 as any).code ?? null,
              details: (e2 as any).details ?? null,
              hint: (e2 as any).hint ?? null,
              invoiceId,
              lineCount: lines.length,
            });
            console.error(`[db] insert invoice_lines error: ${msg}`);
          }
        });
    });
}

function invoiceToRow(inv: InvoiceDraft) {
  return {
    id: inv.id,
    quote_id: inv.quoteId,
    invoice_no: inv.invoiceNo,
    issue_date: inv.issueDate,
    due_date: inv.dueDate,
    po_no: inv.poNo,
    bill_to: inv.billTo,
    client_id: inv.clientId ?? null,
    client: inv.client,
    event_name: inv.eventName,
    venue: inv.venue,
    city_state: inv.cityState,
    subtotal: inv.subtotal,
    deposit: inv.deposit,
    amount_due: inv.amountDue,
    terms: inv.terms,
    notes: inv.notes,
    status: inv.status,
    paid_amount: inv.paidAmount,
    rate_card_profile_id: inv.rateCardProfileId ?? null,
    linked_job_sheet_id: inv.linkedJobSheetId ?? null,
    timesheet_summary: inv.timesheetSummary ?? null,
  };
}

function jobRequestToRow(j: JobRequest) {
  return {
    id: j.id,
    client_id: j.clientId ?? null,
    client: j.client,
    event_name: j.eventName,
    venue: j.venue,
    venue_address: j.venueAddress,
    venue_address_2: j.venueAddress2 ?? null,
    venue_zip: j.venueZip ?? null,
    city: j.city,
    state: j.state,
    city_state: j.cityState,
    received_date: j.receivedDate || null,
    request_date: j.requestDate,
    end_date: j.endDate ?? null,
    start_time: j.startTime,
    end_time: j.endTime,
    expected_hours: j.expectedHours ?? null,
    add_to_calendar: j.addToCalendar ?? null,
    status: j.status,
    notes: j.notes,
    attachment_names: j.attachmentNames,
    packet_notes: j.packetNotes,
    job_no: j.jobNo ?? null,
    event_abbr: j.eventAbbr ?? null,
    rate_card_profile_id: j.rateCardProfileId ?? null,
    payroll_daily_rules_exempt: !!j.payrollDailyRulesExempt,
  };
}

// timesheetToRow is no longer used — replaced by syncTimesheet()

function employeeToRow(e: EmployeeRecord, isDeleted: boolean) {
  return {
    employee_key: e.employeeKey,
    employee_id: e.employeeId ?? null,
    full_name: e.fullName,
    first_name: e.firstName ?? null,
    last_name: e.lastName ?? null,
    payroll_name: e.payrollName ?? null,
    preferred_name: e.preferredName ?? null,
    status: e.status ?? null,
    worker_category: e.workerCategory ?? null,
    position_status: e.positionStatus ?? null,
    employment_type: e.employmentType ?? null,
    // type is derived from employment_type — not stored separately
    city: e.city ?? null,
    state: e.state ?? null,
    state_code: e.stateCode ?? null,
    zip: e.zip ?? null,
    email: e.email ?? null,
    phone: e.phone ?? null,
    address: e.address ?? null,
    notes: e.notes ?? null,
    profile_picture: e.profilePicture ?? null,
    source: e.source ?? null,
    hire_date: e.hireDate ?? null,
    // Pay-rate override columns. Sent as null when undefined so writes
    // from screens that don't touch payroll don't clobber overrides set
    // elsewhere — wait, they would clobber. Use ?? null on intentional
    // fields only. employeeToRow gets called on every save, so the
    // override must be round-tripped through the form. EmployeeRecord
    // carries it (rowToEmployee reads it), so screens that don't show
    // the field still pass the existing value through unchanged.
    pay_std_rate: e.payStdRate ?? null,
    pay_ot_rate:  e.payOtRate  ?? null,
    pay_dt_rate:  e.payDtRate  ?? null,
    rippling_employee_id: e.ripplingEmployeeId ?? null,
    is_deleted: isDeleted,
  };
}

function jobCostingToRow(j: JobCostingDraft) {
  return {
    id: j.id,
    title: j.title,
    client: j.client,
    event_name: j.eventName,
    venue: j.venue,
    city_state: j.cityState,
    linked_job_request_id: j.linkedJobRequestId ?? null,
    linked_quote_id: j.linkedQuoteId ?? null,
    linked_job_sheet_id: j.linkedJobSheetId ?? null,
    linked_timesheet_id: j.linkedTimesheetId ?? null,
    linked_rate_card_profile_id: j.linkedRateCardProfileId ?? null,
    payroll_burden: j.payrollBurden,
    overhead_per_hour: j.overheadPerHour,
    target_margin: j.targetMargin,
    ot_pay_multiplier: j.otPayMultiplier,
    dt_pay_multiplier: j.dtPayMultiplier,
    ot_bill_multiplier: j.otBillMultiplier,
    dt_bill_multiplier: j.dtBillMultiplier,
    minimum_hours: j.minimumHours,
    billed_expenses: j.billedExpenses,
    rentals: j.rentals,
    pass_through_markup_revenue: j.passThroughMarkupRevenue,
    actual_travel: j.actualTravel,
    actual_hotels: j.actualHotels,
    actual_per_diem: j.actualPerDiem,
    actual_equipment: j.actualEquipment,
    actual_other_costs: j.actualOtherCosts,
    actual_revenue_collected: j.actualRevenueCollected,
    estimated_job_cost: j.estimatedJobCost,
    lines: j.lines,
    created_at: j.createdAt,
    updated_at: j.updatedAt,
  };
}

function rateCardProfileToRow(p: RateCardProfile) {
  return {
    id: p.id,
    client_id: p.clientId ?? null,
    client_name: p.clientName,
    name: p.name ?? "Standard",
    effective_date: p.effectiveDate ?? null,
    rows: p.rows,
    terms: p.terms,
    holiday_multiplier: p.holidayMultiplier ?? 2.0,
    created_at: p.createdAt,
    updated_at: p.updatedAt,
  };
}

// ─── Positions ────────────────────────────────────────────────────────────────

function rowToPosition(r: any): Position {
  return {
    id: r.id,
    name: r.name ?? "",
    sortOrder: r.sort_order ?? 0,
    isActive: r.is_active ?? true,
    ripplingEarningType: r.rippling_earning_type ?? null,
  };
}

export function getPositions(): Position[] {
  return _cache.positions;
}

export function upsertPosition(position: Position): void {
  const idx = _cache.positions.findIndex((p) => p.id === position.id);
  if (idx >= 0) _cache.positions[idx] = position;
  else _cache.positions = [..._cache.positions, position].sort((a, b) => a.sortOrder - b.sortOrder);
  sync("positions", {
    id: position.id,
    name: position.name,
    sort_order: position.sortOrder,
    is_active: position.isActive,
    rippling_earning_type: position.ripplingEarningType ?? null,
  });
}

export function deletePosition(id: string): void {
  // Soft-delete: mark inactive so existing records keep their position label
  const pos = _cache.positions.find((p) => p.id === id);
  if (!pos) return;
  const updated = { ...pos, isActive: false };
  _cache.positions = _cache.positions.filter((p) => p.id !== id);
  sync("positions", {
    id: updated.id,
    name: updated.name,
    sort_order: updated.sortOrder,
    is_active: false,
  });
}

// ─── Specialties ──────────────────────────────────────────────────────────────

function rowToSpecialty(r: any): Specialty {
  return {
    id: r.id,
    positionId: r.position_id,
    name: r.name ?? "",
    sortOrder: r.sort_order ?? 0,
    isActive: r.is_active ?? true,
    ripplingEarningType: r.rippling_earning_type ?? null,
  };
}

export function getSpecialties(): Specialty[] {
  return _cache.specialties;
}

export function getSpecialtiesByPosition(positionId: string): Specialty[] {
  return _cache.specialties
    .filter((s) => s.positionId === positionId)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export function upsertSpecialty(specialty: Specialty): void {
  const idx = _cache.specialties.findIndex((s) => s.id === specialty.id);
  if (idx >= 0) _cache.specialties[idx] = specialty;
  else _cache.specialties = [..._cache.specialties, specialty].sort((a, b) => a.sortOrder - b.sortOrder);
  sync("specialties", {
    id: specialty.id,
    position_id: specialty.positionId,
    name: specialty.name,
    sort_order: specialty.sortOrder,
    is_active: specialty.isActive,
    rippling_earning_type: specialty.ripplingEarningType ?? null,
  });
}

export function deleteSpecialty(id: string): void {
  const s = _cache.specialties.find((x) => x.id === id);
  if (!s) return;
  _cache.specialties = _cache.specialties.filter((x) => x.id !== id);
  sync("specialties", {
    id: s.id,
    position_id: s.positionId,
    name: s.name,
    sort_order: s.sortOrder,
    is_active: false,
  });
}

// ─── Clients ─────────────────────────────────────────────────────────────────

function rowToClient(r: any): Client {
  return {
    id: r.id,
    name: r.name ?? "",
    code: r.code ?? undefined,
    contactName: r.contact_name ?? undefined,
    billTo: r.bill_to ?? undefined,
    email: r.email ?? undefined,
    phone: r.phone ?? undefined,
    address: r.address ?? undefined,
    city: r.city ?? undefined,
    state: r.state ?? undefined,
    zip: r.zip ?? undefined,
    notes: r.notes ?? undefined,
    isActive: r.is_active ?? true,
  };
}

export function getClients(): Client[] {
  return _cache.clients;
}

export function upsertClient(c: Client): void {
  const idx = _cache.clients.findIndex((x) => x.id === c.id);
  const previous = idx >= 0 ? _cache.clients[idx] : null;
  const oldName = previous?.name ?? "";
  const nameChanged = previous !== null && oldName !== c.name;

  if (idx >= 0) _cache.clients[idx] = c;
  else _cache.clients = [..._cache.clients, c].sort((a, b) => a.name.localeCompare(b.name));
  sync("clients", {
    id: c.id, name: c.name, code: c.code ?? null,
    contact_name: c.contactName ?? null, bill_to: c.billTo ?? null,
    email: c.email ?? null, phone: c.phone ?? null,
    address: c.address ?? null, city: c.city ?? null, state: c.state ?? null,
    zip: c.zip ?? null, notes: c.notes ?? null, is_active: c.isActive,
  });

  if (nameChanged) {
    // Cascade name change to legacy text columns on all tables that still carry
    // the denormalized `client` field for backward compat.
    const textTables = [
      { table: "quotes",             col: "client" },
      { table: "invoices",           col: "client" },
      { table: "job_requests",       col: "client" },
      { table: "calendar_events",    col: "client" },
      { table: "job_sheets",         col: "client" },
      { table: "job_costing_drafts", col: "client" },
      { table: "rate_card_profiles", col: "client_name" },
    ];
    for (const { table, col } of textTables) {
      supabase.from(table).update({ [col]: c.name }).eq(col, oldName).then(({ error }) => {
        if (error) console.error(`[db] upsertClient cascade error on ${table}.${col}:`, error);
      });
    }
    // Refresh in-memory caches so UI reflects the rename without a reload.
    _cache.quotes = _cache.quotes.map((r) => r.client === oldName ? { ...r, client: c.name } : r);
    _cache.invoiceDrafts = _cache.invoiceDrafts.map((r) => r.client === oldName ? { ...r, client: c.name } : r);
    _cache.jobRequests = _cache.jobRequests.map((r) => r.client === oldName ? { ...r, client: c.name } : r);
    _cache.manualEvents = _cache.manualEvents.map((r) => r.client === oldName ? { ...r, client: c.name } : r);
    _cache.jobSheets = _cache.jobSheets.map((r) => r.client === oldName ? { ...r, client: c.name } : r);
    _cache.jobCostingDrafts = _cache.jobCostingDrafts.map((r) => r.client === oldName ? { ...r, client: c.name } : r);
    _cache.rateCardProfiles = _cache.rateCardProfiles.map((r) => r.clientName === oldName ? { ...r, clientName: c.name } : r);
  }
}

export async function mergeClients(sourceId: string, targetId: string): Promise<string | null> {
  const source = _cache.clients.find((c) => c.id === sourceId);
  const target = _cache.clients.find((c) => c.id === targetId);
  if (!source || !target) return "Client not found.";
  const tables = [
    { table: "quotes",             col: "client" },
    { table: "invoices",           col: "client" },
    { table: "job_requests",       col: "client" },
    { table: "calendar_events",    col: "client" },
    { table: "job_sheets",         col: "client" },
    { table: "job_costing_drafts", col: "client" },
    { table: "rate_card_profiles", col: "client_name" },
  ];
  for (const { table, col } of tables) {
    const { error } = await supabase.from(table).update({ [col]: target.name }).eq(col, source.name);
    if (error) return `Failed updating ${table}: ${error.message}`;
  }
  // Also reassign client_id on normalized tables
  await supabase.from("job_requests").update({ client_id: target.id }).eq("client_id", source.id);
  await supabase.from("rate_card_profiles").update({ client_id: target.id }).eq("client_id", source.id);
  await supabase.from("quotes").update({ client_id: target.id }).eq("client_id", source.id);
  await supabase.from("calendar_events").update({ client_id: target.id }).eq("client_id", source.id);
  await supabase.from("invoices").update({ client_id: target.id }).eq("client_id", source.id);
  // Refresh in-memory caches (clientId + denormalized name) so the UI
  // reflects the merge without a page reload
  const reassign = <T,>(rows: T[], nameField: "client" | "clientName"): T[] =>
    rows.map((r: any) => {
      if (r.clientId !== source.id && r[nameField] !== source.name) return r;
      const next = { ...r };
      if (next.clientId === source.id) next.clientId = target.id;
      if (next[nameField] === source.name) next[nameField] = target.name;
      return next;
    });
  _cache.quotes = reassign(_cache.quotes, "client");
  _cache.invoiceDrafts = reassign(_cache.invoiceDrafts, "client");
  _cache.jobRequests = reassign(_cache.jobRequests, "client");
  _cache.manualEvents = reassign(_cache.manualEvents, "client");
  _cache.jobSheets = reassign(_cache.jobSheets, "client");
  _cache.jobCostingDrafts = reassign(_cache.jobCostingDrafts, "client");
  _cache.rateCardProfiles = reassign(_cache.rateCardProfiles, "clientName");
  // Soft-delete source
  _cache.clients = _cache.clients.filter((c) => c.id !== sourceId);
  sync("clients", { id: sourceId, name: source.name, is_active: false });
  return null;
}
