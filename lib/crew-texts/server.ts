/**
 * lib/crew-texts/server.ts
 *
 * Server side of the crew texts: the job page link, PPE links, and sending
 * the invite, booked, PPE, payroll-setup and evening-before texts from their
 * templates (Maintenance → Message Templates, Type Text). Service role.
 */

import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendSms } from "@/lib/notifications/send-sms";
import { sendEmail, type SendEmailResult } from "@/lib/notifications/send-email";
import { getConfig } from "@/lib/notifications/config";
import { domainOf } from "@/lib/messages/threads";
import { formatPhone, phoneKey } from "@/lib/dialpad/events";
import { latestThreadForPhone } from "@/lib/dialpad/server";
import { createThread, touchThread, type ThreadRow } from "@/lib/messages/threads-server";
import { buildValues, type ShiftRow } from "@/lib/messages/values";
import { fillTemplate, type FillValues } from "@/lib/messages/fill";
import { clockLabel, clockMinutes, isLeadPosition, jobPageMissing, jobTimeZone, missingSentence, randomCode } from "./logic";

// ── Links ───────────────────────────────────────────────────────────────

/**
 * Where the crew's links point: amplified-aos.com on prod, dev.amplified-aos.com
 * for the dev branch, else a feature preview's own address.
 */
export function siteUrl(): string {
  if (process.env.PUBLIC_SITE_URL) return process.env.PUBLIC_SITE_URL.replace(/\/$/, "");
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "dev") return "https://dev.amplified-aos.com";
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_BRANCH_URL) return `https://${process.env.VERCEL_BRANCH_URL}`;
  return "https://amplified-aos.com";
}

