/**
 * lib/crew-texts/actions.ts
 *
 * The crew messages AOS sends, and what a reply does:
 * - Invites (the job's Invites tab): the availability text, plus the invite
 *   email when we have their address (email only when there's no phone).
 *   Works for people not in AOS yet (name + phone and/or email). A reply that
 *   starts with YES / NO sets the answer; anything else is "Read it".
 * - Booked ("Text booked crew" on Assigned Crew): the You're booked text and
 *   email (their days and arrival times, calendar link, PPE and payroll setup
 *   when they need them), plus the PPE and payroll texts to those who need them.
 * - Evening before: sent by the hourly timer 12 hours before each person's
 *   arrival (8 AM–9 PM job time), or by "Send now" on a day. A YES reply marks
 *   them coming.
 * Booked and evening-before messages wait until the job page is ready (venue,
 * address, a time each day).
 * Every message carries its category and the bulk send it's part of, so
 * Messages shows each kind of send on a job as one line.
 */

import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { formatPhone, phoneKey } from "@/lib/dialpad/events";
import { newPartOfReply } from "@/lib/messages/threads";
import { dayTextDue, replyAnswer, dayTextSendAt, dayWord, randomCode } from "./logic";
import {
  ackedSet, arrivalLabel, companyRow, currentPpe, fillEmailFor, fillFor, jobLink, jobNotReady, leadFor, loadJobContext,
  loadPeople, personName, ppeLink, ensurePpeToken, sendEmailOne, sendOne, shiftsFor, shortLink, siteUrl, ensureShareCode,
  templateBody, templateFull, type CrewPerson, type CrewSend, type JobContext,
} from "./server";

function newId(prefix: string) {
  return `${prefix}-${Date.now()}-${randomCode(5).toLowerCase()}`;
}

async function needTemplate(key: string) {
  const t = await templateBody(key);
  if (!t || !t.body.trim()) throw new Error(`The "${key}" text template is missing or off (Maintenance → Message Templates).`);
  return t;
}

const sentOk = (s: string) => s === "sent" || s === "queued";

/** A text, as a sentence for an email: no "AES:" / "This is Amplified Event Solutions (AES)." opener, no STOP line. */
export function inviteSentence(text: string): string {
  return text
    .replace(/^\s*AES:\s*/i, "")
    .replace(/^\s*This is Amplified Event Solutions(\s*\(AES\))?[.:]\s*/i, "")
    .replace(/\s*Reply STOP to opt out\.?\s*$/i, "")
    .trim();
}

// ── A. Invites ──────────────────────────────────────────────────────────

export interface NewInvitee {
  /** In AOS. */
  employeeKey?: string | null;
  distance?: number | null;
  /** Not in AOS yet. */
  name?: string | null;
  phone?: string | null;
  email?: string | null;
}

/** A job_invites row as a person to send to. */
function inviteePerson(inv: any, people: Map<string, CrewPerson>): CrewPerson | null {
  if (inv.employee_key) return people.get(inv.employee_key) ?? null;
  const name = String(inv.name ?? "").trim();
  const [first, ...rest] = name.split(/\s+/);
  return {
    employee_key: "",
    first_name: first || null,
    preferred_name: null,
    last_name: rest.join(" ") || null,
    full_name: name || null,
    email: inv.email ?? null,
    phone: inv.phone ?? null,
    paychex_worker_id: null,
  };
}

