/**
 * /job/<code> — the shared job page crew get in their "You're booked" text.
 * Public: the random code is the key. Same page for everyone on the job, so
 * nothing personal and no pay. Event, venue (map link), days and start times,
 * Add to calendar, the job's Crew Instructions, the lead's name and phone,
 * the PPE list, and Text us / Email us (both land in AOS Messages).
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { crewSmsNumber, currentPpe, loadJobContext, personName } from "@/lib/crew-texts/server";
import { getConfig } from "@/lib/notifications/config";
import { jobQuestionPrefix } from "@/lib/messages/threads";
import { jobCalendarEvents } from "@/lib/crew-texts/calendar";
import { googleCalendarUrl } from "@/lib/crew-texts/logic";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { formatPhone } from "@/lib/dialpad/events";
import { clockLabel, clockMinutes, isLeadPosition } from "@/lib/crew-texts/logic";
import { dayName, shortDate } from "@/lib/messages/values";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "AES job details", robots: { index: false, follow: false } };

const box: React.CSSProperties = { background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 16, marginBottom: 12 };
const h2: React.CSSProperties = { fontSize: 13, textTransform: "uppercase", letterSpacing: 0.5, color: "#6b7280", margin: "0 0 8px" };
const btn: React.CSSProperties = { display: "inline-block", padding: "10px 14px", borderRadius: 10, background: "#2563eb", color: "#fff", textDecoration: "none", fontWeight: 600, fontSize: 15 };
const btn2: React.CSSProperties = { ...btn, background: "#fff", color: "#1d4ed8", border: "1px solid #bfdbfe" };

export default async function JobPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[A-Z0-9]{4,12}$/.test(code)) notFound();
  const { data: job } = await supabaseAdmin.from("job_requests").select("id").eq("share_code", code).limit(1);
  const id = (job ?? [])[0]?.id as string | undefined;
  if (!id) notFound();
  const ctx = await loadJobContext(id);
  if (!ctx) notFound();
  const j = ctx.job;
  const ppe = await currentPpe();
  const events = jobCalendarEvents(ctx);
  const sms = crewSmsNumber();
  const smsLabel = formatPhone(sms);
  const jobEmail = getConfig().fromEmail;
  const question = jobQuestionPrefix(j.event_name, code);

  const street = [j.venue_address, j.venue_address_2].filter(Boolean).join(", ");
  const cityLine = [j.city, [j.state, j.venue_zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") || j.city_state || "";
  const address = [street, cityLine].filter(Boolean).join(", ");
  const mapQuery = [j.venue, address].filter(Boolean).join(", ");
  const leads = new Map<string, { name: string; phone: string; days: string[] }>();
  for (const r of ctx.rows) {
    if (!isLeadPosition(r.position)) continue;
    const p = ctx.people.get(r.employeeKey);
    const name = personName(p);
    const cur = leads.get(name) ?? { name, phone: p?.phone ? formatPhone(p.phone) : "", days: [] };
    if (!cur.days.includes(r.eventDate)) cur.days.push(r.eventDate);
    leads.set(name, cur);
  }

  return (
    <main style={{ maxWidth: 640, margin: "0 auto", padding: "20px 14px 40px", fontFamily: "system-ui, -apple-system, sans-serif", color: "#111827", background: "#f9fafb", minHeight: "100vh" }}>
      <div style={{ fontSize: 13, color: "#6b7280", marginBottom: 4 }}>Amplified Event Solutions</div>
      <h1 style={{ fontSize: 24, margin: "0 0 14px" }}>{j.event_name || "Job details"}</h1>

      <section style={box}>
        <h2 style={h2}>Where</h2>
        <div style={{ fontWeight: 600 }}>{j.venue}</div>
        {address && <div>{address}</div>}
        {mapQuery && (
          <a href={`https://maps.google.com/?q=${encodeURIComponent(mapQuery)}`} style={{ display: "inline-block", marginTop: 8 }}>
            Open in Maps
          </a>
        )}
      </section>

      <section style={box}>
        <h2 style={h2}>When</h2>
        {ctx.days.map((d) => {
          const call = clockMinutes(d.call_time);
          const start = clockMinutes(d.start_time);
          return (
            <div key={d.id} style={{ display: "flex", gap: 12, padding: "4px 0" }}>
              <span style={{ width: 110 }}>{dayName(d.event_date)} {shortDate(d.event_date)}</span>
              <span>
                {call != null && <>Call {clockLabel(call)}</>}
                {call != null && start != null && " · "}
                {start != null && <>Start {clockLabel(start)}</>}
              </span>
            </div>
          );
        })}
        <div style={{ fontSize: 13, color: "#6b7280", marginTop: 6 }}>Your own arrival time is in your evening-before text.</div>
        {events.length > 0 && (
          <details style={{ marginTop: 12 }}>
            <summary style={{ ...btn, display: "inline-block", cursor: "pointer", listStyle: "none" }}>📅 Add to calendar</summary>
            <div style={{ marginTop: 10, display: "grid", gap: 10 }}>
              <div>
                <a href={`/job/${code}/calendar`} style={btn2}>iPhone, Android or Outlook</a>
                <div style={{ fontSize: 13, color: "#6b7280", marginTop: 4 }}>Adds {events.length === 1 ? "the day" : events.length === 2 ? "both days" : `all ${events.length} days`}{events.length > 1 ? " at once" : ""}.</div>
              </div>
              <div>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>Google Calendar{events.length > 1 ? ": one day at a time" : ""}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {events.map((e) => (
                    <a key={e.uid} href={googleCalendarUrl(e)} target="_blank" rel="noreferrer" style={{ ...btn2, padding: "8px 10px", fontSize: 13 }}>
                      Add {e.label}
                    </a>
                  ))}
                </div>
              </div>
            </div>
          </details>
        )}
      </section>

      {j.crew_instructions?.trim() && (
        <section style={box}>
          <h2 style={h2}>Crew Instructions</h2>
          <div style={{ whiteSpace: "pre-wrap" }}>{j.crew_instructions}</div>
        </section>
      )}

      {leads.size > 0 && (
        <section style={box}>
          <h2 style={h2}>Lead</h2>
          {[...leads.values()].map((l) => (
            <div key={l.name} style={{ padding: "4px 0" }}>
              <strong>{l.name}</strong>
              {l.phone && <> · <a href={`tel:+1${l.phone.replace(/\D/g, "").slice(-10)}`}>{l.phone}</a></>}
              {ctx.days.length > 1 && l.days.length < ctx.days.length && (
                <span style={{ color: "#6b7280" }}> ({l.days.sort().map((d) => shortDate(d)).join(", ")})</span>
              )}
            </div>
          ))}
        </section>
      )}

      {ppe && (
        <section style={box}>
          <h2 style={h2}>Required tools &amp; PPE</h2>
          <div style={{ whiteSpace: "pre-wrap" }}>{ppe.body}</div>
        </section>
      )}

      <section style={box}>
        <h2 style={h2}>Questions?</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <a href={`sms:+1${sms}?&body=${encodeURIComponent(`${question}: `)}`} style={btn}>💬 Text us</a>
          <a href={`mailto:${jobEmail}?subject=${encodeURIComponent(question)}`} style={btn2}>✉️ Email us</a>
        </div>
        <div style={{ fontSize: 13, color: "#6b7280", marginTop: 8 }}>
          Text {smsLabel} · Email <a href={`mailto:${jobEmail}`}>{jobEmail}</a>
        </div>
      </section>
    </main>
  );
}
