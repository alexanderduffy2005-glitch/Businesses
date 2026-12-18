# AI Receptionist, Plan 1: Core, Booking Engine and Calendar Dashboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A multi-business web app where the founder sets up businesses (services, staff, hours, rules) and owners manage bookings in a built-in calendar with a booking detail panel. It also provides the availability and booking engine that the phone agent will call in Plan 2.

**Architecture:** Next.js (App Router, TypeScript) app in `receptionist/`. Postgres through Drizzle ORM; tests run against in-process PGlite, so no Docker is needed. All business logic (availability, bookings, clients) lives in `src/core/` as plain functions taking a `Db` handle and a `businessId`, so the same code serves the dashboard now and the voice agent's tool endpoints later. Side effects for later plans (client texts and emails) are written to an `outbox` table, not sent.

**Tech Stack:** Next.js (latest stable), TypeScript strict, Drizzle ORM + `pg` (prod) / `@electric-sql/pglite` (tests), Auth.js v5 credentials with bcrypt, `@date-fns/tz` + `date-fns`, `libphonenumber-js`, Zod, Vitest + Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-ai-receptionist-design.md`

## Roadmap (separate plans, written after this one ships)

- **Plan 2: Voice agent.** Vapi assistant generated per business, a UK number per business, tool endpoints (`check_availability`, `book`, `reschedule`, `cancel`, `take_message`, `capture_lead`) over `src/core`, call webhooks that store transcript, recording (copied to UK/EU storage), AI summary and outcome tag into `calls`, and the abandoned-call callback.
- **Plan 3: Notifications.** Outbox worker sending client SMS/email confirmations and day-before reminders, owner per-call SMS/email, weekly report, retention clean-up job.
- **Plan 4: Billing and compliance.** Stripe subscriptions per business, minutes tracking, client data export/delete, access log, DPA/privacy templates.

## Global Constraints

- Timezone for every business: `Europe/London`. Store all instants as `timestamptz` (UTC); convert only at the edges.
- Slot grid: 15 minutes. Offer at most 3 slots when asked for "next available" (`limit` default 3).
- Phone numbers stored in E.164 (`+44…`). Default region `GB`.
- Every query on tenant data is filtered by `businessId`. A record from another business behaves as "not found" (HTTP 404), never 403.
- Roles: `founder` (all businesses), `owner` (one business, full access), `staff` (one business: calendar, inbox and clients only; no settings, no billing).
- Booking `source`: `ai` | `owner`. Booking `status`: `booked` | `cancelled`.
- Cancellation/minimum-notice rules bind `actor: 'ai'`; `actor: 'owner'` may override them.
- Services have a `locked` flag: when true, only the founder can edit that service.
- Copy and UI text are UK English, sentence case.
- No live sending of SMS/email in this plan; every client-facing change appends an `outbox` row.

## Review Focus

1. **Clocks change (last Sunday of March / October):** slots on those days must be correct local wall-clock times, with no duplicated or missing hour. Test in Task 4.
2. **Two bookings for the same slot at the same moment** (AI and owner): exactly one succeeds; the other gets `SlotTakenError`. Test in Task 5.
3. **The same caller written differently** (`07700 900123`, `+44 7700 900123`, `0044 7700900123`) must resolve to one client. Test in Task 6.
4. **A service that would run past closing or past the staff member's shift** must not be offered or bookable. Test in Task 4.
5. **A user typing another business's booking id into the URL** gets a 404. Test in Task 3 (core) and Task 10 (page).

---

### Task 1: Scaffold app and test harness

**Files:**
- Create: `receptionist/` via `npx create-next-app@latest receptionist --ts --app --src-dir --eslint --no-tailwind --import-alias "@/*"`
- Create: `receptionist/vitest.config.ts`, `receptionist/src/test/db.ts`, `receptionist/src/test/db.test.ts`
- Create: `receptionist/.env.example` (`DATABASE_URL=`, `AUTH_SECRET=`)

**Interfaces:**
- Produces: `createTestDb(): Promise<Db>` (fresh migrated PGlite per call); type `Db` exported from `src/db/client.ts` as the Drizzle database type, usable for both `pg` and PGlite.

- [ ] **Step 1:** Scaffold with the command above; add deps: `drizzle-orm pg @electric-sql/pglite drizzle-kit zod date-fns @date-fns/tz libphonenumber-js next-auth@beta bcryptjs` and dev deps `vitest @vitejs/plugin-react jsdom @testing-library/react @testing-library/jest-dom @playwright/test`.
- [ ] **Step 2: Write failing test** `src/test/db.test.ts`: `it('creates an isolated migrated database')`, which calls `createTestDb()` twice, inserts a business into the first, and asserts the second has 0 businesses.
- [ ] **Step 3:** Run `npx vitest run src/test/db.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 4:** Implement `createTestDb` in `src/test/db.ts`: new `PGlite()`, wrap with `drizzle-orm/pglite`, apply migrations from `drizzle/` with `migrate()`. (Depends on Task 2's schema; for this step create an empty `src/db/schema.ts` exporting `businesses` with `id uuid pk default random, name text not null`. Task 2 extends it.)
- [ ] **Step 5:** `npx drizzle-kit generate` then re-run the test. Expected: PASS.
- [ ] **Step 6:** Add npm scripts `test` (`vitest run`), `test:e2e` (`playwright test --trace off`), `db:generate`, `db:migrate`. Commit `chore: scaffold receptionist app with test db harness`.

### Task 2: Database schema

**Files:**
- Modify: `receptionist/src/db/schema.ts`
- Test: `receptionist/src/db/schema.test.ts`

**Interfaces:**
- Produces tables (Drizzle names → columns). All have `id uuid pk`, `createdAt timestamptz default now()`; all tenant tables have `businessId uuid not null references businesses on delete cascade`.
  - `businesses`: `name`, `slug unique`, `phoneNumber text null`, `minNoticeMinutes int default 120`, `cancelNoticeMinutes int default 1440`, `maxDaysAhead int default 60`, `requiresAddress bool default false`, `agentName text default 'Sophie'`, `greeting text null`, `faqs jsonb default '[]'` (`{question, answer}[]`), `leadQuestions jsonb default '[]'` (`string[]`)
  - `users`: `email unique`, `passwordHash`, `name`, `role` enum(`founder`,`owner`,`staff`), `businessId null`
  - `staff`: `businessId`, `name`, `active bool default true`, `sortOrder int`
  - `services`: `businessId`, `name`, `durationMinutes int`, `bufferMinutes int default 0`, `priceText text` (e.g. "£45", "from £30", "on quote"), `locked bool default false`, `active bool default true`
  - `staffServices`: `staffId`, `serviceId` (composite pk)
  - `openingHours`: `businessId`, `weekday int 0–6 (0=Mon)`, `opens time`, `closes time` (multiple rows/day allowed for split shifts)
  - `staffHours`: `staffId`, `weekday`, `starts time`, `ends time`
  - `closures`: `businessId`, `staffId null` (null = whole business), `startsAt timestamptz`, `endsAt timestamptz`, `reason text`
  - `clients`: `businessId`, `name`, `phone` (E.164), `email null`, `address null`, `notes text null`; unique (`businessId`,`phone`)
  - `bookings`: `businessId`, `clientId`, `serviceId`, `staffId`, `startsAt`, `endsAt` (excludes buffer), `status`, `source`, `callId null`, `clientNotes text null`, `ownerNotes text null`, `cancelledAt null`
  - `calls`: `businessId`, `clientId null`, `fromNumber`, `startedAt`, `durationSeconds int`, `outcome` enum(`booked`,`rescheduled`,`cancelled`,`faq`,`message`,`lead`,`callback_requested`,`abandoned`), `summary text null`, `transcript jsonb null` (`{speaker:'agent'|'caller', text}[]`), `recordingPath text null`
  - `inboxItems`: `businessId`, `callId null`, `clientId null`, `kind` enum(`message`,`lead`,`callback`), `body text`, `data jsonb`, `doneAt null`
  - `outbox`: `businessId`, `kind text` (e.g. `booking.created`), `payload jsonb`, `processedAt null`

- [ ] **Step 1: Failing test** `schema.test.ts` › `it('rejects a duplicate client phone within one business but allows it across businesses')`: insert two businesses, the same phone twice in business A → throws; same phone in B → succeeds.
- [ ] **Step 2:** Run; expect FAIL.
- [ ] **Step 3:** Write the schema above; `npm run db:generate`.
- [ ] **Step 4:** Run; expect PASS. Commit `feat(db): core schema`.

### Task 3: Tenant-scoped access

**Files:**
- Create: `receptionist/src/core/errors.ts`, `receptionist/src/core/tenant.ts`
- Test: `receptionist/src/core/tenant.test.ts`

**Interfaces:**
- Produces: `class NotFoundError extends Error`, `class SlotTakenError extends Error`, `class RuleError extends Error { code: 'min_notice' | 'cancel_notice' | 'outside_hours' | 'max_days_ahead' | 'staff_cannot_do_service' }`.
- Produces: `getBooking(db: Db, businessId: string, bookingId: string): Promise<BookingDetail>` (throws `NotFoundError` if missing **or** in another business). `BookingDetail = { booking, client, service, staff, call: CallRow | null, previousVisits: number, lastVisit: { startsAt: Date, serviceName: string } | null }`.

- [ ] **Step 1: Failing tests:** `it('returns a booking with client, service, staff and linked call')`; `it('throws NotFoundError for a booking from another business')` (Review Focus 5); `it('counts previous visits excluding cancelled and future bookings')`, with 3 past booked, 1 past cancelled and 1 future: expect `previousVisits === 3`.
- [ ] **Step 2:** Run; FAIL.
- [ ] **Step 3:** Implement with one join query filtered on both `bookings.id` and `bookings.businessId`.
- [ ] **Step 4:** Run; PASS. Commit `feat(core): tenant-scoped booking lookup`.

### Task 4: Availability engine (pure)

**Files:**
- Create: `receptionist/src/core/availability.ts`
- Test: `receptionist/src/core/availability.test.ts`

**Interfaces:**
- Produces:
```ts
type Interval = { start: Date; end: Date };
type AvailabilityInput = {
  now: Date;
  timezone: 'Europe/London';
  minNoticeMinutes: number; maxDaysAhead: number;
  openingHours: { weekday: number; opens: string; closes: string }[]; // "09:00"
  staff: { id: string; serviceIds: string[]; hours: { weekday: number; starts: string; ends: string }[] }[];
  closures: { staffId: string | null; start: Date; end: Date }[];
  busy: { staffId: string; start: Date; end: Date }[]; // existing bookings, end already includes buffer
  service: { id: string; durationMinutes: number; bufferMinutes: number };
};
type SlotQuery = { from: Date; to: Date; staffId?: string; limit?: number };
type Slot = { staffId: string; start: Date; end: Date };
function getAvailableSlots(input: AvailabilityInput, q: SlotQuery): Slot[];
```
- Rules: a slot is valid when `[start, start+duration+buffer)` fits inside both an opening-hours window and a staff-hours window on that local day, overlaps no closure (business-wide or that staff) and no busy interval, `start >= now + minNotice`, and `start < startOfLocalDay(now) + maxDaysAhead days`. Starts are on the 15-minute local grid. Results are sorted by start, then by staff `sortOrder` (input order). With no `staffId`, one slot per start time is returned (the first staff free), so "any free slot" never lists the same time twice. `limit` defaults to unlimited here; callers pass 3.

- [ ] **Step 1: Failing tests** (fixture: open Mon–Sat 09:00–17:00, staff Sarah Mon–Fri 09:00–17:00 does `cut` (60 min, buffer 15), `now` = Mon 2027-01-04 08:00 UK, minNotice 120):
  - `it('first slot respects minimum notice')`: first slot `10:00`.
  - `it('excludes busy time including buffer')`: busy 11:00–12:15 → no slot starting 10:15–12:00; `12:15` present.
  - `it('never runs past closing or end of shift')` (Review Focus 4): last slot on Monday starts `15:45` (60+15 ends 17:00); `16:00` absent.
  - `it('skips whole-business and staff closures')`
  - `it('honours max days ahead')`
  - `it('any-staff query returns each start time once')`
  - `it('returns correct local times on the day clocks go forward')` (Review Focus 1): Sunday 2027-03-28 with Sunday opening 09:00–12:00; slot starts are 09:00, 09:15… in local time, and UTC is `08:00Z` for 09:00 BST.
  - `it('returns correct local times on the day clocks go back')`: 2027-10-31, 09:00 local = `09:00Z`.
- [ ] **Step 2:** Run; FAIL.
- [ ] **Step 3:** Implement by iterating local days with `TZDate` from `@date-fns/tz`, building windows as the intersection of opening and staff hours, then stepping 15 minutes. Do not use the server's local time anywhere.
- [ ] **Step 4:** Run; PASS. Commit `feat(core): availability engine`.

### Task 5: Booking service

**Files:**
- Create: `receptionist/src/core/bookings.ts`, `receptionist/src/core/load-availability.ts`
- Test: `receptionist/src/core/bookings.test.ts`

**Interfaces:**
- Consumes: `getAvailableSlots`, errors from Task 3, `findOrCreateClient` from Task 6 (implement Task 6 first if executing strictly in order; the tests here pass a `clientId`).
- Produces:
  - `loadAvailabilityInput(db, businessId, serviceId, now: Date): Promise<AvailabilityInput>`
  - `findSlots(db, businessId, { serviceId, from, to, staffId?, limit = 3, now = new Date() }): Promise<Slot[]>`
  - `createBooking(db, businessId, { clientId, serviceId, staffId, startsAt, source, actor: 'ai'|'owner', callId?, clientNotes?, now? }): Promise<Booking>`
  - `rescheduleBooking(db, businessId, bookingId, { startsAt, staffId?, actor, now? }): Promise<Booking>`
  - `cancelBooking(db, businessId, bookingId, { actor, now? }): Promise<Booking>`
  - Each mutation appends `outbox` rows `booking.created` / `booking.rescheduled` / `booking.cancelled` with payload `{ bookingId }` in the same transaction.
- Behaviour: inside a transaction, `SELECT … FOR UPDATE` the staff row, re-run availability for exactly that start (excluding the booking itself when rescheduling) and throw `SlotTakenError` if gone. With `actor: 'ai'`, rule violations throw `RuleError`. With `actor: 'owner'`, min-notice, max-days-ahead and cancel-notice are skipped, but overlap with another booking still throws `SlotTakenError` and outside hours still throws `RuleError('outside_hours')`.

- [ ] **Step 1: Failing tests:**
  - `it('books a free slot and writes a booking.created outbox row')`
  - `it('rejects a second booking for the same staff and time')`
  - `it('only one of two simultaneous bookings succeeds')` (Review Focus 2): `Promise.allSettled` of two `createBooking` calls on the same slot → exactly one fulfilled, one rejected with `SlotTakenError`.
  - `it('AI cannot cancel inside the cancellation notice; owner can')`
  - `it('AI cannot book a staff member who does not do the service')` → `RuleError` `staff_cannot_do_service`.
  - `it('reschedule into its own current slot plus 15 minutes succeeds')`
  - `it('findSlots returns at most 3 by default')`
- [ ] **Step 2:** Run; FAIL.
- [ ] **Step 3:** Implement as specified.
- [ ] **Step 4:** Run; PASS. Commit `feat(core): booking create, reschedule, cancel`.

### Task 6: Clients

**Files:**
- Create: `receptionist/src/core/clients.ts`, `receptionist/src/core/phone.ts`
- Test: `receptionist/src/core/clients.test.ts`

**Interfaces:**
- Produces: `normaliseUkPhone(input: string): string | null` (E.164 or null if invalid); `findOrCreateClient(db, businessId, { phone, name, email?, address?, notes? }): Promise<Client>` (matches on normalised phone; fills empty fields on an existing client but never overwrites a non-empty name/email/address); `searchClients(db, businessId, query: string): Promise<Client[]>` (name or phone contains, max 50); `getClientDetail(db, businessId, clientId)` returning the client with `bookings` (newest first) and `calls` (newest first), throwing `NotFoundError` across tenants.

- [ ] **Step 1: Failing tests:** `it('normalises UK formats to E.164')` with `"07700 900123"`, `"+44 7700 900123"` and `"0044 7700900123"` all equal to `"+447700900123"`, landline `"020 7946 0018"` equal to `"+442079460018"`, and `"12345"` giving `null`; `it('same caller written three ways is one client')` (Review Focus 3); `it('does not overwrite an existing email')`.
- [ ] **Step 2:** Run; FAIL. **Step 3:** Implement with `libphonenumber-js` `parsePhoneNumberFromString(x, 'GB')`. **Step 4:** PASS. Commit `feat(core): clients and UK phone normalisation`.

### Task 7: Authentication and roles

**Files:**
- Create: `receptionist/src/auth.ts`, `receptionist/src/middleware.ts`, `receptionist/src/core/access.ts`, `receptionist/src/app/login/page.tsx`, `receptionist/scripts/create-founder.ts`
- Test: `receptionist/src/core/access.test.ts`

**Interfaces:**
- Produces: `type SessionUser = { id: string; role: 'founder'|'owner'|'staff'; businessId: string | null }`; `resolveBusinessId(user: SessionUser, requested?: string): string` (founder must pass `requested`; owner/staff always get their own and a different `requested` throws `NotFoundError`); `can(user, action: 'editSettings'|'editLockedService'|'viewBilling'|'manageBusinesses'): boolean`; `getSessionUser(): Promise<SessionUser>` (redirects to `/login` when signed out).
- Routing: `/admin/**` founder only; `/b/[businessSlug]/**` dashboard. Middleware redirects signed-out users to `/login`.

- [ ] **Step 1: Failing tests:** a table test of `can()` for all 3 roles × 4 actions (founder all true; owner: `editSettings` true, the other three false; staff all false); `resolveBusinessId` across-tenant throws `NotFoundError`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement Auth.js credentials provider (bcrypt compare, JWT session carrying `role` and `businessId`), the login page (email, password, error "Email or password is wrong"), and `scripts/create-founder.ts <email> <password>`. **Step 4:** PASS. Commit `feat: auth and role checks`.

### Task 8: Founder admin — set up a business

**Files:**
- Create: `receptionist/src/app/admin/page.tsx` (list + "New business"), `receptionist/src/app/admin/[businessId]/page.tsx` (tabs: Details, Services, Staff, Hours, Closures, FAQs, Users), `receptionist/src/app/admin/actions.ts`, `receptionist/src/core/setup.ts`
- Test: `receptionist/src/core/setup.test.ts`

**Interfaces:**
- Produces in `setup.ts` (all validate with Zod; all take `actor: SessionUser`): `createBusiness`, `updateBusiness`, `upsertService`, `upsertStaff` (with `serviceIds`, `hours`), `setOpeningHours(db, businessId, rows)`, `addClosure`, `removeClosure`, `setFaqs`, `createUser(db, { email, name, role, businessId, password })`.
- Rules: `upsertService` on a `locked` service by a non-founder throws `RuleError`-style `ForbiddenError` (add to `errors.ts`); hours with `opens >= closes` are rejected; slug is generated from the name and made unique.

- [ ] **Step 1: Failing tests:** `it('owner cannot edit a locked service')`; `it('rejects opening hours that close before they open')`; `it('creates unique slugs for two businesses with the same name')`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement core functions, then server actions and plain forms calling them. **Step 4:** PASS. Commit `feat(admin): business setup`.

### Task 9: Calendar day and week view

**Files:**
- Create: `receptionist/src/app/b/[businessSlug]/layout.tsx` (sidebar nav: Calendar, Calls, Inbox, Clients, Settings), `receptionist/src/app/b/[businessSlug]/calendar/page.tsx`, `receptionist/src/components/calendar/DayView.tsx`, `receptionist/src/components/calendar/WeekView.tsx`, `receptionist/src/core/calendar.ts`
- Test: `receptionist/src/components/calendar/DayView.test.tsx`, `receptionist/src/core/calendar.test.ts`

**Interfaces:**
- Produces: `getCalendar(db, businessId, { date: string /* YYYY-MM-DD local */, view: 'day'|'week' }): Promise<{ staff: {id,name}[]; days: string[]; startHour: number; endHour: number; bookings: { id, staffId, clientName, serviceName, startsAt, endsAt, source }[] }>`; `startHour`/`endHour` = earliest opening and latest closing across the visible days (fallback 8–18). Cancelled bookings are excluded.
- `DayView` props: the above, plus `onSelect(bookingId)`. One column per active staff (in `sortOrder`); a business with one staff member still shows one column. Block `top`/`height` are in percent of the day: `(minutesFromStart / totalMinutes) * 100`. Each block shows client name and service name, with an `aria-label` of `"{client}, {service}, {HH:mm}–{HH:mm}"`.
- `WeekView`: 7 columns (Mon–Sun) with blocks labelled by client name, service and staff initial.
- URL state: `?date=2027-01-04&view=day`; "Today", "<" and ">" buttons; `+ New booking` button (Task 11).

- [ ] **Step 1: Failing tests:** `getCalendar` excludes cancelled bookings and bookings from other businesses; `DayView` renders "Emma Clarke" and "Cut & colour" inside Sarah's column, and a 09:00–10:15 booking on an 08:00–18:00 day has `top: 10%` and `height: 12.5%`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement with CSS grid/absolute positioning; no calendar library. **Step 4:** PASS. Commit `feat(dashboard): calendar views`.

### Task 10: Booking detail panel

**Files:**
- Create: `receptionist/src/components/booking/BookingPanel.tsx`, `receptionist/src/app/b/[businessSlug]/calendar/booking/[bookingId]/page.tsx` (intercepting/parallel route rendering the panel beside the calendar; direct URL renders full page), `receptionist/src/app/b/[businessSlug]/calendar/actions.ts`
- Test: `receptionist/src/components/booking/BookingPanel.test.tsx`

**Interfaces:**
- Consumes: `getBooking` (Task 3), `rescheduleBooking`, `cancelBooking` (Task 5).
- Produces: server actions `cancelBookingAction(bookingId)`, `rescheduleBookingAction(bookingId, startsAtIso, staffId)`, `saveOwnerNotesAction(bookingId, notes)`; all resolve the business via `resolveBusinessId` and pass `actor: 'owner'`.
- Panel content, in order: client name (heading); service · date and time range · "with {staff}"; phone, email and address when present; **Call summary** section (when `call` exists) with "Booked by phone, {date time}", the summary text, an expandable **Transcript** (agent/caller lines) and a **Play recording** `<audio>` when `recordingPath` is present (URL from `/api/recordings/[callId]`, stubbed to 404 until Plan 2); if `source === 'owner'`, show "Added by {business} team"; **History**: "{n} previous visits · last: {date} ({service})" or "First visit"; **Notes** (owner notes textarea, saved on blur); buttons **Reschedule** (opens a slot picker using `findSlots` with `staffId` selectable) and **Cancel** (confirm step inside the panel: "Cancel this booking? The client will be told by text and email.").

- [ ] **Step 1: Failing tests:** the panel renders the summary, transcript toggle and "4 previous visits · last: 21 Nov (Cut & colour)" for a fixture; it renders "First visit" and no call section for an owner-made booking; the cancel button needs two clicks.
- [ ] **Step 2: Failing test (page):** visiting `/b/{slugA}/calendar/booking/{idFromB}` as owner of A returns 404 (Review Focus 5); use `getBooking`'s `NotFoundError` → `notFound()`.
- [ ] **Step 3:** FAIL. **Step 4:** Implement. **Step 5:** PASS. Commit `feat(dashboard): booking detail panel`.

### Task 11: Owner creates and moves bookings

**Files:**
- Create: `receptionist/src/components/booking/NewBookingForm.tsx`, `receptionist/src/components/booking/SlotPicker.tsx`
- Modify: `receptionist/src/app/b/[businessSlug]/calendar/actions.ts`
- Test: `receptionist/src/components/booking/NewBookingForm.test.tsx`

**Interfaces:**
- Produces: `createBookingAction(form: { phone, name, email?, address?, serviceId, staffId, startsAt, clientNotes? })`, which calls `findOrCreateClient` then `createBooking({ source: 'owner', actor: 'owner' })` and returns `{ ok: true, bookingId } | { ok: false, message }`. Messages: `SlotTakenError` → "That time has just been taken. Pick another."; `RuleError('outside_hours')` → "That's outside opening hours or the staff member's shift."
- `SlotPicker`: choose service → staff (or "Anyone") → date; shows free start times for that day (`findSlots` with no limit) as buttons. Clicking an empty space in DayView opens the form pre-filled with that staff and time.
- Moving a booking = Reschedule in the panel (no drag-and-drop in v1).

- [ ] **Step 1: Failing tests:** the form shows the "just been taken" message when the action returns it; the address field shows only when `business.requiresAddress`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. Commit `feat(dashboard): manual bookings`.

### Task 12: Calls, Inbox, Clients and Settings pages

**Files:**
- Create: `receptionist/src/app/b/[businessSlug]/calls/page.tsx`, `.../calls/[callId]/page.tsx`, `.../inbox/page.tsx`, `.../clients/page.tsx`, `.../clients/[clientId]/page.tsx`, `.../settings/page.tsx`, `receptionist/src/core/calls.ts`, `receptionist/src/core/inbox.ts`
- Test: `receptionist/src/core/calls.test.ts`, `receptionist/src/core/inbox.test.ts`

**Interfaces:**
- Produces: `listCalls(db, businessId, { outcome?, page = 1 }): Promise<{ rows, total }>` (25 per page, newest first); `getCall(db, businessId, callId)`; `listInbox(db, businessId, { includeDone = false })`; `markInboxDone(db, businessId, id)`.
- Calls page: table with time, caller (client name or number), outcome tag, duration; filter by outcome. Call page: summary, transcript, recording, link to the booking if any.
- Inbox: open items first (messages, leads with their `data` answers, callback requests), a "Done" button, and a "Show done" toggle.
- Clients: search box (`searchClients`), detail page with contact info, bookings and call summaries.
- Settings: opening hours, staff and their hours, closures, notification preferences (stored only; used in Plan 3), and services (editable unless `locked`, which shows "Locked by your account manager"). Staff users get 404 on Settings.

- [ ] **Step 1: Failing tests:** `listCalls` paginates and filters; `markInboxDone` on another business's item throws `NotFoundError`; a staff user requesting settings gets `notFound`.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. Commit `feat(dashboard): calls, inbox, clients, settings`.

### Task 13: Seed data and end-to-end smoke test

**Files:**
- Create: `receptionist/scripts/seed.ts`, `receptionist/e2e/owner-journey.spec.ts`, `receptionist/playwright.config.ts`, `receptionist/README.md`

**Interfaces:**
- Seed: founder `founder@example.com` / `founder-pass`; a business "Demo Salon" with staff Sarah, James and Priya, services "Cut & colour" (75 min, £85) and "Beard trim" (30 min, £18), hours Mon–Sat 09:00–17:30, owner `owner@example.com` / `owner-pass`, 10 sample bookings this week, and one booking linked to a sample call with summary and transcript. It is marked as sample data.

- [ ] **Step 1: Write the e2e test:** owner logs in → sees the calendar → clicks the "Emma Clarke" block → panel shows the call summary → reschedules it to the next free slot → block moves → cancels another booking with the two-step confirm → it disappears.
- [ ] **Step 2:** Run `npm run test:e2e`. Expected FAIL before seed and wiring are complete; fix until PASS.
- [ ] **Step 3:** README: setup (`.env`, `db:migrate`, `create-founder`, `seed`, `dev`), and how tests run. Run the full `npm test` and `npm run test:e2e`; both pass. Commit `chore: seed data, e2e smoke test, README`.

---

## Plan calls (made while planning, not in the spec)

- The app lives in `receptionist/` inside this repo.
- Tenant isolation is enforced in the application layer (every core function takes `businessId`), with tests, instead of Supabase row-level security. The database can still be hosted on Supabase (UK/EU region).
- Auth.js credentials login rather than Supabase Auth, so tests and local dev need no external service.
- Moving a booking is done through Reschedule; drag-and-drop is left for later.
