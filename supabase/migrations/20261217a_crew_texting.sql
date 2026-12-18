-- 20261217a_crew_texting.sql — crew texting: job page, PPE, invites, booking
-- and evening-before texts (plan: ~/amplified/texting/crew-texting-flow-2026-12-17.md;
-- built unattended 2026-12-17).
--
-- 1. job_requests: crew_instructions (the job's Instructions box, shown on
--    the shared job page) and share_code (the random code in the job page
--    link, amplified-aos.com/job/<code>).
-- 2. employees.ppe_token: the random code in each person's own PPE link.
-- 3. ppe_versions / ppe_acks: the Required Tools & PPE text with versions
--    (edited in Maintenance) and who acknowledged which version, when.
-- 4. job_invites: one row per person invited to a job (the Invites tab):
--    answer yes / no / read, their reply, notes, who set it.
-- 5. job_request_assignments: booked_text_at (the "You're booked" text went),
--    day_text_at (the evening-before text went), coming / coming_at (they
--    replied YES to it).
-- 6. Text templates for the automated crew texts (Maintenance → Message
--    Templates, Type Text).
--
-- Additive only. The public pages read through the server (service role),
-- so the new tables are office-only under RLS.

ALTER TABLE job_requests
  ADD COLUMN IF NOT EXISTS crew_instructions text,
  ADD COLUMN IF NOT EXISTS share_code        text;
CREATE UNIQUE INDEX IF NOT EXISTS job_requests_share_code_idx ON job_requests (share_code) WHERE share_code IS NOT NULL;

ALTER TABLE employees ADD COLUMN IF NOT EXISTS ppe_token text;
CREATE UNIQUE INDEX IF NOT EXISTS employees_ppe_token_idx ON employees (ppe_token) WHERE ppe_token IS NOT NULL;

-- ── PPE text with versions ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ppe_versions (
  version     integer PRIMARY KEY,
  body        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid,
  CONSTRAINT ppe_versions_body_required CHECK (length(trim(body)) > 0)
);

CREATE TABLE IF NOT EXISTS ppe_acks (
  id               text PRIMARY KEY,                -- ppa-{millis}-{rand}
  employee_key     text NOT NULL,
  version          integer NOT NULL REFERENCES ppe_versions(version),
  acknowledged_at  timestamptz NOT NULL DEFAULT now(),
  user_agent       text,
  CONSTRAINT ppe_acks_once UNIQUE (employee_key, version)
);
CREATE INDEX IF NOT EXISTS ppe_acks_employee_idx ON ppe_acks (employee_key);

-- ── Invites ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS job_invites (
  id              text PRIMARY KEY,                 -- inv-{millis}-{rand}
  job_request_id  text NOT NULL,
  employee_key    text NOT NULL,
  to_address      text,                             -- the phone it went to
  distance_mi     numeric,
  log_id          text,                             -- notification_log row of the latest invite text
  invited_at      timestamptz,
  invited_by      uuid,
  answer          text,                             -- yes | no | read (read it: not a plain yes/no)
  answer_source   text,                             -- text | manual
  answer_by       uuid,
  answer_at       timestamptz,
  reply_text      text,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid,
  updated_by      uuid,
  CONSTRAINT job_invites_once UNIQUE (job_request_id, employee_key),
  CONSTRAINT job_invites_answer CHECK (answer IS NULL OR answer IN ('yes','no','read')),
  CONSTRAINT job_invites_answer_source CHECK (answer_source IS NULL OR answer_source IN ('text','manual'))
);
CREATE INDEX IF NOT EXISTS job_invites_job_idx ON job_invites (job_request_id);
CREATE INDEX IF NOT EXISTS job_invites_employee_idx ON job_invites (employee_key);

-- ── Booking and evening-before texts on each crew row ───────────────────
ALTER TABLE job_request_assignments
  ADD COLUMN IF NOT EXISTS booked_text_at timestamptz,
  ADD COLUMN IF NOT EXISTS day_text_at    timestamptz,
  ADD COLUMN IF NOT EXISTS coming         text,
  ADD COLUMN IF NOT EXISTS coming_at      timestamptz;