export async function sendInvites(o: {
  jobId: string;
  body: string;
  people?: NewInvitee[];
  /** Re-send: these invite rows (people who haven't answered). */
  inviteIds?: string[];
  by: string;
  byEmail?: string | null;
}): Promise<{ results: (CrewSend & { kind: string })[] }> {
  const ctx = await loadJobContext(o.jobId);
  if (!ctx) throw new Error("Job not found");
  const tpl = await templateBody("sms_invite");
  const emailTpl = await templateFull("email_invite");
  const company = await companyRow();
  const link = shortLink(await jobLink(o.jobId));
  const batchId = newId("batch");

  // Who: new rows for the people picked, or the rows asked for again.
  const { data: existing } = await supabaseAdmin.from("job_invites").select("*").eq("job_request_id", o.jobId);
  const all = (existing ?? []) as any[];
  const byKey = new Map(all.filter((r) => r.employee_key).map((r) => [r.employee_key, r]));
  const rows: any[] = [];
  for (const want of o.people ?? []) {
    if (want.employeeKey) {
      const prior = byKey.get(want.employeeKey);
      if (prior) { rows.push(prior); continue; }
      const row = { id: newId("inv"), job_request_id: o.jobId, employee_key: want.employeeKey, distance_mi: want.distance ?? null, created_by: o.by };
      const { error } = await supabaseAdmin.from("job_invites").insert(row);
      if (!error) rows.push(row);
    } else {
      const name = String(want.name ?? "").trim();
      const phone = phoneKey(want.phone);
      const email = String(want.email ?? "").trim() || null;
      if (!name || (!phone && !email)) continue;
      const prior = all.find((r) => !r.employee_key && ((phone && r.phone === phone) || (email && String(r.email ?? "").toLowerCase() === email.toLowerCase())));
      if (prior) { rows.push(prior); continue; }
      const row = { id: newId("inv"), job_request_id: o.jobId, employee_key: null, name, phone, email, created_by: o.by };
      const { error } = await supabaseAdmin.from("job_invites").insert(row);
      if (!error) rows.push(row);
    }
  }
  if (o.inviteIds?.length) rows.push(...all.filter((r) => o.inviteIds!.includes(r.id) && !r.answer));

  const people = await loadPeople(rows.map((r) => r.employee_key).filter(Boolean));
  const results: (CrewSend & { kind: string })[] = [];
  let textsDelivered = 0;
  let emailsDelivered = 0;
  const done = new Set<string>();
  for (const inv of rows) {
    if (done.has(inv.id)) continue;
    done.add(inv.id);
    const person = inviteePerson(inv, people);
    if (!person) continue;
    // [dates] in an invite: the job's days (they aren't booked yet).
    const text = fillFor(o.body, ctx, person, { "job link": link }, company, shiftsFor(ctx, null));
    if (!text.ok) {
      results.push({ kind: "text", to: person.phone ?? "", name: personName(person), status: "failed", error: `Fill in first: ${[...text.missing, ...text.unknown].join(", ")}` });
      continue;
    }
    const patch: Record<string, unknown> = { invited_at: new Date().toISOString(), invited_by: o.by };
    // Text when there's a mobile number.
    if (phoneKey(person.phone)) {
      const r = await sendOne({
        person, text: text.text, eventType: "invite", templateId: tpl?.id ?? null, jobId: o.jobId, by: o.by,
        entityType: "job_invite", entityId: inv.id, category: "invite", batchId, testBulkSkip: textsDelivered > 0,
      });
      if (sentOk(r.status)) textsDelivered++;
      patch.to_address = r.to || null;
      patch.log_id = r.logId ?? null;
      results.push({ kind: "text", ...r });
    }
    // Email too when there's an address (and the invite email template is on).
    if ((person.email ?? "").trim() && emailTpl) {
      const f = fillEmailFor(emailTpl, ctx, person, { "job link": link, "invite text": inviteSentence(text.text) }, company, shiftsFor(ctx, null));
      if (!f.ok) {
        results.push({ kind: "email", to: person.email ?? "", name: personName(person), status: "failed", error: `Fill in first: ${[...f.missing, ...f.unknown].join(", ")}` });
      } else {
        const r = await sendEmailOne({
          person, subject: f.subject, text: f.text, html: f.html, eventType: "invite", templateId: emailTpl.id, jobId: o.jobId, by: o.by,
          entityType: "job_invite", entityId: inv.id, category: "invite", batchId, testBulkSkip: emailsDelivered > 0, senderEmail: o.byEmail,
        });
        if (sentOk(r.status)) emailsDelivered++;
        patch.email_log_id = r.logId ?? null;
        patch.email_thread_id = r.threadId;
        results.push({ kind: "email", ...r });
      }
    }
    await supabaseAdmin.from("job_invites").update(patch).eq("id", inv.id);
  }
  return { results };
}

