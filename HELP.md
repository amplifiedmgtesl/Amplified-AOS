# AOS Help

Welcome to the Amplified Operations Suite (AOS). This guide explains each screen: what it's for, when you use it and how to do the common tasks. The **? Help** button at the top of any page opens this guide at that page's section.

## Getting started {#overview}

**Going back.** Every page under another one has **← Back** at the top left. It takes you to the page you came from.

**Signing in.** Use the email and password your manager set up for you. What you see depends on your role:

- **Admin**: everything.
- **Coordinator**: Calendar, Clients, Jobs, Timekeeping, Timesheet Review and Employees.
- **Crew Leader**: Jobs, Timekeeping, Employees and the Time Clock.
- **Payroll**: Payroll, Employees and Jobs (view only).

If this guide mentions a button you don't see, it belongs to another role.

**Finding your way around.** The menu down the left side takes you to each area. On a phone, tap **☰** at the top to open it. **Sign out** is at the bottom of the menu.

**How a job works, start to finish.** Every job follows the same path. Each step has its own screen:

1. **Set up the job**: who the client is, what the event is, where and when. (*Jobs*)
2. **Lay out the days**: the dates, the times and how many of each kind of worker are needed. (*the job's Daily Requirements tab*)
3. **Quote the job** from those requirements. (*admins*)
4. **Plan the crew**: who is working each day. (*the job's Assigned Crew tab*)
5. **Print the paperwork** for the site: the crew schedule and the sign-in sheet. (*the job's Print button*)
6. **Record the time actually worked**, from the sign-in sheet or by having the crew clock in at the **Time Clock**. (*Timekeeping*)
7. **Approve the time.** (*Timesheet Review*)
8. **Review, invoice and pay.** (*admins and payroll*)

**The key idea:** the **job** holds the plan (what's needed and who's scheduled), and **Timekeeping** holds only what actually happened. Never enter planned times as if they were worked.

## Dashboard {#dashboard}

**What it's for:** the admin's home page, a quick look at what needs attention.

- **Upcoming Events**: jobs coming up, with client, event, venue and crew.
- **Awaiting Approval**: timesheet rows waiting to be approved.
- **Open Quotes** and **Unpaid Invoices**: work waiting on a client.
- **Understaffed (14 days)**: upcoming jobs that don't have enough confirmed crew yet. Check this every day.

**Open Calendar** jumps to the calendar.

## Calendar {#calendar}

**What it's for:** seeing every job laid out by date.

- Switch between **Month** and **Day** with the buttons at the top, and use **Prev** / **Next** to move through time. Click a day's number to see that day.
- A job shows on **each of its days** (from Daily Requirements), with that day's times.
- **Hover** over a job for a quick summary. **Click** it to open its profile, where you can add **Job Notes** and files, open the venue in **Google Maps**, or add it to your **Google Calendar**.
- **Add to Google Calendar** on a job asks **This day** or **All N days**. All days downloads one file with an event for each day; open it to add them.
- **+ Add Event** adds something that isn't a job, such as a meeting or a payroll date. These show in green. Click one to change it, delete it, or add it to Google Calendar.
- **Download for Google Calendar** makes one file with every event showing. To load it, open Google Calendar on a computer, go to **Settings → Import & export → Import**, and choose the file.

Jobs appear on the calendar when **Show in app calendar** is set to **Yes** on the job. To add a job, see *Setting up a job*.

## Clients {#clients}

**What it's for:** the list of companies you work for.

**Finding a client.** Type in the search box (name, contact or code). Use **Active**, **Inactive** or **All** to filter, and click **Open** to see one.

**Adding a client**

1. Click **+ New Client**.
2. Enter the **Client Name**.
3. Enter a **Client Code**: exactly 3 letters or numbers (for example "JAY"). It becomes part of every Job # for this client, so choose something recognisable. Each active client needs a different code.
4. Add the contact details and click **Save**.

**On a client's page,** the tabs show their **Contacts** (people to call or send paperwork to; add them with **+ Add Contact**) and their **Jobs**. You can start a job for them with **+ New Job**.

**A client you no longer use:** click **Deactivate**. They stop appearing in drop-down lists but their history stays.

**Duplicates:** if the same client has been entered twice, click **Merge Clients**. Choose the one to remove as the **Source** and the one to keep as the **Target**, then click **Merge**. Everything moves to the one you keep. This can't be undone, so double-check first.

## Employees {#employees}

**What it's for:** the directory of everyone who works for us.

**Finding someone.** Search by name, phone or email, or filter by **City**, **State**, **Status**, **Employment Type**, **Applied Online** or **Paychex** (has a Payroll ID, sent and waiting, or neither) (people who applied through the website, or those who didn't). Click a column heading to sort by it; click it again to reverse. Click a name to open their profile.

**Website applications land here automatically.** When someone applies on the website, AOS looks for them first by email, then phone, then exact name, because a crew lead may already have added them. If they're found, only blanks are filled in; nothing already in AOS is overwritten. If they're new, they're added as a **Contractor**.

**Adding someone**

1. Click **+ Add Crew Manually**. A new blank profile opens.
2. Fill in their **Full Name**, **First Name**, **Last Name**, **Phone**, **Email**, **City** and **State**.
3. Set **Employment Type**: **Employee** for W-2 staff (they get weekly overtime), **Contractor** for everyone else.
4. Enter their **Payroll ID**, their Paychex worker number. Without it they're left out of the Paychex file, and a red **no Payroll ID** note shows next to their name on crew and timekeeping screens.
5. There is no Save button: changes save as you type.

**Before adding someone, search first.** The same person entered twice causes problems on timesheets. If you find a duplicate, tell an admin rather than deleting it.

**Did you mean:** when you search for someone to put on a crew or timesheet, the list under the results shows people whose name *sounds* like what you typed: a misspelling, a nickname (Mike / Michael) or first and last swapped. Check it before using **+ Create employee**; if nothing matches, that button reads **None of these — create**. A green **Payroll ✓** next to a name means that person is set up in Paychex, so it's usually the right record to pick.

**Terminated people** don't appear when you pick someone for a crew or timesheet row. If you really need one, use the 🔍 search and tick **Include terminated**. A terminated person already on a job still shows there by name. Status is kept in step with Paychex by **Sync from Paychex**.

**Paychex section on a profile** (admins): for someone with no Payroll ID it lists possible duplicates in AOS (**Merge** / **Not same**) and possible matches in Paychex (**Use ID**), and has **Add to Paychex**. That button stays greyed out until there's an email and nothing left to sort out; hover over it to see why. For someone with a Payroll ID, **Sync from Paychex** shows what Paychex has that differs for just that person.

**On a profile** you'll also find **Notes**, uploaded **Certificates / ID / Files**, and their **Job History** and **Timesheet History**. If they applied on the website, **Applied on website** shows the date: click it to open their application and résumé in JotForm (you need to be signed in to JotForm). **Texts** is their answer to the text-message question. **Applied with: …** under Phone or Email means their application has a different one; click it to use that instead.

**Calling and texting:** next to **Phone**, **📞 Call** dials the number and **💬 Text** opens a new text to them from the Crew number. On the crew-leader screen, **💬 Text** opens your own phone's texting app instead. Crew leaders also see the person's **Texts and voicemails** (read only); emails, which can carry pay, aren't shown to them.

**Adding many at once:** **⇪ Import from CSV** lets you paste rows copied from a spreadsheet.

## Jobs list {#jobs-list}

**What it's for:** finding any job.

- The **Status** drop-down starts on **Active** (Lead, Quoted and Booked). Choose **All statuses** to see finished or lost jobs too.
- Search by Job #, client, event or venue.
- **📅 Calendar** shows the same jobs on a calendar.
- Click a job to open it, or **+ New Job** to start one.

## Setting up a job {#jobs}

**Who:** Admins, coordinators and crew leaders.

**What it's for:** the job record holds everything about one event: the client, the venue, the dates, what crew is needed and who's been scheduled.

**Creating a job**

1. Go to **Jobs** and click **+ New Job**.
2. Choose the **Client** and fill in the **Event Name** and **Event Start Date**. These three are required before the job gets its Job #.
3. Fill in the **Event Abbr** (a short name, up to 8 characters, used in the Job #), the venue and address, the **Event End Date**, the **Start Time** / **End Time** and any **Notes**.
4. Set **Show in app calendar** to **Yes** so it appears on the calendar.
5. Click **Save**.

**The Job #** is built automatically from the start date, the client's code and the event abbreviation. Use it whenever you talk about a job.

**Job status.** Choose it from the **Status** list:

- **Lead**: a possible job, still being worked out.
- **Quoted**: the client has a quote.
- **Booked**: confirmed. The job is going ahead.
- **Completed**: the work is done.
- **Lost**: it isn't happening.

Status doesn't change by itself. Update it as the job moves along.

**Why some fields are greyed out.** Once a job is past **Lead**, its main details lock so nobody changes a confirmed job by accident. **Daily Requirements** and **Assigned Crew** stay editable while the job is **Booked**, because scheduling carries on. **Completed** and **Lost** lock those too. To change a locked detail, set the status back to **Lead**, make the change, then set it back.

**The tabs on a job**

- **Daily Requirements**: the days, times and crew needed.
- **Assigned Crew**: who is working each day.
- **Shifts**: separate calls within a day, if the job has them.
- **Attachments**: files for the job (floor plans, maps, contracts, photos).
- **Health Check**: problems with the job's setup that need fixing.

**Buttons along the bottom of a job:** **Save**, **Timesheet** (opens this job in Timekeeping), **Print** (the job's paperwork) and **Add to Google Calendar**. Admins also see the quote buttons and **Pre-Invoice Report**.

**Warnings at the top of a job**

- **No shifts defined on this job**: fine if the day is one continuous call. Add shifts if it has separate calls.
- **Header dates don't match day rows**: the job's start/end dates disagree with the days on Daily Requirements. Fix whichever is wrong.
- **Possible duplicate**: another job looks the same. Check you're not entering it twice.

### Shifts {#shifts}

If a day has separate calls (for example Load In, Show Call, Strike), open the **Shifts** tab, type a label and click **Add Shift** for each one. Do this before assigning crew. When a job has two or more shifts, every crew member must be put on a shift.

Give each shift a **Start** and **End** time. Picking that shift for someone on Assigned Crew fills in those times, so you don't type them again.

### Attachments {#attachments}

Click **+ Upload File(s)**, choose the files and pick a **Type** for each. Anyone working the job can open them from here.

### Health Check

This tab checks the job automatically and lists anything that needs fixing. See *Health Check* below for what each check means.

## Daily Requirements: days and crew needed {#requirements}

**Who:** Admins and coordinators.

**What it's for:** this tab is the outline of the job: which days, what times, and how many of each kind of worker. Everything else reads from it. The quote is priced from it, the crew is planned against it, and the paperwork prints its times.

**Adding the days**

1. Open the job and go to **Daily Requirements**.
2. Click **+ Add Day**, fill in the **Date**, **Start Time** and **End Time**, and click **Add**.
3. Set the **Call Time** if it differs from the start.
4. If the crew works, takes a meal break, then works again, enter the second stretch in **2nd Start** and **2nd End**.
5. Set **Rate**: **Hourly** (the default) pays crew by the clock. **Day Rate** pays each worker a flat block of hours for the day, however long they actually work. Enter that block in **Day Rate Hrs**; it starts at the day's **Exp Hrs**, but changing Exp Hrs later never changes pay.
6. Add a note if it helps (for example "Load-in day").

**Adding the crew needed**

1. Under **Crew Needed**, click **+ Add Position**.
2. Choose the **Position** and, if it matters, the **Specialty**.
3. If the job has shifts, choose the **Shift**.
4. Enter how many people you need in **Qty**.
5. Repeat for each kind of worker.

**Shortcuts and tips**

- **Dup ↑** copies the day above, times, Rate and crew needed included. It's the quickest way to build a multi-day job; then adjust what differs.
- Tick **Holiday** if the day is a holiday.
- **+ Add Day** gives the new day the same Rate as the last day, so a day-rate job stays day-rate as you add days.
- **Rate matters for payroll.** If the quote prices a role at a day rate, that role is paid the day rate. Anyone working a role the quote doesn't list is paid by the day's Rate. Set it to match how the job was sold.
- **Every day needs a start and end time.** Without them, the paperwork for that day won't print and the crew can't be brought into Timekeeping.
- **Delete day** removes a day. Once anyone has time recorded on a day, it can't be deleted or moved to another date.

## Creating the quote {#quotes}

**Who:** Admins.

**What it's for:** turning the job's requirements into a quote for the client.

1. Fill in **Daily Requirements** first. The quote is built from them.
2. On the job, click **Create Quote** (or **Save + Create Quote** when creating a new job).
   You're asked to confirm the rate card the quote will use. Once a job is quoted its rate card can't be changed.
3. In **Edit Quote Draft**, check every line. Click **Save Draft** as you go; drafts can be changed freely.
4. When it's right, click **Issue Quote**. An issued quote is final and can't be edited.
5. Use **Print / PDF** to send it to the client.
6. When the client signs, open the quote and click **Mark Signed**.
7. Set the job's **Status** to **Booked**. This isn't done automatically.

**Need to change an issued quote?** Open it and click **Revise**. This makes a new version and keeps the old one for the record.

**Different rates for one job?** While the job is a Lead, click **Copy for this job** next to **Rate card** on the job. AOS copies the card, names it after the job and sets it on the job. Click **Edit rates** to change the bill or pay rates; other jobs keep the original card. Do this before **Create Quote**.

**Used by N jobs** next to **Save Rate Card** shows how many jobs use a card. If any of them are quoted, Save asks first, because it changes their rates too.

**The Quotes list** shows all quotes. Use the drop-down to see drafts, issued or signed quotes, and search by quote #, client or event. New quotes are always started from the job.

## Assigned Crew: planning who works {#crew}

**Who:** Coordinators and admins.

**What it's for:** this is the **plan**: exactly who is working each day, in what position, and when. Fill it in for every job. The crew schedule, the sign-in sheet and the Time Clock all come from it, and Timekeeping brings people in from it.

**Assigning people**

1. Open the job and go to **Assigned Crew**.
2. Each day shows how many people are needed and how many are filled, for example "3/5 spec filled" or "−2 short".
3. Click **+ Add Crew Member** and choose the **Employee**, **Position**, **Specialty** and **Shift** (if the job has shifts).
4. When the person has agreed to work, tick **Confirmed**.
5. Keep going until no day is short.

**Evening before** shows each person's answer to the evening-before text: **✓ coming**, **✗ not coming** or **no reply** (texted, no answer yet). The day header counts anyone not coming or not replying. Under the name, **not told yet** means they haven't had the You're booked text or email, and **no PPE ack** means they haven't acknowledged the PPE list. Send those from the job's **Messages** tab.

**Copy ↑** copies the previous day's crew onto this day, which helps when the same people work every day. Anyone already on the day is skipped.

**Two positions or shifts in one day.** Everyone has two lines, the same as Timekeeping. Line 2 has the same position, specialty and shift as line 1 until you change it. If someone works one role and then another, change line 2 and put the second times there. Each line fills its own seat. Don't add the person twice: each person can be on a day only once.

**Line order.** The line that starts first is always line 1. If line 2 is set to start earlier (for example a 9:30 PM call before a 4:00 AM call the next morning), the two lines swap.

**Order.** Drag a person by the handle to move them, or use **⤒** to send them to the top. **📅** moves a person to another day.

**Name, line, Position and Specialty stay in view** when you scroll the table sideways.

**Planned times**

- Under each person you'll see their planned times. **Grey** times are the day's normal times from Daily Requirements; you don't need to type anything if they're working the normal day.
- Picking a **Shift** that has its own times fills them in for that line.
- Times can't be typed until the line has its **Position**, **Specialty** (if the position has them) and **Shift** (if the job has shifts). The missing one says **— required —**.
- If someone is starting or finishing at a different time, type over their times. They turn **dark** to show they're specific to that person.
- **↺** puts the person back on the day's normal times.
- If a day says **Planned day window: none set**, the day has no times yet. Add them on Daily Requirements.

**Rosters.** **Export Roster** downloads the crew as a spreadsheet for the coordinators; **Import Roster** brings their edits back in.

- There's one tab per day, named by the date (0703 is July 3). Column A has the venue, the date, what's requested and the call time.
- The second line of every tab says where the seats came from: **Seats from quote …** or **Seats from the job requirements**.
- Quote seats have no shift, so anyone in that position and specialty fills them, whatever their shift.
- The tabs print landscape, one page wide, with the header row on every page.
- The crew is grouped by role, one row per seat. Someone with two roles that day has two rows, and comes back in as line 1 and line 2.
- Position, Specialty, Shift, Employee, Reminder Sent and Confirmed are dropdowns. First Name, Last Name and Phone fill in from the Employee picked.
- **In** and **Out** come back as that person's planned times for that line.
- Only the AOS day tabs are read. Any other tab in the file is left alone, and so is any day whose tab was deleted.
- Rows that couldn't be loaded come back in a refreshed file, with the reason in the **Status** column.

## Crew messages: invites, booking and the evening-before text {#crew-texts}

Anyone with an AOS login can use these. Texts go from the Crew number, emails from jobs@amplified-aos.com, and replies come back to **Messages**.

**Crew page.** Every job has its own page for the crew, shown under the venue on the job: event, venue with a map link, days and times, **Add to calendar**, the lead's name and phone, **Crew Instructions** and the PPE list, with **Text us** and **Email us** buttons. Nothing personal and no pay is on it. Click the blue link to see it, or **Copy** to paste it. Type parking, where to meet, security or any extra PPE for this job in **Crew Instructions** and click **Save Crew Instructions**.

The page must be **ready** before the booked and evening-before messages can go: a venue name, a street address and city, and a time on every work day (call time, else start time). Until then those buttons are grey; hover to see what's missing. Invites don't need it.

**Add to calendar** opens two choices: **iPhone, Android or Outlook** adds all their days at once; **Google Calendar** has an **Add** button per day.

**Text us** and **Email us** go to the Crew number and jobs@amplified-aos.com, and start the message with "Question about [job] ([code])". AOS reads the code and files the message on the job. If someone writes without it, it still lands in Messages; link the job by hand.

### Invites {#invites}

The **Invites** tab asks people if they can work:
1. Click **Invite people**. **Find people nearby** lists active people with a mobile number within the miles you set of the venue zip; untick anyone you don't want. Add anyone else by name.
2. **Add someone new** for someone not in AOS: type their name and a mobile number and/or email, and click **Add**. AOS checks for them first (by email, mobile and name). If it finds someone, pick **Use this person**; if not, they're added as **not in AOS**.
3. Edit the **Invite text** (type the rate in) and click **Send to …**. Anyone with a mobile number gets a text, and anyone with an email also gets it by email. People with only an email get just the email.
4. Answers fill in as people reply, by text or email. A reply that starts with YES or NO is sorted for you, and the rest ("Yes, only Thursday") shows under **Their reply**. Anything else is **Read it**. Change an answer by hand any time (it shows "by hand") and type what matters in **Notes**.
5. Someone **not in AOS** needs **Add to Employee Directory** before they can be booked. It makes their employee record (or links the one that's already there) and moves their texts and emails onto it.
6. **Book** on a Yes or Read it row: pick the position and days, then **Add to crew**. They're added to Assigned Crew as Confirmed.
7. **Re-send to no replies** sends the invite again only to people who haven't answered.

### Booked crew {#booked-crew}

On the job's **Messages** tab:
- **Text booked crew** sends everyone not yet sent a short **You're booked** text with the crew page link, and a **You're booked email** with their own days and arrival times, a calendar link for their days, the crew page link, Crew Instructions, the PPE link if they haven't acknowledged the list, and the payroll setup steps if they're not in Paychex. The PPE and payroll setup texts still go too.
- Who's had what shows on **Assigned Crew**: the **Evening before** column, and **not told yet**, **no PPE ack** and **no Payroll ID** under the name.
- The evening-before text goes by itself 12 hours before each person's arrival, only between 8 AM and 9 PM job time. When 12 hours before falls outside those hours it goes earlier (9 PM), never later. Someone booked late at night gets it at 8 AM, or not at all if they arrive before then. Their arrival is their planned In time, else the day's call time, else its start. **Send now** on a day sends it right away to everyone that day who hasn't had it.
- **Not coming** and **no reply** also show by the name in **Timekeeping**, with a count in the day header, and in the job's **Health Check**.

### The job's Messages tab {#job-messages}

Every text, email and voicemail on the job. Each kind of bulk send (Invites, Booked, PPE, Payroll setup, Evening-before) is **one line** ("2 sends · 145 people"). Click it to see each send, who it went to and whether it arrived; there's no Reply on a bulk line. Replies and conversations are a line each; click one to read and answer it.

Narrow it with **In and out / Incoming / Outgoing**, the type (Text, Email, Voicemail), the category, **Needs a person**, and **Search by name**. **✉️ Email crew** and **💬 Text crew** start a message to the job's crew. **Text booked crew** and the evening-before **Send now** buttons are at the top (see Booked crew above).

On the dev (preview) system every text goes to the test number and every email to you, and only the first of a group is delivered.

## Printing the job paperwork {#printing}

**Who:** Everyone, mostly crew leaders.

**What it's for:** the paper you take to the site, and the record afterwards.

1. Open the job and click **Print**.
2. Choose the **Document** and the **Day**.
3. Click **Print / Save as PDF**.

**The documents**

| Document | Use it | What it is |
|---|---|---|
| **Crew Schedule (before)** | Before the job | Your reference list: who's coming, their position and shift, their scheduled times and phone number. Nothing gets written on it. |
| **Crew Sign-In Sheet (during)** | At the job | The form the crew fill in. Each person signs in and writes their Time In, Time Out and meal break, for each part of the day. |
| **Timesheet — Actuals (after)** | After the job | The record of the hours actually worked, with the signatures collected at the Time Clock. |
| **Job Summary** | Any time | The whole job on one page: venue, requirements, assigned crew and notes. |

**Options**

- **Sort:** by last name, first name or position.
- **Include unassigned & unconfirmed:** also lists open spots and people who haven't confirmed.
- **Blank rows:** adds empty rows to the sign-in sheet for people who turn up unplanned.
- **Include no-shows:** lists the people who didn't come, on the actuals timesheet.

**Tips**

- These documents print best **landscape**. On Safari, iPhone or iPad, choose Landscape yourself in the print window.
- To make a PDF instead of printing, choose **Save as PDF** as the printer.
- **Can't print — no start/end times** means a day is missing its times. Add them on Daily Requirements.

## Timekeeping: recording time worked {#timekeeping}

**Who:** Crew leaders, coordinators and admins.

**What it's for:** recording the hours each person **actually worked**. This is what invoicing and payroll are built from, so it must be accurate.

**Recording a job's time**

1. Go to **Timekeeping**. It opens on the last job you had open. Check the **Job** at the top, and choose a different one if you need to.
2. Click **Add Crew from Job**. Everyone on the job's Assigned Crew is brought in, one entry per person per day. Their times start **blank**.
3. Using the sign-in sheet, enter each person's real **In** and **Out** on line 1. If they came back after a break, enter their second In and Out on line 2.
4. If someone worked who wasn't on the plan, click **+ Add Crew Member** and add them.

After the evening-before text goes out, **✗ not coming** (red) or **no reply** (amber) shows by the person's name for that day, and the day header shows the count, such as "1 not coming · 3 no reply". Nothing shows for YES.

**Meal.** Choose **0** or **60**. A meal of 30 minutes or less is paid, so leave it at **0**; choose **60** only for a 1-hour unpaid break.

**Add Crew from Job** puts new people in the same order as Assigned Crew and says how many it added.
5. If the crew clocked in at the **Time Clock**, their times are already filled in. Check them.

A time past midnight shows a small **+1**, meaning the next day.

**Two positions or shifts in one day.** Everyone has two lines. Line 2 has the same position, specialty and shift as line 1 until you change it. If someone worked one job in the morning and another in the afternoon, change them on line 2 and enter the second times there. Don't add the person again: each person can only be on a day once.

**No 5hr min.** Tick it to pay the exact hours worked, with no 5-hour minimum (for example, someone who arrived late). When line 2 is a different shift, or a different position on a job without shifts, each line has its own minimum and its own box, **1** and **2**. Tick **2** alone when the minimum was already met on line 1. Once the day is in a payroll run, the box is locked.

**Finding people.** Type in **Find a name**, choose a position, or change the sort. The printed sheet always includes everyone.

**Putting people in your own order.** With **My order** chosen and nothing filtered, drag the handle beside a name up or down, or click **⤒** to send them to the top of the day. The order is saved for everyone.

**Wrong day?** Click **📅** beside the name to move the person to another day.

**Always enter the actual times.** Use what's on the sign-in sheet or the Time Clock, even if it matches the plan. **Copy Planned** (tick rows, then use the button in the bar that appears) fills in the *planned* times instead. It is a **last resort**, only for when the real times can't be recovered, and it asks you for a reason, which is saved in the job's notes.

**Greyed-out time boxes** mean the line is missing its **Position**, **Specialty** or **Shift**. Hover over the box to see which, fill it in, and the times unlock.

**What each status means**

- **Planned**: on the schedule; no time entered yet.
- **Pending**: time entered, waiting for approval.
- **No Show**: the person didn't turn up. An admin marks this with **No Show**; it's only available for people without a time.
- **🔒 Approved**: approved and locked.
- **🔒 Billed**: on an invoice and locked for good.
- **Rejected**: sent back for correction.

**Copying days.** **Copy ↑ prev day** and **Copy → new day…** copy the **people** from one day to another. Times start blank, so enter each person's actual times as usual. Anyone already on that day is skipped.

**The Time Clock.** Crew leaders and admins can open the **⏱️ Time Clock** from here (see *Time Clock*).

## Timesheet Review: approving time {#review}

**Who:** Admins and coordinators.

**What it's for:** checking and approving recorded time across all jobs. Only approved time goes on invoices and into payroll.

1. Go to **Timesheet Review**. It opens on **Pending (needs approval)**.
2. Narrow the list with **Employee**, **Job** or the dates.
3. Check each person's day against the sign-in sheet. Someone who worked two positions or shifts shows both together.
4. Tick the people whose time is right and click **Approve**. Tick any that are wrong and click **Reject**.

**Other views:** **Planned (not yet worked)** shows rows still waiting for their times; useful for chasing missing timesheets after a job. **No Show**, **Approved** and **Rejected** show those rows.

**To fix an approved row,** an admin unlocks it on the Timekeeping screen.

## Time Clock: crew clocking in and out {#timeclock}

**Who:** Run by a crew leader or admin on a shared tablet or phone; used by the crew themselves.

**What it's for:** letting each crew member record their own start and finish times, with their signature, as it happens.

**Opening it**

- **Crew leaders:** tap **Time Clock** in the menu, or the **⏱️ Time Clock** button on Timekeeping.
- **Admins:** the **⏱️ Time Clock** button on Timekeeping.

It opens full screen in its own tab, signed in as you. The crew don't need logins. **Exit** closes it.

**Setting up at the start of the day**

1. Choose the **Job**. Only jobs running yesterday, today or tomorrow are listed.
2. Choose the **Work day**.
3. Check the banner says **Punching for** today's date. **⚠ Not today** means you're on another day.
4. Hand the device to the crew.

**Tip for iPads:** use **Add to Home Screen** so the Time Clock opens full screen like an app, and turn on **Guided Access** (Settings → Accessibility) so nobody can leave it.

**How the crew clock in and out**

1. Find your name and tap it.
2. Tap **Time In 1**, sign with your finger, and tap **Confirm Time In 1**.
3. At your break, tap **Time Out 1** and confirm.
4. Coming back after the break? Use **Time In 2** and **Time Out 2** the same way.
5. Wait for the green **recorded** message before handing the device on.

**Good to know**

- Times are rounded to the nearest 5 minutes.
- A shift that runs past midnight stays on the day it started.
- Someone working two positions or shifts appears once. Their second one goes with **Time In 2** and **Time Out 2**.
- **Punch NOT recorded**: the time didn't save. Write it down and enter it on Timekeeping.
- A greyed-out punch button can't be used yet (for example **Time Out 1** before **Time In 1**).
- **No position set — see your crew leader**: that person's entry needs its position, specialty or shift. The crew leader fixes it on Timekeeping, then the person can clock in.

## After the job: reports and review {#reports}

**Who:** Admins.

**Pre-Invoice Report.** On the job, click **Pre-Invoice Report**. It opens in a new tab with the job's hours by position and shift and a list of no-shows. It includes time not yet approved, so you can check a job before invoicing it. Click **Print / Save as PDF** to keep or send it.

**Signed timesheet.** From the job's **Print** button, choose **Timesheet — Actuals (after)** for the record of hours worked with the crew's signatures.

**Health Check.** Look at the job's **Health Check** tab before invoicing and fix anything listed (see *Health Check*).

**Job Costing.** **Job Costing** in the menu tracks a job's costs. **Sync Timekeeping Actuals** brings in the latest hours.

## Invoicing {#invoicing}

**Who:** Admins.

**What it's for:** billing the client for the work, based on approved time.

1. Make sure the job's time is **approved** (see *Timesheet Review*).
2. Open the job's issued quote. Click **Generate Final Invoice…** (or **Generate Deposit Invoice** for a deposit).
3. Choose **Bill the entire job** or **Bill specific dates**.
4. In **Edit Invoice Draft**, click **Overwrite from Timesheets** to bring in the approved hours. Check the lines against the comparison section underneath.
5. Click **Issue Invoice**, then **Print / PDF** to send it, and **Mark Sent**.
6. When the client pays, click **Record Payment**.

Once time is on an invoice, it shows **🔒 Billed** on Timekeeping and can't be changed. To correct an issued invoice, use **Revise**.

**The Invoices list** shows all invoices. Use the drop-down to filter by draft, issued, sent or paid, and search by invoice #, client or event.

## Payroll {#payroll}

**Who:** Admins and payroll.

**What it's for:** paying the crew for approved time.

1. Go to **Payroll** and click **+ New Payroll Run**.
2. Under **Filter candidate entries**, set the dates and click **Search candidates**.
3. Under **Review entries to include**, check the list.
4. Set the pay date and click **Create draft run**.
5. Open the run and check **Included entries**. Add anything missed under **Add more entries**.
   If anyone on the run has no Payroll ID, a red **No Payroll ID** line above the entries shows how many people and how much pay. Tick it to see only those people.
6. Click **Finalize**. This works out weekly overtime for W-2 employees and locks the run.
7. Click **📥 Paychex CSV** to download the import file. The button only works on a finalized run. In Paychex Flex, go to **Payroll Center**, click the arrow next to **Begin** and choose **Import**.

**About the Paychex file:**
- Each person gets one line per job, pay type and rate, with hours added up for the whole pay run. Overtime and double time go on their own lines, with **OT** or **DT** after the job name.
- Anyone without a **Payroll ID**, or not marked Employee or Contractor, is **left out**. Before the file downloads you get a list of them with their hours and pay. Enter those people in Paychex by hand, or fix them in AOS and export again.
- If a Paychex pay code is missing in **Maintenance → Payroll Export**, the file isn't created and the message says what to fill in.

**Sync from Paychex** (admins): crew can update their own phone, email and address in Paychex, and new hires get their Payroll ID there. AOS keeps a **copy of Paychex**, refreshed automatically every **Monday night**, and each refresh applies contact updates, status, new hires and clear new Payroll IDs on its own. **🔄 Sync from Paychex** on the Payroll page shows what's left for you to decide. **Paychex as of …** shows how fresh the copy is; **Update from Paychex** reads Paychex again (under a minute) and applies its changes, handy just before a payroll export. Only one read of Paychex runs at a time: while one is running (yours, someone else's, or the Monday night one), the button is greyed out and comes back on its own when it's done.
- **sent to Paychex …, waiting** (amber, on payroll runs and crew/timekeeping screens): AOS sent them to Paychex and Paychex emailed the invite. They're left out of the Paychex file until they finish setup; their Payroll ID is then filled in automatically.
- You get a preview first. Apart from clear new Payroll IDs (below), nothing changes until you click **Apply**. Untick anything you don't want.
- **Contact updates:** Paychex's phone, email or address replaces what AOS has. A blank in Paychex never wipes out an AOS value.
- **New Payroll IDs:** a new Paychex worker who matches one AOS person with no Payroll ID gets the ID on that existing record.
- **Linked from Paychex (automatic):** new Payroll IDs that are a **clear match** are filled in as soon as the preview loads, without waiting for **Apply**. The green **Linked from Paychex** line lists who. The other new Payroll IDs stay in the preview for you to tick. The Onboarding page uses the same rule. A match is clear only when all of these are true:
1. Paychex has **exactly one** worker who could be this person, and that worker already has a **Payroll ID**.
2. The match is on **email**, **phone**, the worker AOS sent to Paychex, or the **exact name** (nicknames count, like Mike / Michael). A "similar name" (a typo apart) never counts.
3. A match on **name only** must be a worker who is **active** in Paychex, and if both AOS and Paychex have an email or phone, at least one must agree.
4. The person has **no possible duplicates in AOS**. If they do, merge them first; the next check links them.
5. **No other AOS record**, including deleted ones, already has that Payroll ID.

Anything less certain is never linked automatically. It's shown for a person to decide. Every automatic link is logged with the record as it was before, so it can be undone.
- **New people:** Paychex workers with no match in AOS are added as new employees.
- **Payroll Name** always holds the name exactly as Paychex has it. The name shown everywhere else in AOS is the name the crew goes by, and the sync never changes it.
- **To check by hand:** W-2 vs 1099 differences and possible duplicates are listed but never changed. Fix those on the employee record, or in Paychex.
- **Status** follows Paychex: terminated in Paychex means **Terminated** in AOS; active or on hold means **Active**.
- Paychex workers who are active are read in full. Inactive and terminated ones are only used to keep Status in step and to give an AOS person their existing Payroll ID.

Time that's in a payroll run is locked on Timekeeping. To change it, the run must be **Void**ed first.

### Crew emails from a payroll run {#pay-emails}

Once a run is **finalized**, its page has **✉️ Crew emails**. Nothing is sent until you send it.

- **Hours received…** opens New email with everyone in the run ticked, each with their own days, jobs, hours and the pay date. Anyone with **0 hrs** on the run starts unticked, marked in red; check the run before emailing them. Review and send.
- **Check against Paychex** compares this run with what Paychex has for the same pay date, person by person, by hours. It lists anyone in AOS but not in Paychex (they'd go unpaid), different hours, people with no Paychex worker ID, and people in Paychex but not in this run. **Email the differences…** opens New email with the list filled in; add who it goes to.
- **Paid…** opens the "Paid" email for everyone. Run the Paychex check first.

## Onboarding: new crew into Paychex {#onboarding}

**Who:** Admins, and anyone with **Onboarding** ticked on their user (Maintenance → Users). Only admins can **Merge**.

**What it's for:** getting new crew set up in Paychex before payday. The page lists everyone on a confirmed crew assignment or a timesheet from 30 days back to 30 days ahead who has no **Payroll ID**. Without one they're left out of the Paychex file. The list is in date order: whoever has waited longest to be paid is on top, and people only booked for future jobs are at the bottom. Each row shows the first and last date worked. Website applicants from the last 30 days with no Payroll ID are in the same list, after the people on a job, newest first, with the date they applied and the position they asked for.

- **Filters** along the top: **Search** (name, email, phone or job), **Job** (on a job, or not on a job yet), **When** (worked in the last 7, 14 or 30 days, or booked ahead; for applicants, the date they applied), **Missing info** (no email, no phone, either, an address that isn't complete, or has email and phone) and **Paychex** (not sent, sent and waiting, a possible match in Paychex, or not in Paychex). **Clear filters** resets them. The count at the top shows how many of the list are shown.
- **Export CSV:** downloads the people shown, for the coordinators.
- **Email / Phone:** type straight into the box; it saves when you click away. Blanks are outlined in red. **Applied with: …** under a box means their website application has a different one; click it to use that instead.
- **Address has no state** (or street, city, zip), or **No address**, in red under the phone: Paychex only accepts an address with all four, so this one won't be sent. Click it to open their profile and fix it. If they're already in Paychex, an admin can then use **Fill Paychex blanks**.
- Click a person's name to open their profile.
- **Employee / Contractor:** click to switch between W-2 and 1099.
- **AOS duplicates:** other AOS records that look like the same person (same email, same phone, the same or a very similar name, or a name that **sounds alike**, like Slicht and Schlicht). A Paychex worker whose name sounds alike shows in the Paychex column too, but is never linked automatically, and Sync from Paychex holds a sound-alike new hire under **To check by hand** instead of adding them. **Merge** opens both side by side; pick the one to keep. Everything (crew assignments, timesheets, payroll entries) moves to it and the other record is deleted, with a backup kept. If the two records have different names, emails or phones, choose which one to keep under **Name to use**, **Email to use** and **Phone to use**; a blank is filled in from the other record automatically. **Not same** stops flagging that pair.
- **Paychex column:** everyone is checked against AOS's copy of Paychex as soon as the page opens (**Paychex as of …** at the top shows how fresh it is). It shows every Paychex worker who might be them, or **Not in Paychex**. Paychex has its own duplicates, so there can be more than one. **Use ID** puts that worker's Payroll ID on the AOS record, and the person drops off the list. Nothing in Paychex changes. **Reload list** reloads the list; **Update from Paychex** reads Paychex again (under a minute).
- **Linked from Paychex (automatic):** when the match is **clear**, the Payroll ID is filled in during the check with no click, the person drops off the list, and the green **Linked from Paychex** line at the top shows who. Sync from Paychex on the Payroll page uses the same rule. A match is clear only when all of these are true:
1. Paychex has **exactly one** worker who could be this person, and that worker already has a **Payroll ID**.
2. The match is on **email**, **phone**, the worker AOS sent to Paychex, or the **exact name** (nicknames count, like Mike / Michael). A "similar name" (a typo apart) never counts.
3. A match on **name only** must be a worker who is **active** in Paychex, and if both AOS and Paychex have an email or phone, at least one must agree.
4. The person has **no possible duplicates in AOS**. If they do, merge them first; the next check links them.
5. **No other AOS record**, including deleted ones, already has that Payroll ID.

Anything less certain is never linked automatically. It's shown for a person to decide. Every automatic link is logged with the record as it was before, so it can be undone.
- **Send to Paychex:** adds the person to Paychex, and Paychex emails them an invite to finish their own setup (SSN, address, tax forms, direct deposit). It needs an email, and it stays greyed out until that person's Paychex check is back, and while Paychex is being read. Check the name, email and Employee/Contractor in the confirm box first, because that's what Paychex gets. If Paychex already seems to have them, you're shown who and asked before anything is sent.
  After the worker is created, AOS also fills in Paychex: phone (as a personal phone), mailing address (only when AOS has street, city, state and zip), hire date (the earlier of the day they applied and their first work day), Non-exempt, the location and **2 Production Team**. In Flex you only set **Work state** and click **Finish**.
- **Send selected:** tick several people (the top box ticks everyone shown who can be sent; only people shown are sent) and send them together. Anyone Paychex may already have is skipped and listed afterwards, to check and send one at a time.
- After a send the row shows **Sent … · waiting**. Paychex has emailed them; once they finish setting up, their Payroll ID is filled in automatically and they drop off the list (AOS looks them up in Paychex directly, at most once an hour).
- **Fill Paychex blanks** (admins): for everyone already sent to Paychex, shows what Paychex is missing that AOS has, then fills it when you OK it. It only fills empty fields and never changes anything already in Paychex. Hire details are only filled for people who aren't active yet. It takes a few minutes for everyone.

## Messages: email from AOS {#messages}

**Messages** holds every email AOS sends from **jobs@amplified-aos.com**, every text from the Crew number, and every answer and voicemail that comes back. Anyone with an AOS login can see it, crew leaders included. Each conversation is one person, linked to their employee record and the job when AOS knows them.

- **Needs a person:** mail that came in and nobody has answered yet. Start here.
- **Waiting on them:** emails sent from AOS. A reply moves the conversation back to Needs a person.
- **Done:** answered or closed. **Mark done** closes one without replying; **Reopen** puts it back.

Unread conversations show in **bold**; opening one marks it read. Two dropdowns narrow any tab: **Read and unread / Unread / Read**, and **All types / Email / Text / Voicemail**. They work together with the tab and Search.

The list stays on the tab and dropdowns you last used, also when you come back from a conversation. **↻ Refresh** checks for new messages.

Open a conversation to read it and reply. The newest message is at the top. Each message shows the address or number it went to or came from; click an email address to start a New email to it, or a phone number to call it. **Send reply** sends from jobs@amplified-aos.com in the same thread and marks it done. You can start from a template; any fill-in that can't be filled shows in red and stops the send. Quoted earlier emails are hidden: **Show quoted text** shows them.

**Link person / job** (or **Change person / job**) at the top of a conversation sets the person and job. AOS links the person by their email address or phone number, and the job only from the crew page's code or a reply to a job message; voicemails are never linked to a job. If it got it wrong, pick another person or job; **Clear** takes the person off. The messages move too, so they show on that person's page and on the job's Messages tab. Crew sends stay on the job they were sent for.

AOS hides Social Security numbers and bank or card numbers in emails it receives (🔒 shows when it did). Attachments are listed by name.

**Did it arrive?** Each email AOS sends shows **✓ Delivered** once their mail server takes it. If it doesn't arrive, the email says **Didn't arrive** and why (mailbox doesn't exist, mailbox full, marked as spam, blocked after earlier bounces), and the conversation goes back to **Needs a person** so someone can fix the address or call them. An address that bounced, reported spam or is blocked is marked in red on the person's profile under Email and in the To list of New email, where it starts unticked. Fixing the email address clears it; so does a later email to it that arrives. Gmail doesn't report spam marks, so those can't show.

✉️ in the list marks an email, 💬 a text, 📞 a voicemail.

**Texting:** **💬 New text** on Messages (or **💬 Text** in the New message window) sends a text from the Crew number to the people you pick; anyone without a mobile number is listed and skipped. In a text conversation, **Reply** sends a text. A counter shows how many characters and billed texts the message is (160 characters per text, 70 with emoji or curly quotes). People who replied STOP are never texted. On the dev (preview) system every text goes to the test number instead.

- **Texts** with a person stay in one conversation; after 7 days with no texts, the next one starts a new conversation. A text conversation shows its last 7 days; **Full history** opens the person's page.
- **Each voicemail** is its own item, with the transcript and **▶ Play voicemail** (no Dialpad login needed). Voicemails have no Reply; call them back by clicking the number.

Every email, text and voicemail with a person is listed, newest first, under **Messages** on their employee page.

**Bulk sends.** Invites, You're booked, PPE, payroll setup and evening-before messages show as one 📣 line per kind per job under **Waiting on them** and **All**, not a line per person. A new send of the same kind joins its line and moves it to the top. Click the line to see each send, who it went to and whether it arrived. There's no Reply there; when someone answers, their conversation shows on its own.

### New email {#new-email}

**✉️ New email** on Messages, **✉️ Email** on an employee, or **✉️ Email crew** on the job's Messages tab.

1. Pick a **Job** if it's about one: it fills [job], [venue] and each person's own days. **+ Crew** adds everyone assigned. **All days** narrows to one day's crew.
2. Add people by name, or type an email address, including someone who isn't in AOS yet (their reply still comes back here, linked to the job). A typed address that belongs to one employee is linked to them. Untick anyone who shouldn't get it. People with no email address are listed and skipped.
3. Pick a **Template** or write it (Message Templates have a **Type**: ✉️ Email with a subject, or 💬 Text, message only). Changes here are for this send only; the template itself changes under Maintenance → Message Templates.
4. Check the **preview** on the right. With several people, **‹ ›** steps through each one's email.
5. **Send**. With more than one person it asks you to confirm. Each person gets their own email, so nobody sees the others' addresses, and replies come back here to the right person and job.

On the dev (preview) system every email goes to you instead, and only the first of a group is delivered.

## Health Check {#health}

**What it is:** AOS checks every job automatically for problems that would cause trouble later: missing times, crew who aren't set up properly, gaps in the rate card. You'll see the results in two places:

- The **Health Check** tab on the job lists every problem.
- A coloured strip at the top of **Timekeeping**, **Quotes** and **Invoices** shows the problems that affect that screen. Click **Review on Job →** to see them all.

**How serious is it?**

- **⛔ Blocker**: something is wrong that will give a wrong result. Fix it first. When you issue a quote or invoice with a blocker on the job, AOS asks you to confirm.
- **⚠ Warning**: probably a problem. Check it.
- **ℹ Info**: worth knowing; often nothing to do.

Each problem says what's wrong, what it affects (**Downstream**) and, where possible, has a **→ Fix** link to the right screen. If it says **An admin needs to fix this**, the fix is on a screen only admins can open; let an admin know.

### Setting up the job

| Check | Level | What it means and what to do |
|---|---|---|
| **No days defined on this job** | Blocker | Daily Requirements is empty. Add the job's days. |
| **No crew needs on [date]** | Warning | A day has no positions or quantities. Add the crew needed for that day. |
| **No start/end times on [date]** | Blocker if crew are assigned, otherwise Warning | The day has no times, so its schedule and sign-in sheet won't print and Add Crew from Job skips it. Set the times on Daily Requirements. |
| **No shifts defined on this job** | Warning | Fine if each day is one continuous call. If a day has separate calls, add them on the Shifts tab. |
| **Header dates don't match day rows** | Warning | The job's start/end dates disagree with its days. Fix whichever is wrong. |

### Planning the crew

| Check | Level | What it means and what to do |
|---|---|---|
| **Under-staffed: [date] · [specialty]** | Warning | Fewer people assigned than needed. Assign more crew on Assigned Crew. Open spots don't count. |
| **Timesheet has crew but Assigned Crew is empty** | Warning | People were added straight to Timekeeping without being planned. Plan the crew on Assigned Crew so the paperwork and Time Clock work. |
| **[n] assigned crew members have no shift** | Warning | The job has more than one shift and someone isn't on one. Their Timekeeping rows stay locked until a shift is set. |
| **[n] assigned crew not yet confirmed** | Info | The job is within two days and some crew haven't confirmed. Check they're coming, then tick Confirmed. |
| **[n] timesheet entries aren't on Assigned Crew** | Info | Someone worked who wasn't planned, usually a walk-up added on site. Nothing to do unless it's a mistake. |
| **[day]: [n] not coming · [n] no reply** | Warning if anyone said no, otherwise Info | Answers to the evening-before text. Call or replace them. Names are marked on Assigned Crew and in Timekeeping. |
| **Crew page not ready** | Warning | Crew are booked but the job is missing its venue, address or a day's time, so You're booked and evening-before messages won't go. |

### Recording time

| Check | Level | What it means and what to do |
|---|---|---|
| **No time entered: [n] people on [date]** | Warning | The day is over and these people still have no times. Enter their actual times, or mark them **No Show**. |
| **Missing Time Out on [date]** | Warning | Someone has a Time In with no Time Out. Enter the Time Out. |
| **[n] timesheet entries waiting for approval** | Warning | Time from past days hasn't been approved. Approve it on Timesheet Review. |
| **Time Clock punch not on the timesheet** | Blocker | Someone clocked in or out at the Time Clock, but the time didn't save. Enter it by hand on Timekeeping. |
| **[n] timesheet entries are missing a position, specialty or shift** | Warning | These are locked until they're filled in. Set them on Timekeeping. |
| **Missing specialty: [name] · [date]** | Blocker | An approved row has no specialty, so it can't be priced or paid correctly. Unlock it, set the specialty, approve again. |
| **Timesheet has rows on a date not on the job** | Warning | Usually a day copied to the wrong date. Fix the date, or add the day to Daily Requirements. |
| **Day rate may count twice for [n] people** | Warning | They worked two positions or shifts on a Day Rate day, and each one gets its own day rate. Check the invoice and the payroll run. |
| **Duplicate employee: [name]** | Warning | The same person appears under two employee records. Tell an admin so the records can be merged. |

A day counts as **over** at noon the next day, so overnight shifts aren't flagged while they're still running.

### Payroll

These show as soon as someone is put on the job, so they can be fixed before payday. A red note also appears next to the person's name on Assigned Crew and Timekeeping.

| Check | Level | What it means and what to do |
|---|---|---|
| **[n] people have no Payroll ID** | Warning | They'll be left out of the Paychex file. Add their Payroll ID on their employee record. |
| **[n] people aren't marked Employee or Contractor** | Warning | Paychex needs to know W-2 vs 1099. Set Employment Type on their employee record. |
| **[n] crew rows aren't linked to an employee** | Warning | Pick the person from the employee list on that row. Otherwise they're left out of the Paychex file. |
| **W-2 overtime has no Paychex pay component** | Warning | An admin needs to fill in the pay code in **Maintenance → Payroll Export**. Until then the Paychex file won't be created. |
| **No Paychex Company ID is set** | Warning | An admin needs to set it in **Maintenance → Payroll Export**. |

### Rates, quotes and invoices

These are usually for admins to fix.

| Check | Level | What it means |
|---|---|---|
| **No rate card resolves for this job** | Blocker | The job has no rate card, so nothing can be priced. |
| **Rate card missing specialty: [name]** | Blocker | The job needs a specialty that isn't on its rate card. |
| **Missing bill rate: [position] / [specialty]** | Blocker | The rate card row has no client rate, so those lines would bill at zero. |
| **Missing pay rate: [position] / [specialty]** | Warning | The rate card row has no pay rate. |
| **No OT/DT threshold: [position] / [specialty]** | Info | No overtime rule is set for that row. |
| **Uneven day/hourly ratio: [position] / [specialty]** | Info | The day rate doesn't divide evenly by the hourly rate, so the hours a day rate covers are rounded. |
| **Rate card has no holiday multiplier** | Info | Holiday days will use the default. |
| **Timesheet uses specialty not on rate card** | Blocker | Time was recorded under a specialty the rate card doesn't have. |
| **Job and quote reference different rate cards** | Warning | The quote was priced from a different rate card than the job's current one. |
| **Quote and invoice reference different rate cards** | Warning | The invoice may not match what the client was quoted. |
| **Quote covers [n] days but the job has [n]** | Warning | A day is missing from the quote, or the job has an extra day. |
| **Quote has a day rate on [date] but the day is set to Hourly** | Warning | Roles on the quote get the day rate, but anyone in a role the quote doesn't list is paid by the clock. Set the day's Rate to Day Rate on Daily Requirements. |
| **Quote has a day rate on [date] but the job has no day for it** | Warning | Payroll can't build a run that includes this date. Add the day on Daily Requirements and set its Rate to Day Rate. |
| **[n] approved days not yet on an invoice** | Warning | Approved work that hasn't been billed yet. |
| **Invoice [#] has zero-value lines** | Blocker | Some lines on an issued invoice came out at zero. Revise the invoice once the rate card is fixed. |

## Users (admins) {#users}

**What it's for:** giving people a login to AOS.

1. Go to **Maintenance** → **Users** and click **+ Add User**.
2. Enter their **Full Name**, **Email** and a starting **Password**.
3. Choose their **Role**: **Admin**, **Coordinator**, **Crew Leader** or **Payroll**. Tick **Onboarding** to give a coordinator or payroll user the Onboarding screen.
4. Under **Link to Employee Record**, choose their entry in the employee directory. Crew leaders need this so their time is recorded against them.
5. Click **Create User**, and give them their email and password.

To change someone's role or reset their password, click **Edit** next to them. Leave the password blank to keep the current one.

### Payroll Export settings

**Maintenance → Payroll Export** holds what the Paychex file needs:
- **Paychex Company ID**
- **Job Name column**: what goes in Paychex's Job Name (the job's Event Abbr, its full Event Name, or blank)
- **Pay components**: the Paychex pay code for W-2 and 1099 regular, overtime and double-time hours. **Copy and paste these from Paychex.** They must match exactly, spaces included, or Paychex rejects the line.

### PPE {#ppe}

**Maintenance → PPE** holds the Required Tools & PPE list crew read on the job page and acknowledge on their own PPE page. Edit it and click **Save as version …**. A new version asks everyone to acknowledge it again the next time they're booked or texted the evening before. The header shows how many have acknowledged the current version.

### Schedule {#schedule}

**Maintenance → Schedule** lists what AOS does on its own at set times: the evening-before text (and its 8 AM–9 PM rule) and the weekly Paychex update. It's view only.

### Message Templates {#email-templates}

**Maintenance → Message Templates** holds the wording of the emails AOS sends from **jobs@amplified-aos.com**. Admins edit them; nothing has to change in the program to change the wording.

1. Pick a template, or click **+ New template**.
2. Edit the **Subject** and **Message**. Click a fill-in to drop it in where your cursor is: **[first name]**, **[job]**, **[venue]**, **[pay date]** and so on.
3. On the right, pick a **Person** and a **Job** to see the email filled in for them as you type. With both picked, only that person's days show.
4. Click **Save**.

How fill-ins work:
- A line whose fill-in has nothing to fill it is left out, so an email never says "at ." when a job has no venue.
- Every fill-in in the **Subject** must have something to fill it, or the email can't be sent.
- Put **!** inside the brackets to make one required, like **[pay date!]**. If it's empty the email can't be sent.
- A bracket AOS doesn't know (a typo like **[frist name]**) shows in red and the email can't be sent.
- **[items]** on a line of its own becomes one line per shift. **Line per shift** sets how each line reads, using **[day]**, **[date]**, **[call time]**, **[start]**, **[end]**, **[position]** and **[hours]**.

Text templates (**Type: Text**) have no subject and a character counter. A line keeps its place even when a fill-in is empty. The crew texts AOS sends use the text templates marked ⚙: **Availability invite**, **You're booked**, **PPE acknowledgment**, **Payroll setup** and **Evening before**. Their extra fill-ins are **[job link]**, **[ppe link]**, **[arrival]**, **[lead]**, **[lead phone]**, **[city]**, **[calendar link]**, **[payroll setup]** and **[crew instructions]**; the preview shows examples.

**Send test to me** sends the preview to your own email address only (a text template: to the test number). Templates marked ⚙ are used by an automated email: they can be edited but not removed.
