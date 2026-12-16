-- 20261216a_message_threads.sql — conversations for AOS email
-- (plan: ~/amplified/aos-email/PLAN.md §5, §7, §7b; built unattended 2026-12-15 night).
--
-- 1. message_threads: one conversation with one outside person (a crew
--    member, a client, anyone). Every email AOS sends in a thread carries a
--    Reply-To address with the thread's reply_token
--    (reply-<token>@amplified-aos.com), so the answer comes back to the same
--    thread, person and job. Mail with no token (someone writing fresh to
--    jobs@amplified-aos.com) starts a new thread marked "needs a person".
-- 2. notification_log: inbound mail is logged here too (direction
--    'inbound', status 'received'), with the sender's name, the email's own
--    Message-ID and its attachment list.
-- 3. notification_log was readable by every signed-in user (policy
--    "full access" = true). With crew emails now stored in it, reading is
--    limited to the office roles. The server writes with the service role,
--    which RLS doesn't apply to.
--
-- Additive except item 3 (a tighter policy) and the wider status check.

CREATE TABLE IF NOT EXISTS message_threads (
  id               text PRIMARY KEY,               -- mth-{millis}-{rand}
  reply_token      text NOT NULL UNIQUE,           -- random, in the Reply-To address
  subject          text NOT NULL DEFAULT '',
  employee_key     text,                           -- the person, when known
  job_request_id   text,                           -- the job, when known
  contact_email    text,                           -- the outside address in this conversation
  contact_name     text,
  status           text NOT NULL DEFAULT 'open',   -- open | needs_person | done
  unread           boolean NOT NULL DEFAULT false, -- a reply came in nobody has opened yet
  last_message_at  timestamptz NOT NULL DEFAULT now(),
  last_direction   text,                           -- outbound | inbound
  last_snippet     text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid,
  updated_by       uuid,
  CONSTRAINT message_threads_status CHECK (status IN ('open','needs_person','done')),
  CONSTRAINT message_threads_last_direction CHECK (last_direction IS NULL OR last_direction IN ('outbound','inbound'))
);

CREATE INDEX IF NOT EXISTS message_threads_last_idx     ON message_threads (last_message_at DESC);
CREATE INDEX IF NOT EXISTS message_threads_status_idx   ON message_threads (status);
CREATE INDEX IF NOT EXISTS message_threads_employee_idx ON message_threads (employee_key) WHERE employee_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS message_threads_job_idx      ON message_threads (job_request_id) WHERE job_request_id IS NOT NULL;

ALTER TABLE message_threads ENABLE ROW LEVEL SECURITY;

-- Office roles see and update conversations (decision §11 #4 still open:
-- coordinators limited to their own jobs is a later setting).
DROP POLICY IF EXISTS "message_threads_office" ON message_threads;
CREATE POLICY "message_threads_office" ON message_threads FOR ALL
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll')))
  WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll')));

GRANT SELECT, INSERT, UPDATE ON public.message_threads TO authenticated;

DROP TRIGGER IF EXISTS message_threads_audit_trg ON message_threads;
CREATE TRIGGER message_threads_audit_trg
  BEFORE INSERT OR UPDATE ON message_threads
  FOR EACH ROW EXECUTE FUNCTION set_audit_columns();

-- ── Inbound mail in the log ─────────────────────────────────────────────
ALTER TABLE notification_log
  ADD COLUMN IF NOT EXISTS from_name       text,
  ADD COLUMN IF NOT EXISTS rfc_message_id  text,     -- the email's Message-ID header
  ADD COLUMN IF NOT EXISTS attachments     jsonb;    -- [{filename, content_type, size}] (names only for now)

ALTER TABLE notification_log DROP CONSTRAINT IF EXISTS notification_log_status_check;
ALTER TABLE notification_log
  ADD CONSTRAINT notification_log_status_check CHECK (status IN ('queued','sent','failed','skipped','received'));

-- Resend can deliver the same webhook twice: one row per received email.
CREATE UNIQUE INDEX IF NOT EXISTS notification_log_inbound_provider_idx
  ON notification_log (provider_message_id) WHERE direction = 'inbound';

-- ── Who can read the log ────────────────────────────────────────────────
DROP POLICY IF EXISTS "notification_log_full_access" ON notification_log;
DROP POLICY IF EXISTS "notification_log_office_read" ON notification_log;
CREATE POLICY "notification_log_office_read" ON notification_log FOR SELECT
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll')));
