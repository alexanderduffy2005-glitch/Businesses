# Emails, Texts and Call-backs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owners, chosen staff and clients get the right text or email at the right time, and callers who hang up unhappy are queued for one call back, all in a test mode that sends nothing real.

**Architecture:** Bookings and calls already write events to the `outbox` table. One "tick" (`src/core/notify/tick.ts`), run every minute, turns events into `messages` rows with a due time, adds due reminders and reports, renders and sends whatever is due through small sender interfaces, and starts due call-backs. A message is rendered from the current booking at the moment of sending and dropped if it is no longer true.

**Tech Stack:** The existing app in `receptionist/`: Next.js 16 App Router, TypeScript strict, Drizzle + Postgres/PGlite, Zod 4, `@date-fns/tz`, Vitest, Playwright. No new packages.

**Spec:** `docs/superpowers/specs/2026-12-28-notifications-design.md`

## Global Constraints

- Paths are relative to `receptionist/`. Code comments, commits and UI copy never name an AI model.
- British English in all copy. All times shown and all timing rules are UK time (`Europe/London`).
- Every function that reads or writes business data takes `businessId`, or works on a row that carries it, and joins only rows of that business.
- **Nothing real is sent.** `MESSAGING_MODE` unset or `test` gives the test senders. Any other value throws `Live sending is not available yet`.
- The tick throws `PUBLIC_BASE_URL is not set` before doing anything if that variable is missing.
- Owner and staff texts are held 21:00–07:00, unless the job sheet's urgency is `urgent` or the booking starts within 12 hours. Emails and all client messages are never held.
- Reminders: 10:00 the day before, only for bookings whose time was set before then. A late reminder is still sent up to 20:00, then dropped.
- Weekly report: Monday 08:00, covering the previous Monday to Sunday.
- Failed sends retry after 1, 5, 15 and 40 minutes (5 attempts), then `failed`.
- A message left in `sending` for 10 minutes becomes `unsure`. It is never sent again.
- Texts only to UK mobiles: `/^\+447(?:[1-57-9]\d{8}|624\d{6})$/`. Maximum two segments: 306 GSM characters, or 134 when any character is outside GSM-7.
- Private businesses (`businesses.privateMessages`): no message contains the service, caller answers, notes or any job-sheet text.
- Call-backs: one attempt, 5 minutes after the hang-up, in opening hours, otherwise at the next opening within 48 hours; at most one per number per business in 24 hours.
- A call with no end report is closed 1 hour after it started, with `endedReason` `'no-report'`.
- Staff logins (no `viewCalls`) never see the content of owner or staff messages.

## Review Focus

1. **A booking changed by hand while its messages are still waiting** (held overnight, or in the minute before sending). Expect the old confirmation, reminder and staff sheet to be dropped, and only the current time to go out. *(Task 6)*
2. **Contact details and names mangled by speech recognition:** `jane at gmail`, a landline, a name containing `<b>`, an emoji or a line break. Expect a skip with a readable reason, or safely escaped text, never a crash that blocks other messages. *(Tasks 4, 6, 7)*
3. **The sender stopping for hours, then restarting.** Expect no reminders after 20:00, no call-back outside opening hours or after 48 hours, and nothing sent twice. *(Tasks 7, 8, 9)*
4. **Half-finished settings:** switches on but no mobile or email entered, or a staff member ticked and later deactivated. Expect silence for them, and everyone else still served. *(Task 5)*
5. **The same person hanging up several times in a row, or on two different businesses.** Expect one call-back per business, and none if they got through on a later try. *(Task 9)*

---

## File Structure

| File | Responsibility |
|---|---|
| `src/db/schema.ts`, `drizzle/0004_notifications.sql` | New columns, `messages`, `callbacks` |
| `src/core/phone.ts` | Adds `isUkMobile`, `displayPhone` |
| `src/core/opening.ts` | Is a business open at a time; next opening |
| `src/core/voice/call-lifecycle.ts`, `job-sheet.ts` | Stuck calls, late reports, plain sheet fallback, `resolved` |
| `src/core/notify/types.ts` | Message kinds, rendered content, sender interfaces |
| `src/core/notify/timing.ts` | Overnight holding, retry delays |
| `src/core/notify/format.ts` | Text length and characters; email layout and escaping |
| `src/core/notify/queue.ts` | Outbox event → message rows |
| `src/core/notify/render.ts` | Message row → content, or a reason to skip it |
| `src/core/notify/send.ts` | Claim, send, retry, flag |
| `src/core/notify/scheduled.ts` | Adds due reminders and weekly reports |
| `src/core/notify/report.ts` | The weekly report's numbers |
| `src/core/notify/callbacks.ts` | Who is rung back, when, and starting it |
| `src/core/notify/senders.ts` | Test senders; picks senders by mode |
| `src/core/notify/tick.ts` | Runs every part in order, each on its own |
| `src/core/notify/view.ts` | What screens show about messages |
| `src/app/api/notify/route.ts`, `scripts/notify.ts` | Two ways to run the tick |
| `src/app/admin/outbox/page.tsx` | Founder's test outbox |

---

### Task 1: Data and event groundwork

**Files:**
- Modify: `src/db/schema.ts`, `src/core/bookings.ts`, `src/core/setup.ts`, `src/core/voice/actions.ts`, `src/core/phone.ts`
- Create: `drizzle/0004_notifications.sql` (`npx drizzle-kit generate --name notifications`, then add the two statements below by hand)
- Test: `src/core/schema-notify.test.ts`, `src/core/bookings.test.ts`, `src/core/setup.test.ts`

