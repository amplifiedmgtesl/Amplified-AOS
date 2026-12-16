"use client";

import { Suspense } from "react";
import { AppShell } from "@/components/layout/app-shell";
import MessagesInbox from "@/components/shared/messages-inbox";

export default function MessagesPage() {
  return (
    <AppShell title="Messages" subtitle="Email to and from jobs@amplified-aos.com">
      <Suspense fallback={<div className="muted">Loading…</div>}>
        <MessagesInbox />
      </Suspense>
    </AppShell>
  );
}
