-- 20261215a_message_templates.sql — email templates people edit in AOS
-- (plan: ~/amplified/aos-email/PLAN.md §3c, John 2026-12-15).
--
-- 1. message_templates: the wording of every email AOS sends. Admins edit
--    them under Maintenance → Email Templates with a live preview. The
--    automated emails (hours received, paid, …) name their template by
--    `key`; the New email window lets people pick any active one.
--    Fill-ins are [bracketed] (see lib/messages/fill.ts).
-- 2. notification_log gains what a message log needs: the full body, who
--    sent it, which person / job / template it was about, a thread for
--    replies, and where a test-system send was redirected.
--
-- Additive only: no existing column or row changes.

CREATE TABLE IF NOT EXISTS message_templates (
  id           text PRIMARY KEY,                 -- mtpl-{millis}-{rand}, or 'sys-<key>' for seeded ones
  key          text UNIQUE,                      -- set on templates an automated email uses; null for the rest
  name         text NOT NULL,
  description  text,                             -- when it's used (shown as a tooltip)
  subject      text NOT NULL DEFAULT '',
  body         text NOT NULL DEFAULT '',
  item_line    text,                             -- one line per shift, dropped in at [items]
  is_active    boolean NOT NULL DEFAULT true,
  sort_order   integer NOT NULL DEFAULT 100,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  created_by   uuid,
  updated_by   uuid,
  CONSTRAINT message_templates_name_required CHECK (length(trim(name)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS message_templates_name_idx
  ON message_templates (lower(name)) WHERE is_active;

ALTER TABLE message_templates ENABLE ROW LEVEL SECURITY;

-- Office roles read (the New email window); only admins change them.
DROP POLICY IF EXISTS "message_templates_office_read" ON message_templates;
CREATE POLICY "message_templates_office_read" ON message_templates FOR SELECT
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll')));

DROP POLICY IF EXISTS "message_templates_admin_write" ON message_templates;
CREATE POLICY "message_templates_admin_write" ON message_templates FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.message_templates TO authenticated;

DROP TRIGGER IF EXISTS message_templates_audit_trg ON message_templates;
CREATE TRIGGER message_templates_audit_trg
  BEFORE INSERT OR UPDATE ON message_templates
  FOR EACH ROW EXECUTE FUNCTION set_audit_columns();

-- ── Message log columns ─────────────────────────────────────────────────
ALTER TABLE notification_log
  ADD COLUMN IF NOT EXISTS direction       text NOT NULL DEFAULT 'outbound',
  ADD COLUMN IF NOT EXISTS template_id     text,
  ADD COLUMN IF NOT EXISTS employee_key    text,
  ADD COLUMN IF NOT EXISTS job_request_id  text,
  ADD COLUMN IF NOT EXISTS sent_by         uuid,
  ADD COLUMN IF NOT EXISTS from_address    text,
  ADD COLUMN IF NOT EXISTS body            text,
  ADD COLUMN IF NOT EXISTS thread_id       text,
  ADD COLUMN IF NOT EXISTS in_reply_to     text,
  ADD COLUMN IF NOT EXISTS redirected_to   text,
  ADD COLUMN IF NOT EXISTS withheld_cc     text;

DO $$ BEGIN
  ALTER TABLE notification_log
    ADD CONSTRAINT notification_log_direction CHECK (direction IN ('outbound','inbound'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS notification_log_employee_idx ON notification_log (employee_key) WHERE employee_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS notification_log_job_idx      ON notification_log (job_request_id) WHERE job_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS notification_log_thread_idx   ON notification_log (thread_id) WHERE thread_id IS NOT NULL;

-- ── Starting wording (Connor-approved list, 2026-12-15) ─────────────────
-- Nothing sends these yet; the automated emails come in later phases.
-- Wording is a first draft for Connor to edit on the Templates screen.
INSERT INTO message_templates (id, key, name, description, subject, body, item_line, sort_order) VALUES
('sys-hours_received', 'hours_received', 'Hours received',
 'Sent when a person''s hours are approved.',
 'Your hours for [job] are in',
 E'Hi [first name],\n\nWe have your hours for [job]:\n\n[items]\n\nTotal: [total hours] hours.\nThey are expected on the [pay date] payroll. Direct deposit usually arrives that day.\n\nSomething look wrong? Reply to this email.\n\nAmplified Jobs',
 '[day] [date]  [start]–[end]  [position]  [hours] hrs', 10),
('sys-pay_processed', 'pay_processed', 'Paid',
 'Sent when Paychex finishes the payroll a person is on.',
 'Paid: [pay date]',
 E'Hi [first name],\n\nYour pay for [total hours] hours was processed by Paychex for [pay date!].\n\n[items]\n\nDirect deposit usually arrives that day; paper checks are mailed. Your pay stub is in the Paychex Flex app.\n\nQuestions? Reply to this email.\n\nAmplified Jobs',
 '[job]: [day] [date], [hours] hrs', 20),
('sys-onboarding_invite', 'onboarding_invite', 'Paychex invite reminder',
 'Onboarding: someone hasn''t accepted their Paychex invite.',
 'Action needed: finish your Paychex setup',
 E'Hi [first name],\n\nTo get paid you need to finish setting up your Paychex account. Look for the Paychex welcome email (check spam, promotions and junk) and follow the link.\n\nYou enter your own direct deposit, address and tax details in Paychex; we can''t enter them for you. Paychex support: 877-729-2439.\n\nAmplified Jobs',
 NULL, 30),
('sys-application_received', 'application_received', 'Application received',
 'Sent when an application arrives from the website.',
 'We received your application',
 E'Hi [first name],\n\nThanks for applying to work with [company name]. Next you''ll get a welcome email from Paychex, our payroll company. Follow it to set up your account so you can be paid.\n\nQuestions? Reply to this email.\n\nAmplified Jobs',
 NULL, 40),
('sys-crew_call', 'crew_call', 'Job details for crew',
 'Sent to a job''s crew with their days and times.',
 '[job]: your schedule',
 E'Hi [first name],\n\nYou''re on [job] at [venue].\n[venue address]\n\n[items]\n\nReply to this email if anything changes.\n\nAmplified Jobs',
 '[day] [date]  call [call time]  [start]–[end]  [position]', 50)
ON CONFLICT (id) DO NOTHING;
