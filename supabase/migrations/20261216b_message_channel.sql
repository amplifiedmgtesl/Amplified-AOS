-- 20261216b_message_channel.sql — get Messages ready for texting
-- (plan: ~/amplified/aos-email/PLAN.md §7c, decided 2026-12-16).
--
-- Texts will live in the same Messages screen as email. Nothing sends texts
-- yet; this only marks what's there as email so texting is an addition later:
--
-- Values match notification_log.channel, which already uses 'sms' for texts
-- (the screen says "Text").
--
-- 1. message_templates.channel: 'email' (subject + body) or 'sms' (body only).
-- 2. message_threads.channel: 'email', 'sms', or 'voice' (voicemail from
--    the phone service, with its transcript), and contact_phone for a text or
--    voice conversation's number.
--
-- Additive. Every existing row becomes 'email'.

ALTER TABLE message_templates ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'email';
ALTER TABLE message_templates DROP CONSTRAINT IF EXISTS message_templates_channel;
ALTER TABLE message_templates ADD CONSTRAINT message_templates_channel CHECK (channel IN ('email','sms'));

ALTER TABLE message_threads ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'email';
ALTER TABLE message_threads ADD COLUMN IF NOT EXISTS contact_phone text;
ALTER TABLE message_threads DROP CONSTRAINT IF EXISTS message_threads_channel;
ALTER TABLE message_threads ADD CONSTRAINT message_threads_channel CHECK (channel IN ('email','sms','voice'));

CREATE INDEX IF NOT EXISTS message_threads_phone_idx ON message_threads (contact_phone) WHERE contact_phone IS NOT NULL;

-- 3. notification_log: a voicemail is logged like an inbound email or text.
ALTER TABLE notification_log DROP CONSTRAINT IF EXISTS notification_log_channel_check;
ALTER TABLE notification_log ADD CONSTRAINT notification_log_channel_check CHECK (channel IN ('email','sms','voice'));
