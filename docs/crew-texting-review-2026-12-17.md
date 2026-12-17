# Crew texting build: review for John (built unattended 12/17)

Branch `feature/aos-texting`, pushed, not merged to dev. The test job is on the preview (dev database), at
`/job-requests/jr-texttest-1217?tab=texts` on the branch preview address, with the usual bypass code. On the preview every text goes to the main line, (740) 267-5936.

## What's built
1. Send texts from AOS: Reply in a text conversation, New text, Text templates.
2. The Crew department as the sender. Until 220 is ported in, it sends from the main line.
3. The shared job page `/job/<code>`, and an **Instructions** box on the job.
4. **Maintenance → PPE** (with versions) and each person's PPE page `/ppe/<code>`, which records the acknowledgment.
5. The job's **Invites & Texts** tab:
   - crew page link and Instructions
   - **Text booked crew**: You're booked, plus PPE and payroll setup only for people who need them
   - the evening-before status for each day, with **Send now**
   - **Invites**: nearby list, send, answers, notes, Book, and re-send to people who haven't replied
6. The evening-before text goes automatically, and YES / NO replies are recorded:
   - Assigned Crew shows "✓ coming" or "✗ not coming".
   - Invite rows get their answer.
7. Crew-leader screen: the person's texts and voicemails, read only, and **💬 Text** on phone numbers.

## Tested on the preview (by me)
- The job page and PPE page open in a browser with no login.
- The PPE acknowledgment saves, and a bad link is refused.
- The timer sends the evening-before text when it's due:
  - The wording came out right, including "Lead: you" for the lead.
  - The text arrived on the main line.
- A YES reply, sent as a signed Dialpad event, marked the person "coming" for that day only.

**Tested signed in (as John, 12/17):**
- Text booked crew
- Invite people: Find nearby (406 people within 100 miles), add by name, send
- An answer set by hand, and Book (Saturday), which shows on Assigned Crew
- Maintenance → PPE: saving version 2 asks everyone again
- The person's history, the Text link to New text, and the five text templates

**Not tested:** the crew-leader view. The only crew-leader login on dev is Ryan's.

The test job is on the preview (dev database), at
`/job-requests/jr-texttest-1217?tab=texts` on the branch preview address, with the usual bypass code. On the preview every text goes to the main line, (740) 267-5936.

## What's built
1. Send texts from AOS: Reply in a text conversation, New text, Text templates.
2. The Crew department as the sender. Until 220 is ported in, it sends from the main line.
3. The shared job page `/job/<code>`, and an **Instructions** box on the job.
4. **Maintenance → PPE** (with versions) and each person's PPE page `/ppe/<code>`, which records the acknowledgment.
5. The job's **Invites & Texts** tab:
   - crew page link and Instructions
   - **Text booked crew**: You're booked, plus PPE and payroll setup only for people who need them
   - the evening-before status for each day, with **Send now**
   - **Invites**: nearby list, send, answers, notes, Book, and re-send to people who haven't replied
6. The evening-before text goes automatically, and YES / NO replies are recorded:
   - Assigned Crew shows "✓ coming" or "✗ not coming".
   - Invite rows get their answer.
7. Crew-leader screen: the person's texts and voicemails, read only, and **💬 Text** on phone numbers.

## Tested on the preview (by me)
- The job page and PPE page open in a browser with no login.
- The PPE acknowledgment saves, and a bad link is refused.
- The timer sends the evening-before text when it's due:
  - The wording came out right, including "Lead: you" for the lead.
  - The text arrived on the main line.
- A YES reply, sent as a signed Dialpad event, marked the person "coming" for that day only.

**Not tested by me:** the signed-in screens, because they need your login. That covers:
- the Invites & Texts tab buttons
- Maintenance → PPE
- the Text links
- the crew-leader history

The test job is **TEST Crew Texting** on dev, Fri 12/18 and Sat 12/19, with you and Jack Stone (Lead).

## Judgement calls (approve or overturn)
1. **Job link code:** random, 6 characters (for example `/job/TSTJOB`), not the job abbreviation (WWEHOU), so nobody can guess another job's page.
2. **Who the lead is:** anyone on Assigned Crew whose position name has "Lead" or "Head" in it (Lead, Stagehand Lead, Head Rigger). With no lead, the text says "Lead: the office" with the company phone.
3. **Arrival:** the person's planned In time; if there isn't one, the day's call time, then its start time.
4. **Evening-before text is automatic.** It goes 12 hours before arrival, moved into 8 AM–9 PM job time:
   - It's never sent at night. Someone booked at 11 PM for a 6 AM call gets no text; the office has to call them.
   - Time zone: the job's own, else its state's, else Eastern.
   - It's off unless the setting `CREW_DAY_TEXTS=on`.
