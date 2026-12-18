"use client";

/**
 * Evening-before answers for a job, for Timekeeping (John's review #1): a red
 * "✗ not coming" or amber "no reply" by the name on that day, and a count in
 * the day header. Nothing for YES or before the text went.
 */

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { dayReplyCounts, replyCountLabel, type ReplyRow } from "./logic";

export interface DayReplies {
  /** "no" | "noreply" for date|employeeKey. */
  mark: (date: string | undefined, employeeKey: string | null | undefined) => "no" | "noreply" | null;
  /** "1 not coming · 3 no reply" for a date. */
  label: (date: string) => string;
}

const EMPTY: DayReplies = { mark: () => null, label: () => "" };

export function useDayReplies(jobRequestId: string | null | undefined, refreshKey = 0): DayReplies {
  const [v, setV] = useState<DayReplies>(EMPTY);
  useEffect(() => {
    if (!jobRequestId) { setV(EMPTY); return; }
    let live = true;
    (async () => {
      const { data: days } = await supabase.from("job_request_days").select("id, event_date").eq("job_request_id", jobRequestId);
      const dateOf = new Map(((days ?? []) as any[]).map((d) => [d.id, d.event_date as string]));
      if (!dateOf.size) { if (live) setV(EMPTY); return; }
      const { data } = await supabase
        .from("job_request_assignments")
        .select("job_request_day_id, employee_key, day_text_at, coming")
        .in("job_request_day_id", [...dateOf.keys()]);
      const byDate = new Map<string, ReplyRow[]>();
      for (const a of (data ?? []) as any[]) {
        if (!a.employee_key) continue;
        const date = dateOf.get(a.job_request_day_id);
        if (!date) continue;
        const list = byDate.get(date) ?? [];
        list.push({ employeeKey: a.employee_key, dayTextAt: a.day_text_at, coming: a.coming });
        byDate.set(date, list);
      }
      const marks = new Map<string, "no" | "noreply">();
      const labels = new Map<string, string>();
      for (const [date, rows] of byDate) {
        labels.set(date, replyCountLabel(dayReplyCounts(rows)));
        const keys = new Set(rows.map((r) => r.employeeKey));
        for (const k of keys) {
          const mine = rows.filter((r) => r.employeeKey === k);
          if (mine.some((r) => r.coming === "no")) marks.set(`${date}|${k}`, "no");
          else if (mine.some((r) => r.dayTextAt) && !mine.some((r) => r.coming === "yes")) marks.set(`${date}|${k}`, "noreply");
        }
      }
      if (live) setV({
        mark: (date, key) => (date && key ? marks.get(`${date}|${key}`) ?? null : null),
        label: (date) => labels.get(date) ?? "",
      });
    })();
    return () => { live = false; };
  }, [jobRequestId, refreshKey]);
  return v;
}
