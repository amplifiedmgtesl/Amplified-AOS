"use client";

/**
 * The one back link (John 12/18): top left of every page that has a parent,
 * same look everywhere. Goes back to the page you came from; when there is
 * none (opened from a link or a new tab), goes to `fallback`.
 */

import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { useEffect } from "react";
import { nextTrail } from "@/lib/nav/trail";

const KEY = "aos-trail";

// Was this page reached with Back/Forward? Set by popstate (moving inside the
// app) or by the browser's own record (a full page load).
let viaHistory = false;
let firstLoad = true;
if (typeof window !== "undefined") window.addEventListener("popstate", () => { viaHistory = true; });

function readTrail(): string[] {
  try { return JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch { return []; }
}

/** Keeps the trail of pages, and opens a new page at its top. Mounted once in each layout. */
export function NavTracker() {
  const pathname = usePathname();
  useEffect(() => {
    const loadedByHistory = firstLoad
      && (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "back_forward";
    const back = viaHistory || loadedByHistory;
    const trail = readTrail();
    const next = nextTrail(trail, pathname, back);
    if (next !== trail) {
      // Otherwise a page opened from far down another one starts scrolled
      // down, with its back link out of sight.
      if (!back && !firstLoad && !window.location.hash) window.scrollTo(0, 0);
      try { sessionStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
    }
    viaHistory = false;
    firstLoad = false;
  }, [pathname]);
  return null;
}

export const backLinkStyle: React.CSSProperties = {
  display: "inline-block", textDecoration: "none", padding: "6px 12px",
  border: "1px solid var(--border, #e5e7eb)", borderRadius: 6, fontSize: 13,
};

/** Its own row, for pages whose header has nothing beside it. */
export function BackRow({ fallback }: { fallback: string }) {
  return <div className="hide-print" style={{ marginBottom: 12 }}><BackLink fallback={fallback} /></div>;
}

export function BackLink({ fallback, label = "Back", style }: { fallback: string; label?: string; style?: React.CSSProperties }) {
  const router = useRouter();
  return (
      <Link
        href={fallback}
        className="secondary hide-print"
        style={{ ...backLinkStyle, ...style }}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return; // new tab
          if (readTrail().length > 1) { e.preventDefault(); router.back(); }
        }}
      >
        ← {label}
      </Link>
  );
}
