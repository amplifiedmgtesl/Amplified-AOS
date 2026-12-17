/**
 * GET /api/messages/person?employee=<key> — a person's message history for
 * the crew-leader screen (read only).
 *
 * Crew leaders see texts and voicemails only. Email is left out: pay notices
 * and Paychex email go by email, and crew leaders must not see one person's
 * pay. Office roles see everything (their page reads directly).
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function GET(req: NextRequest) {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const { data: { user } } = await supabaseAdmin.auth.getUser(token);
  if (!user) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const { data: profile } = await supabaseAdmin.from("profiles").select("role").eq("id", user.id).single();
  const role = (profile?.role as string) ?? "";
  if (!["admin", "coordinator", "payroll", "crew_leader"].includes(role)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const key = req.nextUrl.searchParams.get("employee") ?? "";
  if (!key) return NextResponse.json({ error: "No employee" }, { status: 400 });

  const { data: threads } = await supabaseAdmin.from("message_threads").select("id").eq("employee_key", key).limit(1000);
  const ids = (threads ?? []).map((t: any) => t.id as string);
  let q = supabaseAdmin
    .from("notification_log")
    .select("id, channel, direction, subject, body, body_snippet, thread_id, created_at, event_type")
    .in("channel", role === "crew_leader" ? ["sms", "voice"] : ["sms", "voice", "email"])
    .order("created_at", { ascending: false })
    .limit(500);
  q = ids.length ? q.or(`employee_key.eq.${key},thread_id.in.(${ids.join(",")})`) : q.eq("employee_key", key);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ messages: data ?? [] });
}