**Interfaces:**
- Produces, in `schema.ts`:
  - `businesses`: `notifyMobile text`, `notifyEmail text`, `callBackHangUps boolean not null default true`, `privateMessages boolean not null default false`
  - `staff`: `mobile text`, `email text`, `sendJobSheets boolean not null default false`
  - `bookings`: `timeSetAt timestamptz not null default now()` (when the current time was set)
  - `calls`: `direction` enum `['inbound','outbound'] not null default 'inbound'`; `call_outcome` gains `'no_answer'`
  - `JobSheet` gains `resolved?: boolean` (did the caller get what they rang for; absent on older sheets)
  - `messages`: `id`, `businessId`, `key text unique not null`, `groupKey text not null`, `audience` enum `['owner','staff','client']`, `channel` enum `['sms','email']`, `kind text`, `bookingId` (fk, set null), `callId` (fk, set null), `staffId` (fk, set null), `data jsonb default {}`, `dueAt`, `status` enum `['queued','sending','sent','failed','skipped','unsure']` default `queued`, `attempts int default 0`, `claimedAt`, `sentAt`, `error text`, `to text`, `subject text`, `text text`, `html text`, `provider text`, `providerId text`, `createdAt`; index on `(status, dueAt)` and on `bookingId`
  - `callbacks`: `id`, `businessId`, `callId` (fk, unique), `clientId` (fk, set null), `phone`, `dueAt`, `status` enum `['queued','dialling','done','cancelled','failed']` default `queued`, `reason text`, `startedAt`, `resultCallId` (fk calls, set null), `provider text`, `createdAt`
  - exported row types `Message`, `Callback`
- Produces, in `phone.ts`: `isUkMobile(e164: string): boolean`; `displayPhone(e164: string): string` (`+441632960001` → `01632 960001`; anything not `+44…` unchanged). `CallDetail.tsx`'s `ukPhone` re-exports `displayPhone`, and `BookingPanel.tsx` uses it.
- Produces, in `bookings.ts`: `rescheduleBooking` and `cancelBooking` options gain `callId?: string | null`. Outbox payloads become:
  - `booking.created {bookingId, callId, actor, startsAt, staffId}`
  - `booking.rescheduled {bookingId, callId, actor, startsAt, staffId, previousStartsAt, previousStaffId}`
  - `booking.cancelled {bookingId, callId, actor, startsAt, staffId}`
  
  All dates are ISO strings, `callId` is null for changes made by hand, and outbox `createdAt` is the function's `now`. `createBooking` and `rescheduleBooking` set `timeSetAt: now`.
- Produces, in `setup.ts`: `BusinessPatch` gains `notifyMobile`, `notifyEmail`, `callBackHangUps` (owner may edit) and `privateMessages` (founder only). `StaffInput` gains optional `mobile`, `email`, `sendJobSheets`; a field left `undefined` is unchanged on update.
  - Errors: `Enter a UK mobile number, starting 07`; `Enter a valid email`; `Add a mobile or email so job sheets can be sent`.

- [ ] **Step 1: Write the failing tests**
  - `schema-notify.test.ts`: two messages with the same `key` → the second insert rejects; two callbacks for one `callId` → rejects; defaults are `queued`, `callBackHangUps` true, `sendJobSheets` false, `privateMessages` false.
  - `schema-notify.test.ts`, the backlog: read `drizzle/0004_notifications.sql` and assert it matches `/UPDATE "outbox" SET "processed_at" = now\(\)/i` and `/UPDATE "bookings" SET "time_set_at" = "created_at"/i`.
  - `bookings.test.ts`: the exact payload of each of the three events; a move from Sarah to another stylist records `previousStaffId`; `timeSetAt` equals `now` after a create and after a move.
  - `setup.test.ts`: an owner saves `notifyMobile '07700 900123'` → stored `+447700900123`; `'01632 960001'` → the mobile error; an owner patching `privateMessages` → `ForbiddenError`; `upsertStaff` with `sendJobSheets: true` and no contact → its error; updating a staff member without the new fields keeps them.
  - `isUkMobile`: true for `+447700900123` and `+447624123456`; false for `+441632960001`, `+447012345678` and `withheld`.
