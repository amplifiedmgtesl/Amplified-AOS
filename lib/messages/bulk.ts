/**
 * lib/messages/bulk.ts
 *
 * Bulk crew messages (invites, You're booked, PPE, payroll setup,
 * evening-before) as ONE line per kind per job in Messages (John's review
 * #8): "Invites · <job> · 3 sends · 145 people · 12/18 4:10 PM". A new send
 * of the same kind joins its line and moves it to the top. Pure: no I/O.
 * Unit-tested in tests/messages/bulk.test.ts.
 */

export interface BulkLogRow {
  id: string;
  job_request_id: string | null;
  category: string | null;
  batch_id: string | null;
  channel: string | null;
  employee_key: string | null;
  to_address: string | null;
  created_at: string;
  sent_by?: string | null;
  status?: string | null;
  delivery?: string | null;
}

export interface BulkGroup {
  key: string;
  jobRequestId: string;
  category: string;
  sends: number;
  people: number;
  texts: number;
  emails: number;
  failed: number;
  lastAt: string;
}

export interface BulkBatch {
  batchId: string;
  at: string;
  sentBy: string | null;
  rows: BulkLogRow[];
}

export const bulkKey = (jobRequestId: string, category: string) => `${jobRequestId}|${category}`;

const personOf = (r: BulkLogRow) => r.employee_key || (r.to_address ?? "").toLowerCase() || r.id;
const isFailed = (r: BulkLogRow) => r.status === "failed" || r.delivery === "failed" || r.delivery === "bounced";

/** One line per job + kind, newest first. Rows without a job, kind or batch aren't bulk. */
export function groupBulk(rows: BulkLogRow[]): BulkGroup[] {
  const by = new Map<string, BulkLogRow[]>();
  for (const r of rows) {
    if (!r.job_request_id || !r.category || !r.batch_id) continue;
    const k = bulkKey(r.job_request_id, r.category);
    const list = by.get(k);
    if (list) list.push(r); else by.set(k, [r]);
  }
  const out: BulkGroup[] = [];
  for (const [key, list] of by) {
    out.push({
      key,
      jobRequestId: list[0].job_request_id!,
      category: list[0].category!,
      sends: new Set(list.map((r) => r.batch_id)).size,
      people: new Set(list.map(personOf)).size,
      texts: list.filter((r) => r.channel === "sms").length,
      emails: list.filter((r) => r.channel === "email").length,
      failed: list.filter(isFailed).length,
      lastAt: list.reduce((m, r) => (r.created_at > m ? r.created_at : m), ""),
    });
  }
  return out.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** One line's sends, newest first, each with its messages. */
export function batchesOf(rows: BulkLogRow[]): BulkBatch[] {
  const by = new Map<string, BulkLogRow[]>();
  for (const r of rows) {
    if (!r.batch_id) continue;
    const list = by.get(r.batch_id);
    if (list) list.push(r); else by.set(r.batch_id, [r]);
  }
  return [...by.entries()]
    .map(([batchId, list]) => {
      const sorted = [...list].sort((a, b) => a.created_at.localeCompare(b.created_at));
      return { batchId, at: sorted[0].created_at, sentBy: sorted[0].sent_by ?? null, rows: sorted };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** "3 sends · 145 people" */
export function bulkCountLabel(g: Pick<BulkGroup, "sends" | "people">): string {
  return `${g.sends} ${g.sends === 1 ? "send" : "sends"} · ${g.people} ${g.people === 1 ? "person" : "people"}`;
}

/** "3 texts · 1 email · 2 failed" */
export function bulkChannelLabel(g: Pick<BulkGroup, "texts" | "emails" | "failed">): string {
  const n = (c: number, one: string, many: string) => (c ? `${c} ${c === 1 ? one : many}` : "");
  return [n(g.texts, "text", "texts"), n(g.emails, "email", "emails"), n(g.failed, "failed", "failed")].filter(Boolean).join(" · ");
}
