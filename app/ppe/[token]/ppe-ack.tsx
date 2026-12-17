"use client";

import { useEffect, useRef, useState } from "react";

export default function PpeAck({ token, version, body, done }: { token: string; version: number; body: string; done: string | null }) {
  const endRef = useRef<HTMLDivElement>(null);
  const [atEnd, setAtEnd] = useState(false);
  const [saved, setSaved] = useState<string | null>(done);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = endRef.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setAtEnd(true); }, { threshold: 1 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  async function ack() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ppe/ack", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, version }) });
      const r = await res.json();
      if (!res.ok) setError(r.error ?? "Couldn't save. Try again.");
      else setSaved(new Date().toISOString());
    } catch {
      setError("Couldn't save. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 12, padding: 16, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{body}</div>
      <div ref={endRef} style={{ height: 1 }} />
      <div style={{ marginTop: 16 }}>
        {saved ? (
          <div style={{ color: "#166534", fontWeight: 600 }}>✓ Thanks. You acknowledged this on {new Date(saved).toLocaleDateString()}.</div>
        ) : (
          <>
            <button
              onClick={ack}
              disabled={!atEnd || busy}
              style={{ width: "100%", padding: "14px 16px", fontSize: 16, fontWeight: 600, borderRadius: 10, border: "none", color: "#fff", background: atEnd ? "#2563eb" : "#9ca3af" }}
            >
              {busy ? "Saving…" : "I've read this and will bring everything"}
            </button>
            {!atEnd && <div style={{ fontSize: 13, color: "#6b7280", marginTop: 6, textAlign: "center" }}>Scroll to the end to continue.</div>}
            {error && <div style={{ color: "#b91c1c", marginTop: 8 }}>{error}</div>}
          </>
        )}
      </div>
    </>
  );
}
