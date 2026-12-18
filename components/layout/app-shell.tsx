"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import Link from "next/link";
import { HelpButton } from "./help-button";
import { Suspense } from "react";
import { NavTracker } from "@/components/shared/back-link";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase/client";
import pkg from "../../package.json";

// Short git hash of the deployed build, when Vercel exposes it. Shown next
// to the version so "what build is live?" is answerable at a glance.
const BUILD_SHA = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7);

// Order roughly follows the lifecycle: see what's happening (Dashboard,
// Calendar) → who you're working with (Clients) → the work itself (Jobs) →
// pricing (Quotes, Invoices, Rate Card) → execution (Timekeeping)
// → review/finance (Timesheet Review, Job Costing) → roster + admin.
// "/job-requests" route is kept as-is for now (rename to /jobs is part of
// Phase B in the system rewrite); only the label says "Jobs".
// Job Sheets + Call Sheets were decommissioned 2026-06-11 (routes and
// components removed). The job_sheets/job_sheet_workers tables are kept
// as inert history — legacy timesheet entries point at them.
const nav = [
  ["/dashboard", "🏠", "Dashboard"],
  ["/master-calendar", "🗓️", "Calendar"],
  ["/clients", "🏢", "Clients"],
  ["/job-requests", "📨", "Jobs"],
  ["/messages", "✉️", "Messages"],
  ["/quotes", "🧾", "Quotes"],
  ["/invoices", "💵", "Invoices"],
  ["/rate-card", "📋", "Rate Card"],
  ["/timekeeping", "⏱️", "Timekeeping"],
  ["/timekeeping/review", "✅", "Timesheet Review"],
  ["/payroll", "💰", "Payroll"],
  ["/onboarding", "🪪", "Onboarding"],
  ["/job-costing", "📈", "Job Costing"],
  ["/employee-directory", "👥", "Employees"],
  ["/maintenance", "⚙️", "Maintenance"],
] as const;

const STORAGE_KEY = "aos.sidebar.collapsed";
const SHOW_IDS_KEY = "aos.showIds";
// Matches the mobile breakpoint in globals.css. Below this the sidebar
// becomes an off-canvas drawer toggled by the topbar hamburger.
const MOBILE_QUERY = "(max-width: 960px)";

