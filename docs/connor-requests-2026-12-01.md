# Connor's requests — 2026-12-01

John wrote these down after a talk with Connor on 2026-12-01. **Only part of #129 is built (v2.18.3). Each of the others needs John's OK before it's built.** Backlog ids #124–#131 (see `technical-debt-backlog.md`). #129 was researched 12/01 and #125 designed 12/04; the rest have notes only.

| # | Area | Request | Status |
|---|---|---|---|
| #124 | Timekeeping | Filter / sort a day's crew by name or position | needs design |
| #125 | Timekeeping | Second position/specialty on the same record (no more two rows for one person on one day) | **designed 12/04**, not built; pay rules open |
| #126 | Import/export | Replace our coordinator spreadsheet import/export with the sheet the coordinators actually use | **built 12/05** on `feature/crew-two-lines` with Assigned Crew two lines; before the promotion |
| #127 | Crew | Crew rating (preferred flag or 1–5 stars), entered and seen by crew leads | needs design |
| #128 | Timekeeping | Drag a person to the top of the day's list (stored order per day per job) | needs design |
| #129 | Onboarding | JotForm webhook "missing the address" | **shipped v2.18.3** (12/02) and backfilled; "matches several records" still open |
| #130 | JotForm + AOS | Add Jr/Sr suffix and Date of Birth to the application form and to AOS | needs design |
| #131 | Master Calendar | "Add to Google" looks broken; add non-job events (meetings, payroll dates) that can go to Google too | needs design |

## Order (John, 2026-12-04)

Connor likes what's on dev. The first batch goes onto dev, then dev is promoted to prod.

- **First batch:** #125 first (the others work on its one-entry-per-person layout), then #124, #128 and #131.
- **After the promotion:** #126, #127, #130.
- **Not started.** John will say when to build.

---

## #124 — Timekeeping: filter / sort a day's crew

**Ask:** Within one day, let the user filter and sort the crew by name or position. Crew leads have trouble finding people on big days (the 11/28 Houston sheet had 100+ people on one day).

**Design questions**
- Filter box (name contains) plus position chips? Or sort by clicking the column headers?
- Does the sort stick (per user, per job) or reset each visit?
- Must work the same on `/lead` (crew-leader layout is separate from AppShell, see memory "crew-leader separate layout").
- How does it work with #128 (manual order)? Suggestion: "My order" is the default sort, and Name and Position are other sort options. Filtering hides rows but never changes the stored order.

**Found 12/04:** `sortForPrint` (`lib/jobs/print-format.ts`, used by the Time Clock and print sheets) can be reused. Select-all and the batch buttons must skip rows the filter hides.

## #125 — Timekeeping: one entry per person per day

**Ask:** If someone works Position A in the morning and Position B in the afternoon, today that is two timekeeping rows. Connor wants one person to never appear twice on one day. **Required before dev is promoted** (John, 2026-12-04): AOS can't block a second row until one entry can hold a second position.

**Where the second rows come from (code, dev `972abc6`)**
- **Add Crew from Job** dedupes on person + day + **shift**, so someone assigned to Load In and Load Out gets two rows on purpose. John thinks this is what confused Connor and the crew leads. Not checked against prod data.
- **+ Add Crew Member**, **Copy ↑ prev day** and **Copy → new day** never check whether the person is already on that day.

### Layout (John's design, 2026-12-04)

Everyone always has the same two lines. Line 1 is Time In/Out 1, line 2 is Time In/Out 2. There is one In, one Out and one Meal column.

| Name | | Position | Specialty | Shift | In | Out | Meal | Hours | Status |
|---|---|---|---|---|---|---|---|---|---|
| Maria Lopez | 1 | Stagehand | General | Load In | 8:00 | 12:00 | 0 | 8.00 | Pending |
| | 2 | Stagehand | General | Load In | 13:00 | 17:00 | 0 | | |
| John Smith | 1 | Stagehand | General | Load In | 8:00 | 12:00 | 0 | 8.00 | Pending |
| | 2 | Stagehand | General | **Load Out** | 22:00 | 2:00 | 0 | | |
| Dana Reed | 1 | Rigger | Up | Load In | 8:00 | 13:00 | 0 | 5.00 | Pending |
| | 2 | Rigger | Up | Load In | | | 0 | | |