5. **"Text booked crew" is a button, not automatic,** until Connor answers question 3.
6. **PPE version 1** is the PPE part of today's onboarding text, including the on-time warning. The job page shows the full list, not a summary.
7. **Book** adds the person as **Confirmed**, using your reading of Confirmed. The position defaults to Stagehand.
8. **Replies are recorded by their first word.** "Yes Friday" records Yes and keeps "Yes Friday" under Their reply. "No problem" and "No worries" count as Yes. Only a bare YES or NO leaves the conversation unflagged; a reply with more words is also flagged "needs a person". Anything that doesn't start with yes or no is flagged and recorded as "Read it".
9. **A reply counts toward the latest invite or evening-before text** sent to that person in the last 7 days.
10. **An answer set by hand stays,** even if a text comes in later. The text is added under "Their reply".
11. **Crew leaders see texts and voicemails only; emails are hidden** (pay emails go by email). Their **💬 Text** opens their own phone's texting app, so those texts come from their own number, not AOS.
12. **The Invites & Texts tab** is for admins and coordinators only.
13. **Texts never drop a line** when a fill-in is empty (emails still do). The gap is tidied: "Lead: Sean." rather than "Lead: Sean ."
14. **"Find people nearby"** looks for people who are active (not Terminated or Inactive), have a phone, and whose home zip is within the miles set. People with no zip, or a zip we can't map, are left out; they can be added by name.

## From the design but not built yet
- Email invites for people with no mobile number. They're listed as "no mobile" and skipped.
- A pop-up conversation on the Invites tab. Instead, a name opens the person's page, where their texts are.
- Invite filters (position, worked for this client, worked in the last N months) and copying another job's list.
- Moving a reply to a different job.
- Yes answers at the top of the employee picker, and an Invites tab in the crew spreadsheet.

## Issues not discussed in the design
1. **Text consent.** The website application asks a text question:
   - In prod, among active people, 820 answered yes, **11 answered no**, and 1,786 have no answer.
   - AOS ignores this today.
   - Should people who said no be left out? That's likely needed for the 10DLC registration.
2. **Opt-out wording.** Only the invite text says "Reply STOP to opt out." Carriers usually want it in the first text a number gets from us. AOS already blocks anyone who replied STOP.
3. **Invite quiet hours.** Invites go whenever someone presses Send, even at 11 PM. Should AOS hold or warn outside 8 AM–9 PM?
4. **Length and cost.** With a full venue address, the evening-before text is 2 segments (about $0.016 a person a day). Dropping [venue address] makes it 1 segment; the address is on the job page.
5. **Changes after a text goes out.** If the call time changes, or someone is taken off the crew, AOS sends no update. Re-sending needs Send now, after clearing "texted", which isn't built.
6. **Two jobs the same day.** A YES counts for the latest text only.
7. **The job page stays live after a job is cancelled or finished.** Should it close after the last day?
8. **One page for the whole crew.** The job page lists every day of the job, even for someone working one day. Their own arrival time is only in their text.
9. **The hourly timer isn't switched on anywhere yet.** Vercel's free plan only runs its own timers once a day, so it needs the database's timer:
   - pg_net turned on, plus a pg_cron job that calls `/api/crew-texts/timer` every hour with `CRON_SECRET`.
   - On the preview, I've tested it by calling it by hand.
   - SQL for prod (John runs it):
     ```sql
     create extension if not exists pg_net;
     select cron.schedule('crew-day-texts', '5 * * * *', $$
       select net.http_get('https://amplified-aos.com/api/crew-texts/timer', headers => jsonb_build_object('Authorization', 'Bearer <CRON_SECRET>'));
     $$);
     ```
10. **Links in texts:** amplified-aos.com on prod, dev.amplified-aos.com on dev. On this feature preview they point to the preview address, which is behind Vercel's login, so a phone can't open them.
11. **The `timezone` column** exists on dev but not on prod (it's from a dev-only change). The code works without it, using the job's state instead.
12. **To go live:**
    - migration 20261217a on prod
    - prod settings: `CRON_SECRET`, `CREW_DAY_TEXTS=on`, `DIALPAD_*`, `DIALPAD_SENDER_GROUP_ID=6706129995210752`
    - `NOTIFICATIONS_ENABLED=true`
    - 10DLC approval
    - the 220 number ported into the Crew department
