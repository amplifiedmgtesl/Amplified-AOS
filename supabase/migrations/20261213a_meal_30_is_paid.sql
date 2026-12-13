-- 20261213a — A 30-minute meal is paid time; stop subtracting it.
--
-- Per the rate-card terms (Connor via John, 2026-12-13): a catered lunch is
-- PAID and lasts no more than 30 minutes; an uncatered lunch is a one-hour
-- unpaid walk-away. AOS defaulted every new timesheet row to a 30-minute meal
-- and subtracted it, so every crew member lost half an hour.
--
-- The app now offers None / 60 and defaults to None. This migration:
--   1. sets the lunch_minutes column default to 0 (it was 30);
--   2. clears saved 30-minute meals (to 0) on rows that are NOT approved,
--      NOT in a payroll run and NOT on an invoice, and recomputes their hours
--      and bill total. Approved, paid and invoiced rows are left exactly as
--      they are.
--
-- The recompute mirrors computeTimeEntry in lib/store/timekeeping.ts:
-- per-pair minutes with a midnight rollover, minus meals, floored at 0;
-- ST/OT/DT split by bill_ot_after / bill_dt_after (NULL = 0 = no tier);
-- holiday rows bill total × std rate × multiplier.
--
-- PROD: run the PREVIEW query at the bottom first and show John the count by
-- job before running the UPDATE. Idempotent: a second run finds nothing.

ALTER TABLE public.timesheet_entries ALTER COLUMN lunch_minutes SET DEFAULT 0;

WITH target AS (
  SELECT
    id,
    CASE WHEN COALESCE(meal_break_1_minutes, lunch_minutes, 0) = 30 THEN 0
         ELSE COALESCE(meal_break_1_minutes, lunch_minutes, 0) END AS meal1,
    CASE WHEN COALESCE(meal_break_2_minutes, 0) = 30 THEN 0
         ELSE COALESCE(meal_break_2_minutes, 0) END AS meal2,
    CASE WHEN time_in1  ~ '^\d{1,2}:\d{2}$' THEN split_part(time_in1,  ':', 1)::int * 60 + split_part(time_in1,  ':', 2)::int END AS in1,
    CASE WHEN time_out1 ~ '^\d{1,2}:\d{2}$' THEN split_part(time_out1, ':', 1)::int * 60 + split_part(time_out1, ':', 2)::int END AS out1,
    CASE WHEN time_in2  ~ '^\d{1,2}:\d{2}$' THEN split_part(time_in2,  ':', 1)::int * 60 + split_part(time_in2,  ':', 2)::int END AS in2,
    CASE WHEN time_out2 ~ '^\d{1,2}:\d{2}$' THEN split_part(time_out2, ':', 1)::int * 60 + split_part(time_out2, ':', 2)::int END AS out2,
    COALESCE(bill_ot_after, 0)::numeric AS ot_after,
    COALESCE(bill_dt_after, 0)::numeric AS dt_after,
    COALESCE(bill_std_rate, 0)::numeric AS std_rate,
    COALESCE(bill_ot_rate, 0)::numeric  AS ot_rate,
    COALESCE(bill_dt_rate, 0)::numeric  AS dt_rate,
    COALESCE(is_holiday, false) AS is_holiday,
    COALESCE(holiday_multiplier, 2.0)::numeric AS mult
  FROM public.timesheet_entries
  WHERE status IS DISTINCT FROM 'approved'
    AND payroll_run_id IS NULL
    AND invoice_line_id IS NULL
    AND (COALESCE(meal_break_1_minutes, lunch_minutes, 0) = 30
         OR COALESCE(meal_break_2_minutes, 0) = 30)
),
mins AS (
  SELECT t.*,
    ROUND(GREATEST(0,
        (CASE WHEN in1 IS NULL OR out1 IS NULL THEN 0
              WHEN out1 < in1 THEN 1440 - in1 + out1 ELSE out1 - in1 END)
      + (CASE WHEN in2 IS NULL OR out2 IS NULL THEN 0
              WHEN out2 < in2 THEN 1440 - in2 + out2 ELSE out2 - in2 END)
      - meal1 - meal2) / 60.0, 2) AS total_h
  FROM target t
),
split AS (
  SELECT m.*,
    CASE WHEN ot_after = 0 AND dt_after = 0 THEN total_h
         WHEN ot_after = 0 THEN LEAST(dt_after, total_h)
         WHEN dt_after = 0 THEN LEAST(ot_after, total_h)
         ELSE LEAST(LEAST(ot_after, dt_after), total_h) END AS std_h,
    CASE WHEN ot_after = 0 THEN 0
         WHEN dt_after = 0 THEN GREATEST(total_h - ot_after, 0)
         WHEN total_h > LEAST(ot_after, dt_after)
           THEN LEAST(dt_after - LEAST(ot_after, dt_after), total_h - LEAST(ot_after, dt_after))
         ELSE 0 END AS ot_h,
    CASE WHEN dt_after = 0 THEN 0 ELSE GREATEST(total_h - dt_after, 0) END AS dt_h
  FROM mins m
)
UPDATE public.timesheet_entries e
SET meal_break_1_minutes = s.meal1,
    lunch_minutes        = s.meal1,
    meal_break_2_minutes = s.meal2,
    total_hours = s.total_h,
    std_hours   = ROUND(s.std_h, 2),
    ot_hours    = ROUND(s.ot_h, 2),
    dt_hours    = ROUND(s.dt_h, 2),
    bill_total  = CASE WHEN s.is_holiday
                    THEN ROUND(s.total_h * s.std_rate * s.mult, 2)
                    ELSE ROUND(s.std_h * s.std_rate + s.ot_h * s.ot_rate + s.dt_h * s.dt_rate, 2) END
FROM split s
WHERE e.id = s.id;

-- PREVIEW (run this BEFORE the UPDATE on prod; it lists what would change):
-- SELECT job_id, count(*) AS entries,
--        count(*) FILTER (WHERE time_in1 <> '' OR time_in2 <> '') AS with_times
-- FROM public.timesheet_entries
-- WHERE status IS DISTINCT FROM 'approved' AND payroll_run_id IS NULL AND invoice_line_id IS NULL
--   AND (COALESCE(meal_break_1_minutes, lunch_minutes, 0) = 30 OR COALESCE(meal_break_2_minutes, 0) = 30)
-- GROUP BY job_id ORDER BY entries DESC;
