# Plan 6: A Dashboard for Each Business — Design

**Status:** waiting for the founder's approval.
**Builds on:** `2026-12-18-ai-receptionist-design.md` and Plans 1–5.

"Decided" means the founder said so. "My call" means the builder chose it and the founder can change it. "To ask" means only the business can answer it.

## 1. What this is for

Every business has the same plain dashboard today. It shows bookings, but not what the owner needs to do next. This plan gives each business a dashboard that fits how it works, built from one shared base. *(Decided.)*

The first is for a one-person permanent makeup studio. It becomes the pattern that later businesses are changed from. *(Decided.)*

The founder has tried and approved two demos, one for iPhone and one for iPad and Mac. **They show how the finished thing should look and behave.** Where this document is silent, copy the demo.

## 2. Goals

1. The owner opens it and sees who is next and what needs doing.
2. Each client's place is clear: what they have had, what comes next, and when it is due.
3. After a call, the owner can see what was collected, what is missing, and whether they need to ring.
4. A new business is set up by switching parts on, off and renaming them, with no new code.

**Must not happen**
- The app or the agent telling anyone whether a treatment is safe for them.
- Health answers in a text, an email, a log, or on a staff login.
- One business seeing another's clients or photos.
- A treatment booked too soon after its patch test.
- The money page being mistaken for accounts or a card machine.

**Not in this plan**
- Taking payments or deposits, or tax and bookkeeping.
- Copying bookings to or from Fresha or any other diary.
- Consent forms, aftercare messages, and a page to edit treatments and prices from the dashboard. These are likely next.
- Dashboards for other types of business. Each waits for a real one.

## 3. Approaches

| | Good | Bad |
|---|---|---|
| **A. One dashboard made of parts, set up for each business** *(chosen by the founder)* | A fix reaches everyone. A new business takes settings, not building | Each part has to work for more than one trade |
| B. A separate dashboard for each type of business | Each can be exactly right | Every fix is done many times, and they drift apart |
| C. A separate app for each business | Total freedom | Too much for one person to look after |

## 4. What changes from one business to the next

The founder sets these up by hand. *(Decided: the founder sets up each business.)*

| Setting | For the studio |
|---|---|
| Which pages show, in what order, and what they are called | Today, Calendar, Clients, History, Calls, Money |
| Which panels show on Today | Your day, To do, While you were busy, This week, Where clients are |
| Words | client, treatment, studio (a plumber might use customer, job) |
| The steps clients go through for each service | See section 7 |
| Health questions | See section 8 |
| What is written down after a visit | Colour and batch number |
| Colours and heading style | Soft white, peach and oat with black buttons; italic headings |
| The receptionist's name | Already a setting |

- A page that is switched off is gone from the menu, and its address shows "not found". Nothing already saved is lost.
- The owner can hide and reorder the panels on their own Today page, as in the demo.
- Colours are checked when they are saved: a pair that is too hard to read is refused.
- Businesses that haven't been set up this way keep a plain default: Today, Calendar, Clients and Calls, in the current green. *(My call.)*

## 5. How it looks and feels

*(All decided, from the demos.)*

- **iPhone:** buttons along the bottom, which never move. **Mac:** a slim bar of icons that slides open over the page to show the names when the mouse is on it. **iPad:** the same bar with the names always showing, because there is nothing to hover with.
- **Welcome:** "Welcome, [first name]" appears large, then shrinks into the top left of Today as the page fades in. It takes about 3 seconds and a tap skips it. The name is the first name of whoever signed in. It plays when the app is opened, not when moving between pages, and the page loads behind it so it adds no waiting. *(My call: when it plays.)*
- Smooth corners. Text that follows the phone's own text size. Light and dark that follow the device. Everything tappable is at least 44 points.
- Choices open in a half-height sheet from the bottom, or at the side on a Mac.
- Money figures roll straight from the old amount to the new one, never through zero.
- Ticking something off changes its symbol and gives a small vibration on iPhone. Things grow slightly under a mouse.
- No made-up pictures. A soft panel sits behind any text over a photo.
- "Reduce motion" turns the movement off, and nothing may be stuck behind an animation that didn't play.
- It is a website that can be added to the iPhone's home screen with its own icon. *(My call.)*

