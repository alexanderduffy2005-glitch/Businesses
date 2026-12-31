# Plan 2: Voice Agent (simulated calls first): Design

Status: draft for approval · 2026-12-20 · builds on `2026-12-18-ai-receptionist-design.md` (the "main design") and the merged Plan 1 code in `receptionist/`.

## 1. Intent

Give each business an AI receptionist that can answer its phone, using the calendar, rules and dashboard Plan 1 built. This plan builds and proves everything **our server** does during and after a call, tested with simulated calls. Real phone calls come later, once the founder is happy with it.

The founder's emphasis: an owner needs more than "you've got a booking". After every call they need a clear **job sheet**: what the customer wanted, what needs doing, where they need to go, when, and anything the agent promised. That is the centrepiece of this plan.

## 2. Goals

1. **Per-business agent setup.** The phone side of each business is built from that business's own settings: name, agent name, greeting, voice, services and prices, staff, hours, rules, FAQs and the questions it asks callers.
2. **Live call actions** the agent can ask our server to do mid-call, always for the business whose number was called:
   - check services and prices
   - find up to three free times
   - book an appointment
   - find the caller's upcoming bookings by caller ID (or name plus date)
   - move or cancel a booking
   - take a message
   - request a callback
   - record a lead or quote request
3. **A call record for every call**: start time, caller number, linked client, duration, outcome, transcript, recording and job sheet. It appears in the existing Calls page, the client's history and the booking's "From call" section.
4. **Job sheet after every call** (see §6), shown in the dashboard wherever the call appears. It is queued, ready for Plan 3 to email it.
5. **Questions to ask callers**, set per business (and optionally per service). Examples: postcode, job type, urgency, car registration, buying or renting position. The answers are saved with the booking or lead and shown on the job sheet.
6. **Safe failure.** If our server can't answer mid-call, the agent apologises, takes a message, and the call still ends up in the inbox.
7. **Simulated calls.** Recorded sample calls, in the same format the phone service will send, run through the real server code in automated tests. A command plays one against a local copy so the founder can see the result in the dashboard.

## 3. Non-goals (this plan)

- Real phone calls, buying numbers, hosting the app online, and Vapi or Twilio accounts. These come in a later "go live" step.
- Sending texts or emails to callers or owners, including emailing the job sheet. That is Plan 3; this plan queues them.
- Calling back callers who hung up. That is Plan 3, because it needs the same scheduler.
- Sector-specific sample calls and tailored layouts per sector. The founder will supply details once a real test business is chosen.
- A practice page for typing to the agent (approach A, not chosen for now).

## 4. Anti-goals (carried from the main design, plus)

- The agent decides availability or prices itself. **The server is the only source of truth**: every time, price and booking comes from a server action.
- A call that can reach another business's data. The business is resolved from the **number dialled**, never from anything the AI says.
- A call whose details are lost because something failed. Every call that reaches us leaves a call record, even if the job sheet can't be written.
- A vague job sheet ("Caller booked an appointment."). The owner must be able to act on it without listening to the recording.

## 5. Approaches (how the calls are simulated)

| Approach | Trade-offs |
|---|---|
| A. Practice page in admin (type as a caller, agent replies) plus automated tests | Founder can try and tune the agent before going live. Needs a Claude API key and costs a little per practice call. Doesn't test the voice. |
| **B. Automated simulated calls only** *(chosen by the founder)* | Cheaper, no key needed. Proves our server handles each kind of call. How the agent actually phrases things is judged at go-live. |

Under both, the phone service (Vapi, as chosen in the main design) runs the same instructions and calls the same server actions on real calls, so nothing is rebuilt for go-live. Option A can be added later on top.

## 6. The job sheet

Written after each call by a Claude model from the transcript **plus the facts of what our server actually did** (the booking made, the lead saved, and so on), so it can't contradict the calendar. Stored on the call as structured data. Fields:

- **Headline**: one line, e.g. "New boiler leak, Mrs Patel, quote visit Tue 10:00, SW4 7QR".
- **What the customer wants**: in their terms, a short paragraph.
- **What needs doing**: a checklist for the owner. Examples: "Bring 15mm compression fittings"; "Call back with a price for a weekly clean"; "Confirm parking on Elm Road".
- **Where**: address or postcode when the job is at the customer's place, or "At the salon".
- **When**: the booked time, or the time the customer wants, or "No time agreed".
- **Key details**: the answers to the business's questions (registration number, party size, urgency and so on), plus the reason for visit for clinics. These stay factual, with no medical interpretation.
- **Agent promised**: anything the agent told the caller would happen, e.g. "Owner will call back today".
- **Urgency**: normal, soon or urgent, from what the caller said.
- **Outcome**: one of the existing outcomes (booked, rescheduled, cancelled, message, lead, callback, FAQ answered, hung up, no action).

