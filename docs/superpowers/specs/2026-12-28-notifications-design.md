# Plan 3: Emails, texts and call-backs: Design

Status: draft for approval · 2026-12-28 · builds on `2026-12-18-ai-receptionist-design.md` (the "main design") and `2026-12-20-voice-agent-design.md` (Plan 2).

Items marked **(my call)** were filled in by the designer, not asked for by the founder.

## 1. Intent

An owner, or the person going to the job, should be able to do the job from the message alone, without opening the dashboard. The founder's words: "They want to know what they're doing and what needs doing, where they need to go."

Clients should get a confirmation and a reminder, and nobody who hangs up part-way should be lost.

## 2. What the founder decided

- Owners get a text and an email after each call, and a weekly report by email. Each can be switched off.
- Clients get a confirmation by text and email, and a reminder the day before.
- Someone who hangs up before getting what they needed is called back once.
- **Job sheets go to the owner and to chosen staff.** It is switched on per staff member, covers only their own bookings, and is off by default.
- Everything is tested without real sending first.

## 3. Who gets what

| Who | When | Text | Email |
|---|---|---|---|
| Owner | After each call | One line and a link | Full job sheet and a link |
| Owner | Monday 8am | – | Weekly report |
| Chosen staff | A call books, moves or cancels one of their bookings | One line | The job sheet |
| Chosen staff | Someone changes one of their bookings by hand **(my call)** | One line | The booking details |
| Client | Booked, moved or cancelled, by phone or by hand | Yes | Yes, if we have an address |
| Client | 10am the day before | Reminder | Reminder |

Examples:

> **Owner text:** Booked: Jane Doe, boiler repair, Tue 5 Jan 09:00 with Sam, SW4 7QR. https://…/calls/…
>
> **Client text:** Smith Plumbing: you're booked for Tue 5 Jan at 09:00 with Sam. To change it, call 01632 960001.
>
> **Reminder:** Smith Plumbing: a reminder of your booking tomorrow, Tue 5 Jan at 09:00 with Sam. To change it, call 01632 960001.

Staff are told about changes made by hand because someone who was sent a job sheet would otherwise turn up at the wrong time. If a booking moves from one staff member to another, the first is told it has gone and the second gets the details.

## 4. Rules

**Timing**
- Client confirmations go straight away, day or night, because the client has just been on the phone or the change may be for tomorrow morning.
- Owner and staff texts are held between 9pm and 7am, unless the job sheet says urgent or the booking starts within 12 hours. Emails are never held.
- There is no reminder for a booking made after 10am the day before. If a booking moves, the reminder follows the new time.
- All times are UK time.

**What is true when it's sent**
- A message is written from the booking as it is at the moment of sending. If the booking was cancelled or moved again in the meantime, the out-of-date message is dropped.
- Each message is sent once, even if two copies of the sender run or one stops half-way. If it's unclear whether a message went out, it is flagged rather than sent twice. **(my call)**
- Everything queued before this plan is marked as dealt with, so old bookings never trigger messages.

**Who can be reached**
- Texts go only to UK mobiles. Landlines and withheld numbers are skipped, and the booking shows why.
- The app stops saying "the client will be told by text and email" when that isn't true. It says what will actually happen for that client.

**When sending fails**
- A failed message is retried for about an hour. After that it shows as "Not delivered" on the booking.
- If a client's confirmation or change couldn't be delivered, the Inbox gets an item asking the owner to ring them. **(my call)**

**Owners always hear about a call** **(my calls)**
- If the AI can't write a job sheet after three tries, the owner gets the plain one built from what was booked or noted.
- If the phone service never reports that a call ended, the call is closed after an hour and handled as normal. Today it would stay "In progress" and the owner would never be told.

## 5. Private businesses (clinics)

A founder-only setting per business: **"Keep details out of messages"**. When it's on:
- Client texts and emails give the business, time and staff member, but not the service.
- Owner and staff messages give the client's name, the time and what kind of call it was. The job sheet stays in the dashboard, behind the login, and the owner gets a link. **(my call: full health details shouldn't sit in email inboxes.)**
- Staff logins still can't open job sheets.

It must be switched on for any business that handles health information. The setup page says so.

## 6. Calling back people who hang up

**Who counts.** Callers normally end a call by hanging up, so a hang-up alone isn't enough: someone who asked about parking and got an answer must not be rung back. The job sheet gains a yes/no answer: did the caller get what they rang for? Only "no" leads to a call-back. The plain job sheet, which has no AI, says "no" only when nothing was booked or noted and the caller either said nothing or left on an unanswered question from the agent.

