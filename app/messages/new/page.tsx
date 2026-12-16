"use client";

import { Suspense } from "react";
import { AppShell } from "@/components/layout/app-shell";
import MessageCompose from "@/components/shared/message-compose";

export default function NewMessagePage() {
  return (
    <AppShell title="New email" subtitle="Sent from jobs@amplified-aos.com; replies come back to Messages">
      <Suspense fallback={<div className="muted">Loading…</div>}>
        <MessageCompose />
      </Suspense>
    </AppShell>
  );
}
