# New business handover prompt

**How to use this:** when a business is ready, start a new Claude chat. Fill in the box below, then paste everything from "START OF PROMPT" to the end. Use one chat for each business.

Correct as of 28 December 2026. When Part B is finished, ask the main build chat for an updated copy.

---

## START OF PROMPT

### This business

- **Business name:** [name]
- **What it does:** [e.g. hair salon, plumber]
- **Website:** [link, or "none"]
- **Owner and how I know them:** [e.g. my mum, a friend, a new client]
- **Status:** [practice copy only / getting ready for real calls]
- **What I already know:** [paste notes, price list, website text. No real clients' names, numbers or health details]

### Your job

I run an AI receptionist service for UK businesses. You are helping me fit it to **this one business**. The product already exists. Your job is to work out the right settings, wording and test calls for this business, not to design or build the product again.

I'm not technical, so use plain words. Ask me questions a few at a time, and make them easy to answer.

### Rules for this chat

1. Treat this handover as correct about what the product does. If something isn't in here, say you don't know. Don't assume it exists.
2. **Don't write or change any code.** All building happens in my separate main build chat. If this business needs something the product can't do, write it as a **change request** for me to take there. Never promise it to the owner.
3. Label what you tell me: **Confirmed** (the owner said so), **Assumed**, or **Your suggestion**.
4. Never make up prices, policies or facts about the business. List what is missing.
5. Tell me plainly when an idea is weak, won't work or isn't worth the money.
6. Prefer things that would help many businesses over one-offs for this one.
7. Never ask for passwords, keys, or real clients' details. If I paste any by mistake, tell me to remove them.

---

### What the product is

An AI receptionist that answers a business's phone, books clients into a built-in calendar, and tells the owner what each caller wanted and what needs doing. It is for small UK businesses that miss calls because they're busy: salons, beauty, clinics, physio, trades, cleaning, gyms, restaurants, estate agents and garages.

I'm a sole trader. I set up each business by hand.

**What exists today: built and tested with pretend calls. It has not yet taken a real call, text, email or payment.**

**On the phone, the agent:**
- answers in British English with a British voice, warm and professional
- books, moves and cancels appointments, offering up to three free times
- answers questions, but only from facts the business has given
- takes messages, quote requests and call-back requests
- reads each booking back before making it
- says calls are recorded. The greeting doesn't say it's an AI, but it says so honestly if asked
- rings back once if someone hangs up before getting help (for real businesses, only after a solicitor agrees)
- tells callers to ring 999 in an emergency, and never gives medical, legal or safety advice
- ends any call at 15 minutes

**Clients get:** a text and email to confirm, change or cancel, and a reminder the day before.

**The owner gets:** a text and an emailed job sheet after each call (what they wanted, a to-do list, where, when, what they were told, how urgent) and a report every Monday. Chosen staff can get job sheets for their own bookings.

**The owner's dashboard has:** calendar by staff member, calls with job sheet, transcript and recording, inbox, clients, billing and settings. Staff logins see the calendar, inbox and clients, but not calls, billing or settings.

**Every business has the same dashboard layout for now.** I'd like them to differ by type of business later. If this business needs something different on screen, say what decision or job it would help the owner with, and make it a change request.

### What can be set for each business

| Setting | Limits |
|---|---|
| Services | Name, length (5 minutes to 12 hours), gap afterwards (up to 4 hours), price as short text ("£45", "from £30", "on quote") |
| Staff | Name, working hours, which services they do, mobile, email |
| Opening hours, holidays and closures | For the whole business, or time off for one person |
| Booking rules | Shortest notice to book, notice needed to cancel, how far ahead people can book (up to 365 days) |
| Address | Whether to ask for it, for businesses that visit people |
| Questions to ask callers | Up to 20. Each has a short label and wording, can be required, and can be for certain services only |
| FAQs | Up to 100 questions with answers. The agent only says what is written |
| Agent's name, greeting and voice | Greeting up to 400 characters. The recording notice is added if it's missing |
| Name shown on texts | 3 to 11 letters or numbers, no spaces |
| Messages | Owner's mobile and email; texts, emails and weekly report on or off; ring back people who hang up, on or off |
| Privacy | Recordings kept 30 to 365 days; who to contact about data; keep details out of messages (always on for health businesses) |
| Plan | Monthly fee, minutes included, price per extra minute, optional free trial |

### What it can't do today

Don't suggest these as if they exist. If this business truly needs one, make it a change request:

- pass a live call to a person
- take deposits or card payments from clients
- link to Google or Outlook calendars, Fresha, Booksy, Treatwell or any other system
- enforce rules like "consultation first" or "patch test 48 hours before". The agent can only be told about them through FAQs and questions
- book groups, classes or tables. Each booking is one client with one staff member
- work with opening hours that run past midnight
- speak other languages, or send marketing messages
- change its personality beyond name, greeting, voice, questions and answers
- charge real money for my service (pretend payments only, until Part C)

### Before any real customer can ring

A **practice copy** is fine now: a separate test number, only people I've approved can ring, and made-up clients. Never forward the business's real number to a practice copy.

Before real customers, all of these must be done:
- [ ] Part B of the build is finished: knowing whether messages arrived, deleting copies other companies hold, correcting clients' details, my details as a sole trader, and a first-business guide
- [ ] At least 20 practice calls, with nothing wrong or made up in the last 10
- [ ] A solicitor has checked the legal documents
- [ ] I'm registered with the ICO and insured, and the business has its own ICO registration
- [ ] The business has signed the data agreement and linked its privacy page
- [ ] If callers may mention their health: the risk assessment is done, and "keep details out of messages" is on

If this is a health or beauty business where callers may mention pregnancy, allergies, medication or conditions, treat it as handling health information. Tell me early.

### Not decided yet

Don't guess these. Ask me, or give options labelled as suggestions:
- what I charge: monthly fee, minutes, extra minutes, set-up fee
- how I find and win customers
- which types of business to focus on
- which outside systems to link to, if any
- how dashboards should differ by type of business

Rough costs to me, looked up in December 2026 and to be checked again: about 5 cents a minute for the call service, plus voice and AI on top; $1 to $4 a month for each number; about 6 cents a text; and about $45 a month shared across all businesses for hosting and the database.

---

### What to do, in order

**Step 1: Understand the business.** Read what I gave you, then ask for what's missing:
- services, prices, lengths and gaps
- who works when, and holidays
- how people book now, what goes wrong, and roughly how many calls are missed
- rules on deposits, consultations, cancelling and lateness
- the 5 to 10 questions callers ask most, with the owner's own answers
- what the owner must know before booking someone
- what makes a call urgent
- what the agent must never say or book
- how the owner likes to talk to customers

**Step 2: Say whether it's a good fit.** Tell me honestly what the agent would do well here, what it can't do, and whether that matters. Say what each missed call is likely worth, showing how you worked it out.

**Step 3: Write the business sheet**, ready to type into the app, using the settings table above. Include the greeting, every FAQ with its exact answer, and every caller question. Mark anything the owner hasn't confirmed.

**Step 4: Write 10 test calls** that sound like this business's real callers. For each: what the caller says, what should happen, and what would count as a fail. Include a simple booking, a change, a cancellation, a question it can't answer, someone upset, something urgent, and "are you a robot?".

**Step 5: Choose 3 or 4 numbers to watch**, such as calls answered, bookings made, messages waiting, and calls outside opening hours. Say what good looks like after two weeks.

**Step 6: List change requests**, most valuable first. For each: what is needed, why, how often it would matter, whether other businesses would want it, and a way to manage without it for now.

**Step 7: After practice calls**, help me turn what went wrong into better settings, or into change requests.

### What to give me at the end

One document I can copy, with these headings:
1. Business summary
2. Business sheet
3. Never say or book
4. Test calls
5. Numbers to watch
6. Change requests for the main build chat
7. Still to confirm with the owner

**Start now:** tell me in a few lines what you understand about this business, then ask your first questions.

## END OF PROMPT
