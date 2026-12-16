-- 20261216c_email_delivery_problems.sql — know when an email didn't arrive, and why
-- (John 12/16: "let someone know the intended recipient won't actually get it
-- and why", so nobody has to guess why a person isn't getting email).
--
-- Resend reports what happened to each email AOS sent (webhook events
-- email.delivered / bounced / complained / suppressed / failed /
-- delivery_delayed) to /api/messages/inbound.
--
-- 1. notification_log: the outcome of each sent email (delivery, when, why).
--    status stays 'sent' (the send itself worked); delivery is what happened next.
-- 2. email_problems: one row per address that can't be reached — a permanent
--    bounce, a spam report, or Resend's suppression list. Keyed by the address,
--    so fixing a person's email clears the warning for them. A later successful
--    delivery to the address clears it too (cleared_at).
--
-- Additive.

ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS delivery      text;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS delivery_note text;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS delivery_at   timestamptz;
ALTER TABLE notification_log DROP CONSTRAINT IF EXISTS notification_log_delivery;
ALTER TABLE notification_log ADD CONSTRAINT notification_log_delivery
  CHECK (delivery IS NULL OR delivery IN ('delivered','delayed','bounced','complained','suppressed','failed'));
CREATE INDEX IF NOT EXISTS notification_log_provider_msg_idx ON notification_log (provider_message_id) WHERE provider_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_problems (
  email        text PRIMARY KEY,                  -- lower-case address
  kind         text NOT NULL,                     -- bounced | complained | suppressed
  reason       text,                              -- plain-English reason shown in AOS
  detail       text,                              -- the provider's own wording
  first_at     timestamptz NOT NULL DEFAULT now(),
  last_at      timestamptz NOT NULL DEFAULT now(),
  last_log_id  text,                              -- the email that hit it last
  cleared_at   timestamptz,                       -- set when a later email to it was delivered
  CONSTRAINT email_problems_kind CHECK (kind IN ('bounced','complained','suppressed'))
);

ALTER TABLE email_problems ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "email_problems_office_read" ON email_problems;
CREATE POLICY "email_problems_office_read" ON email_problems FOR SELECT
  USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('admin','coordinator','payroll')));
GRANT SELECT ON public.email_problems TO authenticated;
