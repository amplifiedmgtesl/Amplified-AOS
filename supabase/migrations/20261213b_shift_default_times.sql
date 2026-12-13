-- 20261213b — Each shift can carry default start and end times (#12, dev test 12/13).
-- Picking a shift on an Assigned Crew line fills that line's planned In/Out
-- from these; anyone can still change one person's times.
-- Text "HH:MM" like every other time column in AOS. Both optional.

ALTER TABLE public.job_request_shifts
  ADD COLUMN IF NOT EXISTS start_time text,
  ADD COLUMN IF NOT EXISTS end_time   text;
