# AOS email — phase 1a (templates): review with John

Branch `feature/aos-email` (off dev 948aafa), built unattended 2026-12-15. Not pushed, not on dev.
Plan: `~/amplified/aos-email/PLAN.md` §3c, §7b, §10.

## What's in it

- **Maintenance → Email Templates** (admins): pick or create a template, edit subject / message /
  line per shift, click fill-ins to insert them, live preview against a real person and job,
  **Send test to me**.
- **Fill-in engine** `lib/messages/fill.ts` + record → values `lib/messages/values.ts`, 14 unit tests (+6 for the routing).
- **Send path** `lib/notifications/send-email.ts` (one filled email, logged) and
  `app/api/messages/test-send` (admin only, always to the admin's own address).
- **Safety on the existing June module**: off unless `NOTIFICATIONS_ENABLED=true`; on any system
  that isn't production, email goes to a test address and copies are held back
  (`lib/notifications/routing.ts`, tested).
- **Migration `20261215a_message_templates.sql`**: new `message_templates` table (5 starting
  templates) + message-log columns on `notification_log`. **Applied to the dev database**
  (additive: no existing screen reads these). Prod: pending, applies on promotion.
- Help: new "Email Templates" section under Users. Changelog: "Unreleased" entry.

## Judgement calls (approve / overturn)

1. **Extended `notification_log` instead of a new messages table.** Added direction, template,
   person, job, sent by, from, full body, thread, reply-to, redirected-to, held-back copies.
   Less churn; the June code keeps working. Rename later if it ever matters.
2. **Who edits templates: admins only** (Maintenance is admin-only). Coordinators and payroll can
   read them, for the New email window later.
3. **Kill switch now defaults OFF** (it defaulted ON in June). Prod already had it off in Vercel, so
   nothing changes there. To test on the dev preview, set `NOTIFICATIONS_ENABLED=true` and
   `RESEND_API_KEY` / `NOTIFICATIONS_FROM_EMAIL` on Vercel's **Preview** environment.
4. **"Test system" = anything that isn't the production deployment** (`VERCEL_ENV=production`).
   There, every email goes to the person who clicked Send, or to `NOTIFICATIONS_TEST_EMAIL`
   (falls back to `NOTIFICATIONS_CC_EMAIL`) for automated ones, and CCs are held back. No test
   address → not sent, logged as skipped. Applied to the old `notify()` path too.
5. **From name** defaults to "Amplified Jobs" (`NOTIFICATIONS_FROM_NAME` overrides). PLAN decision
   #3 is still open; this is just the default.
6. **Five starting templates**, wording drafted from the jobs@ review and PAY-NOTICES.md, for
   Connor to edit: Hours received, Paid, Paychex invite reminder, Application received, Job
   details for crew. **No dollar amounts** (PLAN decision #10 still open). Signed "Amplified Jobs"
   in the message text; no separate signature setting.
7. **Fill-in list is fixed** (person, job, pay, company, sender, per-shift). A bracket that isn't on
   the list blocks sending, so typos can't go out. Adding a new fill-in is a small code change.
8. **Line dropping:** a message line whose fill-in is empty is left out. In the subject every
   fill-in is required (changed 12/15 after a test went out as "TEST: : your schedule"). Item lines keep their line with a gap.
9. **Preview hours come from planned times** (no meal deduction). The real "Hours received" email
   will use timesheet hours when it's built.
10. **Preview job list:** jobs dated in the last 60 days or later (newest first, max 150).
11. **Test emails** are subject-prefixed "TEST:", go only to the signed-in admin, and are logged
    as `template_test`.
12. **Templates an automated email uses (⚙) can't be removed**, only edited. Removing others is a
    soft delete (hidden, kept in the table).

## Not verified

- **The screen itself in a browser.** It needs a signed-in admin and I don't sign in. Typecheck is
  clean and all 555 tests pass, but nothing has clicked through it. First check: open Maintenance →
  Email Templates on the preview once this is on dev.
- **A real send through Resend.** Depends on the Preview env vars in call 3.

## Next (phase 1b)

New email window (person / job crew / report PDF), reply addresses + `[Job N]` tags, message log
view. Then the automated emails use these templates.

## Live test on dev, 12/15

- Test send works end to end: Resend accepted it; the AOS log shows sent; it arrived.
- **Outlook (synergypro.com) put it in Junk. Gmail put it in the Inbox.** The domain's SPF/DKIM/DMARC records are in place; the likely cause is a brand-new domain with no sending history. Before real crew emails: start with a small steady volume.
- Fixed: the default preview pay date showed Saturday in the evening (UTC). Now the local Friday.
- Fixed: the result of "Send test to me" showed at the top of the page, out of view. Now it shows beside the button (✓ / ✗), and the button reads "Sending…" while it works.
- Dev only: jobrien882@gmail.com was made admin on dev so the Gmail test could be sent. It was "payroll" before.
