# Connor's requests — 2026-12-01

John wrote these down after a talk with Connor on 2026-12-01. **Nothing is built yet. Each one needs a design and John's OK first.** Backlog ids #124–#131 (see `technical-debt-backlog.md`). The only research done so far is #129 (JotForm addresses), below.

| # | Area | Request | Status |
|---|---|---|---|
| #124 | Timekeeping | Filter / sort a day's crew by name or position | needs design |
| #125 | Timekeeping | Second position/specialty on the same record (no more two rows for one person on one day) | needs design |
| #126 | Import/export | Replace our coordinator spreadsheet import/export with the sheet the coordinators actually use | needs design |
| #127 | Crew | Crew rating (preferred flag or 1–5 stars), entered and seen by crew leads | needs design |
| #128 | Timekeeping | Drag a person to the top of the day's list (stored order per day per job) | needs design |
| #129 | Onboarding | JotForm webhook "missing the address" | **researched** — causes found, fix not built |
| #130 | JotForm + AOS | Add Jr/Sr suffix and Date of Birth to the application form and to AOS | needs design |
| #131 | Master Calendar | "Add to Google" looks broken; add non-job events (meetings, payroll dates) that can go to Google too | needs design |

---

## #124 — Timekeeping: filter / sort a day's crew

**Ask:** Within one day, let the user filter and sort the crew by name or position. Crew leads have trouble finding people on big days (the 11/28 Houston sheet had 100+ people on one day).

**Design questions**
- Filter box (name contains) plus position chips? Or sort by clicking the column headers?
- Does the sort stick (per user, per job) or reset each visit?
- Must work the same on `/lead` (crew-leader layout is separate from AppShell, see memory "crew-leader separate layout").
- How does it work with #128 (manual order)? Suggestion: "My order" is the default sort, and Name and Position are other sort options. Filtering hides rows but never changes the stored order.

## #125 — Timekeeping: two positions on one record

**Ask:** If someone works Position A in the morning and Position B in the afternoon, today that is two timekeeping rows. Capture the afternoon position/specialty on the same record, so one person never appears twice on one day. Connor says they're getting a lot of duplicates now, because they key everything into Timekeeping (see #126).

