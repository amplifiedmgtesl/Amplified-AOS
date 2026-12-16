import { AppShell } from "@/components/layout/app-shell";
import MessageThread from "@/components/shared/message-thread";

export default async function MessageThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <AppShell title="Messages" subtitle="Conversation">
      <MessageThread id={decodeURIComponent(id)} />
    </AppShell>
  );
}
