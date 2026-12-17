/**
 * POST /api/crew-texts — the job's Invites & Texts tab (admin, coordinator).
 *
 * { action: "link", jobId }                               → { url } the shared job page
 * { action: "invite", jobId, body, people: [{employeeKey, distance}] }
 * { action: "resend", jobId, body }                       → invite again everyone with no answer
 * { action: "booked", jobId, employeeKeys? }              → You're booked (+ PPE, payroll setup if needed)
 * { action: "day_now", jobId, dayId }                     → evening-before text for that day, now
 *
 * On the test system every text goes to DIALPAD_TEST_NUMBER (send-sms.ts).
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { officeUserFromToken } from "@/lib/messages/threads-server";
import { jobLink } from "@/lib/crew-texts/server";
import { sendBookedTexts, sendDayTextsNow, sendInvites } from "@/lib/crew-texts/actions";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const me = await officeUserFromToken(req.headers.get("authorization")?.replace("Bearer ", ""));
  if (!me || !["admin", "coordinator"].includes(me.role)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let b: any;
  try { b = await req.json(); } catch { return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }); }
  const jobId = String(b?.jobId ?? "");
  if (!jobId) return NextResponse.json({ error: "No job" }, { status: 400 });
  try {
    switch (b.action) {
      case "link":
        return NextResponse.json({ url: await jobLink(jobId) });
      case "invite": {
        const people = Array.isArray(b.people) ? b.people.filter((p: any) => p?.employeeKey).slice(0, 500) : [];
        if (!people.length) return NextResponse.json({ error: "Pick people to invite." }, { status: 400 });
        if (!String(b.body ?? "").trim()) return NextResponse.json({ error: "Write the invite text." }, { status: 400 });
        return NextResponse.json(await sendInvites({ jobId, body: String(b.body), people, by: me.id }));
      }
      case "resend": {
        const { data } = await supabaseAdmin.from("job_invites").select("employee_key, answer").eq("job_request_id", jobId);
        const people = ((data ?? []) as any[]).filter((r) => !r.answer).map((r) => ({ employeeKey: r.employee_key }));
        if (!people.length) return NextResponse.json({ error: "Everyone invited has answered." }, { status: 400 });
        return NextResponse.json(await sendInvites({ jobId, body: String(b.body ?? ""), people, by: me.id, onlyUnanswered: true }));
      }
      case "booked":
        return NextResponse.json(await sendBookedTexts({ jobId, by: me.id, employeeKeys: Array.isArray(b.employeeKeys) ? b.employeeKeys : undefined }));
      case "day_now":
        if (!b.dayId) return NextResponse.json({ error: "No day" }, { status: 400 });
        return NextResponse.json(await sendDayTextsNow({ jobId, dayId: String(b.dayId), by: me.id }));
      default:
        return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 });
  }
}
