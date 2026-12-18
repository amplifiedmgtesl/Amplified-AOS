-- 20261218a_crew_texting_review.sql — John's review of the crew texting build
-- (notes ~/amplified/texting/john-review-notes-2026-12-18.md; built unattended 2026-12-18).
--
-- 1. Every AOS role (admin, coordinator, payroll, crew leader) can use
--    Messages, the Invites tab and read the text templates and PPE list.
--    Maintenance (writing templates and PPE) stays admin-only.
-- 2. job_invites: a person who isn't in AOS yet (name, phone, email; no
--    employee_key until "Add to Employee Directory"); the invite email's log
--    row and conversation.
-- 3. notification_log.category (invite, booked, ppe, payroll_setup,
--    day_before, pay; null = a conversation) and batch_id (one bulk send),
--    so Messages shows each kind of bulk send on a job as one line.
--    message_threads.last_category: the kind of its last message.
-- 4. Every job has its crew page code (share_code): existing jobs get one
--    now, new jobs when they're created.
--
-- Additive, plus wider RLS. Safe to re-run.

-- ── 1. Access: every AOS role ───────────────────────────────────────────
DROP POLICY IF EXISTS "job_invites_office" ON job_invites;
CREATE POLICY "job_invites_office" ON job_invites FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll','crew_leader')))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll','crew_leader')));

DROP POLICY IF EXISTS "ppe_versions_office_read" ON ppe_versions;
CREATE POLICY "ppe_versions_office_read" ON ppe_versions FOR SELECT
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll','crew_leader')));

DROP POLICY IF EXISTS "message_templates_office_read" ON message_templates;
CREATE POLICY "message_templates_office_read" ON message_templates FOR SELECT
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll','crew_leader')));

DROP POLICY IF EXISTS "message_threads_office" ON message_threads;
CREATE POLICY "message_threads_office" ON message_threads FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll','crew_leader')))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll','crew_leader')));

DROP POLICY IF EXISTS "notification_log_office_read" ON notification_log;
CREATE POLICY "notification_log_office_read" ON notification_log FOR SELECT
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll','crew_leader')));

-- ── 2. Invites for people not in AOS ────────────────────────────────────
ALTER TABLE job_invites ALTER COLUMN employee_key DROP NOT NULL;
ALTER TABLE job_invites
  ADD COLUMN IF NOT EXISTS name            text,   -- not in AOS: typed name
  ADD COLUMN IF NOT EXISTS phone           text,   -- not in AOS: 10 digits
  ADD COLUMN IF NOT EXISTS email           text,   -- not in AOS: typed email
  ADD COLUMN IF NOT EXISTS email_log_id    text,   -- notification_log row of the latest invite email
  ADD COLUMN IF NOT EXISTS email_thread_id text;   -- the invite email's conversation
ALTER TABLE job_invites DROP CONSTRAINT IF EXISTS job_invites_who;
ALTER TABLE job_invites ADD CONSTRAINT job_invites_who
  CHECK (employee_key IS NOT NULL OR (name IS NOT NULL AND (phone IS NOT NULL OR email IS NOT NULL)));
CREATE INDEX IF NOT EXISTS job_invites_phone_idx ON job_invites (phone) WHERE phone IS NOT NULL;

-- ── 3. Bulk sends ───────────────────────────────────────────────────────
ALTER TABLE notification_log
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS batch_id text;
CREATE INDEX IF NOT EXISTS notification_log_job_category_idx ON notification_log (job_request_id, category) WHERE job_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notification_log_batch_idx ON notification_log (batch_id) WHERE batch_id IS NOT NULL;

-- Crew texts already sent on dev: give them their category.
UPDATE notification_log SET category = CASE event_type
    WHEN 'invite' THEN 'invite' WHEN 'booked' THEN 'booked' WHEN 'ppe' THEN 'ppe'
    WHEN 'payroll_setup' THEN 'payroll_setup' WHEN 'day_before' THEN 'day_before' END
  WHERE category IS NULL AND event_type IN ('invite','booked','ppe','payroll_setup','day_before');

ALTER TABLE message_threads ADD COLUMN IF NOT EXISTS last_category text;

-- ── 4. Every job has its crew page code ─────────────────────────────────
CREATE OR REPLACE FUNCTION new_share_code() RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  code text;
BEGIN
  LOOP
    code := '';
    FOR i IN 1..6 LOOP
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM job_requests WHERE share_code = code);
  END LOOP;
  RETURN code;
END $$;

CREATE OR REPLACE FUNCTION job_requests_share_code() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.share_code IS NULL THEN NEW.share_code := new_share_code(); END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS job_requests_share_code_trg ON job_requests;
CREATE TRIGGER job_requests_share_code_trg
  BEFORE INSERT ON job_requests
  FOR EACH ROW EXECUTE FUNCTION job_requests_share_code();

-- Backfill without touching updated_at / updated_by (only share_code changes).
ALTER TABLE job_requests DISABLE TRIGGER job_requests_audit_trg;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM job_requests WHERE share_code IS NULL LOOP
    UPDATE job_requests SET share_code = new_share_code() WHERE id = r.id;
  END LOOP;
END $$;
ALTER TABLE job_requests ENABLE TRIGGER job_requests_audit_trg;

-- ── Text template wording for the new tabs ──────────────────────────────
UPDATE message_templates SET description = 'Sent with "Text booked crew" on the job''s Messages tab, with the You''re booked email.'
  WHERE key = 'sms_booked';

-- ── Email templates for invites and booking (John's review #3, #7) ──────
INSERT INTO message_templates (id, key, channel, name, description, subject, body, item_line, sort_order) VALUES
('sys-email_invite', 'email_invite', 'email', 'Availability invite (email)',
 'Invites tab: goes with the invite text to everyone with an email address (by itself when there''s no mobile number). [invite text] is the text as typed, with the rate.',
 '[job]: can you work [dates]?',
 E'Hi [first name],\n\n[invite text]\n\nWhere: [venue], [city]\nDays: [dates]\n\nReply to this email with YES and the days you can work, or NO.\n\nAmplified Jobs',
 NULL, 205),
('sys-email_booked', 'email_booked', 'email', 'You''re booked (email)',
 'Sent with the You''re booked text from "Text booked crew" on the job''s Messages tab: their own days and arrival times, calendar link, and the PPE and payroll setup steps only when they need them.',
 'You''re booked: [job], [dates]',
 E'Hi [first name],\n\nYou''re booked for [job] at [venue].\n[venue address]\n\nYour days:\n[items]\n\nAdd them to your calendar: [calendar link]\nJob details, map and lead: [job link]\n\n[crew instructions]\n\nBefore your first shift, read and acknowledge the required tools and PPE: [ppe link]\n\n[payroll setup]\n\nQuestions? Reply to this email.\n\nAmplified Jobs',
 '[day] [date]: arrive [start], [position]', 215)
ON CONFLICT (id) DO NOTHING;
