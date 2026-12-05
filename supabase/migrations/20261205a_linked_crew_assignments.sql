-- Assigned Crew: one person per day with two lines, the same as Timekeeping
-- (backlog #125/#126, 2026-12-05). Design: docs/connor-requests-2026-12-01.md.
--
-- Line 2 follows line 1's position, specialty and shift. All three the same =
-- one job_request_assignments row, as today. Any one different = a second row
-- LINKED to the first: the main row plans In/Out 1, the linked row plans
-- In/Out 2 in its own planned_in2 / planned_out2.
--
-- APPLY BEFORE the code that uses it (the app selects linked_to_id).
-- Requires 20260708a (planned times). Nothing is deleted.

-- ── 1. Columns ──────────────────────────────────────────────────────────────
ALTER TABLE job_request_assignments
  ADD COLUMN IF NOT EXISTS linked_to_id text REFERENCES job_request_assignments(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS same_day_ok boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reminder_sent boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN job_request_assignments.linked_to_id IS
  'Set on a line-2 row only: the id of the person''s main assignment for that day. Blank on main rows.';
COMMENT ON COLUMN job_request_assignments.same_day_ok IS
  'Exempts this row from one-main-row-per-person-per-day: rows that could not be linked on 2026-12-05, and rows an employee merge lands on a day the kept person already has. The app never writes it.';
COMMENT ON COLUMN job_request_assignments.reminder_sent IS
  'The coordinator sent this person a reminder (the spreadsheet''s Reminder Sent column). Kept on the main row.';

-- ── 2. Link the people already planned twice in a day ──────────────────────
-- Exactly two rows for one person on one day (always different shifts: the old
-- index allowed nothing else) become one person: the first by shift order is
-- line 1, the second is linked as line 2 and its planned pair 1 moves to pair 2.
-- Only when neither row already plans a second pair; anything else is exempted
-- and left for a person to sort out (see the report at the end).
WITH grp AS (
  SELECT a.id, a.job_request_day_id, a.employee_key,
         row_number() OVER w AS n, count(*) OVER (PARTITION BY a.job_request_day_id, a.employee_key) AS cnt,
         bool_or(coalesce(a.planned_in2, '') <> '' OR coalesce(a.planned_out2, '') <> '')
           OVER (PARTITION BY a.job_request_day_id, a.employee_key) AS has_pair2
    FROM job_request_assignments a
    LEFT JOIN job_request_shifts s ON s.id = a.shift_id
   WHERE a.employee_key IS NOT NULL AND a.linked_to_id IS NULL
  WINDOW w AS (PARTITION BY a.job_request_day_id, a.employee_key
               ORDER BY s.sort_order NULLS LAST, a.sort_order, a.id)
), pairs AS (
  SELECT l.id AS linked_id, m.id AS main_id
    FROM grp l JOIN grp m
      ON m.job_request_day_id = l.job_request_day_id AND m.employee_key = l.employee_key AND m.n = 1
   WHERE l.n = 2 AND l.cnt = 2 AND NOT l.has_pair2
)
UPDATE job_request_assignments a
   SET linked_to_id = p.main_id,
       planned_in2 = a.planned_in1, planned_out2 = a.planned_out1,
       planned_in1 = NULL, planned_out1 = NULL
  FROM pairs p WHERE a.id = p.linked_id;

-- Whatever is still doubled is exempt: every row but the first.
WITH ranked AS (
  SELECT a.id, row_number() OVER (
           PARTITION BY a.job_request_day_id, a.employee_key
           ORDER BY s.sort_order NULLS LAST, a.sort_order, a.id) AS n
    FROM job_request_assignments a
    LEFT JOIN job_request_shifts s ON s.id = a.shift_id
   WHERE a.employee_key IS NOT NULL AND a.linked_to_id IS NULL
)
UPDATE job_request_assignments a SET same_day_ok = true
  FROM ranked r WHERE r.id = a.id AND r.n > 1 AND NOT a.same_day_ok;

-- ── 3. Shape and uniqueness ─────────────────────────────────────────────────
ALTER TABLE job_request_assignments DROP CONSTRAINT IF EXISTS job_request_assignments_linked_shape;
ALTER TABLE job_request_assignments ADD CONSTRAINT job_request_assignments_linked_shape CHECK (
  linked_to_id IS NULL
  OR (linked_to_id <> id AND coalesce(planned_in1, '') = '' AND coalesce(planned_out1, '') = '')
);

CREATE UNIQUE INDEX IF NOT EXISTS job_request_assignments_one_linked_row
  ON job_request_assignments (linked_to_id) WHERE linked_to_id IS NOT NULL;

-- One main row per day + person replaces "once per day + shift + person", so
-- two positions on the SAME shift (as a linked row) are now possible.
DROP INDEX IF EXISTS job_request_assignments_unique_employee_day_shift;
CREATE UNIQUE INDEX IF NOT EXISTS job_request_assignments_one_main_per_day
  ON job_request_assignments (job_request_day_id, employee_key)
  WHERE employee_key IS NOT NULL AND linked_to_id IS NULL AND NOT same_day_ok;

-- ── 4. An employee merge may land two rows on one day: exempt, never refuse ─
CREATE OR REPLACE FUNCTION public.job_request_assignments_link_before()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.linked_to_id IS NULL
     AND NEW.employee_key IS DISTINCT FROM OLD.employee_key
     AND coalesce(current_setting('app.employee_merge', true), '') = 'on'
     AND EXISTS (SELECT 1 FROM job_request_assignments x
                  WHERE x.id <> NEW.id AND x.linked_to_id IS NULL
                    AND x.job_request_day_id = NEW.job_request_day_id
                    AND x.employee_key = NEW.employee_key) THEN
    NEW.same_day_ok := true;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS job_request_assignments_link_before_trg ON job_request_assignments;
CREATE TRIGGER job_request_assignments_link_before_trg
  BEFORE UPDATE ON job_request_assignments
  FOR EACH ROW EXECUTE FUNCTION public.job_request_assignments_link_before();

-- ── 5. After the whole save: the two rows must agree ────────────────────────
CREATE OR REPLACE FUNCTION public.job_request_assignments_link_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m job_request_assignments%ROWTYPE;   -- main row
  l job_request_assignments%ROWTYPE;   -- linked row
BEGIN
  SELECT * INTO l FROM job_request_assignments WHERE linked_to_id = NEW.id;
  IF FOUND THEN
    IF NEW.linked_to_id IS NOT NULL THEN
      RAISE EXCEPTION 'A linked crew assignment cannot have its own linked row (id=%).', NEW.id USING ERRCODE = '23514';
    END IF;
    m := NEW;
  ELSIF NEW.linked_to_id IS NOT NULL THEN
    l := NEW;
    SELECT * INTO m FROM job_request_assignments WHERE id = NEW.linked_to_id;
    IF NOT FOUND THEN RETURN NULL; END IF;   -- the foreign key reports this one
    IF m.linked_to_id IS NOT NULL THEN
      RAISE EXCEPTION 'A linked crew assignment cannot have its own linked row (id=%).', m.id USING ERRCODE = '23514';
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  IF m.job_request_day_id IS DISTINCT FROM l.job_request_day_id
     OR m.employee_key IS DISTINCT FROM l.employee_key THEN
    RAISE EXCEPTION 'Linked crew assignments must be the same day and person (% / %).', m.id, l.id USING ERRCODE = '23514';
  END IF;
  IF m.position_id IS NOT DISTINCT FROM l.position_id
     AND m.specialty_id IS NOT DISTINCT FROM l.specialty_id
     AND m.shift_id IS NOT DISTINCT FROM l.shift_id THEN
    RAISE EXCEPTION 'A linked crew assignment must differ in position, specialty or shift (% / %).', m.id, l.id USING ERRCODE = '23514';
  END IF;
  IF coalesce(m.planned_in2, '') <> '' OR coalesce(m.planned_out2, '') <> '' THEN
    RAISE EXCEPTION 'Planned In/Out 2 belongs on the linked row (% / %). Reload the job.', m.id, l.id USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS job_request_assignments_link_check_trg ON job_request_assignments;
CREATE TRIGGER job_request_assignments_link_check_trg
  AFTER INSERT OR UPDATE ON job_request_assignments
  FOR EACH ROW EXECUTE FUNCTION public.job_request_assignments_link_check();

REVOKE ALL ON FUNCTION public.job_request_assignments_link_before() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.job_request_assignments_link_check()  FROM PUBLIC, anon;

NOTIFY pgrst, 'reload schema';

-- ── Report: what was linked, and what still needs a person ─────────────────
SELECT 'linked as line 2' AS what, count(*) AS n FROM job_request_assignments WHERE linked_to_id IS NOT NULL
UNION ALL
SELECT 'exempt (left for a person)', count(*) FROM job_request_assignments WHERE same_day_ok;
