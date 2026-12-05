/**
 * Shared layout contract for the crew-roster spreadsheet round-trip.
 *
 * Both crew-roster-export.ts (writes the workbook) and crew-roster-import.ts
 * (reads it back) import these constants so the two halves can never drift.
 *
 * Version 2 (#126, 2026-12-05): the coordinators' layout — one tab per job
 * day, an info block in column A, the crew table from column B, grouped by
 * role, and two rows for a person with two roles that day.
 *
 * Design spec: docs/crew-roster-spreadsheet-spec.md
 */

export const ROSTER_SCHEMA_VERSION = 2;

/** Fixed sheet (tab) names. Every other tab is a day tab (named MMDD) or the
 *  coordinators' own scratch tab, which the import ignores. */
export const SHEET = {
  employees: "Employees",
  validRoles: "Valid Roles",
  /** very-hidden machine-stamp sheet — the import job-identity guard reads this */
  meta: "_meta",
} as const;

export type RosterSource = "requirements" | "quote";

/** Column A of a day tab: venue, Date, Request, Call Time. Free text. */
export const DAY_INFO_COL = 1;

/**
 * Day-tab crew table, 1-based columns, in write order. Header row is row 1,
 * data from row 2, a blank row between role groups. Columns from
 * `assignmentId` on are hidden.
 */
export const DAY_COL = {
  count: 2,       // restarts at 1 for each role group
  position: 3,    // dropdown (Valid Roles)
  specialty: 4,   // dropdown that cascades from the row's Position
  shift: 5,       // dropdown of the job's shifts
  employee: 6,    // dropdown of the Employees tab — the field they fill
  first: 7,       // filled from Employee by formula
  last: 8,
  phone: 9,
  in: 10,         // this person's planned In for this line (the day's when blank)
  out: 11,
  reminder: 12,   // Yes/No
  confirmed: 13,  // Yes/No
  notes: 14,
  status: 15,     // written on (re-)export; read-only guidance
  // hidden binding ids
  assignmentId: 16,
  positionId: 17,
  specialtyId: 18,
  shiftId: 19,
  /** Row 1 of this column holds the tab's AOS day id. The tab's day comes
   *  from it, never from the Date text or the tab name. */
  dayId: 20,
} as const;

export const DAY_HEADERS: Record<keyof typeof DAY_COL, string> = {
  count: "Count", position: "Position", specialty: "Specialty", shift: "Shift",
  employee: "Employee", first: "First Name", last: "Last Name", phone: "Phone",
  in: "In", out: "Out", reminder: "Reminder Sent", confirmed: "Confirmed",
  notes: "Notes", status: "Status",
  assignmentId: "assignment_id", positionId: "position_id", specialtyId: "specialty_id", shiftId: "shift_id",
  dayId: "", // the cell holds the day id itself
};

export const DAY_FIRST_HIDDEN_COL = DAY_COL.assignmentId;
export const DAY_LAST_COL = DAY_COL.dayId;

/** Employees tab columns, 1-based. `employeeKey` (last) is hidden. */
export const EMP_COL = {
  fullName: 1,
  first: 2,
  last: 3,
  phone: 4,
  email: 5,
  address: 6,
  city: 7,
  state: 8,
  zip: 9,
  employeeKey: 10, // hidden — blank on coordinator-added rows (import mints one)
} as const;

export const EMP_HEADERS = [
  "Full Name", "First", "Last", "Phone", "Email",
  "Address", "City", "State", "Zip", "employee_key",
];

/** Valid Roles tab columns, 1-based. NO rate columns — coordinators never see
 *  billing or pay figures anywhere in the workbook. */
export const ROLE_COL = {
  position: 1,    // sorted by position so each position's specialties are contiguous (cascade needs this)
  specialty: 2,
  specialtyId: 3, // hidden — authoritative id for (position,specialty) name→id resolution on import
  positionList: 4, // hidden — distinct positions; source for the Position dropdown
  shiftList: 5,   // hidden — the job's shift labels; source for the Shift dropdown
} as const;

export const ROLE_HEADERS = ["Position", "Specialty", "specialty_id", "Positions", "Shifts"];

/** Machine stamp written to the _meta sheet (A1, JSON). The import guard
 *  compares `jobRequestId` against the screen's job before any write. */
export type RosterMeta = {
  schemaVersion: number;
  jobRequestId: string;
  jobNo: string;
  eventName: string;
  source: RosterSource;
  quoteId?: string;
  quoteDisplayCode?: string;
  exportedAt: string; // ISO; stamped by the caller (Date is unavailable in some sandboxes)
};

export const YES = "Yes";
export const NO = "No";

/** Tab name for a job day: MMDD, as the coordinators name them. A second day
 *  with the same MMDD (a job spanning a year) gets the year added. */
export function dayTabName(eventDate: string, taken: Set<string>): string {
  const base = eventDate.length >= 10 ? eventDate.slice(5, 7) + eventDate.slice(8, 10) : (eventDate || "Day");
  let name = base;
  if (taken.has(name.toLowerCase())) name = `${base} ${eventDate.slice(0, 4)}`;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} (${i})`;
  taken.add(name.toLowerCase());
  return name;
}
