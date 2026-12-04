-- One timekeeping entry per person per day (backlog #125, 2026-12-04).
-- Design: docs/connor-requests-2026-12-01.md.
--
-- A person always shows as ONE entry with two lines. Same position, specialty
-- and shift on both lines = one row, as today. If any of the three differs,
-- line 2 is a second row LINKED to the first: the main row holds Time In/Out 1,
-- the linked row holds Time In/Out 2 in its own time_in2 / time_out2.
--
-- APPLY BEFORE the code that uses it (the app selects linked_to_id).
-- Nothing is deleted and no hours, rates or statuses change.

-- ── 1. Columns ──────────────────────────────────────────────────────────────
ALTER TABLE timesheet_entries
  ADD COLUMN IF NOT EXISTS linked_to_id text REFERENCES timesheet_entries(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS same_day_ok boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN timesheet_entries.linked_to_id IS
  'Set on a line-2 row only: the id of the person''s main row for that day. Blank on main rows.';
COMMENT ON COLUMN timesheet_entries.same_day_ok IS
  'Exempts this row from one-main-row-per-person-per-day. Set for rows that were already doubled on 2026-12-04, and by an employee merge that lands two rows on one day. The app never writes it.';

-- A linked row only ever holds the second pair, and never links to itself.
ALTER TABLE timesheet_entries DROP CONSTRAINT IF EXISTS timesheet_entries_linked_shape;
ALTER TABLE timesheet_entries ADD CONSTRAINT timesheet_entries_linked_shape CHECK (
  linked_to_id IS NULL
  OR (linked_to_id <> id AND coalesce(time_in1, '') = '' AND coalesce(time_out1, '') = '')
);

-- ── 2. At most one linked row per main row ──────────────────────────────────
CREATE UNIQUE INDEX IF NOT EXISTS timesheet_entries_one_linked_row
  ON timesheet_entries (linked_to_id) WHERE linked_to_id IS NOT NULL;

-- ── 3. One main row per job + person + day ──────────────────────────────────
-- Existing doubles are exempt: every row of a group except the oldest, so the
-- oldest still blocks a new one. Staff-app rows (user_id) are outside the rule;
-- they come in through their own approval flow.
WITH ranked AS (
  SELECT id, row_number() OVER (
           PARTITION BY job_id, employee_key, work_date ORDER BY created_at NULLS LAST, id) AS n
    FROM timesheet_entries
   WHERE linked_to_id IS NULL AND user_id IS NULL
     AND job_id IS NOT NULL AND employee_key IS NOT NULL AND work_date IS NOT NULL
)
UPDATE timesheet_entries t SET same_day_ok = true
  FROM ranked r WHERE r.id = t.id AND r.n > 1 AND NOT t.same_day_ok;

CREATE UNIQUE INDEX IF NOT EXISTS timesheet_entries_one_main_per_day
  ON timesheet_entries (job_id, employee_key, work_date)
  WHERE linked_to_id IS NULL AND user_id IS NULL AND NOT same_day_ok;

-- ── 4. Before a row is written ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.timesheet_entries_link_before()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- A new line-2 row inherits "No 5hr min". The grid's save never writes that
  -- column, so without this splitting an exempt person would pay a minimum.
  IF TG_OP = 'INSERT' AND NEW.linked_to_id IS NOT NULL THEN
    SELECT payroll_daily_rules_exempt INTO NEW.payroll_daily_rules_exempt
      FROM timesheet_entries WHERE id = NEW.linked_to_id;
    NEW.payroll_daily_rules_exempt := coalesce(NEW.payroll_daily_rules_exempt, false);
  END IF;

  -- An employee merge (20261013a) may land two rows on one day. They are moved
  -- and reported for a human to check, never refused.
  IF TG_OP = 'UPDATE' AND NEW.linked_to_id IS NULL
     AND NEW.employee_key IS DISTINCT FROM OLD.employee_key
     AND coalesce(current_setting('app.employee_merge', true), '') = 'on'
     AND EXISTS (SELECT 1 FROM timesheet_entries x
                  WHERE x.id <> NEW.id AND x.linked_to_id IS NULL
                    AND x.job_id = NEW.job_id AND x.employee_key = NEW.employee_key
                    AND x.work_date = NEW.work_date) THEN
    NEW.same_day_ok := true;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS timesheet_entries_link_before_trg ON timesheet_entries;
CREATE TRIGGER timesheet_entries_link_before_trg
  BEFORE INSERT OR UPDATE ON timesheet_entries
  FOR EACH ROW EXECUTE FUNCTION public.timesheet_entries_link_before();

-- ── 5. After the whole save: the two rows must agree ────────────────────────
-- AFTER triggers run once the statement has written every row, so a save that
-- changes both halves together is judged on the result, not halfway through.
CREATE OR REPLACE FUNCTION public.timesheet_entries_link_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m timesheet_entries%ROWTYPE;   -- main row
  l timesheet_entries%ROWTYPE;   -- linked row
BEGIN
  SELECT * INTO l FROM timesheet_entries WHERE linked_to_id = NEW.id;
  IF FOUND THEN
    IF NEW.linked_to_id IS NOT NULL THEN
      RAISE EXCEPTION 'A linked timesheet row cannot have its own linked row (id=%).', NEW.id USING ERRCODE = '23514';
    END IF;
    m := NEW;
  ELSIF NEW.linked_to_id IS NOT NULL THEN
    l := NEW;
    SELECT * INTO m FROM timesheet_entries WHERE id = NEW.linked_to_id;
    IF NOT FOUND THEN RETURN NULL; END IF;   -- the foreign key reports this one
    IF m.linked_to_id IS NOT NULL THEN
      RAISE EXCEPTION 'A linked timesheet row cannot have its own linked row (id=%).', m.id USING ERRCODE = '23514';
    END IF;
  ELSE
    RETURN NULL;
  END IF;

  IF m.job_id IS DISTINCT FROM l.job_id
     OR m.employee_key IS DISTINCT FROM l.employee_key
     OR m.work_date IS DISTINCT FROM l.work_date THEN
    RAISE EXCEPTION 'Linked timesheet rows must be the same job, person and day (% / %).', m.id, l.id USING ERRCODE = '23514';
  END IF;
  IF m.position_id IS NOT DISTINCT FROM l.position_id
     AND m.specialty_id IS NOT DISTINCT FROM l.specialty_id
     AND m.shift_id IS NOT DISTINCT FROM l.shift_id THEN
    RAISE EXCEPTION 'A linked timesheet row must differ in position, specialty or shift (% / %).', m.id, l.id USING ERRCODE = '23514';
  END IF;
  -- Both rows holding a second pair would count those hours twice. The way this
  -- happens is a screen loaded before line 2 was split off saving over it.
  IF coalesce(m.time_in2, '') <> '' OR coalesce(m.time_out2, '') <> '' THEN
    RAISE EXCEPTION 'Time In/Out 2 belongs on the linked row (% / %). Reload the timesheet.', m.id, l.id USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS timesheet_entries_link_check_trg ON timesheet_entries;
CREATE TRIGGER timesheet_entries_link_check_trg
  AFTER INSERT OR UPDATE ON timesheet_entries
  FOR EACH ROW EXECUTE FUNCTION public.timesheet_entries_link_check();

-- ── 6. Deleting the main row deletes the linked row — unless it's locked ────
-- Invoiced rows are already refused by the freeze trigger. Only a direct delete
-- is checked (depth 1), so removing a whole timesheet behaves as before.
CREATE OR REPLACE FUNCTION public.timesheet_entries_link_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF pg_trigger_depth() = 1 AND EXISTS (
    SELECT 1 FROM timesheet_entries l
     WHERE l.linked_to_id = OLD.id
       AND (l.status = 'approved'
            OR EXISTS (SELECT 1 FROM payroll_run_entries p WHERE p.timesheet_entry_id = l.id))
  ) THEN
    RAISE EXCEPTION 'Cannot delete timesheet entry %: its second line is approved or in a payroll run.', OLD.id
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS timesheet_entries_link_delete_trg ON timesheet_entries;
CREATE TRIGGER timesheet_entries_link_delete_trg
  BEFORE DELETE ON timesheet_entries
  FOR EACH ROW EXECUTE FUNCTION public.timesheet_entries_link_delete();

REVOKE ALL ON FUNCTION public.timesheet_entries_link_before() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.timesheet_entries_link_check()  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.timesheet_entries_link_delete() FROM PUBLIC, anon;

NOTIFY pgrst, 'reload schema';
