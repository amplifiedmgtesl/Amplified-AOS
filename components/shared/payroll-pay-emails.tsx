"use client";

/**
 * Payroll run → pay emails and Connor's heads-up (PAY-NOTICES.md, PLAN.md
 * phases 2–3). Nothing goes out on its own: each button opens New email with
 * everyone ticked, to review and send.
 *
 *  - Hours received: after the run is finalized ("We have your hours…").
 *  - Paid: once Paychex has processed it ("Paid: [pay date]").
 *  - Check against Paychex: AOS hours vs Paychex hours per person, so any
 *    difference can go to Connor before the crew hears "paid".
 */

import { useState } from "react";
import { checkRunAgainstPaychex } from "@/lib/messages/messages-store";
import { COMPARE_LABEL, type CompareRow } from "@/lib/messages/pay-notices";

export default function PayrollPayEmails({ runId, status, payDate }: { runId: string; status: string; payDate: string | null }) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof checkRunAgainstPaychex>> | null>(null);
  const [showMatches, setShowMatches] = useState(false);

  const ready = status === "finalized" || status === "exported";
  const open = (template: string) => { window.location.href = `/messages/new?run=${encodeURIComponent(runId)}&template=${template}`; };

  async function check() {
    setChecking(true);
    setResult(await checkRunAgainstPaychex(runId));
    setChecking(false);
  }

  function emailDifferences() {
    if (!result?.text) return;
    try {
      sessionStorage.setItem("aos.compose.prefill", JSON.stringify({
        subject: `Payroll ${result.period?.checkDate ?? payDate ?? ""}: AOS vs Paychex`,
        body: `${result.text}\nAmplified AOS`,
      }));
    } catch { /* storage unavailable */ }
    window.location.href = "/messages/new";
  }

  const diffs = (result?.rows ?? []).filter((r) => r.kind !== "match");
  const matches = (result?.rows ?? []).filter((r) => r.kind === "match");
  const shown: CompareRow[] = showMatches ? result?.rows ?? [] : diffs;

  return (
    <div className="card hide-print">
      <div className="action-row" style={{ gap: 8, alignItems: "center" }}>
        <strong style={{ flex: 1 }}>✉️ Crew emails</strong>
        <button className="secondary" disabled={!ready} onClick={() => open("hours_received")} title={ready ? "Email everyone in this run their hours and pay date. Opens for review first." : "Finalize the run first"}>
          Hours received…
        </button>
        <button className="secondary" disabled={!ready || checking} onClick={check} title="Compare this run's hours with Paychex, person by person">
          {checking ? "Checking Paychex…" : "Check against Paychex"}
        </button>
        <button className="secondary" disabled={!ready} onClick={() => open("pay_processed")} title={ready ? "Email everyone that they've been paid. Check against Paychex first." : "Finalize the run first"}>
          Paid…
        </button>
      </div>

      {result?.error && <div style={{ color: "#b91c1c", marginTop: 8, fontSize: 13 }}>{result.error}</div>}
      {result && !result.error && (
        <div style={{ marginTop: 10, fontSize: 13 }}>
          {result.note && <div style={{ color: "#b45309", marginBottom: 6 }}>{result.note}</div>}
          {result.period && (
            <div className="action-row" style={{ marginBottom: 6 }}>
              <span style={{ flex: 1 }}>
                Paychex {result.period.checkDate} ({result.period.status.toLowerCase()}): <strong>{matches.length}</strong> match,{" "}
                <strong style={{ color: diffs.length ? "#b91c1c" : undefined }}>{diffs.length}</strong> to look at
              </span>
              {matches.length > 0 && (
                <button className="secondary" style={{ fontSize: 12 }} onClick={() => setShowMatches((v) => !v)}>{showMatches ? "Hide matches" : "Show matches"}</button>
              )}
              {diffs.length > 0 && <button onClick={emailDifferences} title="Opens New email with the differences filled in">Email the differences…</button>}
            </div>
          )}
          {shown.length > 0 && (
            <table>
              <thead><tr><th>Person</th><th style={{ textAlign: "right" }}>AOS hrs</th><th style={{ textAlign: "right" }}>Paychex hrs</th><th>What</th></tr></thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i}>
                    <td>{r.name}</td>
                    <td style={{ textAlign: "right" }}>{r.aosHours ?? "—"}</td>
                    <td style={{ textAlign: "right" }}>{r.paychexHours ?? "—"}</td>
                    <td style={{ color: r.kind === "match" ? "#2a5a31" : "#b91c1c" }}>{COMPARE_LABEL[r.kind]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