Where it shows: the Calls page and call detail, the booking panel's "From call" section, the client's history, and as the body of the related inbox item. When a call is summarised the server writes a `call.summarised` outbox event; Plan 3 turns that into the owner's email and text.

If the summary can't be written (model unavailable, or a transcript too short), the call record still shows the outcome, transcript and actions taken, with "Summary not available", and the server retries later.

## 7. What gets built

- **Phone settings per business** (founder admin): phone number (UK, stored in +44 format, unique across businesses), voice id, agent name and greeting (these already exist), and **questions to ask callers**. Each question has wording, a short label for the job sheet, whether it's required, and optionally which services it applies to.
- **Agent instructions builder**: turns a business's settings into the instructions and action list the phone service needs. It includes the fixed safety rules from the main design: never claim to be human and answer honestly if asked; no medical, legal or safety advice; 999 or 111 for emergencies; never quote a price or fact not in the settings; take a message when unsure. Tests check these rules are always present.
- **Webhook endpoint for the phone service**, behind one internal "voice provider" interface so Vapi could be swapped later. It handles:
  - *call starting*: works out the business from the number dialled, creates the call record, and returns that business's agent setup
  - *action requests mid-call*: runs the action and returns a short answer the agent can say
  - *call ended*: stores the transcript, duration and recording, sets the outcome, and queues the job sheet
  Every request is checked against a shared secret, and unsigned requests are refused.
- **Call actions** reuse Plan 1's booking code with the stricter AI rules (notice periods apply). New bookings, leads, messages and callbacks are linked to the call. A client is found or created from caller ID.
- **Booking answers**: bookings get a field for the answers to the caller questions, shown in the booking panel.
- **Recording copy**: after a call, the recording is copied from the phone service into our own storage. This plan uses a local-folder store for development and tests, and the cloud store is set up at go-live. The existing recordings link serves it, to owners and the founder only.
- **Job sheet writer**: one structured request to Claude (`claude-opus-5-5`) per call, run as a background job after the call ends. Tests use a fake writer, so no API key is needed to build or test.
- **Simulated calls**: a folder of recorded sample calls in the phone service's message format, covering:
  - a new booking
  - a booking with caller questions
  - a reschedule
  - a cancellation within the notice period (refused)
  - an FAQ answer
  - a message
  - a lead
  - a callback request
  - an unknown caller
  - a caller who hangs up mid-booking
  - a slot taken by someone else mid-call
  - our server failing mid-call
  - a call to a number no business uses
  - a forged request without the secret

  Each test checks the calendar, inbox, call record and job sheet. A command (`npm run sim-call <name>`) plays one against a local copy and prints a link to see it in the dashboard.

## 8. Constraints

- Builds on Plan 1's stack: Next.js 16, Drizzle, Postgres (PGlite locally), Auth.js, Vitest and Playwright. Strict tenant isolation, and every core function takes the business id.
- The phone service and Claude can't be reached from the build workspace. All tests run offline against recorded messages and the fake writer.
- UK GDPR from the main design: recordings and transcripts stay with that business. Health details (clinics) stay short and factual. Only owners and the founder see calls, as Plan 1 already enforces for staff.
- Mid-call answers must be fast (the main design targets under about 1 second), so call actions do only database work. Slow work (job sheet, recording copy) happens after the call.

## 9. Decided by the founder

- Approach B: simulated calls only for now, real calls once it's better.
- Same dashboard layout for every business for now. Tailoring by sector is later work, added to the roadmap.
- Sector-specific caller lines will come from the founder once a test business is chosen.
- The owner must get a full job sheet for each call, kept in the dashboard and (Plan 3) emailed.

## 10. Builder's calls (stated, can be changed)

- Vapi's message format is the one simulated against, as chosen in the main design.
- The job sheet is written by `claude-opus-5-5` using structured output, with the server's own facts given to it.
- Calling back callers who hung up moves to Plan 3.
- The recording store is local for now.
- Caller questions are per business with an optional service filter, rather than per sector.
- Updated roadmap:
  - Plan 3: notifications, including the job sheet email and text, caller confirmations and reminders, and calling back callers who hung up.
  - Plan 4: billing and compliance.
  - Plan 5: go live, covering hosting, accounts, numbers and real test calls.
  - Later: per-sector tailoring.

## 11. Left to the builder

- Exact wording of the agent instructions and action descriptions, within the anti-goals.
- The shape of action answers.
- How the job sheet retry is scheduled.
- Screen styling of the job sheet.
- Which recorded fixtures cover which edge cases beyond the list above.
