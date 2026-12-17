/**
 * GET /api/crew-texts/timer — sends the evening-before texts that are due.
 *
 * Called every hour by the database's timer (pg_cron + pg_net; Vercel's own
 * cron only runs once a day on this plan). Needs CRON_SECRET, as
 * "Authorization: Bearer <secret>" or ?key=<secret>. Safe to call any time:
 * each person gets one evening-before text per day.
 */

import { NextRequest, NextResponse } from "next/server";
import { runDayTexts } from "@/lib/crew-texts/actions";

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const given = req.headers.get("authorization")?.replace("Bearer ", "") || req.nextUrl.searchParams.get("key");
  if (!secret || given !== secret) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (process.env.CREW_DAY_TEXTS !== "on") return NextResponse.json({ off: "CREW_DAY_TEXTS is not on" });
  try {
    return NextResponse.json({ jobs: await runDayTexts() });
  } catch (e: any) {
    console.error("[crew-texts:timer]", e?.message ?? e);
    return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 });
  }
}
