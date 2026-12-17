"use client";

import { Suspense } from "react";
import { AppShell } from "@/components/layout/app-shell";
import MessageCompose from "@/components/shared/message-compose";

export default function NewMessagePage() {
  return (
    <AppShell title="New message" subtitle="Email from jobs@amplified-aos.com or a text from the Crew number; replies come back to Messages">
      <Suspense fallback={<div className="muted">Loading…</div>}>
        <MessageCompose />
      </Suspense>
    </AppShell>
  );
}
