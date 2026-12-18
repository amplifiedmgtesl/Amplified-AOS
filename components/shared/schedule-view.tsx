"use client";

/**
 * Maintenance → Schedule (John 12/18): what AOS does on its own at set times,
 * in plain words. View only; changing these is a code change for now
 * (making it editable is on the backlog).
 *
 * Keep in step with: vercel.json (Paychex), the database timer that calls
 * /api/crew-texts/timer, DAY_TEXT_* in lib/crew-texts/logic.ts.
 */

const ROWS: { what: string; when: string; notes: string }[] = [
  {
    what: "Evening-before text",
    when: "Checked every hour. Each person gets it 12 hours before their arrival.",
    notes: "Only between 8 AM and 9 PM in the job's time zone. When 12 hours before falls outside those hours, it goes earlier (9 PM), never later. Someone booked late at night gets it at 8 AM, or not at all if they arrive before then. A job whose crew page isn't ready gets none (Health Check shows it). Anyone who hasn't acknowledged the PPE list gets the PPE text again with it.",
  },
  {
    what: "Paychex: get the latest",
    when: "Every Monday night, 10 PM Eastern (11 PM in summer).",
    notes: "Reads Paychex and saves a copy in AOS. Update from Paychex on the Onboarding screen does the same any time.",
  },
  {
    what: "Paychex: process",
    when: "30 minutes after the Monday pull.",
    notes: "Updates AOS from that copy wherever Paychex is the source of truth: Payroll IDs and contact details.",
  },
];

export default function ScheduleView() {
  return (
    <div className="card">
      <h3 className="section-title" style={{ marginTop: 0 }}>Schedule</h3>
      <table className="table" style={{ fontSize: 14 }}>
        <thead>
          <tr><th style={{ width: 200 }}>What</th><th style={{ width: 280 }}>When</th><th>Notes</th></tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.what}>
              <td><strong>{r.what}</strong></td>
              <td>{r.when}</td>
              <td>{r.notes}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
