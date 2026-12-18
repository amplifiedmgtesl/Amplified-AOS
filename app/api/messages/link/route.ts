/**
 * POST /api/messages/link — put a conversation on a person and/or job by hand
 * (John 12/18: "If it got it wrong, pick another person or job").
 *
 * Body: { threadId, employeeKey?: string | null, jobRequestId?: string | null }
 * A field left out isn't changed; null takes the person or job off.
 *
 * The messages move with the conversation, because the job's Messages tab and
 * a person's page list messages, not conversations. Any AOS role.
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { formatPhone } from "@/lib/dialpad/events";
import { messagesToMove } from "@/lib/messages/threads";
import { officeUserFromToken, threadById } from "@/lib/messages/threads-server";

export async function POST(req: NextRequest) {
  const me = await officeUserFromToken(req.headers.get("authorization")?.replace("Bearer ", ""));
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null) as { threadId?: string; employeeKey?: string | null; jobRequestId?: string | null } | null;
  if (!body?.threadId) return NextResponse.json({ error: "No conversation" }, { status: 400 });
  const thread = await threadById(body.threadId);
  if (!thread) return NextResponse.json({ error: "That conversation wasn't found." }, { status: 404 });

  const { data: rows, error: e0 } = await supabaseAdmin
    .from("notification_log")
    .select("id, direction, batch_id, job_request_id, created_at")
    .eq("thread_id", thread.id)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (e0) return NextResponse.json({ error: e0.message }, { status: 500 });

  const threadPatch: Record<string, unknown> = {};
  const updates: { ids: string[]; patch: Record<string, unknown> }[] = [];

  if (body.employeeKey !== undefined) {
    let name: string | null = null;
    if (body.employeeKey) {
      const { data: emp } = await supabaseAdmin.from("employees").select("full_name").eq("employee_key", body.employeeKey).maybeSingle();
      if (!emp) return NextResponse.json({ error: "That person wasn't found." }, { status: 404 });
      name = (emp.full_name as string) || null;
    }
    threadPatch.employee_key = body.employeeKey;
    const patch: Record<string, unknown> = { employee_key: body.employeeKey };
    // A text or voicemail's name came from AOS's own match; an email's is the sender's.
    if (thread.channel !== "email") {
      threadPatch.contact_name = name;
      threadPatch.subject = `${thread.channel === "voice" ? "Voicemail from" : "Texts with"} ${name || formatPhone(thread.contact_phone ?? "") || "unknown number"}`;
      patch.from_name = name;
    }
    updates.push({ ids: (rows ?? []).filter((r) => r.direction === "inbound").map((r) => r.id as string), patch });
  }

  if (body.jobRequestId !== undefined) {
    if (body.jobRequestId) {
      const { data: job } = await supabaseAdmin.from("job_requests").select("id").eq("id", body.jobRequestId).maybeSingle();
      if (!job) return NextResponse.json({ error: "That job wasn't found." }, { status: 404 });
    }
    threadPatch.job_request_id = body.jobRequestId;
    updates.push({ ids: messagesToMove((rows ?? []) as any[], thread.channel, thread.job_request_id), patch: { job_request_id: body.jobRequestId } });
  }

  if (!Object.keys(threadPatch).length) return NextResponse.json({ ok: true });
  for (const u of updates) {
    for (let i = 0; i < u.ids.length; i += 200) {
      const { error } = await supabaseAdmin.from("notification_log").update(u.patch).in("id", u.ids.slice(i, i + 200));
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    }
  }
  const { error } = await supabaseAdmin.from("message_threads").update(threadPatch).eq("id", thread.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
