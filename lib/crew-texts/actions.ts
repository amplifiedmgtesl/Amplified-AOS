/**
 * lib/crew-texts/actions.ts
 *
 * The crew texts AOS sends, and what a reply does:
 * - Invites (text A): the Invites tab sends the availability text; a plain
 *   YES / NO reply sets the answer, anything else is "Read it".
 * - Booked (B, plus C PPE and D payroll setup only for people who need them):
 *   "Text booked crew" on the job.
 * - Evening before (E, plus C again if PPE still isn't acknowledged): sent by
 *   the hourly timer 12 hours before each person's arrival (8 AM–9 PM job
 *   time), or by "Send now" on a day. A YES reply marks them coming.
 */

import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { phoneKey } from "@/lib/dialpad/events";
import { classifyReply, dayTextSendAt, dayWord, randomCode } from "./logic";
import {
  ackedSet, arrivalLabel, companyRow, currentPpe, fillFor, jobLink, leadFor, loadJobContext, loadPeople,
  personName, ppeLink, sendOne, shiftsFor, shortLink, templateBody, type CrewPerson, type CrewSend, type JobContext,
} from "./server";

function newId(prefix: string) {
  return `${prefix}-${Date.now()}-${randomCode(5).toLowerCase()}`;
}

async function needTemplate(key: string) {
  const t = await templateBody(key);
  if (!t || !t.body.trim()) throw new Error(`The "${key}" text template is missing or off (Maintenance → Message Templates).`);
  return t;
}

// ── A. Invites ──────────────────────────────────────────────────────────

export async function sendInvites(o: {
  jobId: string;
  body: string;
  people: { employeeKey: string; distance?: number | null }[];
  by: string;
  onlyUnanswered?: boolean;
}): Promise<{ results: CrewSend[] }> {
  const ctx = await loadJobContext(o.jobId);
  if (!ctx) throw new Error("Job not found");
  const tpl = await templateBody("sms_invite");
  const company = await companyRow();
  const link = shortLink(await jobLink(o.jobId));
  const people = await loadPeople(o.people.map((p) => p.employeeKey));
  const { data: existing } = await supabaseAdmin.from("job_invites").select("*").eq("job_request_id", o.jobId);
  const byKey = new Map(((existing ?? []) as any[]).map((r) => [r.employee_key, r]));
  const results: CrewSend[] = [];
  let delivered = 0;
  for (const want of o.people) {
    const person = people.get(want.employeeKey);
    if (!person) continue;
    const prior = byKey.get(want.employeeKey);
    if (o.onlyUnanswered && prior?.answer) continue;
    // [dates] in an invite: the job's days (they aren't booked yet).
    const text = fillFor(o.body, ctx, person, { "job link": link }, company, shiftsFor(ctx, null));
    if (!text.ok) {
      results.push({ to: person.phone ?? "", name: personName(person), status: "failed", error: `Fill in first: ${[...text.missing, ...text.unknown].join(", ")}` });
      continue;
    }
    const id = prior?.id ?? newId("inv");
    if (!prior) {
      const { error } = await supabaseAdmin.from("job_invites").insert({
        id, job_request_id: o.jobId, employee_key: want.employeeKey, distance_mi: want.distance ?? null, created_by: o.by,
      });
      if (error) { results.push({ to: "", name: personName(person), status: "failed", error: error.message }); continue; }
    }
    const r = await sendOne({
      person, text: text.text, eventType: "invite", templateId: tpl?.id ?? null, jobId: o.jobId, by: o.by,
      entityType: "job_invite", entityId: id, testBulkSkip: delivered > 0,
    });
    if (r.status === "sent" || r.status === "queued") delivered++;
    await supabaseAdmin.from("job_invites").update({
      to_address: r.to || null, log_id: r.logId ?? null, invited_at: new Date().toISOString(), invited_by: o.by,
      ...(want.distance != null ? { distance_mi: want.distance } : {}),
    }).eq("id", id);
    results.push(r);
  }
  return { results };
}

// ── B, C, D. Booked ─────────────────────────────────────────────────────