export function AppShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [userRole, setUserRole] = useState<string | null>(null);
  // Ticked for Onboarding on their user (Connor, 2026-10-27).
  const [canOnboard, setCanOnboard] = useState<boolean>(false);
  // Mobile drawer: on phones the sidebar slides in over the content instead
  // of stacking above it. `isMobile` drives which affordances render; both
  // default to a desktop-safe value so SSR and first client paint agree.
  const [isMobile, setIsMobile] = useState<boolean>(false);
  const [navOpen, setNavOpen] = useState<boolean>(false);
  // Admin debug toggle: when on, .record-id chips on rows reveal record
  // GUIDs. Default off — zero clutter for normal use. Persisted to
  // localStorage so the choice survives a reload. Body class drives the
  // CSS rule in globals.css (`body.show-ids .record-id { display: ...; }`).
  const [showIds, setShowIds] = useState<boolean>(false);

  // Role guard. Crew leaders must never see the admin shell — its nav
  // exposes the full app (Quotes, Invoices, Rate Card, Employees with
  // pay info, etc.). Reaching any admin URL (even by clicking a stray
  // link from /lead/) bounces them back to their crew-leader home.
  useEffect(() => {
    let cancelled = false;
    async function guard() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) { window.location.href = "/login"; return; }

      const { data: profile } = await supabase
        .from("profiles")
        .select("*") // not a column list: works before and after 20261027a
        .eq("id", user.id)
        .single();
      if (cancelled) return;
      // Onboarding is open to any role ticked for it on their user.
      const onboardingOk = profile?.can_onboard === true && pathname?.startsWith("/onboarding");

      if (profile?.role === "crew_leader") {
        window.location.href = "/lead/timekeeping";
        return;
      }

      // Staff (and any account with no recognised role) use the Staff Portal,
      // never AOS. The login page already refuses them; this catches a session
      // that arrived another way (e.g. a password-reset link).
      if (!["admin", "coordinator", "payroll"].includes(profile?.role ?? "")) {
        await supabase.auth.signOut();
        window.location.href = "/login";
        return;
      }

      // Payroll role: confined to /payroll/*, /employee-directory, and
      // /job-requests (read-only). Employee directory access is required
      // for the Rippling Emp No field and for setting pay rates per
      // employee/specialty — payroll owns both of those, so we let them
      // through. Jobs are viewable so payroll can see event context for
      // the hours they process (edit controls are role-gated in the job
      // screens themselves). Timekeeping and Timesheet Review are NOT
      // theirs: entering and approving hours is an ops responsibility,
      // so payroll consumes already-approved time via /payroll only
      // (grant reverted 2026-08-29; the hideBill gates left in
      // timekeeping.tsx / timesheet-review.tsx are now belt-and-braces).
      // Clients, pricing, etc. remain out of reach.
      if (profile?.role === "payroll") {
        const allowed = pathname?.startsWith("/payroll")
          || pathname?.startsWith("/employee-directory")
          || pathname?.startsWith("/job-requests")
          || pathname?.startsWith("/messages")
          || onboardingOk;
        if (!allowed) {
          window.location.href = "/payroll";
          return;
        }
      }

      // Coordinator role: crew scheduling + time, no money and no admin.
      // Allowed: Calendar, Clients, Jobs, Timekeeping (incl. Timesheet
      // Review), Employees, and the change log. Everything else — Quotes,
      // Invoices, Rate Card, Job Costing, Payroll, Maintenance, and the
      // Dashboard (it shows revenue) — bounces to Jobs. Dollar figures on
      // the allowed screens are hidden per-component (see useUserRole
      // gates in timekeeping, timesheet-review, employee-profile,
      // client-detail, job-detail).
      if (profile?.role === "coordinator") {
        const allowed = pathname?.startsWith("/master-calendar")
          || pathname?.startsWith("/clients")
          || pathname?.startsWith("/job-requests")
          || pathname?.startsWith("/timekeeping")
          || pathname?.startsWith("/employee-directory")
          || pathname?.startsWith("/changelog")
          || pathname?.startsWith("/messages")
          || onboardingOk;
        if (!allowed) {
          window.location.href = "/job-requests";
          return;
        }
      }

      setUserRole(profile?.role ?? null);
      setCanOnboard(profile?.can_onboard === true);
      setAuthChecking(false);
    }
    guard();
    return () => { cancelled = true; };
  }, [pathname]);

  // Track the mobile breakpoint so the drawer logic knows which mode we're in.
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Close the drawer whenever the route changes (a nav link was followed)
  // or when we grow back to desktop width.
  useEffect(() => { setNavOpen(false); }, [pathname]);
  useEffect(() => { if (!isMobile) setNavOpen(false); }, [isMobile]);

  // Load persisted preferences (skipped during SSR to avoid hydration mismatch)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw === "1") setCollapsed(true);
      const ids = localStorage.getItem(SHOW_IDS_KEY);
      if (ids === "1") {
        setShowIds(true);
        document.body.classList.add("show-ids");
      }
    } catch { /* ignore */ }
  }, []);

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem(STORAGE_KEY, next ? "1" : "0"); } catch { /* ignore */ }
  }
  function toggleShowIds() {
    const next = !showIds;
    setShowIds(next);
    try { localStorage.setItem(SHOW_IDS_KEY, next ? "1" : "0"); } catch { /* ignore */ }
    document.body.classList.toggle("show-ids", next);
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  // Block render until we know the user is not a crew_leader. Renders
  // nothing identifying so a page-load flash can't leak admin nav or
  // page content to a crew leader.
  if (authChecking) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center" }}>
        <p className="muted">Loading…</p>
      </div>
    );
  }

  const onb = (href: string) => canOnboard && href === "/onboarding";
  const visibleNav = userRole === "payroll"
    ? nav.filter(([href]) =>
        href === "/payroll" || href === "/employee-directory" || href === "/job-requests" || href === "/messages" || onb(href))
    : userRole === "coordinator"
    ? nav.filter(([href]) =>
        href === "/master-calendar" || href === "/clients" || href === "/job-requests"
        || href === "/timekeeping" || href === "/timekeeping/review" || href === "/employee-directory" || href === "/messages" || onb(href))
    : userRole === "admin"
    ? nav
    : nav.filter(([href]) => href !== "/onboarding" || onb(href)); // its API is admins + ticked users
  const brandSub = userRole === "payroll" ? "Payroll" : userRole === "coordinator" ? "Coordination" : "Operations Suite";

  // The collapsed (icon-only) rail is a desktop affordance. On mobile the
  // sidebar is a full-width drawer, so always show labels/logo there even if
  // the user previously collapsed the desktop rail.
  const railCollapsed = !isMobile && collapsed;

  return (
    <div className={`layout${railCollapsed ? " layout-collapsed" : ""}${navOpen ? " nav-open" : ""}`}>
      <aside className="sidebar">
        {/* Desktop rail collapse toggle (hidden on mobile via CSS). */}
        <button
          type="button"
          className="sidebar-toggle"
          onClick={toggleCollapsed}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? "›" : "‹"}
        </button>

        {/* Mobile drawer close button (hidden on desktop via CSS). */}
        <button
          type="button"
          className="drawer-close"
          onClick={() => setNavOpen(false)}
          aria-label="Close menu"
        >
          ×
        </button>

        <div style={{ textAlign: "center", marginBottom: 20 }}>
          {railCollapsed ? (
            <div className="sidebar-brand-mini">AES</div>
          ) : (
            <>
              <img src="/branding/client-logo.png" alt="Amplified Logo" className="sidebar-logo" />
              <div className="brand-sub">{brandSub}</div>
            </>
          )}
        </div>

        <div style={{ height: 12 }} />

        {visibleNav.map(([href, icon, label]) => (
          <Link
            key={href}
            href={href}
            className="nav-link"
            title={railCollapsed ? label : undefined}
            onClick={() => setNavOpen(false)}
          >
            <span style={{ fontSize: 18, marginRight: railCollapsed ? 0 : 10 }}>{icon}</span>
            {!railCollapsed && label}
          </Link>
        ))}

        <div style={{ marginTop: "auto", paddingTop: 24 }}>
          {/* Admin debug toggle — reveal record IDs across all screens.
              Useful for referencing specific rows during data cleanup
              conversations. Off by default. */}
          <button
            onClick={toggleShowIds}
            title={railCollapsed ? (showIds ? "Hide record IDs" : "Show record IDs") : undefined}
            style={{ width: "100%", background: showIds ? "#3a3a2a" : "transparent", border: "1px solid #555", color: "#999", borderRadius: 6, padding: "6px 10px", cursor: "pointer", fontSize: 11, marginBottom: 8 }}
          >
            {railCollapsed ? "🆔" : (showIds ? "🆔 IDs: on" : "🆔 Show IDs")}
          </button>
          <button
            onClick={handleSignOut}
            title={railCollapsed ? "Sign out" : undefined}
            style={{ width: "100%", background: "transparent", border: "1px solid #555", color: "#999", borderRadius: 6, padding: "8px 12px", cursor: "pointer", fontSize: 13 }}
          >
            {railCollapsed ? "⎋" : "Sign out"}
          </button>
          <Link
            href="/changelog"
            title="View change log"
            style={{ display: "block", textAlign: "center", marginTop: 8, fontSize: 11, color: "#888", textDecoration: "none" }}
          >
            {railCollapsed || !BUILD_SHA ? `v${pkg.version}` : `v${pkg.version} · ${BUILD_SHA}`}
          </Link>
        </div>
      </aside>

      {/* Dark backdrop behind the open drawer; tap to dismiss. */}
      {navOpen ? <div className="nav-backdrop" onClick={() => setNavOpen(false)} /> : null}

      <main className="main">
        <Suspense fallback={null}><NavTracker /></Suspense>
        <div className="topbar">
          {/* Hamburger — mobile only (hidden on desktop via CSS). */}
          <button
            type="button"
            className="mobile-menu-btn"
            onClick={() => setNavOpen(true)}
            aria-label="Open menu"
            aria-expanded={navOpen}
          >
            ☰
          </button>
          <img src="/branding/client-logo.png" alt="Logo" className="header-logo" />
          <div>
            <h1 className="page-title">{title}</h1>
            {subtitle ? <div className="page-subtitle">{subtitle}</div> : null}
          </div>
          <HelpButton />
        </div>

        {children}
      </main>
    </div>
  );
}
