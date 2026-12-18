"use client";

import { Suspense } from "react";
import MessageBulk from "@/components/shared/message-bulk";

export default function LeadMessageBulkPage() {
  return (
    <Suspense fallback={<div className="muted">Loading…</div>}>
      <MessageBulk />
    </Suspense>
  );
}