- [ ] **Step 2: Run** `npx vitest run src/core`. Expected: FAIL on the new tests only.
- [ ] **Step 3: Implement.** Generate the migration, then append to it, separated by `--> statement-breakpoint`:
  ```sql
  UPDATE "bookings" SET "time_set_at" = "created_at";
  UPDATE "outbox" SET "processed_at" = now() WHERE "processed_at" IS NULL;
  ```
  `actions.ts` passes `callId: ctx.active.call.id` to the move and cancel calls. `OUTCOME_LABELS` gains `no_answer: 'No answer'`.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc --noEmit`. Expected: all PASS, no type errors.
- [ ] **Step 5: Commit** `feat(db): messages, call-backs and notification settings`.

### Task 2: Settings screens

**Files:**
- Modify: `src/components/settings/SettingsForms.tsx`, `src/lib/settings-actions.ts`, `src/lib/settings-forms.ts`, `src/app/admin/[businessId]/page.tsx`
- Test: `src/lib/settings-forms.test.ts`, `src/components/settings/SettingsForms.test.tsx` (new)

**Interfaces:**
- Consumes: Task 1's `BusinessPatch` and `StaffInput`.
- Produces: `parseNotificationsForm(f: FormData): Pick<BusinessPatch, 'notifyMobile' | 'notifyEmail' | 'callBackHangUps' | 'notificationPrefs'>` in `settings-forms.ts` (blank → null). `parseStaffForm` also reads `mobile`, `email` and `sendJobSheets`. `saveBusinessAction` reads `privateMessages`.

- [ ] **Step 1: Write the failing tests**
  - `parseNotificationsForm` with mobile, blank email and only `sms` ticked → `{notifyMobile:'07700 900123', notifyEmail:null, callBackHangUps:false, notificationPrefs:{sms:true,email:false,weeklyReport:false}}`.
  - `parseStaffForm` returns the three new fields.
  - Component, as owner: with `notifyEmail` null the email box is pre-filled with the first owner login's email, and the text `Nothing is sent until you save a mobile number or email` shows. There is no "Keep details out of messages".
  - Component, as founder: "Keep details out of messages" shows with the note `Switch this on for any business that handles health information`.
  - Each staff card has "Send this person job sheets for their bookings".
- [ ] **Step 2: Run** `npx vitest run src/lib src/components/settings`. Expected: FAIL.
- [ ] **Step 3: Implement.** The Notifications card holds: mobile, email, the three existing switches, and `Ring back callers who hang up before getting help`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(settings): where notifications go and who gets job sheets`.

### Task 3: Every call reaches a job sheet

**Files:**
- Modify: `src/core/voice/call-lifecycle.ts`, `src/core/voice/job-sheet.ts`, `src/voice/scenarios/index.ts`
- Test: `src/core/voice/call-lifecycle.test.ts`, `src/core/voice/job-sheet.test.ts`, `src/voice/scenarios.test.ts`

**Interfaces:**
- Produces:
  - `closeStuckCalls(db: Db, now: Date): Promise<number>`: ends every `in_progress` call started over 1 hour ago, `endedReason: 'no-report'`, `summaryStatus: 'pending'`, using the same follow-up rule as `endCall` for error-only calls.
  - `endCall`: for a call already ended with `'no-report'`, a late report fills in transcript, duration, recording URL and `endedReason`, and still returns `firstEnd: false`.
  - `outcomeFor(actions, endedReason, call?: { direction: 'inbound' | 'outbound'; callerSpoke: boolean })`: outbound with no actions and `callerSpoke` false → `'no_answer'`.
  - `jobSheetSchema` gains `resolved: z.boolean()`, described as `True if the caller got what they rang for, or what they wanted was booked or noted. False if they left before that.`
  - `BasicJobSheetWriter`: `resolved` is false only when `facts` is empty and either the caller said nothing or the last transcript line is the agent's and ends in `?`.
  - `summariseCall`: stores outcome `faq` instead of `abandoned` when the sheet says `resolved: true`. When the third attempt fails it stores the plain sheet and returns `'done'`.
  - `retryPendingSummaries` also stores the plain sheet for a call with 3 attempts whose last claim is over 10 minutes old.
- `buildJobSheetInput` adds the fact `The phone service did not report how this call ended.` for `'no-report'` calls.

- [ ] **Step 1: Write the failing tests**
  - A call started 61 minutes ago is closed and one started 59 minutes ago is not. A closed call with a booking gets outcome `booked` and, after `retryPendingSummaries`, one `call.summarised` event.
  - A late report fills in the transcript without a second event.
  - A writer that always throws: attempts 1 and 2 return `failed`, attempt 3 returns `done` with a plain sheet and one event. This replaces the old test that expected the third attempt to stay `failed`.
  - A call stuck at 3 attempts with an 11-minute-old claim gets the plain sheet.
  - `BasicJobSheetWriter` → `resolved`: false for an empty transcript; false when it ends `Shall I book that?`; true when it ends with the answer about parking; true when a message was taken.
  - A hung-up call whose sheet is resolved ends as `faq`; unresolved stays `abandoned`.
- [ ] **Step 2: Run** `npx vitest run src/core/voice src/voice`. Expected: FAIL.
- [ ] **Step 3: Implement.** In the `hang-up-mid-booking` scenario the agent's last line becomes `I have 9 o’clock with Sarah. Shall I book that?`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(voice): every call ends with a job sheet, and says if the caller was helped`.

### Task 4: Timing, opening hours and wording helpers

**Files:**
- Create: `src/core/opening.ts`, `src/core/notify/types.ts`, `src/core/notify/timing.ts`, `src/core/notify/format.ts`
- Test: `src/core/opening.test.ts`, `src/core/notify/timing.test.ts`, `src/core/notify/format.test.ts`

**Interfaces:**
- `opening.ts`:
  ```ts
  export type OpeningInput = { hours: { weekday: number; opens: string; closes: string }[]; closures: { startsAt: Date; endsAt: Date }[] }; // whole-business closures only
  export function loadOpening(db: Db, businessId: string): Promise<OpeningInput>;
  export function isOpenAt(o: OpeningInput, at: Date): boolean;          // opens <= at < closes
  export function nextOpenTime(o: OpeningInput, from: Date, latest: Date): Date | null; // `from` itself when open
  ```
