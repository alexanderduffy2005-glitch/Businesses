# Receptionist

The web app behind the AI receptionist: a booking engine, an admin area for setting up each business, and an owner dashboard built around a calendar.

This includes **plan 2**, the phone agent (see `../docs/superpowers/`). Texts and emails, billing and going live come in later plans. Until then:
- calls are tested with simulated calls (below), not a real phone line;
- changes to bookings and finished job sheets are queued in the `outbox` table, ready for plan 3 to send texts and emails.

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
- `PUBLIC_BASE_URL`: `http://localhost:3000` on your computer.
- `ANTHROPIC_API_KEY` (optional): writes a full job sheet after each call. Without it, a plain job sheet is built from what was booked or noted.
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
npx tsx scripts/create-founder.ts you@yourcompany.co.uk "a-long-password" "Your Name"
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

It prints what each tool answered and a link to the Calls page; the new call is at the top, with its job sheet once it has been written. Run `npm run sim-call` with no name to list all fifteen (booking, reschedule, late cancel, questions, message, lead, callback, hang-up, slot taken, system error, withheld number and more). They call the sample Demo Salon on `+441632960001`; use `--to`, `--slug` and `--url` for another business or server.

The same scenarios run in the tests (`src/voice/scenarios.test.ts`). Sector-specific caller lines will be added once a first business is chosen.

## Going live (later plan)

- Vapi must be able to reach `PUBLIC_BASE_URL` from the internet, at `/api/voice/vapi`.
- On the phone number in Vapi, set the server URL to that address and add the header `x-vapi-secret` with the value of `VAPI_WEBHOOK_SECRET`. Requests without it are refused.
- Set each business's phone number on its setup page (Phone card). Calls to a number no business uses are not answered.

## Where things are

| Folder | What's there |
|---|---|
| `src/core/` | Business logic with no web code: availability (`availability.ts`), bookings, clients, settings, calls, inbox. `src/core/voice/` holds the phone agent: its prompt and tools, call start and end, job sheets and recordings. |
| `src/voice/` | The Vapi webhook, simulated calls and their scenarios. |
| `src/db/` | Database schema (`schema.ts`) and connection. Migrations are in `drizzle/`. |
| `src/app/admin/` | Founder area: list of businesses and the setup page for each. |
| `src/app/b/[businessSlug]/` | Owner dashboard: Calendar, Calls, Inbox, Clients, Settings. |
| `src/components/` | Calendar views, booking panel, booking forms, settings forms, job sheet. |
| `e2e/` | Browser tests. |

## Rules worth knowing

- All times are UK time (Europe/London) and handle the clocks changing. The database stores UTC.
- Bookings start on a 15-minute grid. A service's "gap after" must also fit before closing time.
- The AI follows minimum notice, cancellation notice and how far ahead people can book. Owners can override notice rules, but can't double-book or book outside a staff member's hours.
- Every query is limited to one business. Opening another business's page gives "not found".
- Staff logins see the calendar, inbox and clients, but not calls, transcripts or settings, because calls can include health details.
- Sign-in locks for 15 minutes after 5 wrong passwords for an email, or 30 from one network address. The count is kept in the server's memory.
