"use client";

import { Suspense } from "react";
import { AppShell } from "@/components/layout/app-shell";
import MessageBulk from "@/components/shared/message-bulk";

export default function MessageBulkPage() {
  return (
    <AppShell title="Messages" subtitle="Bulk send">
      <Suspense fallback={<div className="muted">Loading…</div>}>
        <MessageBulk />
      </Suspense>
    </AppShell>
  );
}
