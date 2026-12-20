# AI Receptionist for UK Service Businesses: Design

Status: draft for approval · 2026-12-18

## 1. Intent

A product the founder sells to UK service businesses (salons, barbers, beauty, clinics, physio, trades, cleaning, gyms, restaurants, estate agents, garages). An AI voice agent answers **every** call to the business, books clients into a calendar, handles reschedules and cancellations, answers FAQs, takes messages and qualifies leads. Owners see everything in a personal dashboard built around a calendar. The founder sets each business up by hand and charges a monthly subscription.

Why: small businesses lose bookings to missed and after-hours calls, and can't afford a full-time receptionist. The founder wants a sellable, recurring-revenue product.

Success looks like: a first test business (a friend's/client's) running on it with real callers, bookings landing correctly in the calendar, and the owner trusting it enough to pay.

## 2. Goals (v1)

1. **Answers every call** on a dedicated UK number, in a warm, professional British voice, in English.
2. **Books, reschedules and cancels** appointments in the built-in calendar, following each business's rules.
3. **Answers FAQs** (prices, hours, location, services) only from facts the business has provided.
4. **Takes messages** and **qualifies leads / collects quote details** (mainly trades/cleaning/estate agents).
5. **Callback requests**: when it can't help, it takes a request; the owner sees it in the dashboard and is notified.
6. **Calls back abandoned calls**: if a caller hangs up before the call completes (or before the agent answers), the agent calls them back once.
7. **Collects** name, phone, email, service, address (when the business needs it), notes / reason for visit.
8. **Confirms to caller** by SMS and email, plus a reminder the day before.
9. **Owner dashboard** with a built-in calendar (see §5), call log, per-call summary, transcript and recording.
10. **Owner notifications**: SMS and email summary after each call, weekly report email.
11. **Admin panel** for the founder to create and configure businesses.
12. **Subscription billing** per business from day one.

## 3. Non-goals (v1)

- Live call transfer to a human (callback requests instead; transfer can come later).
- Taking payments or deposits.
- Syncing with or booking into external systems (Google/Outlook, Fresha, Booksy, etc.). Google/Outlook two-way sync is the likely first addition after v1.
- CRM integrations (founder will decide later).
- Languages other than English.
- Self-serve signup and onboarding for businesses.
- Native mobile apps (the dashboard is responsive web).

## 4. Anti-goals (would make it a failure even if it "works")

- **Double bookings** or booking outside opening hours/staff availability.
- **Making things up**: quoting prices, policies or availability not in the business's config. If it doesn't know, it says so and takes a message.
- **Giving medical, legal or safety advice.** For clinics it books and takes messages only. If a caller describes an emergency, it tells them to call 999 (or 111 for urgent medical help) and ends the booking flow.
- **One business's data visible to another** (strict tenant isolation).
- **Sounding robotic or pushy**, or long silences (target under ~1 second to respond).
- **Mishandling health data** (see §8).

## 5. What the owner sees

### Calendar (home screen)

Day view by default, with one column per staff member; week view to switch to. Each booking is a block showing **client name + service**, sized by service length.

```
 Tue 19 Dec            [Day] [Week]   < Today >        + New booking
 ─────────────────────────────────────────────────────────────
         Sarah               James               Priya
 09:00  ┌───────────────┐
        │ Emma Clarke   │   ┌───────────────┐
 09:30  │ Cut & colour  │   │ Tom Hughes    │
        │               │   │ Beard trim    │
 10:00  │               │   └───────────────┘   ┌──────────────┐
        └───────────────┘                       │ Aisha Khan   │
 10:30                                          │ Gel nails    │
                                                └──────────────┘
```

**Clicking a booking** opens a side panel:

```
 Emma Clarke                                   [Reschedule] [Cancel]
 Cut & colour · Tue 19 Dec 09:00–10:15 · with Sarah
 07700 900123 · emma@example.com
 ─────────────────────────────────────────────
 Call summary (booked by AI, Mon 18 Dec 14:02)
 Returning client. Wants to go a shade lighter than last time;
 mentioned a sensitive scalp. Prefers Sarah.
 ▸ Transcript   ▸ Play recording (3:12)
 ─────────────────────────────────────────────
 History: 4 previous visits · last: 21 Nov (Cut & colour)
 Notes (owner): …
```

Owners can also create, move (drag or edit), and cancel bookings by hand. Changes they make send the same SMS/email updates to the client.

### Other dashboard pages

- **Calls**: list of every call (time, caller, outcome tag: booked / rescheduled / cancelled / FAQ / message / lead / callback requested / abandoned). Each opens the summary, transcript and recording.
- **Inbox**: messages, leads and callback requests that need action, with a "done" tick.
- **Clients**: everyone who has called or booked, with contact details, history and all their call summaries.
- **Settings** (owner-editable): opening hours, staff and their working hours, holidays/closures, notification preferences. Services, prices and FAQs are editable too, with the founder able to lock them.

### Notifications

- After each call: SMS (one-line outcome) and email (summary + link) to the owner. Owners can turn either off.
- Weekly report email: calls answered, bookings made, cancellations, leads, busiest times, calls outside hours.

## 6. What the caller experiences

