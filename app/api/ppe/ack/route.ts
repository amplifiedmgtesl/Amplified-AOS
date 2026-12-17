/**
 * POST /api/ppe/ack — "I've read this" on a person's PPE page.
 * Public (the link is the person's own random code). { token, version }
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { randomCode } from "@/lib/crew-texts/logic";

export async function POST(req: NextRequest) {
  let b: any;
  try { b = await req.json(); } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  const token = String(b?.token ?? "").trim();
  const version = Number(b?.version);
  if (!/^[A-Z0-9]{6,20}$/.test(token) || !Number.isInteger(version)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { data: emp } = await supabaseAdmin.from("employees").select("employee_key").eq("ppe_token", token).limit(1);
  const key = (emp ?? [])[0]?.employee_key as string | undefined;
  if (!key) return NextResponse.json({ error: "This link isn't valid." }, { status: 404 });
  const { data: cur } = await supabaseAdmin.from("ppe_versions").select("version").order("version", { ascending: false }).limit(1);
  if ((cur ?? [])[0]?.version !== version) return NextResponse.json({ error: "The PPE list changed. Reload the page to read the new one." }, { status: 409 });
  const { error } = await supabaseAdmin.from("ppe_acks").upsert(
    { id: `ppa-${Date.now()}-${randomCode(5).toLowerCase()}`, employee_key: key, version, user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300) },
    { onConflict: "employee_key,version", ignoreDuplicates: true },
  );
  if (error) return NextResponse.json({ error: "Couldn't save. Try again." }, { status: 500 });
  return NextResponse.json({ ok: true });
}
