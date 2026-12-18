"use client";

import { Suspense } from "react";
import MessagesInbox from "@/components/shared/messages-inbox";

export default function LeadMessagesPage() {
  return (
    <Suspense fallback={<div className="muted">Loading…</div>}>
      <MessagesInbox />
    </Suspense>
  );
}
