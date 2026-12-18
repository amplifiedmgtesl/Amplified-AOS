/**
 * /ppe/<token> — a person's own PPE page (text C). Shows the current
 * Required Tools & PPE text; "I've read this" stays grey until they scroll to
 * the end. AOS records who acknowledged which version, and when.
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { currentPpe } from "@/lib/crew-texts/server";
import PpeAck from "./ppe-ack";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "AES required tools & PPE", robots: { index: false, follow: false } };

export default async function PpePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Z0-9]{6,20}$/.test(token)) notFound();
  const { data } = await supabaseAdmin.from("employees").select("employee_key, first_name, preferred_name").eq("ppe_token", token).limit(1);
  const emp = (data ?? [])[0] as any;
  if (!emp) notFound();
  const ppe = await currentPpe();
  if (!ppe) notFound();
  const { data: ack } = await supabaseAdmin.from("ppe_acks").select("acknowledged_at").eq("employee_key", emp.employee_key).eq("version", ppe.version).limit(1);
  const first = (emp.preferred_name || emp.first_name || "").trim();
  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: "20px 14px 40px", fontFamily: "system-ui, -apple-system, sans-serif", color: "#111827", background: "#f9fafb", minHeight: "100vh" }}>
      <div style={{ fontSize: 13, color: "#6b7280", marginBottom: 4 }}>Amplified Event Solutions</div>
      <h1 style={{ fontSize: 22, margin: "0 0 6px" }}>Required tools &amp; PPE</h1>
      <div style={{ marginBottom: 14 }}>{first ? `${first}, please` : "Please"} read this before your first shift.</div>
      <PpeAck token={token} version={ppe.version} body={ppe.body} done={(ack ?? [])[0]?.acknowledged_at ?? null} />
    </main>
  );
}
