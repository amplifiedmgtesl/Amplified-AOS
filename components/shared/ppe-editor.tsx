"use client";

/**
 * Maintenance → PPE: the Required Tools & PPE text crew acknowledge on their
 * PPE page. Saving makes a new version; everyone is asked again the next time
 * they're booked or texted the evening before.
 */

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useUserRole } from "@/lib/auth/use-user-role";

interface Version { version: number; body: string; created_at: string }

export default function PpeEditor() {
  const role = useUserRole();
  const [versions, setVersions] = useState<Version[]>([]);
  const [draft, setDraft] = useState("");
  const [acks, setAcks] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    const { data } = await supabase.from("ppe_versions").select("version, body, created_at").order("version", { ascending: false });
    const list = (data ?? []) as Version[];
    setVersions(list);
    setDraft(list[0]?.body ?? "");
    if (list[0]) {
      const { count } = await supabase.from("ppe_acks").select("id", { count: "exact", head: true }).eq("version", list[0].version);
      setAcks(count ?? 0);
    }
  }
  useEffect(() => { load(); }, []);

  const current = versions[0];
  const changed = draft.trim() !== (current?.body ?? "").trim();

  async function save() {
    setBusy(true);
    setNotice(null);
    const next = (current?.version ?? 0) + 1;
    const { error } = await supabase.from("ppe_versions").insert({ version: next, body: draft.trim() });
    setBusy(false);
    if (error) { setNotice({ ok: false, text: error.message }); return; }
    setNotice({ ok: true, text: `Saved as version ${next}. Everyone is asked to acknowledge it again.` });
    load();
  }

  return (
    <div className="card">
      <div className="action-row" style={{ marginBottom: 8 }}>
        <h2 className="section-title" style={{ margin: 0, flex: 1 }}>Required tools &amp; PPE</h2>
        {current && (
          <span className="muted" style={{ fontSize: 13 }}>
            Version {current.version} · {new Date(current.created_at).toLocaleDateString()} · {acks ?? "…"} acknowledged
          </span>
        )}
      </div>
      <textarea value={draft} onChange={(e) => { setDraft(e.target.value); setNotice(null); }} rows={16} style={{ width: "100%", fontSize: 14, lineHeight: 1.5 }} disabled={role !== "admin"} />
      {role === "admin" && (
        <div className="action-row" style={{ marginTop: 8 }}>
          <button onClick={save} disabled={busy || !changed || !draft.trim()} title="Crew see it on the job page and their PPE page; a new version asks everyone again">
            {busy ? "Saving…" : `Save as version ${(current?.version ?? 0) + 1}`}
          </button>
          {changed && <button className="secondary" onClick={() => setDraft(current?.body ?? "")}>Undo changes</button>}
        </div>
      )}
      {notice && <div style={{ color: notice.ok ? "#2a5a31" : "#b91c1c", marginTop: 8, fontSize: 13 }}>{notice.text}</div>}
      {versions.length > 1 && (
        <details style={{ marginTop: 12 }}>
          <summary className="muted" style={{ fontSize: 13, cursor: "pointer" }}>Earlier versions</summary>
          {versions.slice(1).map((v) => (
            <div key={v.version} style={{ borderTop: "1px solid var(--line)", padding: "8px 0", fontSize: 13 }}>
              <strong>Version {v.version}</strong> <span className="muted">{new Date(v.created_at).toLocaleDateString()}</span>
              <div style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{v.body}</div>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
