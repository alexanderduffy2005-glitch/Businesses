# Receptionist

The web app behind the AI receptionist: a booking engine, an admin area for setting up each business, and an owner dashboard built around a calendar.

On your own computer nothing is real unless you ask for it:
- calls are simulated (below), not on a real phone line;
- texts, emails and call-backs are written and kept under **Messages**, and nothing is sent;
- payments are pretend, and nobody is charged. This is so online too, for now.

**To put it online,** follow the guides in [`../docs/go-live/`](../docs/go-live/), in order.

## Run it on your computer

You need Node.js 22 or newer.

```bash
cd receptionist
npm install
cp .env.example .env.local
```

Edit `.env.local`:

- `DATABASE_URL`: use `pglite:.data/dev` to run with a built-in database stored in the `.data/dev` folder, with nothing else to install. For production, use a real Postgres URL (for example Supabase, UK or EU region).
- `AUTH_SECRET`: a long random string. You can make one with `openssl rand -base64 32`.
- `VAPI_WEBHOOK_SECRET`: any long random string. Simulated calls and, later, Vapi send it with every request.
- `PUBLIC_BASE_URL`: `http://localhost:3000` on your computer. Links in messages use it, so nothing is sent if it is missing.
- `ANTHROPIC_API_KEY` (optional): writes a full job sheet after each call. Without it, a plain job sheet is built from what was booked or noted.
- `NOTIFY_SECRET`: any long random string. Whatever runs `/api/notify` sends it with every request.
- `MESSAGING_MODE`: `test`, so nothing is sent. `live` sends real texts, emails and calls, and needs more settings: see `.env.example`.
- `PAYMENTS_MODE`: `test`. The only mode that exists so far, with pretend payments.
- `PAYMENTS_WEBHOOK_SECRET`: any long random string. News from the payments service is refused without it.
- `VAPI_MODEL`, `RECORDINGS_DIR` (optional): see `.env.example`.

Load the sample data, then start the app:

```bash
mkdir -p .data && DATABASE_URL=pglite:.data/dev npx tsx scripts/seed.ts
```

```bash
npm run dev
```

Open http://localhost:3000 and sign in:

| Who | Email | Password |
|---|---|---|
| You (founder) | founder@example.com | founder-pass |
| Salon owner | owner@example.com | owner-pass |
| Salon staff (no calls or settings) | staff@example.com | staff-pass |

The seed script only runs on the built-in database, because these passwords are public. The sample data is made up: a "Demo Salon" with three staff, a week of bookings and a couple of calls. The built-in database can only be open in one program at a time, so stop `npm run dev` before running the seed script again.

### Using a real Postgres database

```bash
npm run db:migrate
```

```bash
FOUNDER_PASSWORD="a-long-password" npx tsx scripts/create-founder.ts you@yourcompany.co.uk "Your Name"
```

Then sign in, create a business under **Businesses**, and add its opening hours, services, staff and an owner login.

## Tests

```bash
npm test
```

```bash
npm run test:e2e
```

- `npm test` runs the unit and component tests (Vitest). Each test gets its own throwaway in-memory database.
- `npm run test:e2e` starts the app with fresh sample data and runs the real browser tests (Playwright).

## Simulated calls

Scripted phone calls that go through exactly the same path as a real call from Vapi. Start the app, then play one in a second terminal:

```bash
npm run dev
```

```bash
VAPI_WEBHOOK_SECRET=<same as .env.local> npm run sim-call new-booking
```

It prints what each tool answered and a link to the Calls page; the new call is at the top, with its job sheet once it has been written. Run `npm run sim-call` with no name to list all seventeen (booking, reschedule, late cancel, questions, message, lead, callback, hang-ups, slot taken, system error, withheld number and more). They call the sample Demo Salon on `+441632960001`; use `--to`, `--slug` and `--url` for another business or server.

