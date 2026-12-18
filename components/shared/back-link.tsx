"use client";

/**
 * The one back link (John 12/18): top left of every page that has a parent,
 * same look everywhere. Goes back to the page you came from; when there is
 * none (opened from a link or a new tab), goes to `fallback`.
 */

import Link from "next/link";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

const KEY = "aos-nav-prev";
const CUR = "aos-nav-cur";

/** Remembers the previous in-app page. Mounted once in each layout. */
export function NavTracker() {
  const pathname = usePathname();
  const search = useSearchParams();
  useEffect(() => {
    try {
      const here = pathname + (search?.toString() ? `?${search}` : "");
      const cur = sessionStorage.getItem(CUR);
      if (cur && cur !== here) sessionStorage.setItem(KEY, cur);
      sessionStorage.setItem(CUR, here);
    } catch { /* private mode */ }
  }, [pathname, search]);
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
          let prev: string | null = null;
          try { prev = sessionStorage.getItem(KEY); } catch { /* ignore */ }
          if (prev && window.history.length > 1) { e.preventDefault(); router.back(); }
        }}
      >
        ← {label}
      </Link>
  );
}