**Design questions (this one is big: pay, billing and invoices all read these rows)**
- What changes in the data: a "second segment" on the row (position 2, specialty 2, time switched), or keep two rows and make the screen show them as one line?
- Pay: OT/DT is worked out per person per day/week, so splitting hours between two pay rates must still add up. The Paychex / payroll export would need one earning line per position.
- Billing: invoice pull and the pre-invoice report group by position/specialty (`lib/rates/timesheet-group-pricing.ts`). Each segment has to price at its own rate.
- Fits with the planned-vs-actual / timesheet↔invoice redesign (#2/#3/#4). It may be cheaper to do it inside that work.
- Separate quick win: warn (or block) when the same person is added twice on the same day of the same job, unless the second row is a real second position. That deals with accidental duplicates even before the bigger change.

## #126 — Coordinator spreadsheet: use the format they actually use

**Ask:** The coordinators work from their own spreadsheet, not the one AOS exports. They key it into Timekeeping by hand, without hours. Replace our coordinator spreadsheet import/export with their format.

**Sample:** `AES_HOU_26112329.xlsx` (John's Downloads, 2026-12-01; Daikin Park, Houston, 11/19–11/30). Not copied into the repo because it has phone numbers.

**What the sample looks like**
- **One tab per day**, named `MMDD` (`1119`, `1120` … `1130`; no 1126).
- **Left block (column A), free text:** venue / city ("Houston Texas", "Daikin Park", street, "Houston, TX 77002"), `Date` + the date, `Request` + one line per role with its headcount ("Riggers - 7", "Climbers - 4", "Down Riggers - 6", "Forks - 4", "Hands - 40"), `CALL TIME:` + a time.
- **Crew table (columns B on):** `Count` (numbering restarts at 1 for each role), `Role` (Crew Chief, Rigger, Up Rigger, Down Rigger, Climber, Fork, Stagehand …), `First Name`, `Last Name`, `Phone Number`, then columns that change from day to day: `Reminder Sent` / `Reminders Sent`, `Confirmed` / `CONFIRMED`, `Showed up`, `In Time`, `Out Time`, `Onboarded`, `Notes`, and free notes such as "Need APP/ONB", "called out", "checked in, but disappeared".
- **Other tabs:**
  - `Riggers`: a roster with Contacted / Confirmed / Test Given / Test Returned, plus one column per day (23rd…30th) holding codes like X / C / H / RU / UR.
  - `Master List`: the whole pool with Location, Email, Contacted, Confirmed, Needs Onboard, and a legend ("Not Available", "No Show/No Response") that is probably cell colors.
  - `Hands 25-29`: a list of names with the days each person works ("25,27,28,29").
- It's messy: column headers aren't the same from day to day, names have nicknames in quotes (`Phornjarin "Aga"`), names have stray spaces, phones come in several formats, and some rows have no Count.

**Design questions**
- **Import:** read every day tab into planned crew (Phase 0 crew assignments), matching people by phone first, then by name (with the "Did you mean" nickname matching). Rows that don't match go to Onboarding. Should `In Time` / `Out Time`, when present, become actual hours?
- **Export:** produce the same layout (tab per day, left block, crew table) from AOS, so coordinators can start from AOS and keep working the way they do now.
- Which columns are part of the format, and which are the coordinators' own notes that we just carry along (Reminder Sent, Confirmed, Showed up, Notes)?
- Do the role names map cleanly to AOS positions/specialties (Up Rigger / Down Rigger / Climber / Fork / Hands)?
- Does every coordinator use this layout, or only Houston? We should get one or two more samples before building.
- Related backlog: "Bulk import: load crew assignments from a spreadsheet", #11 (bulk-import actual hours), and `docs/crew-roster-spreadsheet-spec.md` (the format we built, which nobody uses).

## #127 — Crew rating

**Ask:** Crew leads can enter a rating for workers and also see it. It's used to decide who to cut early when crew aren't needed any more, so the better workers stay. Options: a "preferred" checkbox, or a 1–5 star rating. **The real problem is getting people to enter it.** Crew leads often don't know the workers when they're in a city they don't normally work.

**Design questions**
- Store the rating per job/day per rater (who rated, when, which job), then show the average or latest on the person. Or just one value on the person?
- Stars vs. preferred flag vs. both (e.g. thumbs up/down per shift, which is quicker to enter, adding up to a score).
- Where it's entered: at sign-out / end of day in Timekeeping or the kiosk, a one-tap prompt per person. That's the moment the crew lead actually knows how they did.
- Where it shows: next to the name in Timekeeping and in the crew picker, and as a sort option ("best first") for deciding who to cut.
- Who can see it: crew leads, coordinators, admin. Never the crew themselves.
- Could also use facts we already have: no-shows, call-outs, days worked.

## #128 — Timekeeping: drag to reorder

**Ask:** Timekeeping lists crew in the order they were added. Connor wants to drag someone to the top. That means storing a sequence number for each person within each day of a job.

**Design questions**
- Where it's stored: a `sort_order` on the timesheet row / crew-assignment row for that day. New people go to the bottom.
- Does the order copy to the next day when crew is carried forward?
- Touch drag on phones (`/lead`), and up/down buttons as the fallback.
- Works together with #124 (sort/filter) and #125 (one row per person).

## #129 — Onboarding: JotForm webhook "missing the address" (researched 2026-12-01)

**Report:** Connor saw several new employees added without an address, but the address was in their JotForm application.

**What the prod data shows** (read-only, `jotform_application_log` + `employees`, 2026-12-01):

1. **The webhook drops the state when the applicant types it out in full.** JotForm sends the state the way the applicant typed it ("Texas"). `parseWebhook` only keeps a 2-letter code (`tidyState`, and the `/^[A-Z]{2}$/` check in `contactColumns`), so "Texas" gets thrown away. **42 of 253 created and about 20 of 112 updated records got no state_code (and no state).** Nearly all were in the Houston hiring wave, 11/27–11/30. A street with no state is not a usable address: `lib/paychex/fill.ts` `mailingAddress()` needs street + city + a 2-letter state + zip. So **Send to Paychex / Fill sends no address, and the person shows up in Paychex with a name but no address.** That's very likely what Connor saw. (Only 7 are still missing it today, so the others seem to have been fixed by hand in Paychex and synced back.)
2. **ZIP+4 is dropped too.** `contactColumns` keeps only exactly 5 digits. `77025-1234` is thrown away (6 webhook rows). Same result: the address is incomplete.
3. **Applicants from the 10/20 one-time CSV load never got a street or city.** That was on purpose: the CSV joins street and city into one string. But **139 current records still have no street while their application on file (`application_contact.address`) has a full one.** These are older applicants who come back to work. The address can be recovered from `application_contact`.
4. **"Matches several records" writes nothing.** 4 webhook submissions matched 2 records by name, so AOS left both records alone. This is the duplicate problem: the address sits only in the log.
5. **Not the cause:** the webhook gets the address on 451 of 463 posts (the rest left it blank). Merges carried the address over correctly in all 8 cases checked. No webhook-created record lost its street.

**Proposed fix (not built; needs OK)**
- `parseWebhook`: turn full state names into codes (a 50-state + DC + territories table, ignoring case, and also catching "N.C", "Tx"). Accept ZIP+4 (keep the first 5 digits, or store all 9 since Paychex takes `NNNNN-NNNN`).
- Use the same state lookup for the CSV-style one-line address, so one backfill can fill street/city/state/zip from `application_contact.address` for the 139 blank-street records and the 7 records missing a state. Fill blanks only; dry run first, then John OKs it, same as the 11/09 Paychex fill backfill.
- Onboarding: mark a person whose address is incomplete (missing state or zip) before Send to Paychex, so it's caught before Paychex.
- "Several" matches: list them on Onboarding as "applied, matches 2 records — merge first".
- Keep asking Connor for names when it happens, so we can check each one against the log.

## #130 — Jr/Sr and Date of Birth

**Ask:** Add a Jr/Sr (suffix) field and a Date of Birth field to the JotForm application, and to AOS. Both help tell duplicates apart (father/son with the same name), and Paychex needs them.

**Design questions**
- JotForm: **never edit the live form without John's OK.** New question IDs need to be added to `parseWebhook` (today: 2 name, 3 email, 4 phone, 5 address, 6 position, 13 text opt-in). JotForm's Full Name field can turn on a Suffix sub-field, which may be easier than a separate question.
- AOS: `employees.name_suffix` and `employees.date_of_birth`. DOB is sensitive PII: decide who can see it (admin/payroll only?), and note it ties into the security work (#22/#28/#123).
- Matching: `lib/jotform/application.ts` already looks at Jr/Sr in names (`suffixOf`). Use the stored suffix field, and use DOB as a strong tie-breaker for "same name, different person".
- Paychex: map both into the onboard/fill payloads (check the Paychex worker API field names: `legalName.suffix`, `birthDate`). Add both to the Paychex sync as well.

## #131 — Master Calendar: Google + non-job events

**Ask:** (1) "Add to Google" on the Master Calendar seems broken. Nobody has touched it lately, but it needs to work. (2) Add non-job events to the calendar (crew-leader meeting, payroll dates), and let Connor add those to his Google Calendar too.

**Design questions**
- First, find out how "Add to Google" works today (a link that opens a prefilled template, an .ics file, or an API call) and why it fails. Not looked at yet.
- Non-job events: a `calendar_events` table (title, start/end or all-day, repeats, notes, who can see it). Payroll dates could be generated from the pay schedule instead of typed in.
- Google: the simple way is a per-event "Add to Google" template link. The better way is an AOS iCal feed (subscribe once and everything shows up and stays updated). The full Google Calendar API is the heaviest option.
- Who can create events (admin/coordinator) and who sees them (crew leads?).