- `types.ts`:
  ```ts
  export type MessageKind = 'client.booked' | 'client.moved' | 'client.cancelled' | 'client.reminder'
    | 'owner.call' | 'owner.weekly' | 'staff.sheet' | 'staff.booked' | 'staff.moved' | 'staff.cancelled' | 'staff.gone';
  export type Content = { to: string; fromName: string; replyTo: string | null; subject: string | null; text: string; html: string | null };
  export type Rendered = { send: Content } | { skip: string };
  /** ok:false means certainly not sent. Throwing means it is not known, so it is never retried. */
  export type SendResult = { ok: true; id: string } | { ok: false; retry: boolean; error: string };
  export interface MessageSender { name: string; send(c: Content, key: string): Promise<SendResult> }
  export type DialRequest = { callbackId: string; to: string; from: string; assistant: AssistantConfig };
  export interface Dialler { name: string; dial(r: DialRequest): Promise<{ ok: true; providerCallId: string | null } | { ok: false; error: string }> }
  export type Senders = { sms: MessageSender; email: MessageSender; dialler: Dialler };
  ```
- `timing.ts`:
  ```ts
  export const RETRY_MINUTES = [1, 5, 15, 40];
  export function textDueAt(now: Date, o: { urgent?: boolean; startsAt?: Date | null }): Date; // now, or 07:00 UK
  export function atUk(date: string, hour: number): Date;
  ```
- `format.ts`:
  ```ts
  export function smsText(head: string, tail?: string): string; // shortens head with "..." so the whole fits; the tail (a link or phone number) is never cut
  export function escapeHtml(s: string): string;
  export type EmailPart = { heading?: string; text?: string; list?: string[]; rows?: [string, string][]; link?: { label: string; url: string } };
  export function emailBody(title: string, parts: EmailPart[]): { text: string; html: string };
  ```

- [ ] **Step 1: Write the failing tests**
  - Opening: open at 09:00 exactly, closed at 17:00 exactly; Saturday 18:00 → Monday 09:00; a closure on Monday → Tuesday; null when nothing opens before `latest`; 09:00 stays 09:00 UK across the March and October clock changes.
  - `textDueAt`: 20:59 → now; 21:00 → 07:00 next day; 06:59 → 07:00 the same day; 23:00 urgent → now; 23:00 with a booking at 08:00 → now; 23:00 with a booking in 3 days → 07:00.
  - `smsText`: curly quotes, dashes and `…` become plain; `Zoë` becomes `Zoe` and keeps the 306 limit; an emoji name caps the text at 134; line breaks become spaces; a 500-character head with a link keeps the whole link and totals at most 306.
  - `emailBody`: `<b>Jane</b> & co` appears escaped in `html` and raw in `text`; empty parts are left out; the link appears in both.
