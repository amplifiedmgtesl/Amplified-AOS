"use client";

// Build the HealthContext once for a given job_request, then run every
// registered check synchronously over it. Single batched I/O hop.

import { supabase } from "@/lib/supabase/client";
import { loadJobRequestDays, loadCrewNeedsForRequest } from "@/lib/storage/job-request-days";
import { loadAssignmentsForRequest } from "@/lib/storage/job-request-assignments";
import { loadShifts } from "@/lib/storage/job-request-shifts";
import { loadQuotes, resolveRateCardForJob } from "@/lib/store/quotes";
import { loadInvoices } from "@/lib/store/invoices";
import { getRateCardProfiles, getSpecialties } from "@/lib/store/db";
import type { JobRequest, TimeEntry } from "@/lib/store/types";
import type { CaptureLite, Finding, HealthContext, HealthEmployee } from "./types";
import { loadComponentMap, loadPayrollExportSettings } from "@/lib/store/payroll-export-settings";
import { CHECKS } from "./registry";

async function loadTimesheetEntriesForJob(jobId: string): Promise<TimeEntry[]> {
  const { data, error } = await supabase
    .from("timesheet_entries")
    .select("*")
    .eq("job_id", jobId);
  if (error) {
    console.error("[job-health] loadTimesheetEntriesForJob:", error);
    return [];
  }
  // Minimal row→TimeEntry mapping — checks only read a handful of fields.
  return (data ?? []).map((r: any) => ({
    id: r.id,
    position: r.position ?? "",
    firstName: r.first_name ?? "",
    lastName: r.last_name ?? "",
    phone: r.phone ?? "",
    email: r.email ?? "",
    workDate: r.work_date ?? undefined,
    endDate: r.end_date ?? undefined,
    timeIn1: r.time_in1 ?? "",
    timeOut1: r.time_out1 ?? "",
    timeIn2: r.time_in2 ?? "",
    timeOut2: r.time_out2 ?? "",
    lunchMinutes: r.lunch_minutes ?? 0,
    mealBreak1Minutes: r.meal_break_1_minutes ?? 0,
    mealBreak2Minutes: r.meal_break_2_minutes ?? 0,
    stdHours: Number(r.std_hours ?? 0),
    otHours: Number(r.ot_hours ?? 0),
    dtHours: Number(r.dt_hours ?? 0),
    totalHours: Number(r.total_hours ?? 0),
    billStdRate: Number(r.bill_std_rate ?? 0),
    billOtRate: Number(r.bill_ot_rate ?? 0),
    billDtRate: Number(r.bill_dt_rate ?? 0),
    billOtAfter: r.bill_ot_after,
    billDtAfter: r.bill_dt_after,
    billTotal: Number(r.bill_total ?? 0),
    employeeKey: r.employee_key ?? null,
    linkedToId: r.linked_to_id ?? null,
    userId: r.user_id ?? null,
    status: r.status ?? null,
    sortOrder: r.sort_order ?? 0,
    createdAt: r.created_at,
    jobId: r.job_id ?? null,
    invoiceLineId: r.invoice_line_id ?? null,
    shiftId: r.shift_id ?? null,
    positionId: r.position_id ?? null,
    specialtyId: r.specialty_id ?? null,
    isHoliday: r.is_holiday ?? false,
    holidayMultiplier: r.holiday_multiplier,
  } as TimeEntry));
}

// Which kiosk punches were captured for these entries. Chunked so a big job
// can't hit the request size / 1000-row limits.
async function loadCapturesForEntries(entryIds: string[]): Promise<CaptureLite[]> {
  const out: CaptureLite[] = [];
  for (let i = 0; i < entryIds.length; i += 200) {
    const { data, error } = await supabase
      .from("timesheet_captures")
      .select("timesheet_entry_id, actual_in1, actual_out1, actual_in2, actual_out2")
      .in("timesheet_entry_id", entryIds.slice(i, i + 200));
    if (error) {
      console.error("[job-health] loadCapturesForEntries:", error);
      return out;
    }
    for (const r of data ?? []) {
      out.push({
        timesheetEntryId: r.timesheet_entry_id,
        in1: !!r.actual_in1, out1: !!r.actual_out1, in2: !!r.actual_in2, out2: !!r.actual_out2,
      });
    }
  }
  return out;
}

// Payroll ID + employment type for the people on this job, straight from the
// DB (not the app cache) so a Payroll ID added a moment ago counts.
async function loadEmployeesForHealth(keys: string[]): Promise<Map<string, HealthEmployee>> {
  const m = new Map<string, HealthEmployee>();
  const ids = [...new Set(keys.filter(Boolean))];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("employees")
      .select("employee_key, full_name, first_name, last_name, rippling_employee_id, employment_type")
      .in("employee_key", ids.slice(i, i + 200));
    if (error) {
      console.error("[job-health] loadEmployeesForHealth:", error);
      throw error; // caller turns this into payrollDataLoaded = false
    }
    for (const r of data ?? []) {
      m.set(r.employee_key, {
        name: (r.full_name || [r.first_name, r.last_name].filter(Boolean).join(" ") || r.employee_key).trim(),
        payrollId: r.rippling_employee_id == null ? null : Number(r.rippling_employee_id),
        employmentType: r.employment_type ?? null,
      });
    }
  }
  return m;
}

