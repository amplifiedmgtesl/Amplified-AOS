"use client";

/**
 * Where links go: crew leaders use their own app under /lead (own layout),
 * everyone else the main AOS pages. Shared screens (Messages, job tabs) use
 * this so a crew leader's links stay inside /lead.
 */

import { usePathname } from "next/navigation";

export interface AppPaths {
  lead: boolean;
  messages: string;
  thread: (id: string) => string;
  newMessage: (query?: string) => string;
  employee: (key: string, hash?: string) => string;
  job: (id: string) => string;
  /** One bulk line: every send of a kind (invite, booked...) on a job. */
  bulk: (jobId: string, category: string) => string;
}

export function appPaths(lead: boolean): AppPaths {
  const m = lead ? "/lead/messages" : "/messages";
  return {
    lead,
    messages: m,
    thread: (id) => `${m}/${encodeURIComponent(id)}`,
    newMessage: (query) => `${m}/new${query ? `?${query}` : ""}`,
    employee: (key, hash) => `${lead ? "/lead/employees" : "/employee-directory"}/${encodeURIComponent(key)}${hash ? `#${hash}` : ""}`,
    job: (id) => `${lead ? "/lead/jobs" : "/job-requests"}/${encodeURIComponent(id)}`,
    bulk: (jobId, category) => `${m}/bulk?job=${encodeURIComponent(jobId)}&kind=${encodeURIComponent(category)}`,
  };
}

export function useAppPaths(): AppPaths {
  const pathname = usePathname() ?? "";
  return appPaths(pathname.startsWith("/lead"));
}