// ── B, C, D. Booked ─────────────────────────────────────────────────────

function hhmm(minutes: number | null): string | null {
  if (minutes == null) return null;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Their personal calendar file: their own days and arrival times. */
export async function personalCalendarLink(jobId: string, employeeKey: string): Promise<string> {
  return `${siteUrl()}/job/${await ensureShareCode(jobId)}/calendar?p=${await ensurePpeToken(employeeKey)}`;
}

export async function sendBookedTexts(o: { jobId: string; by: string; byEmail?: string | null; employeeKeys?: string[] }): Promise<{ results: (CrewSend & { kind: string })[] }> {
  const ctx = await loadJobContext(o.jobId);
  if (!ctx) throw new Error("Job not found");
  const notReady = jobNotReady(ctx);
  if (notReady) throw new Error(notReady);
  const booked = await needTemplate("sms_booked");
  const bookedEmail = await templateFull("email_booked");
  const ppeT = await templateBody("sms_ppe");
  const payT = await templateBody("sms_payroll_setup");
  const company = await companyRow();
  const ppe = await currentPpe();
  const link = shortLink(await jobLink(o.jobId));
  const fullLink = await jobLink(o.jobId);
  const batchId = newId("batch");

  const keys = [...new Set(ctx.rows.filter((r) => !r.bookedTextAt).map((r) => r.employeeKey))]
    .filter((k) => !o.employeeKeys || o.employeeKeys.includes(k));
  const acked = ppe ? await ackedSet(keys, ppe.version) : new Set<string>();
  const results: (CrewSend & { kind: string })[] = [];
  let textsDelivered = 0;
  let emailsDelivered = 0;
  for (const key of keys) {
    const person = ctx.people.get(key);
    if (!person) continue;
    const needsPpe = !!ppe && !acked.has(key);
    const needsPay = !person.paychex_worker_id;
    const texts: { kind: string; body: string; templateId: string; eventType: string }[] = [
      { kind: "booked", body: booked.body, templateId: booked.id, eventType: "booked" },
    ];
    if (needsPpe && ppeT?.body.trim()) texts.push({ kind: "ppe", body: ppeT.body, templateId: ppeT.id, eventType: "ppe" });
    if (needsPay && payT?.body.trim()) texts.push({ kind: "payroll", body: payT.body, templateId: payT.id, eventType: "payroll_setup" });
    let ok = false;
    const ppeUrl = needsPpe ? await ppeLink(key) : "";
    let payrollSentence = "";
    for (const t of texts) {
      const extra: Record<string, string> = { "job link": link };
      if (t.kind === "ppe") extra["ppe link"] = shortLink(ppeUrl);
      const f = fillFor(t.body, ctx, person, extra, company);
      if (!f.ok) {
        results.push({ kind: t.kind, to: person.phone ?? "", name: personName(person), status: "failed", error: `Fill in first: ${[...f.missing, ...f.unknown].join(", ")}` });
        continue;
      }
      if (t.kind === "payroll") payrollSentence = inviteSentence(f.text);
      if (!phoneKey(person.phone)) continue;
      const r = await sendOne({
        person, text: f.text, eventType: t.eventType, templateId: t.templateId, jobId: o.jobId, by: o.by,
        category: t.eventType, batchId, testBulkSkip: textsDelivered > 0,
      });
      results.push({ kind: t.kind, ...r });
      if (t.kind === "booked" && sentOk(r.status)) ok = true;
    }
    if (ok) textsDelivered++;

    // The email: everything in one, with their own days and times.
    if ((person.email ?? "").trim() && bookedEmail) {
      const shifts = shiftsFor(ctx, key).map((s, i) => {
        const row = ctx.rows.filter((r) => r.employeeKey === key)[i];
        return { ...s, planned_in: hhmm(row?.arrival ?? null) ?? s.planned_in ?? null };
      });
      const f = fillEmailFor(bookedEmail, ctx, person, {
        "job link": fullLink,
        "calendar link": await personalCalendarLink(o.jobId, key),
        "ppe link": ppeUrl,
        "payroll setup": needsPay ? payrollSentence : "",
        "crew instructions": String(ctx.job.crew_instructions ?? "").trim(),
      }, company, shifts);
      if (!f.ok) {
        results.push({ kind: "email", to: person.email ?? "", name: personName(person), status: "failed", error: `Fill in first: ${[...f.missing, ...f.unknown].join(", ")}` });
      } else {
        const r = await sendEmailOne({
          person, subject: f.subject, text: f.text, html: f.html, eventType: "booked", templateId: bookedEmail.id, jobId: o.jobId, by: o.by,
          category: "booked", batchId, testBulkSkip: emailsDelivered > 0, senderEmail: o.byEmail,
        });
        results.push({ kind: "email", ...r });
        if (sentOk(r.status)) { emailsDelivered++; ok = true; }
      }
    }
    if (ok) {
      await supabaseAdmin.from("job_request_assignments")
        .update({ booked_text_at: new Date().toISOString() })
        .in("id", ctx.rows.filter((r) => r.employeeKey === key).map((r) => r.id));
    }
  }
  return { results };
}

// ── E. Evening before ───────────────────────────────────────────────────

async function dayTextsForJob(ctx: JobContext, o: { now: Date; dayId?: string; force?: boolean; by: string | null }) {
  const tpl = await needTemplate("sms_day_before");
  const ppeT = await templateBody("sms_ppe");
  const company = await companyRow();
  const ppe = await currentPpe();
  const batchId = newId("batch");
  const results: (CrewSend & { kind: string; day: string })[] = [];
  const due = ctx.rows.filter((r) => {
    if (r.dayTextAt) return false;
    if (o.dayId && r.dayId !== o.dayId) return false;
    if (o.force) return true;
    if (r.arrival == null) return false;
    return dayTextDue(r.eventDate, r.arrival, ctx.tz, o.now);
  });
  // One text per person per day (two rows for one person on one day: earliest arrival).
  const firstRow = new Map<string, typeof due[number]>();
  for (const r of due) {
    const k = `${r.dayId}|${r.employeeKey}`;
    const cur = firstRow.get(k);
    if (!cur || (r.arrival ?? 9999) < (cur.arrival ?? 9999)) firstRow.set(k, r);
  }
  const acked = ppe ? await ackedSet([...new Set(due.map((r) => r.employeeKey))], ppe.version) : new Set<string>();
  let delivered = 0;
  for (const r of firstRow.values()) {
    const person = ctx.people.get(r.employeeKey);
    if (!person) continue;
    const lead = leadFor(ctx, r.dayId, company);
    const when = r.arrival != null ? dayTextSendAt(r.eventDate, r.arrival, ctx.tz).sendAt : o.now;
    const isLead = lead.name === personName(person);
    const extra = {
      day: dayWord(r.eventDate, o.force ? o.now : when, ctx.tz),
      arrival: arrivalLabel(r.arrival) || "see the job page",
      lead: isLead ? "you" : lead.name,
      "lead phone": isLead ? "" : lead.phone,
      "job link": shortLink(await jobLink(ctx.job.id)),
    };
    const f = fillFor(tpl.body, ctx, person, extra, company);
    if (!f.ok) {
      results.push({ kind: "day_before", day: r.eventDate, to: person.phone ?? "", name: personName(person), status: "failed", error: `Fill in first: ${[...f.missing, ...f.unknown].join(", ")}` });
      continue;
    }
    const sent = await sendOne({
      person, text: f.text, eventType: "day_before", templateId: tpl.id, jobId: ctx.job.id, by: o.by,
      entityType: "job_day", entityId: r.dayId, category: "day_before", batchId, testBulkSkip: delivered > 0,
    });
    results.push({ kind: "day_before", day: r.eventDate, ...sent });
    if (sentOk(sent.status)) {
      delivered++;
      await supabaseAdmin.from("job_request_assignments")
        .update({ day_text_at: new Date().toISOString() })
        .eq("job_request_day_id", r.dayId)
        .eq("employee_key", r.employeeKey);
      if (ppe && ppeT?.body.trim() && !acked.has(r.employeeKey)) {
        const p = fillFor(ppeT.body, ctx, person, { "ppe link": shortLink(await ppeLink(r.employeeKey)) }, company);
        if (p.ok) {
          const pr = await sendOne({ person, text: p.text, eventType: "ppe", templateId: ppeT.id, jobId: ctx.job.id, by: o.by, category: "ppe", batchId });
          results.push({ kind: "ppe", day: r.eventDate, ...pr });
        }
      }
    }
  }
  return results;
}

/** "Send now" on one day of a job. */
export async function sendDayTextsNow(o: { jobId: string; dayId: string; by: string }) {
  const ctx = await loadJobContext(o.jobId);
  if (!ctx) throw new Error("Job not found");
  const notReady = jobNotReady(ctx);
  if (notReady) throw new Error(notReady);
  return { results: await dayTextsForJob(ctx, { now: new Date(), dayId: o.dayId, force: true, by: o.by }) };
}

/**
 * The hourly timer: every job with a work day today or in the next two days.
 * A job whose page isn't ready is skipped (its Health Check says so).
 */
export async function runDayTexts(now = new Date()) {
  const from = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 2 * 86400000).toISOString().slice(0, 10);
  const { data: days } = await supabaseAdmin.from("job_request_days").select("job_request_id").gte("event_date", from).lte("event_date", to);
  const jobIds = [...new Set(((days ?? []) as any[]).map((d) => d.job_request_id))];
  const out: { jobId: string; sent: number; failed: number; notReady?: string }[] = [];
  for (const jobId of jobIds) {
    const ctx = await loadJobContext(jobId);
    if (!ctx || /cancel/i.test(String(ctx.job.status ?? ""))) continue;
    const notReady = jobNotReady(ctx);
    if (notReady) {
      if (ctx.rows.some((r) => !r.dayTextAt)) out.push({ jobId, sent: 0, failed: 0, notReady });
      continue;
    }
    const r = await dayTextsForJob(ctx, { now, by: null });
    if (r.length) out.push({ jobId, sent: r.filter((x) => sentOk(x.status)).length, failed: r.filter((x) => x.status === "failed").length });
  }
  return out;
}