-- ── RLS: office roles ───────────────────────────────────────────────────
ALTER TABLE ppe_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ppe_acks     ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_invites  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ppe_versions_office_read" ON ppe_versions;
CREATE POLICY "ppe_versions_office_read" ON ppe_versions FOR SELECT
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll')));
DROP POLICY IF EXISTS "ppe_versions_admin_write" ON ppe_versions;
CREATE POLICY "ppe_versions_admin_write" ON ppe_versions FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

DROP POLICY IF EXISTS "ppe_acks_office_read" ON ppe_acks;
CREATE POLICY "ppe_acks_office_read" ON ppe_acks FOR SELECT
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll','crew_leader')));

DROP POLICY IF EXISTS "job_invites_office" ON job_invites;
CREATE POLICY "job_invites_office" ON job_invites FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator')))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator')));

GRANT SELECT, INSERT ON public.ppe_versions TO authenticated;
GRANT SELECT ON public.ppe_acks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.job_invites TO authenticated;

DROP TRIGGER IF EXISTS job_invites_audit_trg ON job_invites;
CREATE TRIGGER job_invites_audit_trg
  BEFORE INSERT OR UPDATE ON job_invites
  FOR EACH ROW EXECUTE FUNCTION set_audit_columns();

-- ── First PPE version: today's onboarding text, PPE part ────────────────
INSERT INTO ppe_versions (version, body) VALUES (1, E'REQUIRED TOOLS & PPE\n\n- Steel or composite toe work boots or shoes are REQUIRED.\n- Hard hats are REQUIRED (with chin strap).\n- Hi-vis is REQUIRED.\n\nBRING YOUR TOOLS:\n- C-wrench\n- Knife\n- Multi-tool\n- Hammer\n- Harness\n- Rope\n\nSome jobs are outdoors. Be prepared for any kind of weather.\n\nIf you are not on time and prepared to work, you will be sent home.')
ON CONFLICT (version) DO NOTHING;

-- ── Text templates for the automated crew texts ─────────────────────────
INSERT INTO message_templates (id, key, channel, name, description, subject, body, sort_order) VALUES
('sys-sms_invite', 'sms_invite', 'sms', 'Availability invite',
 'Invites tab: asks people if they can work the job. Type the rate in before sending.',
 '', E'This is Amplified Event Solutions (AES). Crew needed in [city], [dates]. Reply YES with the days you can work, or NO. Reply STOP to opt out.', 200),
('sys-sms_booked', 'sms_booked', 'sms', 'You''re booked',
 'Sent with "Text booked crew" on the job''s Invites & Texts tab.',
 '', E'This is Amplified Event Solutions (AES). You''re booked for [job], [venue], [dates]. Job details: [job link]', 210),
('sys-sms_ppe', 'sms_ppe', 'sms', 'PPE acknowledgment',
 'Sent with the booked text to people who haven''t acknowledged the current PPE version; again the evening before if they still haven''t.',
 '', E'This is Amplified Event Solutions (AES). Before your first shift, read and acknowledge the required PPE and tools (2 min): [ppe link]', 220),
('sys-sms_payroll_setup', 'sms_payroll_setup', 'sms', 'Payroll setup',
 'Sent with the booked text to people with no Paychex ID.',
 '', E'This is Amplified Event Solutions (AES). To get paid, apply at amplifiedesl.com/apply, then email jobs@amplifiedesl.com your name, phone and "[job]". Paychex will email you to set up pay.', 230),
('sys-sms_day_before', 'sms_day_before', 'sms', 'Evening before',
 'Sent automatically 12 hours before each person''s arrival, only between 8 AM and 9 PM job time; when that falls outside those hours it goes earlier, never later.',
 '', E'AES: [day] [job], [venue], [venue address]. YOUR ARRIVAL: [arrival]. Lead: [lead] [lead phone]. Reply YES to confirm you''ll be there.', 240)
ON CONFLICT (id) DO NOTHING;