- Line 2's position, specialty and shift start as a copy of line 1's. If line 1 changes, line 2 follows, unless someone already changed line 2.
- Name, hours and status show once per person, for the whole day. Approve, reject, delete, No Show and reorder (#128) act on both lines together.
- The empty Sign IN boxes come off the screen (R16) and stay on the printed sheets.
- Start/End Date come off the line: the day heading has the date, and `computeTimeEntry` works out the end date. Moving a person to another day still needs a control.
- Adding someone already on the day is refused and points to their entry.

Rejected on the way here: a **+ 2nd position** button, and an extra line only for people with a second part. Both looked inconsistent or were confusing.

### Data

- **Position, specialty and shift all match → one `timesheet_entries` row**, as today, using both time pairs.
- **Any of the three differs → a second row, linked to the first.** The main row holds In/Out 1 and the linked row holds In/Out 2 in its own `time_in2`/`time_out2`. Changing line 2 back to match folds it into one row again.
- **Why not `position2`/`specialty2`/`shift2` columns on one row:** an entry can have only one invoice line (`invoice_line_id`) and be in only one payroll run entry. Two rows let each half bill and pay at its own rate with most invoice and payroll code unchanged.
- **Why not a SQL view:** Timekeeping mostly edits, and a view that folds two rows into one can't be saved through without triggers. A read-only view for reports can be added later.

Rules enforced in the database:
1. A link column on `timesheet_entries`, blank on main rows.
2. One **main** row per job + person + day. Existing double rows are exempt (how to exempt them is still to be worked out).
3. At most **one** linked row per main row (unique on the link column).
4. No chains: a linked row can't have its own linked row.
5. A linked row has the same job, person and day as its main row, and follows it if they change.
6. A linked row must differ from its main row in position, specialty or shift.
7. Deleting the main row deletes the linked row. If either is approved, invoiced or in a payroll run, the delete is refused.

One shared helper pairs the rows, and every screen that lists or counts people uses it: Timekeeping (and `/lead`), Timesheet Review, Time Clock, print sheets, pre-invoice report, Job Health and headcounts.

The Time Clock shows the person once. They still sign in and out as 1 and 2, and AOS puts the second set on the right row.

### Pay rules: open, John is asking Connor

Doesn't block building on dev. **Needed before prod**, because changing a dropdown on line 2 can change someone's pay. Until then keep today's behavior, with the rule in one place.

| Someone works | AOS today |
|---|---|
| 3 hrs on Load In + 3 hrs on Load Out | Pays 10 hrs: a 5-hour minimum per shift |
| 3 hrs rigger + 3 hrs stagehand, same shift | Pays 6 hrs. If the job has no shifts, pays 10 (`applyDailyRulesToCandidates` groups by shift, else by position) |
| 6 hrs + 6 hrs, different position or shift, overtime after 8 | No daily overtime, because each row is worked out alone. Same position and shift all day: 4 hrs overtime |

1. Two shifts in one day: one 5-hour minimum, or one per shift?
2. Two positions in one day: one 5-hour minimum, or one per position?
3. Daily overtime: the whole day together, or each half alone? Same for pay and billing?
4. Does anyone work three positions or shifts in one day on one job? This design holds two.

**Connor's answers (email, 2026-12-06):**
1. Two shifts: a 5-hour minimum per shift (what AOS does).
2. Two positions: case by case. Sometimes two minimums; sometimes the minimum is met on the first position and the second is paid actual hours.
3. Overtime: normally per shift, not the whole day, but sometimes the whole day. "We always pay how we bill."
4. Three in a day: incredibly rare, but possible.
5. Day rate on both halves: normally half a day rate per position, within the 10 hours (or agreed length). Case by case.

**John (12/06):** keep today's rules as the default and make sure Connor can override. Before prod: **No 5hr min** can be ticked per line when the two lines are in different pay groups (different shift, or different position on a job without shifts), so line 2 can be paid actual hours. Lines in one pay group share one minimum and keep one box. After prod: a whole-day overtime override, half day rates in payroll, a third role in a day. Invoice lines can already be edited by hand and keep the edit on refresh.

### Built 2026-12-04 (branch `feature/one-entry-per-day`, not on prod)

Migration `20261204a_linked_timesheet_entries.sql` is on dev only. Decisions made while building:
- The link column is `linked_to_id`. `same_day_ok` exempts doubles that already existed and doubles made by an employee merge. Staff-app rows (`user_id` set) are outside the one-main-row rule, and their line 2 role can't be changed.
- The day's status comes from the rows that have time. Approving or rejecting acts on those rows. Role, person, date and delete lock once any row is approved; times lock per line.
- Time Clock captures and signatures are always saved against the main row, including line 2 punches.
- Folding line 2 back deletes the linked row first, then saves the main row, in one write queue.
- Picking line 1's position again on line 2 also takes its specialty, so it folds back in one step.
- Changing the filter clears the ticked people. Printing ignores the filter and keeps the sort. Dragging works only in "My order" with no filter.
- Pay and billing are unchanged from the table above. Job Health warns when someone worked both halves on a Day Rate day.
- The sign-in sheet still prints someone twice if they're assigned to two shifts, because it reads Assigned Crew.

### Questions raised before building
- Assigned Crew allows a person once per shift per day, so three shifts would not fit on import.
- Rows submitted from the staff app (`user_id` set) are skipped by the grid's save. Decide how line 2 works on them.
- If both halves are quoted at a day rate, the invoice would charge two day rates. Flag it on screen.
- Two employee records for one person still look like two people. Warn when names match; the real fix is merging.
- If line 1 runs past midnight, line 2's real start is the next day.
- Job Health must not report a linked row with no times as missing time.
- Width with the billing columns on a laptop, and the layout on a phone.

## #126 — Coordinator spreadsheet: use the format they actually use

### Decided 2026-12-05 (John): built together with Assigned Crew two lines

**Built 2026-12-05 on `feature/crew-two-lines`** (dev migration `20261205a`). Assigned Crew has the same two lines, rules, order and moves as Timekeeping; the spreadsheet is one tab per day in their layout. What was built, and how import pairs the rows: `docs/crew-roster-spreadsheet-spec.md` §0.

We're trying to get the coordinators to use **Assigned Crew** as their main place until the job starts, so it must look and work like Timekeeping, and the spreadsheet must use their layout. **Same features as today's spreadsheet** (`docs/crew-roster-spreadsheet-spec.md`), in their layout. **Every role and shift is a dropdown from the job**, never free text.

#### Assigned Crew: same as Timekeeping

- **Two lines per person per day**, the same as Timekeeping: line 2's position, specialty and shift follow line 1 until changed. All three the same → one `job_request_assignments` row; any one different → a second row linked to the first. Changing it back folds it.
- **Same database rules as `timesheet_entries`** (`linked_to_id`, `same_day_ok`): one main row per day + person, at most one linked row, no chains, the linked row has the same day and person and differs in position, specialty or shift, deleting the main row deletes the linked one. The old unique index `(day, shift, person)` is replaced, so two positions on the **same** shift becomes possible. A third shift or position in a day is refused.
- **Planned times:** line 1 holds In/Out 1 on the main row, line 2 holds In/Out 2 on the linked row, the same split as the timesheet. A single row keeps both pairs (a split shift in one role).
- **Shared per person:** name, Confirmed and Notes show once and live on the main row.
- **Same tools as Timekeeping:** find a name, position filter, sort, drag (handle, arrow keys, ⤒), move to another day, copy previous day, and adding someone already on the day is refused and points to their entry. Sorting and row order use the existing `sort_order`.
- **Staffing counts are unchanged:** each line fills one seat for its own role and shift.
- **Add Crew from Job** copies main → main and linked → linked, so `mergePlannedSlots` goes away and no planned break is lost.
- **Crew Schedule, sign-in sheet, Time Clock and Job Health** list the person once, with both parts.
- **Existing data:** a person on exactly two shifts in a day is linked into one person by the migration. Three or more in a day are listed for John before anything is changed (needs a read-only count on prod).

#### Spreadsheet: their layout, today's features

**Layout** (from the sample):
- **One tab per job day**, named `MMDD`.
- **Column A info block:** venue and address, Date, Request (one line per role with its count, from requirements or the quote), Call Time.
- **Crew table from column B:** `Count` (restarts at 1 for each role), `Position`, `Specialty`, `Shift`, `First Name`, `Last Name`, `Phone`, `In`, `Out`, `Reminder Sent`, `Confirmed`, `Notes`, `Status`, then hidden ids. People are grouped by role, with a blank row between groups, as they do it.
- **Two roles in a day = two rows**, one under each role, as they already do (sample, 11/22: Chris Davis under Fork and under Stagehand). The import pairs them: the first row is line 1, the second is line 2. A third row for the same person that day is refused in Status.

**Kept from today's file:**
- Choice of **requirements or the active quote** as the source of the open seats. Open seats export as rows with no name.
- **Dropdowns:** Position, Specialty that cascades from Position (from the job's rate card plus roles the job already uses), and Shift from the job's shifts. Names come from a dropdown of the **Employees** tab (active people within 100 miles of the venue, plus anyone already assigned). First Name, Last Name and Phone fill in from the chosen name.
- **Adding a new person** on the Employees tab, with the "Did you mean" link-or-create step on import.
- **Contact updates** (phone, email, address) offered with checkboxes on import, never clearing a value.
- **Job-identity guard** (hidden stamp) and **hidden ids** on every row, plus a hidden day id on every day tab. The date comes from that id, not from the Date cell.
- **Status column and re-export loop:** loaded, skipped (and why), over- and under-staffed for each role and shift.
- **Import deletes** assignments no longer in the file. Row order on a tab becomes the order on Assigned Crew.
- **Planned In/Out** saved per person when they differ from the day (v2.19.0 behavior).

**Changed:**
- **Gone:** the single `Crew` tab and the `Job Info` tab. The info block on each day tab replaces both.
- **Kept:** `Employees` and `Valid Roles`, as the dropdown sources.
- **Ignored on import:** tabs without an AOS day id, such as their own scratch tabs (`Riggers`, `Master List`).
- **Reminder Sent** is a new yes/no on the assignment, so it survives a re-export.

**Ask (original):** The coordinators work from their own spreadsheet, not the one AOS exports. They key it into Timekeeping by hand, without hours. Replace our coordinator spreadsheet import/export with their format.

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

**Found 12/04:** no migration needed. `timesheet_entries.sort_order` already exists, is saved from the row's place in the list, and is what the grid loads by. `syncTimesheet` skips staff-app rows, so their order wouldn't save without a change.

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

**Found 12/04 (from the code, buttons not clicked yet):** "Add to Google" is a prefilled link. **Add All Visible Events** opens one tab per event, which browsers usually block. The single link drops the minutes (8:30 becomes 8:00), and an 11 PM start can produce an invalid end time. `addEvent` and `downloadVisibleEventsIcs` already exist in `master-calendar.tsx`, but nothing calls them.