- [ ] **Step 2: Run** `npx vitest run src/core/opening.test.ts src/core/notify`. Expected: FAIL (no modules).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notify): timing, opening hours and message formatting`.

### Task 5: Turning events into messages

**Files:**
- Create: `src/core/notify/queue.ts`
- Test: `src/core/notify/queue.test.ts`

**Interfaces:**
- Consumes: Task 1's tables and event payloads; `textDueAt`; `isUkMobile`.
- Produces: `processOutbox(db: Db, now: Date): Promise<number>`. Each event is handled in its own transaction (`FOR UPDATE SKIP LOCKED`), inserts messages with `onConflictDoNothing` on `key`, and sets `processedAt`. An event that throws is logged and left for the next run, and the others still go.
- Rows created (`groupKey` = event id; `key` = `${eventId}:${audience}:${staffId ?? ''}:${channel}`):

  | Event | Client | Staff (active, `sendJobSheets`) | Owner |
  |---|---|---|---|
  | `booking.created` | `client.booked` | by hand only: `staff.booked` | – |
  | `booking.rescheduled` | `client.moved` | by hand only: `staff.moved`; always `staff.gone` to `previousStaffId` when it changed | – |
  | `booking.cancelled` | `client.cancelled` | by hand only: `staff.cancelled` | – |
  | `call.summarised` | – | `staff.sheet` to each member with a booking in the call's actions | `owner.call` per channel switched on with an address |

  - "By hand" is `callId === null`. Staff get one row per contact they have (mobile, email).
  - Clients always get both an `sms` and an `email` row. One that can't be used is stored as `skipped` with `error` `No mobile number` or `No email address`.
  - `data` holds `startsAt` and `staffId` from the event, for the staleness check. `staff.sheet` holds `bookings: {id, startsAt, status}[]`, theirs only.
  - Call messages set `callId`, and `bookingId` to the first booking in the call's actions.
  - `dueAt`: `now` for clients and emails; `textDueAt(now, {urgent: sheet.urgency === 'urgent', startsAt})` for owner and staff texts.
- Also exports `insertMessage(tx, row)`, used by Task 8.

- [ ] **Step 1: Write the failing tests**
  - Each table row above, including: a call booking gives no `staff.booked`; a hand booking gives one; a move from Sarah to James by hand gives `staff.gone` for Sarah and `staff.moved` for James.
  - Running it twice, and two runs at once, create one set of rows.
  - A landline client: `sms` row `skipped`, `No mobile number`.
  - Half-finished settings: switches on with no addresses → no owner rows; an inactive ticked staff member → none; clients still served.
  - A call at 23:00: the owner's text is due 07:00 and the email now. An urgent sheet: both now.
  - A bad event (`bookingId` that doesn't exist) doesn't stop the next one.
  - Business B's staff and owner get nothing from business A's event.
- [ ] **Step 2: Run** `npx vitest run src/core/notify/queue.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** An event whose booking or call no longer exists is marked processed with no messages.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notify): queue messages from bookings and calls`.

### Task 6: Writing the messages

**Files:**
- Create: `src/core/notify/render.ts`
- Test: `src/core/notify/render.test.ts`

**Interfaces:**
- Consumes: Task 4's `types.ts` and `format.ts`, `displayPhone`, `formatDateTime`.
- Produces: `render(db: Db, m: Message, now: Date, baseUrl: string): Promise<Rendered>`. `owner.weekly` is added in Task 8.
- Skips, with these exact reasons: `The booking has changed since`; `The booking time has passed`; `No mobile number`; `No email address`; `The email address doesn't look right`; `Switched off`; `No longer exists`.
- Staleness: `client.booked`, `client.moved`, `client.reminder`, `staff.booked` and `staff.moved` need status `booked` and the same `startsAt` and `staffId` as `data`. `*.cancelled` needs status `cancelled`. `staff.gone` needs a different current `staffId`. `staff.sheet` needs at least one of its bookings unchanged.
- "Switched off" re-checks the owner's switch and address, and the staff member's tick and `active`, at sending time.
- Copy for texts (`{when}` = `Tue 5 Jan 09:00`, `{call}` = `To change it, call 01632 960001.`, or `To change it, please contact us.` without a number). `{service}` and `{where}` are left out for private businesses:

  | Kind | Text |
  |---|---|
  | `client.booked` | `{business}: you're booked for {service}, {when} with {staff}. {call}` |
  | `client.moved` | `{business}: your booking is now {when} with {staff}. {call}` |
  | `client.cancelled` | `{business}: your booking on {when} is cancelled. To book again, call {phone}.` |
  | `client.reminder` | `{business}: a reminder of your booking tomorrow, {when} with {staff}. {call}` |
  | `staff.booked` / `staff.sheet` | `New booking: {client}, {service}, {when}, {where}. {clientPhone}` |
  | `staff.moved` | `Moved: {client}, {service}, now {when}, {where}.` |
  | `staff.cancelled` | `Cancelled: {client}, {service}, {when}.` |
  | `staff.gone` | `No longer yours: {client}, {when}.` |
  | `owner.call`, with a booking | `{Booked\|Moved\|Cancelled}: {client}, {service}, {when} with {staff}, {where}. {link}` |
  | `owner.call`, otherwise | `{outcome label}: {headline}. {link}`; private: `{outcome label}: {client or phone}. {link}` |

  - `{where}` is the postcode found in the sheet's `where` or the client's address, else that text cut to 60 characters, else nothing.
  - A booking made in the call and cancelled since starts `Booked, since cancelled:`.
  - `staff.sheet` starts `Moved:` or `Cancelled:` when that is what the call did.
  - When a call-back is queued for the call, `owner.call` adds `We'll ring them back.` before the link.
- Emails: subject is the text's first clause. `owner.call` and `staff.sheet` have the headline, What they want, To do, Where, When, Details, We told them, and the client's name, phone, email and address. The owner's has a link to `/b/{slug}/calls/{callId}`; the staff one has none. If the call has bookings for more than one staff member, a staff email holds only that person's booking details, not the sheet. Private: client, when, staff, kind of call and, for the owner, the link.
- `fromName` is the business name. `replyTo` is `notifyEmail`.

- [ ] **Step 1: Write the failing tests:** the exact text for every table row, and:
  - A booking moved by hand between queueing and sending: `client.booked`, `client.reminder` and `staff.sheet` skip with `The booking has changed since`, and `client.moved` renders the new time.
  - Move there and back again: only the latest `client.moved` renders.
  - Cancelling a past booking → `The booking time has passed`.
  - For a private business with service `Sexual health screening`, answer `Reason: lump` and a full sheet: no kind, text or email, contains `Sexual`, `lump`, or the sheet's `wants`, `todo` or `headline`.
  - Client email `jane at gmail` → `The email address doesn't look right`.
  - A client called `<b>Jane</b>` is escaped in the HTML.
  - A call with bookings for Sarah and James: Sarah's email doesn't contain James's client, service or time.
  - A sheet from before this plan, without `resolved`, still renders.
- [ ] **Step 2: Run** `npx vitest run src/core/notify/render.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notify): job sheet, confirmation and reminder wording`.

### Task 7: Sending, retrying and flagging

**Files:**
- Create: `src/core/notify/send.ts`, `src/core/notify/senders.ts`
- Test: `src/core/notify/send.test.ts`

**Interfaces:**
- Consumes: `render`, `Senders`, `RETRY_MINUTES`.
- Produces:
  - `sendDue(db: Db, senders: Senders, now: Date, baseUrl: string): Promise<{ sent: number; failed: number; skipped: number }>`
  - `testSenders(): Senders` with `name: 'test'`; ids are `test-${key}`, and the dialler returns `providerCallId: null`
  - `getSenders(): Senders` by `MESSAGING_MODE`