**Rules**
- One attempt, about five minutes later, in opening hours. Otherwise at the next opening time, within two days.
- Not if they've rung back, spoken to us since, or been rung in the last 24 hours.
- Not to withheld or non-UK numbers.
- No voicemail and no second try.
- Owners can switch it off.

**What they hear:** "Hi, this is Sophie from Smith Plumbing. We got cut off a moment ago, so I'm ringing you back. Just so you know, calls are recorded. How can I help?" Calls made at the next opening time say "You rang us earlier" instead.

The call is recorded as an outgoing call, with its own job sheet, and is shown as a call-back in the Calls page.

**In this plan** the rules, records and conversation are built and tested with simulated calls. The dialling itself is connected in Plan 5, when there is a real phone line.

## 7. Weekly report

Covers Monday to Sunday: calls answered, bookings made, moved and cancelled, leads and messages still open, busiest times, and calls outside opening hours. It compares each number with the week before. It isn't sent for a week with no calls or bookings. **(my call)**

## 8. What changes on screen

- **Settings (owner):** the mobile number and email address that notifications go to, the existing switches, and a call-back switch. Nothing is sent to an owner until an address is entered; the page says so. The business's owner login email is offered as the default.
- **Settings, staff:** mobile, email, and "Send this person job sheets for their bookings".
- **Business setup (founder):** "Keep details out of messages".
- **Booking panel:** a Messages section showing what was sent, when, and whether it arrived. Staff logins see that a message was sent but not job sheets.
- **Admin, Test outbox (founder only):** every message that would have been sent, laid out as the person would see it. Filter by business.

## 9. Test mode

Nothing leaves the server in this plan. Every message goes to the test outbox, and every call-back is recorded there as "would have rung". Live sending needs an explicit setting that this plan does not provide; Plan 5 adds Twilio (texts), Resend (emails) and Vapi (outgoing calls) behind the same interfaces.

## 10. Approaches considered

The founder left the technical method to the designer.

1. **A message list and a sender that runs every minute. Chosen.** Bookings and calls already add to a queue. The sender turns each entry into messages, saves them, then sends whatever is due. Holding overnight, reminders, retries and call-backs are all just "due at this time", and nothing is lost if the server restarts. The trade-off is a delay of up to a minute.
2. **Send straight away while saving the booking.** Instant and simpler, but a slow text service would hold up a live phone call, a restart would lose messages, and reminders would still need a scheduler.
3. **An outside job service.** Handles retries and timing for us, but adds another company holding client data, another monthly cost, and more to set up before testing.

## 11. How it's built

- **Messages** are stored with: business, booking or call, who it's for, text or email, address, content, when it's due, status, attempts, error, and a unique key that stops duplicates.
- **One sender step** does the lot, in order: close stuck calls, retry job sheets and recordings, turn queue entries into messages, add due reminders and reports, send due messages, start due call-backs. Each part is separate, so one failing doesn't stop the rest.
- **How it's run:** `npm run notify` runs it once or keeps it running. A web address protected by a secret does the same, for whichever hosting is chosen in Plan 5.
- **Sending** goes through three small interfaces (text, email, dialler). This plan supplies the test versions.
- **Links** use `PUBLIC_BASE_URL`. The sender refuses to start without it, so nobody is sent a broken link.
- **Emails** are plain and readable on a phone, with a text version. Anything a caller said is escaped.
- **Text length** is capped at two standard text messages.
- **Business separation:** every message belongs to one business and is only read through that business.

## 12. Non-goals

- Real sending, provider accounts and costs (Plan 5).
- Reading replies to texts. Messages tell people to ring instead.
- Marketing messages of any kind.
- Letting owners write their own message wording.
- Reminders to staff, or a daily job list.
- How long messages and recordings are kept, and deleting them (Plan 4, with the other data protection work).
- Per-sector wording (later, with the sector tailoring).

## 13. Anti-goals

- An owner getting a burst of old or repeated messages.
- A client told something that's no longer true.
- Ringing back someone who was happy with their call.
- Health details in a text or an email from a business marked private.
- A staff member receiving another person's jobs.

## 14. How we'll know it works

- Every existing simulated call is played, and the test outbox holds exactly the expected messages.
- New simulated calls: a hang-up that is rung back, a happy hang-up that isn't, a caller who rings again first, and a call-back that ends in a booking.
- Tests with a set clock for overnight holding, reminders (including the clock changes), the weekly report and call-back timing.
- Two senders running together send each message once.
- A private business's messages contain no service, answers or job sheet.
- A browser test: play a call, run the sender, and read the owner's job sheet email in the test outbox.
