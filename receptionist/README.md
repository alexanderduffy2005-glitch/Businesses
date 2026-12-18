# Receptionist

The web app behind the AI receptionist: a booking engine, an admin area for setting up each business, and an owner dashboard built around a calendar.

This is **plan 1 of 4** (see `../docs/superpowers/`). The phone agent, texts and emails, and billing come in later plans. Until then:
- the Calls page and call summaries show data written straight into the database (the sample data has some);
- changes to bookings are queued in the `outbox` table, ready for plan 3 to send texts and emails.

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

## Where things are

| Folder | What's there |
|---|---|
| `src/core/` | Business logic with no web code: availability (`availability.ts`), bookings, clients, settings, calls, inbox. The phone agent (plan 2) will call these same functions. |
| `src/db/` | Database schema (`schema.ts`) and connection. Migrations are in `drizzle/`. |
| `src/app/admin/` | Founder area: list of businesses and the setup page for each. |
| `src/app/b/[businessSlug]/` | Owner dashboard: Calendar, Calls, Inbox, Clients, Settings. |
| `src/components/` | Calendar views, booking panel, booking forms, settings forms. |
| `e2e/` | Browser tests. |

## Rules worth knowing

- All times are UK time (Europe/London) and handle the clocks changing. The database stores UTC.
- Bookings start on a 15-minute grid. A service's "gap after" must also fit before closing time.
- The AI follows minimum notice, cancellation notice and how far ahead people can book. Owners can override notice rules, but can't double-book or book outside a staff member's hours.
- Every query is limited to one business. Opening another business's page gives "not found".
- Staff logins see the calendar, inbox and clients, but not calls, transcripts or settings, because calls can include health details.
- Sign-in locks for 15 minutes after 5 wrong passwords for an email, or 30 from one network address. The count is kept in the server's memory.