## 6. The pages

**Today.** Today's date, how many are left, and the next client with *Mark as done* and *Open*. On a bigger screen, the day as a strip with free gaps that can be tapped to fill. Below are the panels:

| Panel | Shows |
|---|---|
| Your day | Every appointment, gap and blocked time, in order |
| To do | People to ring back, patch tests to book, retouches due |
| While you were busy | How many calls the receptionist answered, and how they ended |
| This week | How full each day is |
| Where clients are | How many people are at each step |

**Calendar.** Day and week views, as now. Tapping the month and year opens a list of months to jump to. *Time off* blocks out part of a day, a run of days, or the same time every week, and lists any bookings it would clash with first. It never moves or cancels them. Where there are several staff, each keeps their own column.

**Clients.** Everyone, searchable, and filtered by step or "Not seen for 6 months". Opening one shows their next step with a button to book it, and tabs for Steps, Health, Visits and Calls.

**History.** Everyone who has been treated, newest first, with the treatment, date, colour and after photos.

**Calls.** See section 9. **Money.** See section 11.

**Everything else.** The separate Inbox page goes, because its items now sit in To do and Calls. Settings, Billing and Sign out move behind one button, so they don't crowd the menu. Old links still work. *(My call.)*

**Saying something didn't happen.** An appointment can be marked *Done* or *Didn't turn up*. The second isn't in the demo. *(My call: without it, the only choice is to cancel, which would text the client that their appointment is cancelled.)*

**Undo.** Marking as done, marking as paid and adding time off can be undone from the message that appears. When a booking is made by hand, its confirmation waits until the undo has passed, so a slip never reaches a client. *(My call.)*

## 7. The steps a client goes through

Each service can have a list of steps. Each step says what gets booked, how long it takes, and when it is allowed.

**Brows at the studio:** free consultation → patch test → treatment, at least 24 hours after the patch test → retouch, 6 to 8 weeks later → colour refresh, 12 to 18 months later.
**Fine line tattoo:** design sent → tattoo → free retouch, after 4 weeks.
**Removal:** consultation → as many sessions as needed → review.

- Finishing one step makes the next show as due, with the dates it can be booked between.
- The treatment can be booked before the patch test has happened. The patch test must then be at least 24 hours before it, and shows as urgent as the day gets close.
- If the patch test is missed or marked "Didn't turn up", the treatment is flagged at once. It isn't cancelled: the owner decides.
- A client can be going through more than one service at a time.
- The owner can go outside these rules after a clear warning, and it is recorded that they did. The agent never can. *(My call. For patch tests, check with the studio and its insurer whether even the owner should be stopped.)*
- Changing a business's steps affects new clients. People part way through keep the steps they started with.
- A service with no steps works as it does now: one booking.

## 8. Health questions

*(Decided: health details are a tab inside the client.)*

- The studio's questions are yes or no: pregnant or breastfeeding, raised scars, chemotherapy, blood thinners, then any for that treatment (cold sores for lips; eye infection and lash serum for eyeliner), then any other medication.
- Each answer keeps its date and whether it came from a call or was typed in. Old answers are kept when they change.
- A "yes" shows as **"Check before treating"**. The app never says what it means or what to do.
- Questions not answered yet show as missing, and on Today when that client is next.
- Only the owner and the founder can see answers, and each time they are opened it is recorded. Staff see only "Ask the owner before treating".
- They are never put in a text or email. Call summaries are written from the whole call, so a business with health questions switched on has "Keep details out of messages" switched on too, and it can't be turned off. Its messages say there is something to look at, and link to the app.

