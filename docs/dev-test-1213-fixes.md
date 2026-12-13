# Dev test run 12/13 — fixes (#1–#16)

Branch `fix/dev-test-1213` off dev (3c06936). Built unattended; judgement calls below are for John to approve or overturn.

## Judgement calls

1. **#14 meals — computeTimeEntry left unchanged.** The hours math is a synced copy in the staff app; changing it means a second deploy. With 30 gone and the default None, the existing floor-at-zero is enough. A 60 entered on both lines would still come off twice; left as is (rare, and visible).
2. **#14 legacy 30s.** A row still holding 30 (approved / paid / invoiced, which the migration skips) shows 30 in its dropdown so it doesn't look blank. New choices are only None / 60.
3. **#14 staff app not touched.** If the staff portal also defaults a 30-minute meal, its submissions would still subtract it. Check before prod.
4. **#14 migration applied to DEV** (20261213a). Verified 10 dev rows with times against computeTimeEntry: all match. PROD: run the preview query in the file first and show John the count by job.

## Done

- #14 meals: dropdown None / 60, default None (new rows and DB column default), migration clears unapproved 30s and recomputes hours.