// ── Replies ─────────────────────────────────────────────────────────────

type ReplyResult = { kind: "invite" | "day" | null; answer: "yes" | "no" | "read"; more: boolean; jobId: string | null };

/** Records a reply against what it answers (an invite, or an evening-before text). */
async function applyToEntity(last: any, employeeKey: string | null, text: string): Promise<ReplyResult> {
  const { answer, more } = replyAnswer(text);
  if (!last?.entity_id) return { kind: null, answer, more, jobId: last?.job_request_id ?? null };
  const now = new Date().toISOString();
  if (last.entity_type === "job_invite") {
    const { data: inv } = await supabaseAdmin.from("job_invites").select("answer, answer_source, reply_text").eq("id", last.entity_id).single();
    if (!inv) return { kind: null, answer, more, jobId: last.job_request_id };
    const keepManual = inv.answer_source === "manual" && inv.answer;
    await supabaseAdmin.from("job_invites").update({
      reply_text: [inv.reply_text, text].filter(Boolean).join("\n").slice(-2000),
      ...(keepManual ? {} : { answer, answer_source: "text", answer_at: now, answer_by: null }),
    }).eq("id", last.entity_id);
    return { kind: "invite", answer, more, jobId: last.job_request_id };
  }
  if (last.entity_type === "job_day" && employeeKey) {
    if (answer !== "read") {
      await supabaseAdmin.from("job_request_assignments")
        .update({ coming: answer, coming_at: now })
        .eq("job_request_day_id", last.entity_id)
        .eq("employee_key", employeeKey);
    }
    return { kind: "day", answer, more, jobId: last.job_request_id };
  }
  return { kind: null, answer, more, jobId: last.job_request_id };
}

