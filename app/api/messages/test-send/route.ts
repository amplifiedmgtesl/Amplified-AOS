/**
 * POST /api/messages/test-send — "Send test to me" on the template editor.
 *
 * Admin only. Always goes to the signed-in admin's own address, whatever
 * the template is for, and is logged like any other email. The client sends
 * the already-filled subject and text (the same preview the admin is
 * looking at); a bracket left in either is refused.
 */

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/notifications/send-email";
import { textToHtml } from "@/lib/messages/fill";
import { sendSms } from "@/lib/notifications/send-sms";
import { formatPhone } from "@/lib/dialpad/events";

async function requireAdmin(req: NextRequest): Promise<{ id: string; email: string } | null> {
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return null;
  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user?.email) return null;
  const { data: profile } = await supabaseAdmin.from("profiles").select("role").eq("id", user.id).single();
  return profile?.role === "admin" ? { id: user.id, email: user.email } : null;
}

export async function POST(req: NextRequest) {
  const me = await requireAdmin(req);
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: { templateId?: string; subject?: string; text?: string; employeeKey?: string; jobRequestId?: string; channel?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const subject = (body.subject ?? "").trim();
  const text = body.text ?? "";
  // A Text template's test goes to the test number (DIALPAD_TEST_NUMBER), never a crew phone.
  if (body.channel === "sms") {
    const testNumber = process.env.DIALPAD_TEST_NUMBER;
    if (!text.trim()) return NextResponse.json({ error: "The text needs a message." }, { status: 400 });
    if (!testNumber) return NextResponse.json({ error: "No test number set up for texts." }, { status: 400 });
    const r = await sendSms({
      to: testNumber,
      text,
      eventType: "template_test",
      templateId: body.templateId ?? null,
      employeeKey: body.employeeKey ?? null,
      jobRequestId: body.jobRequestId ?? null,
      sentBy: me.id,
    });
    return NextResponse.json({ ...r, to: formatPhone(testNumber) });
  }
  if (!subject || !text.trim()) {
    return NextResponse.json({ error: "The email needs a subject and a message." }, { status: 400 });
  }

  const result = await sendEmail({
    to: me.email,
    subject: `TEST: ${subject}`,
    text,
    html: textToHtml(text),
    eventType: "template_test",
    templateId: body.templateId ?? null,
    employeeKey: body.employeeKey ?? null,
    jobRequestId: body.jobRequestId ?? null,
    sentBy: me.id,
    senderEmail: me.email,
  });
  return NextResponse.json({ ...result, to: me.email });
}