**This is sensitive information in law.** A solicitor must check the questions, who sees them and how long they are kept. A business can't go live with this switched on until the date of that check is recorded. *(My call. Other items on the go-live list only remind. This one stops.)*

## 9. After a call

*(Decided: collect a little more, organise it, and say whether a person is needed.)*

**What the agent collects** from anyone wanting a treatment: what they want; details; where and what size, for tattoos; whether they have had it before; dates wanted; times they are free; and the health questions. If the caller won't say, it moves on and never presses.

**What the owner sees** at the top of the call:

| Shown | When |
|---|---|
| **Needs a call from you** | Something on the hand-over list came up. It says which |
| **2 details missing** | Everything else was fine. It lists them |
| **All details collected** | Nothing left to ask |

Below that: a short summary, what to do, what was collected, health and medication, then the recording and written copy as now.

**The hand-over list.** The agent takes a message and doesn't give an answer when a call involves:
- any "yes" to a health question, or any question about medication;
- whether a treatment is safe or suitable for them;
- covering or correcting older work;
- a caller who may be under 18;
- someone upset, asking for money back, or asking for the owner.

The list is a setting for each business. *(My call on the wording: to be checked with the studio.)* The first two can't be switched off for a business that asks health questions.

**If it isn't sure, it says a person is needed.** A "yes" or a missing answer is worked out by fixed rules from the answers saved in the call, not by the AI's opinion. The AI's reading of the call can add "needs a person", and can never remove it.

**Adding the caller as a client** carries over everything collected. If they need a call first, the app adds them but doesn't offer to book until the owner marks the call as dealt with.

## 10. Teaching the agent the steps