/**
 * A text came in: if their latest invite or evening-before text (last 7
 * days) is waiting on an answer, record it. Matched by the person, or by the
 * phone number for someone invited who isn't in AOS.
 */
export async function applyReply(employeeKey: string | null, text: string, phone?: string | null): Promise<ReplyResult> {
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  let q = supabaseAdmin
    .from("notification_log")
    .select("entity_type, entity_id, job_request_id, created_at")
    .eq("channel", "sms")
    .eq("direction", "outbound")
    .in("event_type", ["invite", "day_before"])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  const k = phoneKey(phone);
  if (employeeKey) q = q.eq("employee_key", employeeKey);
  else if (k) q = q.eq("to_address", formatPhone(k));
  else return { ...replyAnswer(text), kind: null, jobId: null };
  const { data } = await q;
  return applyToEntity((data ?? [])[0], employeeKey, text);
}

/** An email reply in a conversation: the same, for the invite or evening-before email it answers. */
export async function applyEmailReply(threadId: string, employeeKey: string | null, text: string): Promise<ReplyResult> {
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const { data } = await supabaseAdmin
    .from("notification_log")
    .select("entity_type, entity_id, job_request_id, created_at")
    .eq("thread_id", threadId)
    .eq("direction", "outbound")
    .in("event_type", ["invite", "day_before"])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  return applyToEntity((data ?? [])[0], employeeKey, newPartOfReply(text));
}

