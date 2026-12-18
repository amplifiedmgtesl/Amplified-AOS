"use client";

/**
 * Every email, text and voicemail with one person, newest first, on their
 * employee page (#messages). Each opens its conversation in Messages.
 * readOnly (the crew-leader screen): texts and voicemails only, shown in
 * full, no links into Messages.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAppPaths } from "@/lib/nav/paths";
import { loadPersonMessages, type PersonMessage } from "@/lib/messages/messages-store";
import { accessToken } from "@/lib/messages/templates-store";

async function loadReadOnly(employeeKey: string): Promise<PersonMessage[]> {
  const token = await accessToken();
  const res = await fetch(`/api/messages/person?employee=${encodeURIComponent(employeeKey)}`, { headers: { Authorization: `Bearer ${token ?? ""}` } });
  const r = await res.json().catch(() => ({}));
  return res.ok ? ((r.messages ?? []) as PersonMessage[]) : [];
}

const ICON: Record<string, string> = { email: "✉️", sms: "💬", voice: "📞" };
const SHOW_FIRST = 10;

function stamp(iso: string): string {
  return new Date(iso).toLocaleString([], { month: "numeric", day: "numeric", year: "2-digit", hour: "numeric", minute: "2-digit" });
}

export default function EmployeeMessages({ employeeKey, readOnly }: { employeeKey: string; readOnly?: boolean }) {
  const paths = useAppPaths();
  const [rows, setRows] = useState<PersonMessage[] | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    (readOnly ? loadReadOnly(employeeKey) : loadPersonMessages(employeeKey)).then(setRows);
  }, [employeeKey, readOnly]);

  // Arriving from a conversation's "Full history" link: scroll here once loaded.
  useEffect(() => {
    if (rows && typeof window !== "undefined" && window.location.hash === "#messages") {
      document.getElementById("messages")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [rows]);

  const list = rows ?? [];
  const shown = all ? list : list.slice(0, SHOW_FIRST);
  return (
    <div id="messages" style={{ marginTop: 16, scrollMarginTop: 16 }}>
      <div className="action-row" style={{ marginBottom: 8 }}>
        <h3 className="section-title" style={{ margin: 0, flex: 1 }}>{readOnly ? "Texts and voicemails" : "Messages"}</h3>
        {list.length > SHOW_FIRST && (
          <button className="secondary" onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `View All (${list.length})`}</button>
        )}
      </div>
      {rows === null ? (
        <div className="muted">Loading…</div>
      ) : list.length === 0 ? (
        <div className="muted">{readOnly ? "No texts or voicemails yet." : "No emails, texts or voicemails yet."}</div>
      ) : (
        <table className="table" style={{ fontSize: 13 }}>
          <tbody>
            {shown.map((m) => (
              <tr key={m.id}>
                <td style={{ whiteSpace: "nowrap", width: 1 }}>
                  <span title={m.channel === "sms" ? "Text" : m.channel === "voice" ? "Voicemail" : "Email"}>{ICON[m.channel] ?? "•"}</span>{" "}
                  <span title={m.direction === "inbound" ? "From them" : "To them"}>{m.direction === "inbound" ? "↙" : "↗"}</span>
                </td>
                <td style={{ whiteSpace: "nowrap", width: 1 }} className="muted">{stamp(m.created_at)}</td>
                <td>
                  {readOnly ? (
                    <span style={{ whiteSpace: "pre-wrap" }}>{m.body || m.body_snippet || "(no text)"}</span>
                  ) : m.thread_id ? (
                    <Link href={paths.thread(m.thread_id)}>{m.subject || m.body_snippet || "(no text)"}</Link>
                  ) : (
                    m.subject || m.body_snippet || "(no text)"
                  )}
                  {!readOnly && m.subject && m.body_snippet && <div className="muted" style={{ fontSize: 12 }}>{m.body_snippet.slice(0, 140)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