- For a service with steps, a new caller is offered only the first step (for brows, the free consultation). *(My call: this follows what the studio's website asks for. It can be opened up for each business.)*
- A returning caller is offered their next step, inside its allowed dates.
- Every time offered is checked against the rules again as it is booked, so a mistake by the agent can't get round them.
- If the caller needs a person, it doesn't book a treatment. It takes a message and tells them the owner will ring.
- Greeting, recording notice, emergencies and honesty about being an AI all stay as they are.
- The extra questions make calls longer. Practice calls must show how much, and whether callers put up with it, before a real business uses them.

## 11. Visits, photos and money

**Visits.** After a treatment the owner can write down the colour and batch number, a note, and how it was paid. All of it is optional.

**After photos**
- Added to a finished treatment or retouch from the phone's camera or photo library.
- Made smaller, and any location hidden inside the photo removed, before they leave the phone.
- Kept in private storage in London and shown only to people signed in to that business, using links that stop working after a minute.
- There is no permission box to tick, because the owner has already asked. *(Decided.)*
- **They aren't in the daily database backups,** the same as recordings. The owner should keep their originals, and the app says so. *(My call: accept this for now.)*

**Money**
- A record of what was marked as paid: today, this week, this month and 6 months, split by type of treatment, plus what is still owed and what is booked ahead.
- It says on the page that it doesn't take payments or do accounts.
- The amount is saved with the visit, so changing a price later doesn't change the past.
- Services today hold their price as words ("from £50"). Each needs a number beside it, which the owner can change for a single visit.

## 12. Who sees what

| | Owner | Staff | Founder |
|---|---|---|---|
| Today, Calendar, Clients, steps, visits, photos | Yes | Yes | Yes |
| Calls, health answers, Money | Yes | No | Yes, and recorded |
| Settings and Billing | Yes | No | Yes |
| Switching pages on, steps, health questions, hand-over list, colours | No | No | Yes |

On a staff login, To do shows messages as the Inbox does now, and never what was said on a call.

**Deleting and downloading.** "Delete this client" also removes their steps, health answers, visit notes and photos. What was paid stays as an amount and a date with no name, so past totals don't change. "Download their data" includes all of it, photos too. After a backup is restored, the same people are deleted again, photos included.

## 13. The order it gets built

Each part is finished, tested and shown to the founder before the next.

1. **The base:** settings for each business, look, menus, welcome, Today, calendar, time off.
2. **Clients:** steps, health, visits, photos, History, Money.
3. **The practice version:** a practice business filled with the demo's made-up clients, for the founder and the studio's owner to try on their own devices. Nothing is sent to anyone.
4. **The calls:** what is collected, the verdict, the hand-over list, and the agent following the steps.

Real clients wait until the solicitor's check, and until the questions below are answered.

## 14. To ask the studio

1. What do you look at first each morning?
2. Would this replace Fresha? **Using both risks two people booked at once,** because they can't see each other's bookings.
3. Do you take payments through Fresha?
4. How long does each treatment take?
5. Is a brow retouch due after 4–8 weeks or 6–8? The website gives both.
6. Is shaded eyeliner £350, or "up to £300"? The website gives both.
7. Is the hand-over list right? Is anything missing?
8. Would you ever treat someone less than 24 hours after a patch test?

None of these stops parts 1 to 3: they are settings, and the practice version uses the demo's answers.

## 15. How we will know it works

- The founder can set up a pretend business of another kind (a cleaner: no health, no photos, "customer" and "job") using settings alone.
- The demo's test list passes on the real app: nothing sticks out sideways on any size, the iPhone buttons never move, and large text and dark mode stay readable.
- Tests prove that a staff login can't reach health, calls or money by any route, that no message can contain a health answer, and that neither the agent nor two people pressing at once can break the patch-test rule.
- Everything from Plans 1–5 still passes.
- The studio's owner uses the practice version for a week and says what they would change.

## 16. For the builder

- **Where the demo is:** the founder's two private demo pages. Its rules (`task`, `gaps`, `verdict`, `missing`, `money`) are the reference for behaviour. Rebuild it as React components on the server-side core. Don't paste it in.
- **This repository is public.** No business's real name, prices sheet, owner's name or clients go in it. Test data is made up.
- **Settings:** one versioned object per business (pages, panels, words, theme, visit fields, hand-over list), checked on reading, with a safe default if it can't be read. Migrations only add.
- **Steps:** a step books an existing `service`, so lengths, buffers and who can do it keep working. Store a client's own copy of the steps when they start a course. Link `bookings` to that course and step.
- **Rules live in `src/core`,** beside `availability.ts`. The allowed window for a step narrows `getAvailableSlots`, and `createBooking` and `rescheduleBooking` check it again inside their transaction, locking the client's course as well as the staff member. Cancelling or moving a patch test must re-check the treatment that depends on it.
- **"24 hours" is real elapsed time.** Weeks and months are UK calendar dates. Test both across the clock changes.
- **Done, didn't turn up:** separate dated columns, not new values of `booking_status`, so existing queries keep their meaning. Check the reminder and hang-up rules against both.
- **Time off:** extend `closures` with a weekly repeat and expand it when free time is worked out, by local time.
- **Health questions** are their own list, not `callerQuestions`, whose answers reach booking notes, job sheets and messages. Give the agent a separate tool for saving them. Keep them out of `callerAnswers`, `toolResults` (answer the tool with just "saved"), inbox text and job sheets. Treat `privateMessages` as on whenever health questions are on, where messages are written, not only on the settings page. The written copy of the call will still contain what was said, so its existing limits apply.
- **Verdict:** store the reasons as fixed codes. Older calls have none and show no verdict.
- **Access:** add `viewHealth`, `viewMoney` and `configureDashboard` to `core/access.ts`. Check them where the data is read, not only on the page.
- **Photos:** use the same storage as recordings, in a separate private bucket. Resize in the browser (the host refuses uploads over 4.5 MB), then check type and size again on the server. Add them to `erase`, `export`, closing a business and the deletion list.
- **Money:** whole pence, saved on the visit. `priceText` stays for what the agent says.
- **Vibration on iPhone** uses a hidden switch. Fix it to the top left and clip the page, or it scrolls the whole screen and lifts the bottom buttons.