export async function sendBookedTexts(o: { jobId: string; by: string; employeeKeys?: string[] }): Promise<{ results: (CrewSend & { kind: string })[] }> {
  const ctx = await loadJobContext(o.jobId);
  if (!ctx) throw new Error("Job not found");
  const booked = await needTemplate("sms_booked");
  const ppeT = await templateBody("sms_ppe");
  const payT = await templateBody("sms_payroll_setup");
  const company = await companyRow();
  const ppe = await currentPpe();
  const link = shortLink(await jobLink(o.jobId));

  const keys = [...new Set(ctx.rows.filter((r) => !r.bookedTextAt).map((r) => r.employeeKey))]
    .filter((k) => !o.employeeKeys || o.employeeKeys.includes(k));
  const acked = ppe ? await ackedSet(keys, ppe.version) : new Set<string>();
  const results: (CrewSend & { kind: string })[] = [];
  let delivered = 0;
  for (const key of keys) {
    const person = ctx.people.get(key);
    if (!person) continue;
    const texts: { kind: string; body: string; templateId: string; eventType: string }[] = [
      { kind: "booked", body: booked.body, templateId: booked.id, eventType: "booked" },
    ];
    if (ppe && ppeT?.body.trim() && !acked.has(key)) texts.push({ kind: "ppe", body: ppeT.body, templateId: ppeT.id, eventType: "ppe" });
    if (payT?.body.trim() && !person.paychex_worker_id) texts.push({ kind: "payroll", body: payT.body, templateId: payT.id, eventType: "payroll_setup" });
    let ok = false;
    for (const t of texts) {
      const extra: Record<string, string> = { "job link": link };
      if (t.kind === "ppe") extra["ppe link"] = shortLink(await ppeLink(key));
      const f = fillFor(t.body, ctx, person, extra, company);
      if (!f.ok) {
        results.push({ kind: t.kind, to: person.phone ?? "", name: personName(person), status: "failed", error: `Fill in first: ${[...f.missing, ...f.unknown].join(", ")}` });
        continue;
      }
      const r = await sendOne({ person, text: f.text, eventType: t.eventType, templateId: t.templateId, jobId: o.jobId, by: o.by, testBulkSkip: delivered > 0 });
      results.push({ kind: t.kind, ...r });
      if (t.kind === "booked" && (r.status === "sent" || r.status === "queued")) ok = true;
    }
    if (ok) {
      delivered++;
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
  const results: (CrewSend & { kind: string; day: string })[] = [];
  const due = ctx.rows.filter((r) => {
    if (r.dayTextAt) return false;
    if (o.dayId && r.dayId !== o.dayId) return false;
    if (o.force) return true;
    if (r.arrival == null) return false;
    const { sendAt, arriveAt } = dayTextSendAt(r.eventDate, r.arrival, ctx.tz);
    return o.now >= sendAt && o.now < arriveAt;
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
      entityType: "job_day", entityId: r.dayId, testBulkSkip: delivered > 0,
    });
    results.push({ kind: "day_before", day: r.eventDate, ...sent });
    if (sent.status === "sent" || sent.status === "queued") {
      delivered++;
      await supabaseAdmin.from("job_request_assignments")
        .update({ day_text_at: new Date().toISOString() })
        .eq("job_request_day_id", r.dayId)
        .eq("employee_key", r.employeeKey);
      if (ppe && ppeT?.body.trim() && !acked.has(r.employeeKey)) {
        const p = fillFor(ppeT.body, ctx, person, { "ppe link": shortLink(await ppeLink(r.employeeKey)) }, company);
        if (p.ok) {
          const pr = await sendOne({ person, text: p.text, eventType: "ppe", templateId: ppeT.id, jobId: ctx.job.id, by: o.by, testBulkSkip: true });
          results.push({ kind: "ppe", day: r.eventDate, ...pr });
        }
      }
    }
  }
  return results;
}

/** "Send now" on one day of a job (office). */
export async function sendDayTextsNow(o: { jobId: string; dayId: string; by: string }) {
  const ctx = await loadJobContext(o.jobId);
  if (!ctx) throw new Error("Job not found");
  return { results: await dayTextsForJob(ctx, { now: new Date(), dayId: o.dayId, force: true, by: o.by }) };
}

/** The hourly timer: every job with a work day today or in the next two days. */
export async function runDayTexts(now = new Date()) {
  const from = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  const to = new Date(now.getTime() + 2 * 86400000).toISOString().slice(0, 10);
  const { data: days } = await supabaseAdmin.from("job_request_days").select("job_request_id").gte("event_date", from).lte("event_date", to);
  const jobIds = [...new Set(((days ?? []) as any[]).map((d) => d.job_request_id))];
  const out: { jobId: string; sent: number; failed: number }[] = [];
  for (const jobId of jobIds) {
    const ctx = await loadJobContext(jobId);
    if (!ctx || /cancel/i.test(String(ctx.job.status ?? ""))) continue;
    const r = await dayTextsForJob(ctx, { now, by: null });
    if (r.length) out.push({ jobId, sent: r.filter((x) => x.status === "sent" || x.status === "queued").length, failed: r.filter((x) => x.status === "failed").length });
  }
  return out;
}

// ── Replies ─────────────────────────────────────────────────────────────

/**
 * A text came in from a known person: if their latest invite or
 * evening-before text (last 7 days) is waiting on an answer, record it.
 * Returns what it did, so the conversation can skip "needs a person" for a
 * plain YES / NO.
 */
export async function applyReply(employeeKey: string, text: string): Promise<{ kind: "invite" | "day" | null; answer: "yes" | "no" | "read"; jobId: string | null }> {
  const answer = classifyReply(text);
  const since = new Date(Date.now() - 7 * 86400000).toISOString();
  const { data } = await supabaseAdmin
    .from("notification_log")
    .select("entity_type, entity_id, job_request_id, created_at")
    .eq("employee_key", employeeKey)
    .eq("channel", "sms")
    .eq("direction", "outbound")
    .in("event_type", ["invite", "day_before"])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  const last = (data ?? [])[0] as any;
  if (!last?.entity_id) return { kind: null, answer, jobId: null };
  const now = new Date().toISOString();
  if (last.entity_type === "job_invite") {
    const { data: inv } = await supabaseAdmin.from("job_invites").select("answer, answer_source, reply_text").eq("id", last.entity_id).single();
    if (!inv) return { kind: null, answer, jobId: last.job_request_id };
    const keepManual = inv.answer_source === "manual" && inv.answer;
    await supabaseAdmin.from("job_invites").update({
      reply_text: [inv.reply_text, text].filter(Boolean).join("\n").slice(-2000),
      ...(keepManual ? {} : { answer, answer_source: "text", answer_at: now, answer_by: null }),
    }).eq("id", last.entity_id);
    return { kind: "invite", answer, jobId: last.job_request_id };
  }
  if (last.entity_type === "job_day") {
    if (answer !== "read") {
      await supabaseAdmin.from("job_request_assignments")
        .update({ coming: answer, coming_at: now })
        .eq("job_request_day_id", last.entity_id)
        .eq("employee_key", employeeKey);
    }
    return { kind: "day", answer, jobId: last.job_request_id };
  }
  return { kind: null, answer, jobId: last.job_request_id };
}

export type { CrewPerson };
export { phoneKey };
