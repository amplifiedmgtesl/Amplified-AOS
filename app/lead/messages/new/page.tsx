"use client";

import { Suspense } from "react";
import MessageCompose from "@/components/shared/message-compose";

export default function LeadNewMessagePage() {
  return (
    <Suspense fallback={<div className="muted">Loading…</div>}>
      <MessageCompose />
    </Suspense>
  );
}
