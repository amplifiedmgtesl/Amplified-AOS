/**
 * app/api/messages/paychex-check/route.ts — Connor's heads-up
 * (PAY-NOTICES.md): an AOS payroll run vs what Paychex has for the same
 * check date, person by person, by hours. Read-only on both sides.
 *
 * POST { runId } → { period, rows, text }. Admin and payroll users only.
 * Only names and hours come back; Paychex pay amounts never leave the server.
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { officeUserFromToken } from "@/lib/messages/threads-server";
import { fetchPayPeriods, fetchPeriodCheckHours, PaychexConfigError } from "@/lib/paychex/api";
import { comparePayroll, groupRunEntries, headsUpText, matchPayPeriod, type RunEntry } from "@/lib/messages/pay-notices";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export async function POST(req: NextRequest) {
  const me = await officeUserFromToken(req.headers.get("authorization")?.replace("Bearer ", ""));
  if (!me || (me.role !== "admin" && me.role !== "payroll")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let runId = "";
  try { runId = String((await req.json())?.runId ?? ""); } catch { /* fall through */ }
  if (!runId) return NextResponse.json({ error: "Which payroll run?" }, { status: 400 });

  const { data: run } = await supabaseAdmin.from("payroll_runs").select("id, pay_date, status").eq("id", runId).maybeSingle();
  if (!run) return NextResponse.json({ error: "Payroll run not found." }, { status: 404 });
  if (!run.pay_date) return NextResponse.json({ error: "This run has no pay date." }, { status: 400 });

  const entries: RunEntry[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from("payroll_run_entries")
      .select("employee_key, first_name, last_name, email, work_date, position, job_id, total_hours, pay_total_hours")
      .eq("payroll_run_id", runId)
      .range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    entries.push(...((data ?? []) as RunEntry[]));
    if (!data || data.length < 1000) break;
  }

  const keys = [...new Set(entries.map((e) => e.employee_key).filter(Boolean))];
  const workerIds = new Map<string, string | null>();
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await supabaseAdmin.from("employees").select("employee_key, paychex_worker_id").in("employee_key", keys.slice(i, i + 200));
    for (const e of (data ?? []) as any[]) workerIds.set(e.employee_key, e.paychex_worker_id || null);
  }
  const people = groupRunEntries(entries, workerIds, new Map());

  try {
    const periods = await fetchPayPeriods(addDays(run.pay_date, -14), addDays(run.pay_date, 21));
    const period = matchPayPeriod(periods, run.pay_date);
    if (!period) {
      return NextResponse.json({ period: null, rows: [], text: "", note: "Paychex has no payroll for this pay date yet." });
    }
    const checks = await fetchPeriodCheckHours(period.payPeriodId);

    // Names for workers who are in Paychex but not in this run.
    const runWorkers = new Set(people.map((p) => p.workerId).filter(Boolean) as string[]);
    const extra = [...new Set(checks.map((c) => c.workerId))].filter((w) => !runWorkers.has(w));
    const names = new Map<string, string>();
    for (let i = 0; i < extra.length; i += 200) {
      const { data } = await supabaseAdmin.from("employees").select("full_name, paychex_worker_id").in("paychex_worker_id", extra.slice(i, i + 200));
      for (const e of (data ?? []) as any[]) names.set(e.paychex_worker_id, e.full_name);
    }

    const rows = comparePayroll(people, checks, names);
    return NextResponse.json({
      period: { checkDate: period.checkDate, status: period.status, checkCount: period.checkCount },
      rows,
      text: headsUpText(rows, period.checkDate),
      note: period.checkDate !== run.pay_date ? `Paychex's check date is ${period.checkDate}, not ${run.pay_date}.` : null,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Paychex check failed.";
    return NextResponse.json({ error: msg }, { status: e instanceof PaychexConfigError ? 503 : 502 });
  }
}