The same scenarios run in the tests: `src/voice/scenarios.test.ts` checks what each call does, and `src/voice/notify-scenarios.test.ts` checks exactly which messages it sends. Sector-specific caller lines will be added once a first business is chosen.

## Texts, emails and call-backs

One run, once a minute, finishes off calls and then sends whatever is due. To try it: start the app, play a call, run the sender, then sign in as the founder and open **Messages**.

```bash
VAPI_WEBHOOK_SECRET=<same as .env.local> npm run sim-call new-booking
```

```bash
NOTIFY_SECRET=<same as .env.local> npm run notify -- --url http://localhost:3000
```

Add `--watch` to keep it running once a minute. Without `--url`, the command opens the database itself, which works with a real Postgres database, or with the built-in one while the app is stopped. The run also writes job sheets and copies recordings that were missed, so `npm run summaries:retry` is only needed if you want just that.

| Who | What they get | When |
|---|---|---|
| Client | Text and email when a booking is made, moved or cancelled, by phone or by the owner | Straight away |
| Client | Text and email reminder | 10am the day before, if it was booked or moved before then. Never after 8pm |
| Owner | Text and email with the job sheet after every call | Email straight away. Texts wait from 9pm to 7am, unless it is urgent or the booking is within 12 hours |
| Chosen staff | Text and email about their own bookings only | Same as the owner |
| Owner | Weekly report by email | Monday 8am, for the week before |

- The owner's and staff members' contact details, and the switches, are in **Settings**. Texts only go to UK mobiles.
- **Keep details out of messages** (for clinics) leaves the service, answers, notes and job sheet out of every message. They stay in the dashboard.
- A message is written at the moment it is sent, and dropped if the booking has changed since.
- A failed message is tried again after 1, 5, 15 and 40 minutes. If a client can't be reached, the owner gets an inbox item. If it isn't known whether a message went, it is never sent twice.
- Each booking shows what was sent about it.

**Call-backs.** Someone who hangs up before getting help is rung back once: five minutes later if the business is open, otherwise when it next opens within two days. They aren't rung if they rang again and got help, if they have already been rung back in the last 24 hours, or if their number is withheld, foreign or costs extra to ring. If we can't ring them, the owner gets an inbox item.

## Plans and billing

Each business pays a monthly fee that includes some minutes, plus a price for each extra minute. You set all three on the business's page, under **Plan**, with an optional free trial.

1. Fill in the prices and press **Save plan**, then **Send payment link**. The owner gets an email that opens their **Billing** page.
2. The owner presses **Set up payment**. In test mode this opens a pretend payment page.
3. **Businesses** shows each plan, the minutes used, and who has paid. Failed payments come first.

To try a later bill, use **Pretend: the next bill is paid** or **fails** on the business's page.

- Minutes are calls that were answered, in or out. They are added up in seconds and rounded up once a month. They aren't carried over. Calls during a free trial are free.
- Extra minutes go on the next month's bill. A price change starts with the next billing month. A plan you end runs to the end of the month already paid for.
- The owner is emailed at 80% and 100% of their minutes, and when a payment fails (then again after 7 and 14 days).
- A failed payment never stops calls by itself. You can **Pause phone line** on the business's page.
- Put your company name in **Your company**, and tick the box there if you are VAT registered.

## Looking after people's data

- **Download or delete one client:** on the client's page (owners and you). A client with a booking still to come has to have it cancelled first, and the app waits until the messages about that have gone. Past bookings stay in the diary as "Deleted client". Callers who aren't clients are deleted from the call's page.
- **Close a business:** at the bottom of its page. The line and all messages stop and the plan ends. Its data can be downloaded for 30 days and is then deleted, except invoices.
- **Who has opened call details:** in Settings. It lists who opened calls and clients, played recordings, and downloaded or deleted data. Your own visits are listed too.
- **Privacy page:** every business has a public one at `/privacy/<business>`, built from its settings, to link to from its website.
- **Ready to go live:** a list at the top of each business's page of what is left to do. It reminds you; it doesn't stop you.