- Behaviour:
  - Claims one message at a time (`queued`, due → `sending`, `claimedAt`, `attempts + 1`, `FOR UPDATE SKIP LOCKED`), so two runs never take the same one.
  - Before sending, stores the rendered `to`, `subject`, `text`, `html` on the row.
  - `ok` → `sent`. `retry` → back to `queued`, due after the next `RETRY_MINUTES`, or `failed` after the fifth attempt. `retry: false` → `failed`. A throw from the sender → `unsure`. A throw from `render` → treated as a retry, since nothing was sent.
  - `sending` for over 10 minutes → `unsure`.
  - When a `client.booked`, `client.moved` or `client.cancelled` message ends `failed` or `unsure`, and no message in its `groupKey` for the client is `sent`, `queued` or `sending`: add one inbox item, kind `message`, with the client linked: `We couldn't reach {client} about their booking on {when}. Please ring them on {phone}.`

- [ ] **Step 1: Write the failing tests** with a scripted fake sender
  - Two `sendDue` runs at once, 5 messages: the sender sees each key once.
  - Fails 4 times then works: due times are +1, +5, +15 and +40 minutes, final status `sent`. Fails 5 times: `failed`.
  - The sender throws → `unsure`, and a later run doesn't send it.
  - A row left `sending` 11 minutes ago → `unsure`, not sent.
  - Text failed but email sent → no inbox item. Both failed → exactly one, whose body has no service name.
  - A failed reminder → no inbox item.
  - A message changed between retries is skipped, not sent.
  - One message whose render throws doesn't stop the next.
  - `getSenders()` with `MESSAGING_MODE=live` throws `Live sending is not available yet`.
- [ ] **Step 2: Run** `npx vitest run src/core/notify/send.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notify): send once, retry, and flag what didn't arrive`.

### Task 8: Reminders and the weekly report

**Files:**
- Create: `src/core/notify/scheduled.ts`, `src/core/notify/report.ts`
- Modify: `src/core/notify/render.ts` (adds `owner.weekly`)
- Test: `src/core/notify/scheduled.test.ts`, `src/core/notify/report.test.ts`

**Interfaces:**
- Consumes: `insertMessage`, `atUk`, `isOpenAt`, `loadOpening`, `emailBody`.
- Produces:
  - `queueReminders(db: Db, now: Date): Promise<number>`: between 10:00 and 20:00 UK, for bookings tomorrow (UK date) with status `booked` and `timeSetAt` before today 10:00. `key` = `reminder:${bookingId}:${startsAtISO}:${channel}`; `data` = `{startsAt, staffId}` as in Task 5.
  - `queueWeeklyReports(db: Db, now: Date): Promise<number>`: on Mondays from 08:00, for businesses with `weeklyReport` on and a `notifyEmail`. `key` = `weekly:${businessId}:${mondayDate}`; `data` = `{weekStart}`, the Monday being reported on.
  - `weeklyReport(db: Db, businessId: string, weekStart: string): Promise<Report>`:
    ```ts
    export type WeekNumbers = { calls: number; booked: number; moved: number; cancelled: number; outsideHours: number };
    export type Report = { week: WeekNumbers; before: WeekNumbers; openLeads: number; openMessages: number; busiest: string[] };
    ```
    `calls` and `outsideHours` count inbound calls. Booked, moved and cancelled count outbox events by `createdAt`, so changes by hand are included. `openLeads` and `openMessages` are inbox items not done yet; `openMessages` includes callback requests. `busiest` is up to 3 entries such as `Tuesday 10:00–11:00 (4 calls)`.
  - Rendering skips with `Nothing happened that week` when calls, booked, moved and cancelled are all 0. Subject: `Your week: {calls} calls, {booked} bookings`. Each number is shown as `12 (9 the week before)`.

- [ ] **Step 1: Write the failing tests**
  - Reminders: 09:59 none, 10:00 two rows, run again at 10:01 none, 20:00 none (a sender that was down all day). Booked at 10:30 today for tomorrow: none. Booked last week and moved at 15:00 today to tomorrow: none, because the move message has just told them. Moved from tomorrow to Friday: reminded the day before Friday. Cancelled: none.
  - Clock changes: a booking on Sunday 28 March 2027 is reminded at 10:00 on Saturday (10:00Z), and one on Monday 29 March at 10:00 on Sunday (09:00Z).
  - Weekly: Monday 07:59 none; 08:00 one; again none; Tuesday none; switched off none.
  - Report numbers for a seeded fortnight, including a call at 23:30 on Sunday (inside the week) and one at 00:30 on Monday (outside it), and another business's calls left out.
  - An empty week skips. A private business's report contains no service names.
