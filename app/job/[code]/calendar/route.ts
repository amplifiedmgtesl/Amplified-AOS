/**
 * GET /job/<code>/calendar — the job's work days as a calendar file (.ics):
 * Apple Calendar, Outlook and phone calendars open it. ?p=<their PPE link
 * code> gives one person's own days and arrival times instead (the link in
 * their You're booked email). Public, like the job page: the codes are the key.
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { loadJobContext } from "@/lib/crew-texts/server";
import { jobCalendarEvents } from "@/lib/crew-texts/calendar";
import { icsCalendar } from "@/lib/crew-texts/logic";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[A-Z0-9]{4,12}$/.test(code)) return new NextResponse("Not found", { status: 404 });
  const { data: job } = await supabaseAdmin.from("job_requests").select("id").eq("share_code", code).limit(1);
  const id = ((job ?? [])[0] as any)?.id as string | undefined;
  if (!id) return new NextResponse("Not found", { status: 404 });
  const ctx = await loadJobContext(id);
  if (!ctx) return new NextResponse("Not found", { status: 404 });

  let employeeKey: string | null = null;
  const p = req.nextUrl.searchParams.get("p") ?? "";
  if (p) {
    if (!/^[A-Z0-9]{6,16}$/.test(p)) return new NextResponse("Not found", { status: 404 });
    const { data: emp } = await supabaseAdmin.from("employees").select("employee_key").eq("ppe_token", p).limit(1);
    employeeKey = ((emp ?? [])[0] as any)?.employee_key ?? null;
    if (!employeeKey) return new NextResponse("Not found", { status: 404 });
  }
  const events = jobCalendarEvents(ctx, { employeeKey });
  const name = `${String(ctx.job.event_name || "job").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "job"}.ics`;
  return new NextResponse(icsCalendar(events), {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `inline; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