/** Shown in texts without "https://" (shorter; phones still make it a link). */
export function shortLink(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

/**
 * The number crew text: the Crew department's. Until 220-239-8755 is moved
 * into Dialpad it's the main line (CREW_SMS_NUMBER overrides).
 */
export function crewSmsNumber(): string {
  return (process.env.CREW_SMS_NUMBER || "7402675936").replace(/\D/g, "").slice(-10);
}

/** The job's own email address: mail to it lands in Messages on that job. */
export function jobEmailAddress(shareCode: string): string {
  return `job-${shareCode.toLowerCase()}@${domainOf(getConfig().fromEmail)}`;
}

export async function ensureShareCode(jobId: string): Promise<string> {
  const { data } = await supabaseAdmin.from("job_requests").select("share_code").eq("id", jobId).single();
  if (data?.share_code) return data.share_code as string;
  for (let i = 0; i < 5; i++) {
    const code = randomCode(6);
    const { error } = await supabaseAdmin.from("job_requests").update({ share_code: code }).eq("id", jobId).is("share_code", null);
    if (!error) {
      const { data: again } = await supabaseAdmin.from("job_requests").select("share_code").eq("id", jobId).single();
      if (again?.share_code) return again.share_code as string;
    }
  }
  throw new Error("Couldn't make a job page link");
}

export async function ensurePpeToken(employeeKey: string): Promise<string> {
  const { data } = await supabaseAdmin.from("employees").select("ppe_token").eq("employee_key", employeeKey).limit(1);
  const have = (data ?? [])[0]?.ppe_token as string | undefined;
  if (have) return have;
  for (let i = 0; i < 5; i++) {
    const t = randomCode(10);
    const { error } = await supabaseAdmin.from("employees").update({ ppe_token: t }).eq("employee_key", employeeKey).is("ppe_token", null);
    if (!error) {
      const { data: again } = await supabaseAdmin.from("employees").select("ppe_token").eq("employee_key", employeeKey).limit(1);
      const got = (again ?? [])[0]?.ppe_token as string | undefined;
      if (got) return got;
    }
  }
  throw new Error("Couldn't make a PPE link");
}

export async function jobLink(jobId: string): Promise<string> {
  return `${siteUrl()}/job/${await ensureShareCode(jobId)}`;
}

export async function ppeLink(employeeKey: string): Promise<string> {
  return `${siteUrl()}/ppe/${await ensurePpeToken(employeeKey)}`;
}

// ── PPE ─────────────────────────────────────────────────────────────────

export async function currentPpe(): Promise<{ version: number; body: string } | null> {
  const { data } = await supabaseAdmin.from("ppe_versions").select("version, body").order("version", { ascending: false }).limit(1);
  const r = (data ?? [])[0] as any;
  return r ? { version: r.version, body: r.body } : null;
}

/** Of these people, the ones who acknowledged this PPE version. */
export async function ackedSet(employeeKeys: string[], version: number): Promise<Set<string>> {
  if (!employeeKeys.length) return new Set();
  const { data } = await supabaseAdmin.from("ppe_acks").select("employee_key").eq("version", version).in("employee_key", employeeKeys);
  return new Set((data ?? []).map((r: any) => r.employee_key as string));
}

// ── Job context ─────────────────────────────────────────────────────────

export interface CrewPerson {
  /** "" for someone invited who isn't in AOS yet. */
  employee_key: string;
  first_name: string | null;
  preferred_name: string | null;
  last_name: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  paychex_worker_id: string | null;
}

export interface CrewRow {
  id: string;
  dayId: string;
  eventDate: string;
  employeeKey: string;
  position: string;
  /** Minutes after midnight, job time. */
  arrival: number | null;
  /** Their own planned start ("HH:MM"), when set on Assigned Crew. */
  plannedIn: string | null;
  bookedTextAt: string | null;
  dayTextAt: string | null;
  coming: string | null;
}

export interface JobContext {
  job: any;
  tz: string;
  days: { id: string; event_date: string; call_time: string | null; start_time: string | null; end_time: string | null }[];
  rows: CrewRow[];
  people: Map<string, CrewPerson>;
  /** Leads by day id (name + phone); "" key = anyone leading on any day. */
  leads: Map<string, { name: string; phone: string }[]>;
}

const PERSON_COLS = "employee_key, first_name, preferred_name, last_name, full_name, email, phone, paychex_worker_id";

export async function loadPeople(keys: string[]): Promise<Map<string, CrewPerson>> {
  const out = new Map<string, CrewPerson>();
  const uniq = [...new Set(keys.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 200) {
    const { data } = await supabaseAdmin.from("employees").select(PERSON_COLS).in("employee_key", uniq.slice(i, i + 200));
    for (const r of (data ?? []) as any[]) if (!out.has(r.employee_key)) out.set(r.employee_key, r);
  }
  return out;
}

export function personName(p: CrewPerson | undefined): string {
  if (!p) return "";
  return (p.full_name || [p.preferred_name || p.first_name, p.last_name].filter(Boolean).join(" ")).trim();
}

export async function loadJobContext(jobId: string): Promise<JobContext | null> {
  const { data: job } = await supabaseAdmin.from("job_requests").select("*").eq("id", jobId).single();
  if (!job) return null;
  const { data: dayRows } = await supabaseAdmin
    .from("job_request_days")
    .select("id, event_date, call_time, start_time, end_time")
    .eq("job_request_id", jobId)
    .order("event_date");
  const days = ((dayRows ?? []) as any[]).filter((d) => d.event_date);
  const dayById = new Map(days.map((d) => [d.id, d]));
  const rows: CrewRow[] = [];
  const posName = new Map<string, string>();
  if (days.length) {
    const { data: asg } = await supabaseAdmin
      .from("job_request_assignments")
      .select("id, job_request_day_id, employee_key, position_id, planned_in1, booked_text_at, day_text_at, coming")
      .in("job_request_day_id", days.map((d) => d.id));
    const list = ((asg ?? []) as any[]).filter((a) => a.employee_key);
    const posIds = [...new Set(list.map((a) => a.position_id).filter(Boolean))];
    if (posIds.length) {
      const { data: pos } = await supabaseAdmin.from("positions").select("id, name").in("id", posIds);
      for (const p of (pos ?? []) as any[]) posName.set(p.id, p.name);
    }
    for (const a of list) {
      const d = dayById.get(a.job_request_day_id);
      if (!d) continue;
      rows.push({
        id: a.id,
        dayId: d.id,
        eventDate: d.event_date,
        employeeKey: a.employee_key,
        position: posName.get(a.position_id) ?? "",
        arrival: clockMinutes(a.planned_in1) ?? clockMinutes(d.call_time) ?? clockMinutes(d.start_time) ?? clockMinutes(job.start_time),
        plannedIn: a.planned_in1 ?? null,
        bookedTextAt: a.booked_text_at,
        dayTextAt: a.day_text_at,
        coming: a.coming,
      });
    }
  }
  const people = await loadPeople(rows.map((r) => r.employeeKey));
  const leads = new Map<string, { name: string; phone: string }[]>();
  for (const r of rows) {
    if (!isLeadPosition(r.position)) continue;
    const p = people.get(r.employeeKey);
    const lead = { name: personName(p), phone: p?.phone ? formatPhone(p.phone) : "" };
    for (const k of [r.dayId, ""]) {
      const list = leads.get(k) ?? [];
      if (!list.some((x) => x.name === lead.name)) list.push(lead);
      leads.set(k, list);
    }
  }
  return { job, tz: jobTimeZone(job.timezone, job.state), days, rows, people, leads };
}

/** A person's shifts on the job, for [dates] and [items]. */
export function shiftsFor(ctx: JobContext, employeeKey: string | null): ShiftRow[] {
  const rows = employeeKey ? ctx.rows.filter((r) => r.employeeKey === employeeKey) : [];
  if (!employeeKey) {
    return ctx.days.map((d) => ({ event_date: d.event_date, call_time: d.call_time, start_time: d.start_time, end_time: d.end_time }));
  }
  return rows.map((r) => {
    const d = ctx.days.find((x) => x.id === r.dayId)!;
    return { event_date: r.eventDate, call_time: d?.call_time, start_time: d?.start_time, end_time: d?.end_time, position: r.position, planned_in: r.plannedIn };
  });
}

/** What the crew page still needs ("" when it's ready for booked and evening-before texts). */
export function jobNotReady(ctx: JobContext): string {
  return missingSentence(jobPageMissing(ctx.job, ctx.days));
}

export async function companyRow(): Promise<{ companyName: string; phone: string; email: string; website: string } | null> {
  const { data } = await supabaseAdmin.from("company_settings").select("company_name, phone, email, website").limit(1);
  const c = (data ?? [])[0] as any;
  return c ? { companyName: c.company_name ?? "", phone: c.phone ?? "", email: c.email ?? "", website: c.website ?? "" } : null;
}

/** Lead name and phone for a day; the office when there's no lead. */
export function leadFor(ctx: JobContext, dayId: string | null, company: { phone: string } | null): { name: string; phone: string } {
  const list = (dayId ? ctx.leads.get(dayId) : null) ?? ctx.leads.get("") ?? [];
  if (list.length) return list[0];
  return { name: "the office", phone: company?.phone ? formatPhone(company.phone) : "" };
}

// ── Templates ───────────────────────────────────────────────────────────

export async function templateFull(key: string): Promise<{ id: string; subject: string; body: string; itemLine: string } | null> {
  const { data } = await supabaseAdmin.from("message_templates").select("id, subject, body, item_line, is_active").eq("key", key).limit(1);
  const t = (data ?? [])[0] as any;
  return t && t.is_active !== false && String(t.body ?? "").trim() ? { id: t.id, subject: t.subject ?? "", body: t.body ?? "", itemLine: t.item_line ?? "" } : null;
}

export async function templateBody(key: string): Promise<{ id: string; body: string } | null> {
  const { data } = await supabaseAdmin.from("message_templates").select("id, body, is_active").eq("key", key).limit(1);
  const t = (data ?? [])[0] as any;
  return t && t.is_active !== false ? { id: t.id, body: t.body ?? "" } : null;
}

export function fillFor(
  body: string,
  ctx: JobContext,
  person: CrewPerson | null,
  extra: FillValues,
  company: { companyName: string; phone: string; email: string; website: string } | null,
  shifts?: ShiftRow[],
) {
  const { values } = buildValues({
    person: person ? { first_name: person.first_name, preferred_name: person.preferred_name, last_name: person.last_name, full_name: person.full_name, email: person.email, phone: person.phone } : null,
    job: ctx.job,
    shifts: shifts ?? shiftsFor(ctx, person?.employee_key ?? null),
    company,
  });
  return fillTemplate({ subject: "", body, itemLine: "" }, { ...values, city: ctx.job.city ?? "", ...extra }, [], { keepLines: true });
}

/** An email template filled for one person: subject, body, and a line per shift at [items]. */
export function fillEmailFor(
  tpl: { subject: string; body: string; itemLine: string },
  ctx: JobContext,
  person: CrewPerson | null,
  extra: FillValues,
  company: { companyName: string; phone: string; email: string; website: string } | null,
  shifts?: ShiftRow[],
) {
  const { values, items } = buildValues({
    person: person ? { first_name: person.first_name, preferred_name: person.preferred_name, last_name: person.last_name, full_name: person.full_name, email: person.email, phone: person.phone } : null,
    job: ctx.job,
    shifts: shifts ?? shiftsFor(ctx, person?.employee_key || null),
    company,
  });
  return fillTemplate(tpl, { ...values, city: ctx.job.city ?? "", ...extra }, items);
}

// ── Sending ─────────────────────────────────────────────────────────────

/** The text conversation for this person: the one from the last 7 days, or a new one. */
export async function threadForText(phone: string, employeeKey: string | null, name: string | null, jobId: string | null, by: string | null): Promise<ThreadRow> {
  const k = phoneKey(phone)!;
  const found = await latestThreadForPhone(k);
  if (found) return found;
  return createThread({
    subject: `Texts with ${name || formatPhone(k)}`,
    channel: "sms",
    employeeKey,
    jobRequestId: jobId,
    contactPhone: k,
    contactName: name,
    status: "open",
    createdBy: by,
  });
}

export interface CrewSend {
  to: string;
  name: string;
  status: SendEmailResult["status"] | "skipped";
  error?: string | null;
  skipReason?: string;
  logId?: string | null;
}

/** Sends one filled text to one person, in their conversation, and logs it. */
export async function sendOne(o: {
  person: CrewPerson;
  text: string;
  eventType: string;
  templateId: string | null;
  jobId: string;
  by: string | null;
  entityType?: string | null;
  entityId?: string | null;
  category?: string | null;
  batchId?: string | null;
  testBulkSkip?: boolean;
}): Promise<CrewSend> {
  const name = personName(o.person);
  const k = phoneKey(o.person.phone);
  if (!k) return { to: "", name, status: "skipped", skipReason: "no_address", error: "No mobile number" };
  const thread = await threadForText(k, o.person.employee_key || null, name, o.jobId, o.by);
  const r = await sendSms({
    to: k,
    text: o.text,
    eventType: o.eventType,
    templateId: o.templateId,
    employeeKey: o.person.employee_key || null,
    jobRequestId: o.jobId,
    sentBy: o.by,
    threadId: thread.id,
    entityType: o.entityType ?? null,
    entityId: o.entityId ?? null,
    category: o.category ?? null,
    batchId: o.batchId ?? null,
    testBulkSkip: o.testBulkSkip,
  });
  if (r.status === "sent" || r.status === "queued") {
    await touchThread(thread.id, { direction: "outbound", text: o.text, by: o.by, category: o.category ?? null });
  }
  return { to: formatPhone(k), name, status: r.status, error: r.error ?? null, skipReason: r.skipReason, logId: r.logId };
}

/**
 * This person's email conversation about this job: the one already there
 * (invite, booked...), or a new one. Replies come back to it.
 */
export async function emailThreadFor(o: { email: string; employeeKey: string | null; name: string | null; jobId: string; subject: string; by: string | null }): Promise<ThreadRow> {
  const { data } = await supabaseAdmin
    .from("message_threads")
    .select("*")
    .eq("channel", "email")
    .eq("job_request_id", o.jobId)
    .ilike("contact_email", o.email)
    .order("last_message_at", { ascending: false })
    .limit(1);
  const found = (data ?? [])[0] as ThreadRow | undefined;
  if (found) return found;
  return createThread({
    subject: o.subject,
    channel: "email",
    employeeKey: o.employeeKey,
    jobRequestId: o.jobId,
    contactEmail: o.email,
    contactName: o.name,
    status: "open",
    createdBy: o.by,
  });
}

/** Sends one filled email to one person, in their conversation about the job, and logs it. */
export async function sendEmailOne(o: {
  person: CrewPerson;
  subject: string;
  text: string;
  html: string;
  eventType: string;
  templateId: string | null;
  jobId: string;
  by: string | null;
  entityType?: string | null;
  entityId?: string | null;
  category?: string | null;
  batchId?: string | null;
  testBulkSkip?: boolean;
  /** Who sent it: on the test system the email goes to them instead. */
  senderEmail?: string | null;
}): Promise<CrewSend & { threadId: string | null }> {
  const name = personName(o.person);
  const email = (o.person.email ?? "").trim();
  if (!email) return { to: "", name, status: "skipped", skipReason: "no_address", error: "No email address", threadId: null };
  const thread = await emailThreadFor({ email, employeeKey: o.person.employee_key || null, name: name || null, jobId: o.jobId, subject: o.subject, by: o.by });
  const r = await sendEmail({
    to: email,
    subject: o.subject,
    text: o.text,
    html: o.html,
    eventType: o.eventType,
    templateId: o.templateId,
    employeeKey: o.person.employee_key || null,
    jobRequestId: o.jobId,
    sentBy: o.by,
    threadId: thread.id,
    replyToken: thread.reply_token,
    entityType: o.entityType ?? null,
    entityId: o.entityId ?? null,
    category: o.category ?? null,
    batchId: o.batchId ?? null,
    testBulkSkip: o.testBulkSkip,
    senderEmail: o.senderEmail ?? null,
  });
  if (r.status === "sent" || r.status === "queued") {
    await touchThread(thread.id, { direction: "outbound", text: o.text, by: o.by, category: o.category ?? null });
  }
  return { to: email, name, status: r.status, error: r.error ?? null, skipReason: r.skipReason, logId: r.logId, threadId: thread.id };
}

export function arrivalLabel(minutes: number | null): string {
  return minutes == null ? "" : clockLabel(minutes);
}