export type { CrewPerson };
export { phoneKey };

// ── Add to Employee Directory (John's review #3) ────────────────────────

/**
 * Someone invited who isn't in AOS: make their employee record and link the
 * invite (and their texts and emails) to it, so they can be booked. Checks
 * again for a match first (phone, email or name) and links to that instead.
 */
export async function addInviteeToDirectory(inviteId: string, by: string): Promise<{ employeeKey: string; existed: boolean }> {
  const { data: inv } = await supabaseAdmin.from("job_invites").select("*").eq("id", inviteId).single();
  if (!inv) throw new Error("Invite not found");
  if (inv.employee_key) return { employeeKey: inv.employee_key, existed: true };
  const phone = phoneKey(inv.phone);
  const email = String(inv.email ?? "").trim();
  const name = String(inv.name ?? "").trim();

  let key: string | null = null;
  if (email) {
    const { data } = await supabaseAdmin.from("employees").select("employee_key").eq("is_deleted", false).ilike("email", email).limit(1);
    key = ((data ?? [])[0] as any)?.employee_key ?? null;
  }
  if (!key && phone) {
    const { data } = await supabaseAdmin.from("employees").select("employee_key, phone").eq("is_deleted", false).ilike("phone", `%${phone.slice(-4)}%`).limit(200);
    key = ((data ?? []) as any[]).find((e) => phoneKey(e.phone) === phone)?.employee_key ?? null;
  }
  const existed = !!key;
  if (!key) {
    key = `emp-${Date.now().toString(36)}-0`;
    const [first, ...rest] = name.split(/\s+/);
    const { error } = await supabaseAdmin.from("employees").insert({
      employee_key: key,
      full_name: name,
      first_name: first || null,
      last_name: rest.join(" ") || null,
      phone: phone ? formatPhone(phone) : null,
      email: email || null,
      source: "invite",
      hire_date: new Date().toISOString().slice(0, 10),
      is_deleted: false,
    });
    if (error) throw new Error(`Couldn't add them: ${error.message}`);
  }
  await supabaseAdmin.from("job_invites").update({ employee_key: key }).eq("id", inviteId);
  // Their conversations and messages so far now show on their profile.
  if (phone) {
    await supabaseAdmin.from("message_threads").update({ employee_key: key }).is("employee_key", null).eq("contact_phone", phone);
    await supabaseAdmin.from("notification_log").update({ employee_key: key }).is("employee_key", null).eq("to_address", formatPhone(phone));
  }
  if (email) {
    await supabaseAdmin.from("message_threads").update({ employee_key: key }).is("employee_key", null).ilike("contact_email", email);
    await supabaseAdmin.from("notification_log").update({ employee_key: key }).is("employee_key", null).ilike("to_address", email);
  }
  void by;
  return { employeeKey: key, existed };
}