- [ ] **Step 2: Run** `npx vitest run src/core/notify`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notify): day-before reminders and weekly report`.

### Task 9: Calling back people who hang up

**Files:**
- Create: `src/core/notify/callbacks.ts`
- Modify: `src/core/notify/queue.ts` (calls `queueCallback` on `call.summarised`, before the owner's rows), `src/core/voice/agent-config.ts`
- Test: `src/core/notify/callbacks.test.ts`, `src/core/voice/agent-config.test.ts`

**Interfaces:**
- Consumes: `nextOpenTime`, `loadOpening`, `Dialler`, `buildAssistant`, `getSettings`.
- Produces:
  - `queueCallback(tx: Db, call: CallRow, now: Date): Promise<Callback | null>`: only when the call is inbound, `outcome` is `abandoned`, `endedReason` is `customer-ended-call`, `jobSheet.resolved === false`, the number is a valid `+44` number, `callBackHangUps` is on, and there has been no call-back to that number for this business in 24 hours that was `queued`, `dialling` or `done`. `dueAt` = the next open time from the end of the call + 5 minutes, within 48 hours of the call; none → no row.
  - `startCallbacks(db: Db, dialler: Dialler, now: Date, opts: { baseUrl: string; secret: string; model: string }): Promise<number>`: claims due rows (`queued` → `dialling`). It cancels with a `reason` when: `They rang again`, `Switched off`, `Too late to ring back` (over 48 hours) or `No phone number set`. If the business is now closed, it moves `dueAt` to the next opening. Otherwise it dials once: `ok` → `done`; anything else → `failed`, never retried. A row left `dialling` for 10 minutes → `failed`.
  - On `ok` with a `providerCallId`, inserts the call as `direction: 'outbound'`, `toNumber` = the business's number, `fromNumber` = the person's, and sets `resultCallId`. If the webhook got there first, it updates that row's direction (`onConflictDoUpdate`).
  - `buildAssistant` opts gain `callBack?: 'just-now' | 'earlier'`. `just-now` applies when dialling within 15 minutes of the call ending. First messages, exactly:
    - `Hi, this is {agent} from {business}. We got cut off a moment ago, so I'm ringing you back. Just so you know, calls are recorded. How can I help?`
    - `Hi, this is {agent} from {business}. You rang us earlier, so I'm ringing you back. Just so you know, calls are recorded. How can I help?`
  - With `callBack` set, the prompt adds: `RULE: You are ringing this person back because they rang earlier and hung up. Do not say what the earlier call was about unless they do: someone else may have answered.` and `RULE: If you reach voicemail, hang up without leaving a message.`

- [ ] **Step 1: Write the failing tests**
  - Hang-up at 10:00 → due 10:07 for a 2-minute call. At 16:57 on a day closing at 17:00 → 09:00 the next open day. Friday evening with the next opening on Monday, more than 48 hours away → no row.
  - No row for: resolved true, withheld, a non-UK number, an outbound call, switched off, `no-report`.
  - Three hang-ups in 10 minutes → one row. The same number hanging up on two businesses → one row each.
  - They ring back and book before it's due → `cancelled`, `They rang again`, and the dialler is not called.
  - The sender restarts at 19:00 with one due at 10:07 → moved to the next opening. Restarts 3 days later → `Too late to ring back`.
  - The dialler fails → `failed`, and the next run doesn't dial again. Two runs at once dial once.
  - The first message is `just-now` at 10 minutes and `earlier` the next morning. The prompt contains both rules and nothing from the earlier job sheet.
  - The outbound call's webhook finds the pre-made row and keeps `outbound`. An unanswered one ends as `no_answer` and queues no further call-back.
- [ ] **Step 2: Run** `npx vitest run src/core/notify src/core/voice`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notify): ring back callers who hang up before getting help`.

### Task 10: Running it

**Files:**
- Create: `src/core/notify/tick.ts`, `src/app/api/notify/route.ts`, `scripts/notify.ts`, `src/core/secret.ts`
- Modify: `src/voice/vapi.ts` (its `checkSecret` moves to `src/core/secret.ts` and is re-exported), `package.json` (`"notify": "tsx scripts/notify.ts"`), `.env.example`
- Test: `src/core/notify/tick.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type TickDeps = { db: Db; now: Date; writer: JobSheetWriter; store: RecordingStore; fetchFn: typeof fetch; senders: Senders };
  export type TickResult = { stuckCalls: number; jobSheets: number; recordings: number; events: number; reminders: number; reports: number; sent: number; failed: number; skipped: number; callBacks: number; errors: string[] };
  export async function runTick(d: TickDeps): Promise<TickResult>;
  export async function handleNotify(req: Request, deps: () => Promise<TickDeps>): Promise<Response>; // the route is a thin wrapper
  ```
  - Order: stuck calls, recordings, job sheets, outbox, reminders, weekly reports, send, call-backs. Each part is in its own try/catch, and a failure adds its name to `errors`.
  - `handleNotify`: `Authorization: Bearer ${NOTIFY_SECRET}`; 401 if wrong or unset; otherwise 200 with the result, or 500 with `errors` when any part failed.
  - `scripts/notify.ts`: runs once; `--watch` repeats every 60 seconds without overlapping; `--url http://localhost:3000` calls the web address instead. The local built-in database can only be opened by one program, so the script prints that hint when `DATABASE_URL` starts with `pglite:` and no `--url` is given.
- New env vars: `NOTIFY_SECRET`, `MESSAGING_MODE`.

- [ ] **Step 1: Write the failing tests**
  - One tick after a simulated `new-booking` with a job sheet waiting: `sent` counts the client's text, the owner's text and the owner's email; a second tick sends 0.
  - A writer that throws still lets the client's confirmation go, with `errors` empty (a failed job sheet is normal). A `fetchFn` that throws doesn't stop messages.
  - Force `processOutbox` to throw: reminders still go, and `errors` is `['events']`.
  - No `PUBLIC_BASE_URL` → rejects `PUBLIC_BASE_URL is not set`, and nothing changes.
  - `handleNotify`: 401 without a header, 401 when `NOTIFY_SECRET` is unset, 200 with the right one.
