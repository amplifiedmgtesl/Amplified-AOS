/**
 * GET /api/messages/voicemail?log=<notification_log id> — an audio address
 * for a voicemail, for the player in a conversation. Office users only.
 * The address expires after a few minutes; the player asks again each time.
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { officeUserFromToken } from "@/lib/messages/threads-server";
import { voicemailAudioUrl } from "@/lib/dialpad/api";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const me = await officeUserFromToken(req.headers.get("authorization")?.replace("Bearer ", ""));
  if (!me) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const logId = req.nextUrl.searchParams.get("log");
  if (!logId) return NextResponse.json({ error: "Which voicemail?" }, { status: 400 });

  const { data: row } = await supabaseAdmin
    .from("notification_log")
    .select("provider, channel, provider_message_id")
    .eq("id", logId)
    .maybeSingle();
  const pid = (row?.provider_message_id as string | undefined) ?? "";
  if (!row || row.provider !== "dialpad" || row.channel !== "voice" || !pid.startsWith("vm-")) {
    return NextResponse.json({ error: "Not a voicemail" }, { status: 404 });
  }
  try {
    return NextResponse.json({ url: await voicemailAudioUrl(pid.slice(3)) });
  } catch (e: any) {
    console.error("[messages:voicemail]", e?.message);
    return NextResponse.json({ error: "Couldn't get the recording from Dialpad" }, { status: 502 });
  }
}
