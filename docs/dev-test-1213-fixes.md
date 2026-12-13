# Dev test run 12/13 — fixes (#1–#16)

Branch `fix/dev-test-1213` off dev (3c06936). Built unattended; judgement calls below are for John to approve or overturn.

## Judgement calls

1. **#14 meals — computeTimeEntry left unchanged.** The hours math is a synced copy in the staff app; changing it means a second deploy. With 30 gone and the default None, the existing floor-at-zero is enough. A 60 entered on both lines would still come off twice; left as is (rare, and visible).
2. **#14 legacy 30s.** A row still holding 30 (approved / paid / invoiced, which the migration skips) shows 30 in its dropdown so it doesn't look blank. New choices are only None / 60.
3. **#14 staff app not touched.** If the staff portal also defaults a 30-minute meal, its submissions would still subtract it. Check before prod.
4. **#14 migration applied to DEV** (20261213a). Verified 10 dev rows with times against computeTimeEntry: all match. PROD: run the preview query in the file first and show John the count by job.

5. **#4 notes box** is on Assigned Crew only. Timekeeping has no notes column.
6. **#6 frozen columns** use fixed widths (name 210, line 26, position 140, specialty 140 px) on screen only; the Status column is no longer pinned to the right.
7. **#7 Add Day** opens a small form (Date, Start, End); **Add** stays disabled until all three are filled, so a day can't be saved without times. Call Time is still set on the row afterwards.
8. **#8 note** ("Added N people to …") shows only when Add Crew from Job fully succeeds; errors keep their existing messages.
9. **#10 line order** uses a smaller-gap rule, not "anchored to the day's start": line 2 becomes line 1 when the gap from line 2's end to line 1's start is smaller than from line 1's end to line 2's start (fixes the 7/4 overnight case). Needs all four times; a tie keeps the order. Applied on Assigned Crew only; Timekeeping and the Time Clock get the order through Add Crew from Job. The roster import does not reorder.
10. **#11** Timekeeping already blocked times without position/specialty/shift (#106); I told you otherwise during the test, that was wrong. Assigned Crew now matches: planned times disabled with "Set … first", missing picks show "— required —".
11. **#12 shift times**: new Start/End per shift (migration 20261213b). Picking a shift overwrites that line's planned times; a shift with no times leaves them alone.
12. **#13 no change**: captures/signatures under the main row is by design (actuals sheet + job health read them there).
13. **#15 calendar**: each job_request_days day is its own calendar entry. Jobs with no days keep their single entry. "All days" is a downloaded .ics (Google's add link takes only one event). Delete on a day entry deletes the whole job's calendar event, as before.
14. **#16 seat matching**: a no-shift seat takes extra people of the same position/specialty from shifted groups only after those groups' own seats are filled. Source label moved from the bottom of tab 1 to line 2 of every tab.
15. **#2/#3**: landscape, fit 1 page wide, row 1 repeats; column A widens to its longest line (max 80); Reminder Sent 15, Confirmed 12.
16. **#1 blank print**: dev had lost the print-only job summary that prod renders on the job page (prod mounts `<JobPrintSheet>` there; dev's #86 refactor left only the comment). Restored it inside a print-only wrapper. I did not open prod in Safari to compare (needs your sign-in); the CSS/markup diff is the evidence.

## Not checked

- **No click-through in a browser.** The local server (dev DB) asks for a sign-in. Every changed page compiles and loads (job, Timekeeping, Time Clock, Master Calendar, Help). Typecheck clean; 534 tests pass (pure functions only: line order, crew order, seat matching, calendar days).
- The roster workbook print settings weren't opened in Excel.

## Prod promotion checklist (in addition to the usual)

1. Migrations on prod, in order: 20261204a, 20261205a (from the earlier batch), **20261213a meal cleanup** — run its PREVIEW query first and show John the count by job; entries cleaned gain +0.5 h — then 20261213b (shift times).
2. Check whether the staff portal defaults a 30-minute meal (judgement call 3).
3. Restore BigShow test data on dev afterwards: venue_zip blank, remove the 12/13 day and Adam's rows, end_date back to 7/5.

## CHANGELOG draft (for the prod entry)

- **Meal break is now None or 60.** A meal of 30 minutes or less is paid, so it's no longer taken off. Entries that hadn't been approved, paid or invoiced and had 30 taken off were corrected: each gains half an hour.
- **Calendar shows a job on each of its days**, with that day's times. **Add to Google Calendar** asks for this day or all days.
- **Shifts can have a Start and End time.** Picking the shift on Assigned Crew fills them in.
- **Assigned Crew:** the earlier line is always line 1; times can't be typed until position, specialty and shift are set; Notes is a bigger box; name, line, position and specialty stay in view when scrolling.
- **+ Add Day** asks for the date and times up front.
- **Add Crew from Job** keeps the Assigned Crew order and says how many it added.
- **Time Clock:** buttons that can't be used yet are greyed out.
- **Export Roster:** says whether seats came from the quote or the job requirements; quote seats take anyone in the right position whatever their shift; prints landscape, one page wide; wider columns.
- **Printing a job page from the browser** works again.

## Done

- #14 meals: dropdown None / 60, default None (new rows and DB column default), migration clears unapproved 30s and recomputes hours.
- #1 job page prints again (print-only summary restored).
- #2 #3 roster print setup and widths.
- #4 Notes box. #5 Add Crew from Job order (new people only). #6 frozen columns. #7 Add Day form. #8 fade note.
- #9 Time Clock greyed buttons. #10 line order. #11 Assigned Crew times blocked. #12 shift default times.
- #13 no change (by design). #15 calendar per day + This day / All days. #16 roster seat matching + source label.