- [ ] **Step 2: Run** `npx vitest run src/core/notify/tick.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run src/core src/voice`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(notify): one command and web address to run it`.

### Task 11: What people see

**Files:**
- Create: `src/core/notify/view.ts`, `src/components/booking/Messages.tsx`, `src/app/admin/outbox/page.tsx`
- Modify: `src/components/booking/BookingPanel.tsx`, `src/app/b/[businessSlug]/calendar/booking/[bookingId]/page.tsx`, `src/app/b/[businessSlug]/calls/page.tsx`, `src/app/b/[businessSlug]/calls/[callId]/page.tsx`, `src/core/calls.ts` (`listCalls` returns `direction`), `src/app/admin/layout.tsx`
- Test: `src/core/notify/view.test.ts`, `src/components/booking/BookingPanel.test.tsx`

**Interfaces:**
- Produces:
  ```ts
  export type MessageView = { id: string; label: string; status: string; at: Date; reason: string | null; text: string | null };
  export function bookingMessages(db: Db, user: SessionUser, businessId: string, bookingId: string): Promise<MessageView[]>;
  export function clientNotice(c: { name: string; phone: string; email: string | null }): string;
  export function testOutbox(db: Db, q: { businessId?: string }): Promise<{ messages: (Message & { businessName: string })[]; callbacks: (Callback & { businessName: string })[] }>; // newest 100 of each
  ```
  - `label`, for example `Confirmation · text to 07700 900123`. `status`: `Waiting`, `Sent`, `Not delivered`, `Not sent`, `May not have arrived`.
  - `text` is filled for client messages. For owner and staff messages it is filled only when the user has `viewCalls`.
  - `clientNotice`: `Jane will be told by text and email.` / `by text.` / `by email.` / `Jane can't be texted or emailed, so please ring them.` The cancel box uses it in place of the fixed sentence.
  - The Calls list and call page show `Call-back` for outbound calls.
  - `/admin/outbox` (`requireFounder`, linked as "Test outbox"): a business filter; texts shown as they'd be read; emails in `<iframe sandbox="" srcDoc>`; call-backs listed as `Would have rung 07700 900999 at …`.

- [ ] **Step 1: Write the failing tests**
  - `bookingMessages`: a staff user gets the owner's row with `text: null` and the client's with text; an owner gets both; another business's booking gives nothing.
  - `clientNotice`: all four sentences.
  - `testOutbox`: filtered by business, newest first.
  - `BookingPanel`: renders the Messages section with `Not delivered` and its reason; the cancel box shows the notice passed in.
- [ ] **Step 2: Run** `npx vitest run src/core/notify/view.test.ts src/components`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): what was sent, and the founder's test outbox`.

### Task 12: Simulated calls, browser test, docs and full check

**Files:**
- Modify: `src/voice/sim.ts`, `src/voice/scenarios/index.ts`, `src/voice/scenarios.test.ts`, `scripts/seed.ts`, `playwright.config.ts`, `e2e/owner-journey.spec.ts`, `README.md`
- Create: `src/voice/notify-scenarios.test.ts`

**Interfaces:**
- `Scenario` gains `outbound?: true`: `playScenario` then sends no `assistant-request`.
- New scenarios: `happy-hang-up` (asks about parking, gets the answer, hangs up), `rings-again` (a completed booking from the same number as `hang-up-mid-booking`), `call-back-books` (outbound; books on the call-back). `sim-call` leaves outbound ones out of its list, since they need a call-back to attach to.
- Seed: Demo Salon gets `notifyMobile '+447700900001'`, `notifyEmail 'owner@example.com'`; Sarah gets `mobile '+447700900002'`, `email 'sarah@example.com'`, `sendJobSheets true`.
- Playwright env: `NOTIFY_SECRET: 'test-notify'`, `MESSAGING_MODE: 'test'`.

- [ ] **Step 1: Write the failing tests** in `notify-scenarios.test.ts`: play each scenario through `handleVoice`, run ticks with a set clock and `testSenders`, and compare the whole list of `(audience, channel, kind, status)`
  - Every existing scenario, as a table: for example `new-booking` → client text sent, client email skipped, owner text and email sent, Sarah's text and email sent; `faq` → owner text and email only; `forged` and `unknown-number` → nothing.
  - `hang-up-mid-booking` → a call-back; then `call-back-books` on it → an outbound call, a booking, a client confirmation and one more owner message.
  - `happy-hang-up` → no call-back. `hang-up-mid-booking` then `rings-again` → call-back cancelled.
  - The same table with the business private → no message text contains `Cut & colour`.
- [ ] **Step 2: Write the failing browser test** `'the owner's job sheet email appears in the test outbox'`: play `new-booking`, call `/api/notify` until it reports something sent, sign in as founder, open Test outbox, and expect the email's frame to contain the caller's name and the text list to contain `Booked:`. Then sign in as staff and expect `/admin/outbox` to give 404.
- [ ] **Step 3: Run** `npx vitest run src/voice` and `npx playwright test --trace off`. Expected: the new tests FAIL.
- [ ] **Step 4: Implement**, then update the README: what gets sent and when, trying it locally (`npm run dev`, `npm run sim-call new-booking`, `npm run notify -- --url http://localhost:3000`, open Test outbox), the new env vars, and the call-back rules. `summaries:retry` stays, with a note that the notify command now does the same job.
- [ ] **Step 5: Full verification:** `npx vitest run`, `npx playwright test --trace off`, `npx tsc --noEmit`, `npx eslint .`, `npx next build`. Expected: all pass, 0 lint problems, build exit 0.
- [ ] **Step 6: Commit** `test(notify): simulated calls checked against the test outbox, and docs`.
