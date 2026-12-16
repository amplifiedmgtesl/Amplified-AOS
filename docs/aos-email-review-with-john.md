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

## Unattended build, night of 12/15 (branch feature/aos-email, NOT on dev)

Built: **Messages** (inbox + conversation + reply in place), **New email** (people / typed address /
job crew), **inbound mail** into AOS, **pay emails from a payroll run**, and the **AOS vs Paychex
check** for Connor. Nothing sends by itself; every email is reviewed and sent by a person.

### What you need to do before it works on dev

1. OK to push `feature/aos-email` to `dev`.
2. Apply nothing: migration `20261216a_message_threads` is **already applied to dev** (prod later, with the promotion).
3. Resend → Webhooks → add endpoint `https://dev.amplified-aos.com/api/messages/inbound`, event
   **email.received**. Copy its signing secret.
4. Vercel → amplified-aos → Settings → Environment Variables: `RESEND_WEBHOOK_SECRET` = that secret,
   **Preview** only. Then redeploy dev (env vars apply to new builds only).
5. Check the Resend API key is **Full access** (reading received mail needs it; "Sending access" won't).
6. Receiving DNS is already done (MX → Resend, catch-all confirmed 12/13). Nothing to add.

### Judgement calls (change any of them)

1. **Replies come back through a Reply-To address** `reply-<code>@amplified-aos.com`; From stays
   `Amplified Jobs <jobs@amplified-aos.com>`. Keeps the sender the same for reputation and for crew to
   recognize. Mail sent straight to jobs@ (no code) still lands in Messages as a new conversation.
2. **No "[Job 123]" tag in subjects.** The reply code plus normal email threading links replies;
   subjects stay clean. Easy to add if you want it visible.
3. **One email per person, never one email to many.** Nobody sees other crew addresses, and each
   reply lands on the right person.
4. **All office roles (admin, coordinator, payroll) see all conversations** (decision #4 is still open).
5. **Conversation states:** Needs a person (came in, not answered) → Waiting on them (we sent) → Done.
   Sending a reply marks it **Done**; an answer from them reopens it as Needs a person.
6. **Auto-replies** (out of office, bounces) are filed but don't land in Needs a person.
7. **Matching unknown senders:** only when exactly one employee has that email address. Otherwise
   it stays unlinked; **Link person / job** on the conversation fixes it.
8. **Sensitive numbers are hidden on the way in** (SSN pattern, card/bank-length digit runs →
   "[number hidden …1234]") before anything is stored. The original stays only in Resend.
9. **Attachments:** names only for now; open the email in Resend to get the file.
10. **Test system:** a group send delivers only the **first** email (to you) and logs the rest as
    skipped "test_bulk", so testing "Email crew" doesn't send you 40 emails.
11. **notification_log is now readable by office roles only** (it was open to any signed-in user).
12. **Pay emails are manual:** buttons on a finalized payroll run open New email with everyone
    ticked. Hours are the run's paid hours (payroll adjustments win). Payroll has no clock times, so
    the "Hours received" line shows the job instead of start–end.
13. **AOS vs Paychex** matches the run's pay date to Paychex's check date (else the next regular
    payroll after it) and compares **hours only**. No dollar amounts leave the server (decision #10).
    "Email the differences" opens New email filled in; you choose who it goes to (decision #11).
14. **Phase 6 (the assistant) not built**: waits on decision #12. **Phase 7 (texting) not built**.

### Checked

- Typecheck clean; full test suite passes (new tests: reply codes, quoted-text trimming, number
  hiding, webhook signatures, auto-reply detection, pay-period matching, AOS vs Paychex compare).
- Feature preview built on Vercel; /messages loads; inbound refuses without the secret (503);
  send refuses without sign-in (401).
- Paychex: read the real pay-period and check data shapes (read-only) to build the matching.

### Not checked

- **Nothing clicked through in a browser** (needs a signed-in user on a preview with this branch).
  First test once on dev: Messages → New email → send to yourself → reply from Gmail → it should
  show in Needs a person within a few seconds.
- The Paychex check against a real run: dev has one old run (5/29). Try it on a recent run after
  the promotion, or ask me to point dev at a copy.

### Dev test 12/16 (Chrome, signed in as John)

Worked: New email → inbox (5 s); Outlook reply → same conversation, Needs a person; reply from AOS →
conversation Done; new email to jobs@ → own conversation, linked to the person; Email crew (4 ticked,
confirm step, 1 sent / 3 logged); Check against Paychex (no Paychex payroll for 5/29, correct);
Hours received… and Paid… open filled in.

Findings:
1. Messages list preview line shows Outlook's quoted header ("____ From: … Sent: …"). The
   conversation view trims it correctly; only the list snippet doesn't.
2. Pay emails will say "0 hours" for someone with 0 paid hours on the run (dev run has 0.0 hrs with pay).
3. A conversation started to a typed address isn't linked to the employee who owns it, even when exactly
   one employee has that address (mail to jobs@ from the same address does link).
4. Deliverability (not code): of 3 emails to Microsoft 365 today, 2 Inbox, 1 Junk (the AOS reply).

### Afternoon 12/16 (all on dev, browser-checked)

- Fixes 1–3 above: done (0bcb1f6). John: emails may go to any typed address.
- Channel groundwork for texts/voicemail (ee27788, migration 20261216b): templates and conversations carry
  email / sms / voice; tab renamed Message Templates.
- Delivery tracking (09964b5, migration 20261216c): Resend webhook now also sends delivered, delayed,
  bounced, complained, suppressed, failed. Checked with delivered@, bounced@, complained@ and
  suppressed@resend.dev (those four go through as typed on the test system).
- Messages: Refresh, remembered tab, To/From per message (0857160, 5da1555).
- Judgement call: only a permanent bounce flags the address; a temporary one (mailbox full) is noted on
  that email only. A later delivery to the address clears the flag.
- Before prod: migrations 20261216a, b, c on prod; a second Resend webhook for prod (7 events) with its
  own secret in Vercel Production.