export async function buildHealthContext(jobRequest: JobRequest): Promise<HealthContext> {
  const jobId = jobRequest.id;
  const [
    days,
    crewNeeds,
    assignments,
    shifts,
    rateCardLite,
    quotes,
    invoices,
    timesheetEntries,
  ] = await Promise.all([
    loadJobRequestDays(jobId),
    loadCrewNeedsForRequest(jobId),
    loadAssignmentsForRequest(jobId),
    loadShifts(jobId),
    resolveRateCardForJob(jobId).catch(() => null),
    loadQuotes({ jobRequestId: jobId, hideSuperseded: true }),
    loadInvoices({ jobRequestId: jobId, hideSupersededAndVoid: true }),
    loadTimesheetEntriesForJob(jobId),
  ]);

  const employeeKeys = [
    ...assignments.map((a) => a.employeeKey ?? ""),
    ...timesheetEntries.map((e) => e.employeeKey ?? ""),
  ];
  const [employeesByKey, payrollComponents, payrollSettings] = await Promise.all([
    loadEmployeesForHealth(employeeKeys).catch(() => null),
    loadComponentMap().catch(() => null),
    loadPayrollExportSettings().catch(() => null),
  ]);

  // The lightweight rate card returned by resolveRateCardForJob doesn't carry
  // the typed RateRow array — look the full profile up from the in-memory
  // cache for that shape. Falls back to null if cache miss.
  const profiles = getRateCardProfiles();
  const rateCard = rateCardLite ? profiles.find((p) => p.id === rateCardLite.id) ?? null : null;
  const rateCardSource: HealthContext["rateCardSource"] = jobRequest.rateCardProfileId
    ? "job_override"
    : rateCard
    ? "effective_lookup"
    : "none";

  const captures = await loadCapturesForEntries(timesheetEntries.map((e) => e.id));

  return {
    jobRequest,
    days,
    crewNeeds,
    assignments,
    shifts,
    rateCard,
    rateCardSource,
    quotes,
    invoices,
    timesheetEntries,
    specialties: getSpecialties(),
    captures,
    now: new Date(),
    employeesByKey: employeesByKey ?? new Map(),
    payrollComponents,
    payrollCompanyId: payrollSettings ? payrollSettings.companyId : null,
    payrollDataLoaded: employeesByKey != null,
  };
}

export async function runHealthChecks(jobRequest: JobRequest): Promise<{
  ctx: HealthContext;
  findings: Finding[];
}> {
  const ctx = await buildHealthContext(jobRequest);
  const findings: Finding[] = [];
  for (const check of CHECKS) {
    try {
      findings.push(...check(ctx));
    } catch (e) {
      console.error("[job-health] check threw:", e);
    }
  }
  return { ctx, findings };
}

// Sibling for callers that only know the job_request id (banners on
// quote/invoice/timekeeping pages). Loads the job row first, then runs.
export async function runHealthChecksByJobId(jobId: string): Promise<{
  ctx: HealthContext;
  findings: Finding[];
} | null> {
  const { data, error } = await supabase
    .from("job_requests")
    .select("*")
    .eq("id", jobId)
    .maybeSingle();
  if (error || !data) {
    if (error) console.error("[job-health] runHealthChecksByJobId:", error);
    return null;
  }
  const jobRequest: JobRequest = {
    id: data.id,
    clientId: data.client_id ?? undefined,
    client: data.client ?? "",
    eventName: data.event_name ?? "",
    venue: data.venue ?? "",
    venueAddress: data.venue_address ?? "",
    venueAddress2: data.venue_address_2 ?? undefined,
    venueZip: data.venue_zip ?? undefined,
    city: data.city ?? "",
    state: data.state ?? "",
    cityState: data.city_state ?? "",
    receivedDate: data.received_date ?? "",
    requestDate: data.request_date ?? "",
    endDate: data.end_date ?? "",
    startTime: data.start_time ?? "",
    endTime: data.end_time ?? "",
    expectedHours: data.expected_hours ?? undefined,
    addToCalendar: data.add_to_calendar ?? undefined,
    status: data.status ?? "",
    notes: data.notes ?? "",
    attachmentNames: Array.isArray(data.attachment_names) ? data.attachment_names : [],
    packetNotes: data.packet_notes ?? "",
    jobNo: data.job_no ?? undefined,
    eventAbbr: data.event_abbr ?? undefined,
    rateCardProfileId: data.rate_card_profile_id ?? undefined,
  };
  return runHealthChecks(jobRequest);
}
