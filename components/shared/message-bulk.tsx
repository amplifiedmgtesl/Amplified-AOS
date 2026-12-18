"use client";

/**
 * One bulk line in Messages (John's review #8): every send of one kind
 * (invites, You're booked, PPE, payroll setup, evening-before) on one job.
 * Each send, then who it went to and whether it was delivered. No reply
 * here: open a person's conversation to answer them.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { BackRow } from "./back-link";
import { useSearchParams } from "next/navigation";
import { useAppPaths } from "@/lib/nav/paths";
import { batchesOf, bulkCountLabel, groupBulk } from "@/lib/messages/bulk";
import { CATEGORY_LABEL, type Category } from "@/lib/crew-texts/logic";
import { employeeNames, jobNames, listBulkRows, userNames, type BulkRow } from "@/lib/messages/messages-store";
import { supabase } from "@/lib/supabase/client";
import { formatPhone } from "@/lib/dialpad/events";

const fmt = (iso: string) => new Date(iso).toLocaleString([], { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

function deliveredText(r: BulkRow): { text: string; bad: boolean } {
  if (r.status === "failed" || r.delivery === "failed" || r.delivery === "bounced") return { text: `Failed${r.delivery_note ? `: ${r.delivery_note}` : ""}`, bad: true };
  if (r.status === "skipped") return { text: "Not sent (test system)", bad: false };
  if (r.status === "queued") return { text: "Logged (sending off)", bad: false };
  return { text: r.delivery === "delivered" ? "Delivered" : "Sent", bad: false };
}

export default function MessageBulk() {
  const params = useSearchParams();
  const paths = useAppPaths();
  const jobId = params.get("job") ?? "";
  const kind = params.get("kind") ?? "";
  const [rows, setRows] = useState<BulkRow[] | null>(null);
  const [people, setPeople] = useState<Map<string, string>>(new Map());
  const [jobName, setJobName] = useState("");
  const [senders, setSenders] = useState<Map<string, string>>(new Map());
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!jobId || !kind) return;
    listBulkRows({ jobRequestId: jobId, category: kind }).then(async (r) => {
      setRows(r);
      const [p, j, u, inv] = await Promise.all([
        employeeNames(r.map((x) => x.employee_key ?? "")),
        jobNames([jobId]),
        userNames(r.map((x) => x.sent_by ?? "")),
        supabase.from("job_invites").select("name, phone, email").eq("job_request_id", jobId).is("employee_key", null),
      ]);
      // People invited who aren't in AOS: by the number or address it went to.
      for (const i of (inv.data ?? []) as any[]) {
        if (i.phone) p.set(`to:${formatPhone(i.phone)}`, i.name);
        if (i.email) p.set(`to:${String(i.email).toLowerCase()}`, i.name);
      }
      setPeople(p);
      setJobName(j.get(jobId) ?? "");
      setSenders(u);
      const b = batchesOf(r);
      if (b.length === 1) setOpen(b[0].batchId);
    });
  }, [jobId, kind]);

  const label = CATEGORY_LABEL[kind as Category] ?? kind;
  const group = rows ? groupBulk(rows)[0] : null;
  const batches = rows ? batchesOf(rows) : [];

  return (
    <>
    <BackRow fallback={paths.messages} />
    <div className="card">
      <div className="action-row" style={{ marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0, flex: 1 }}>
          {label} · {jobId ? <Link href={`${paths.job(jobId)}?tab=messages`}>{jobName || "job"}</Link> : ""}
        </h3>
        {group && <span className="muted" style={{ fontSize: 13 }}>{bulkCountLabel(group)}{group.failed ? ` · ${group.failed} failed` : ""}</span>}
      </div>
      {!rows ? <div className="muted">Loading…</div> : batches.length === 0 ? <div className="muted">Nothing sent.</div> : (
        <table>
          <thead>
            <tr><th style={{ width: 150 }}>Sent</th><th>By</th><th>Texts</th><th>Emails</th><th>Failed</th></tr>
          </thead>
          <tbody>
            {batches.map((b) => {
              const texts = b.rows.filter((r) => r.channel === "sms").length;
              const emails = b.rows.filter((r) => r.channel === "email").length;
              const failed = b.rows.filter((r) => deliveredText(r as BulkRow).bad).length;
              const isOpen = open === b.batchId;
              return [
                <tr key={b.batchId} className="msg-row" onClick={() => setOpen(isOpen ? null : b.batchId)} title="Show who it went to">
                  <td>{isOpen ? "▾" : "▸"} {fmt(b.at)}</td>
                  <td>{b.sentBy ? senders.get(b.sentBy) ?? "" : "Automatic"}</td>
                  <td>{texts || ""}</td>
                  <td>{emails || ""}</td>
                  <td style={{ color: failed ? "#b91c1c" : undefined }}>{failed || ""}</td>
                </tr>,
                isOpen && (
                  <tr key={`${b.batchId}-people`}>
                    <td colSpan={5} style={{ padding: 0 }}>
                      <table style={{ fontSize: 13, margin: "4px 0 8px 24px", width: "calc(100% - 24px)" }}>
                        <tbody>
                          {(b.rows as BulkRow[]).map((r) => {
                            const d = deliveredText(r);
                            const who = (r.employee_key && people.get(r.employee_key)) || people.get(`to:${(r.to_address ?? "").toLowerCase()}`) || r.to_address || "";
                            return (
                              <tr key={r.id}>
                                <td>{r.channel === "email" ? "✉️" : "💬"} {r.employee_key ? <Link href={paths.employee(r.employee_key, "messages")}>{who}</Link> : who}</td>
                                <td className="muted">{r.to_address}</td>
                                <td style={{ color: d.bad ? "#b91c1c" : undefined }}>{d.text}</td>
                                <td>{r.thread_id && <Link href={paths.thread(r.thread_id)}>Conversation</Link>}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      )}
    </div>
    </>
  );
}