1. Answered within one ring: *"Hi, thanks for calling [Business], this is [agent name]. Just so you know, calls are recorded. How can I help?"* The greeting does not mention AI (founder's decision).
2. Natural conversation. To book, the agent works out the service, any staff preference and preferred time. It offers up to three real free slots, then collects name, phone (pre-filled from caller ID, confirmed), email, address (if required for that business) and notes.
3. Reads the booking back, confirms, then sends the SMS and email confirmation.
4. Reschedule/cancel: identifies the booking by caller ID or name + date, applies the business's cancellation notice rules.
5. Anything it can't do → takes a message or callback request, tells the caller when to expect contact.

## 7. Business rules engine

Per business, configured by the founder:

- **Services**: name, duration, price (or "from" price / "on quote"), which staff can do it, buffer after (minutes), whether address is needed (e.g. trades/cleaning come to the client).
- **Staff**: name, working hours per day, days off, services offered. A business with no staff split uses one "Any" column, which covers "any free slot".
- **Opening hours**, closures and bank holidays.
- **Minimum notice** for bookings and for cancellations.
- **How far ahead** clients can book.
- **FAQs**: free-text facts plus structured ones (address, parking, payment methods).
- **Lead questions** for quote-based businesses (e.g. trades: job type, postcode, urgency, photos-by-text later).
- **Persona**: agent name (e.g. "Sophie"), greeting, any words to always/never say.

Availability is computed server-side from these rules. The voice agent never decides availability itself; it asks the server.

## 8. Data, privacy and compliance (UK)

- **Recording notice** is in every greeting. Calls are recorded and transcribed.
- **AI disclosure**: the greeting does not say it's an AI (founder's decision). If a caller asks whether they're talking to a person or a machine, the agent answers honestly that it's the business's AI assistant and carries on helping. It never claims to be human. The greeting is a per-business setting, so disclosure can be switched on if a business wants it or the law changes.
- **UK GDPR**: the founder's company is the data *processor* and each business is the *controller*. Needs: a data processing agreement with each business, a privacy notice the business can link to, retention settings (default: recordings 90 days, transcripts and summaries kept with the client record until deleted), and the ability to export or delete a client's data.
- **Health data** (clinics/physio) is special category data. v1 keeps it to what's needed to book ("reason for visit" as short notes), stores everything encrypted in a UK/EU region, restricts access to that business's users, and logs access. A DPIA (data protection impact assessment) template should be prepared before onboarding the first clinic.
- **Voice provider data**: configure the voice platform not to retain recordings or transcripts longer than needed. Copy them into our own UK/EU storage after each call.
- **Marketing**: confirmations and reminders are service messages. No marketing messages in v1.
- **PECR** for the missed-call callback: calling someone back who just called the business is a service call, not marketing. One attempt only, within business hours.

## 9. Approaches considered (how the calls are handled)

| Approach | Trade-offs |
|---|---|
| **A. Voice AI platform (Vapi or Retell) + our own web app** *(chosen)* | Live in weeks. The platform handles phone audio, speech recognition, voice and turn-taking. Our server handles availability, bookings, clients and summaries through tool calls. Costs roughly £0.08–£0.20 per minute all-in. Some dependence on the platform. |
| B. Fully custom voice pipeline (Twilio + speech-to-text + LLM + text-to-speech) | Cheapest per minute at scale and full control, but months of work on latency, interruptions and reliability before the first sale. |
| C. Resell a white-label agency platform (e.g. GoHighLevel + a voice add-on) | Fastest to start, but you don't own the product, the calendar/dashboard UX is theirs, and margins are thin. It conflicts with building a sellable product of your own. |

The founder asked for a recommendation; **A** was picked because it reaches a paying test client fastest while keeping the product (dashboard, calendar, data, billing) fully owned. The voice layer sits behind one internal interface, so moving to B later is possible if volume justifies it.

## 10. Calendar approach

The founder chose a **built-in calendar** inside the owner dashboard (over Google/Outlook-only or per-industry integrations). It works for every business type regardless of what they use today. Trade-off: businesses already on Fresha/Booksy would have to switch or keep two diaries in step. Google/Outlook sync is the planned follow-up.

## 11. Technical decisions (builder's calls, stated)

- **Web app**: Next.js + TypeScript, hosted on Vercel (London region for functions).
- **Database/auth/storage**: Postgres via Supabase in a UK/EU region; row-level security for tenant isolation; recordings in Supabase Storage (encrypted).
- **Voice**: Vapi, with UK numbers bought through Twilio and imported; one assistant config per business, generated from that business's settings. A British voice from the platform's voice library.
- **AI model**: a fast Claude model for live calls (latency matters most). A stronger Claude model writes the post-call summary and tags the outcome.
- **Messaging**: Twilio SMS (UK sender), transactional email via Resend or Postmark.
- **Billing**: Stripe Billing, a monthly subscription per business, with a minutes allowance tracked for future overage pricing. The founder sets prices.
- **Jobs**: scheduled jobs for day-before reminders, weekly reports, abandoned-call callbacks and retention clean-up.

## 12. Roles

- **Founder (super-admin)**: creates businesses, configures everything, sees all businesses, manages billing.
- **Business owner**: full access to their business.
- **Staff user (optional)**: sees the calendar and inbox, no billing or settings.

## 13. Left to the builder

Exact screen styling, component library, schema details, voice choice from the British voices, and prompt wording (within the anti-goals). Also the exact retry and failure handling (e.g. if the server is down mid-call, the agent apologises and takes a message).

## 14. Open items for the founder (not blocking v1 build)

- Subscription pricing and minutes allowance.
- CRM integration choice (later).
- Product name and branding.