The clean-up is part of the once-a-minute run. It works once a day, on the first run after 3am:

| What | Deleted after |
|---|---|
| Recordings | 90 days, or what the business chose (30 to 365) |
| Calls and details of people who never booked | 12 months |
| Wording of texts and emails | 90 days |
| The record of who opened what | 12 months |
| Everything for a closed business, except invoices | 30 days |

Drafts of the paperwork are in `../docs/legal/`: an agreement for each business, a risk assessment for clinics, and a checklist for you. **Have a solicitor check them before you use them.**

## Practice and live

- A new business starts in **Practice**. Only people on the **Approved list** can ring it, and only they get its messages. Anyone else hears a short message, and the app keeps nothing about their call.
- **Go live**, on the business's page, shows what is still to do, then lets anyone ring. You can go **Back to practice** at any time.
- A live business never rings back people who hung up until you put a date under **Your company** for when a solicitor agreed to it. Until then the owner is asked to ring them.
- **System** shows whether the every-minute job is running, what is failing, and which parts are real. You are emailed about problems.

## Online

- `vercel.json` runs `/api/notify` every minute, with `Authorization: Bearer <CRON_SECRET>`. It answers 500 if any part failed.
- A release runs `scripts/release.ts`: it checks the settings, updates the database, then builds. If any of that fails, the old version stays up.
- `/api/health` says only whether all is well, for an uptime checker.
- Vapi calls `/api/voice/vapi` with the header `x-vapi-secret`, set to `VAPI_WEBHOOK_SECRET`. Requests without it are refused.
- Recordings are in private storage. The app checks who is asking, then gives a link that works for 60 seconds.
- To restore a backup, first set `MESSAGING_MODE` to `test`, or yesterday's reminders and job sheets could go out again. Then restore, and run `npm run after-restore`: it deletes again whoever was deleted since, and stops messages that have probably gone already.
- Still to come: deleting the copies held by the phone, text and email companies; news of whether a message arrived; correcting a client's details; and real payments.

## Where things are

| Folder | What's there |
|---|---|
| `src/core/` | Business logic with no web code: availability (`availability.ts`), bookings, clients, settings, calls, inbox. `src/core/voice/` holds the phone agent: its prompt and tools, call start and end, job sheets and recordings. `src/core/notify/` decides who is told what, when, and sends it. `src/core/billing/` holds plans, minutes and payments. `src/core/privacy/` holds downloads, deletion, the clean-up and the privacy page. |
| `src/voice/` | The Vapi webhook, simulated calls and their scenarios. |
| `src/db/` | Database schema (`schema.ts`) and connection. Migrations are in `drizzle/`. |
| `src/app/admin/` | Founder area: list of businesses, the setup page for each, Messages, the approved list, System, and your company details. |
| `src/app/b/[businessSlug]/` | Owner dashboard: Calendar, Calls, Inbox, Clients, Billing, Settings. |
| `src/app/privacy/` | The public privacy pages. |
| `src/components/` | Calendar views, booking panel, booking forms, settings forms, job sheet. |
| `e2e/` | Browser tests. |

## Rules worth knowing

- All times are UK time (Europe/London) and handle the clocks changing. The database stores UTC.
- Bookings start on a 15-minute grid. A service's "gap after" must also fit before closing time.
- The AI follows minimum notice, cancellation notice and how far ahead people can book. Owners can override notice rules, but can't double-book or book outside a staff member's hours.
- Every query is limited to one business. Opening another business's page gives "not found".
- Staff logins see the calendar, inbox and clients, but not calls, transcripts, billing or settings, because calls can include health details.
- Sign-in locks for 15 minutes after 5 wrong passwords for an email, or 30 from one network address. The count is kept in the database, without the email or address itself.
- A login can turn on two-step sign-in under **Security**; the founder must, except on the built-in database. **Forgotten your password?** emails a link that works once, for an hour.
- Removing a login, or changing its role or password, signs that person out at once.
