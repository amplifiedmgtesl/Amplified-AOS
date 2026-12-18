import MessageThread from "@/components/shared/message-thread";

export default async function LeadMessageThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MessageThread id={decodeURIComponent(id)} />;
}
