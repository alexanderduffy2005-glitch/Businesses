# Billing and Data Protection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The founder can put a business on a monthly plan with extra minutes, see who has paid, and show that callers' personal data has an end date, can be downloaded and can be deleted, all in a test mode that charges nobody.

**Architecture:** Our own database counts minutes and owns the billing months. A small `Payments` interface takes the money, and reports back through one event handler that is safe to call twice or out of order. The existing minute-by-minute tick gains three parts: billing dates and notices, sending extras, and a nightly clean-up. Deleting a person is one shared routine used by the client page, the call page and the clean-up.

**Tech Stack:** The existing app in `receptionist/`: Next.js 16 App Router, TypeScript strict, Drizzle + Postgres/PGlite, Zod 4, `@date-fns/tz`, Vitest, Playwright. One new package: `fflate` (zip files; MIT, no dependencies of its own).

**Spec:** `docs/superpowers/specs/2026-12-28-billing-compliance-design.md`

## Global Constraints

- Paths are relative to `receptionist/`. Code comments, commits and UI copy never name an AI model.
- British English. All dates and billing months are UK dates (`Europe/London`), stored as `date` strings (`YYYY-MM-DD`). End dates are exclusive in the database and inclusive on screen.
- Money is whole pence in `integer` columns. Never a decimal, never a float.
- **Nobody is charged.** `PAYMENTS_MODE` unset or `test` gives the test payments. Any other value throws `Live payments are not available yet`. That error never stops messages being sent.
- Counted: every inbound call, and outbound calls whose outcome is not `no_answer`. Seconds are summed for the month, then rounded up once. A call belongs to the billing month it started in.
- Unused minutes never carry over. Nothing is charged for calls during a trial.
- A price change starts from the next billing month. Ending a plan takes effect at the end of the paid month.
- Extras are added once per billing month, under the key `extras:<periodId>`.
- VAT is off by default. When on, prices read "+ VAT" and VAT is `Math.round(net * 0.2)`.
- A failed payment never stops a call. Only **Pause phone line** or closing the business does.
- Owner emails about billing: 80% and 100% of minutes, once each per month; failed payment on day 0, 7 and 14 while still unpaid.
- Kept for: recordings 90 days (30–365 per business); callers who never became clients 12 months; message wording 90 days; access record 12 months; a closed business 30 days. Invoices are never deleted.
- Staff logins never see billing, downloads, deletion or the access record.
- Every function that reads or writes business data takes `businessId`, or works on a row that carries it.
- Every legal document starts "Draft: have a solicitor check this". No screen or document says "compliant".

## Review Focus

1. **Paying twice:** the owner double-clicks Pay, uses two tabs, or the same payment news arrives twice or late. Expect one subscription, one bill per month, and a paid bill that never turns back to failed. *(Task 3)*
2. **The app being down over a month end, or for several months.** Expect every missed month to be made, at the right price, with its extras billed once. *(Task 2)*
3. **Shared phones and other people's calls:** someone changes a friend's booking from their own phone, or a couple share a number. Expect deleting the friend to remove that call's words too, and nobody else's record. *(Task 8)*
4. **What people type:** `£99`, `99.999`, `-5`, `25p`; a name confirmed as ` emma o’neill `. Expect sensible prices, a clear error, and a match that ignores case, spaces and curly apostrophes. *(Tasks 1, 8)*
5. **A business with no owner email or login.** Expect the founder to be told so when sending a payment link, and nothing else to break. *(Task 5)*

---

## File Structure

| File | Responsibility |
|---|---|
| `src/db/schema.ts`, `drizzle/0006_billing_privacy.sql` | New columns and tables |
| `src/core/billing/money.ts`, `dates.ts` | Pence and VAT; adding months, naming date ranges |
| `src/core/billing/usage.ts` | Minutes used between two dates |
| `src/core/billing/periods.ts` | Starting, closing and billing each month |
| `src/core/billing/payments.ts`, `test-payments.ts` | The payments interface; the pretend version |
| `src/core/billing/events.ts`, `webhook.ts` | Applying payment news once; checking its signature |
| `src/core/billing/plans.ts` | Setting, changing and ending a plan; the payment link |
| `src/core/billing/notices.ts`, `emails.ts` | Which billing emails are due; what they say |
| `src/core/billing/view.ts` | What the owner and founder screens show |
| `src/core/privacy/erase.ts` | Deleting a client, a caller, a set of calls |
| `src/core/privacy/access-log.ts` | Recording and listing who opened what |
| `src/core/privacy/export.ts` | The download files |
| `src/core/privacy/retention.ts` | The nightly clean-up |
| `src/core/privacy/closing.ts` | Closing, reopening and removing a business |
| `src/core/go-live.ts` | The ready-to-go-live list |
| `src/app/b/[businessSlug]/billing/` | Owner's billing page and the pretend payment page |
| `src/app/admin/company/page.tsx` | Founder's company name and VAT |
| `src/app/privacy/[businessSlug]/page.tsx` | Public privacy page |
| `docs/legal/` | Three drafts |

---

### Task 1: Data, money and dates

**Files:**
- Modify: `src/db/schema.ts`, `src/core/access.ts`, `src/core/setup.ts`
- Create: `drizzle/0006_billing_privacy.sql` (`npx drizzle-kit generate --name billing_privacy`), `src/core/billing/money.ts`, `src/core/billing/dates.ts`
- Test: `src/core/billing/money.test.ts`, `src/core/billing/dates.test.ts`, `src/core/access.test.ts`, `src/core/setup.test.ts`

**Interfaces:**
- Produces, in `schema.ts`:
  - `businesses`: `phonePausedAt tz`, `closedAt tz`, `recordingDays integer not null default 90`, `privacyContact text`, `handlesHealth boolean not null default false`, `agreementSignedOn date`, `privacyLinkedOn date`, `dpiaDoneOn date`
  - `calls`: `erasedAt tz` (set when its personal details are removed)
  - enum `message_audience` gains `'founder'`; new enum `subscription_status`: `awaiting`, `trial`, `active`, `ended`; new enum `invoice_status`: `open`, `paid`, `failed`, `void`
  - `company`: `id integer primary key default 1`, `name text not null default ''`, `vatRegistered boolean not null default false`
  - `subscriptions`: `id`, `businessId` (cascade), `status` default `awaiting`, `monthlyPence`, `includedMinutes`, `extraPence`, `trialDays` default 0, `nextMonthlyPence`, `nextIncludedMinutes`, `nextExtraPence` (nullable, all set or none), `anchorOn date` (first day of the first paid month), `endsOn date`, `providerCustomerId`, `providerSubscriptionId unique`, `createdAt`; unique index on `businessId` where `status <> 'ended'`
  - `billingPeriods`: `id`, `subscriptionId` (cascade), `businessId` (cascade), `seq integer` (0 = trial), `startsOn date`, `endsOn date`, `monthlyPence`, `includedMinutes`, `extraPence`, `usedSeconds`, `extraMinutes`, `extrasPence` (null until closed), `extrasSentAt tz`, `invoiceId uuid` (the bill the extras went on); unique (`subscriptionId`, `startsOn`)
  - `invoices`: `id`, `businessId` (**set null**), `businessName text not null`, `subscriptionId` (**set null**), `providerInvoiceId unique`, `number`, `status`, `lines jsonb InvoiceLine[]`, `vatPence`, `totalPence`, `issuedAt tz`, `paidAt tz`, `firstFailedAt tz`, `lastEventAt tz`, `url`
  - `paymentEvents`: `id text primary key`, `type`, `receivedAt`
  - `accessLog`: `id`, `businessId` (cascade), `userId` (set null), `userName`, `action text`, `targetId uuid`, `createdAt`; index (`businessId`, `createdAt`)
  - `jobRuns`: `name text primary key`, `lastRunOn date not null`
  - types `InvoiceLine = { description: string; pence: number; key?: string }`, `Subscription`, `BillingPeriod`, `Invoice`
- Produces, in `access.ts`: `'viewBilling'` now also for owners; new action `'managePersonalData'` for founder and owner.
- Produces, in `setup.ts`: `BusinessPatch` accepts `recordingDays` (int 30–365, "Keep recordings for 30 to 365 days"), `privacyContact` (trimmed, max 200, nullable), `handlesHealth`, `agreementSignedOn`, `privacyLinkedOn`, `dpiaDoneOn` (`YYYY-MM-DD` or null). `OWNER_FIELDS` gains `recordingDays` and `privacyContact` only.
- Produces, in `money.ts`: `formatPence(p: number): string`, `perMinute(p: number): string`, `parsePounds(s: string): number | null`, `parsePence(s: string): number | null`, `vatOn(net: number, registered: boolean): number`
- Produces, in `dates.ts`: `addMonths(date: string, n: number): string`, `dateRange(startsOn: string, endsOn: string): string`, `lastDay(endsOn: string): string`

- [ ] **Step 1: Write the failing tests**

```ts
// money.test.ts
it('shows pounds, with pence only when there are some', () => {
  expect([9900, 10950, 5, 0].map(formatPence)).toEqual(['£99', '£109.50', '£0.05', '£0']);
  expect([25, 120].map(perMinute)).toEqual(['25p', '£1.20']);
});
it('reads what people type', () => {
  expect(['99', '£99', ' £1,250.50 ', '99.5'].map(parsePounds)).toEqual([9900, 9900, 125050, 9950]);
  expect(['', '-5', '99.999', 'free', '1e3'].map(parsePounds)).toEqual([null, null, null, null, null]);
  expect(['25', '25p', ' 0 ', '£0.25'].map(parsePence)).toEqual([25, 25, 0, null]);
});
it('adds VAT to the nearest penny, only when registered', () => {
  expect([vatOn(9900, true), vatOn(1053, true), vatOn(9900, false)]).toEqual([1980, 211, 0]);
});
// dates.test.ts
it('a plan started on the 31st bills on the last day of shorter months, then goes back', () => {
  expect([1, 2, 3, 13].map((n) => addMonths('2027-01-31', n))).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2028-02-29']);
});
it('names a range the way people say it', () => {
  expect(dateRange('2027-01-01', '2027-02-01')).toBe('1–31 January');
  expect(dateRange('2027-01-15', '2027-02-15')).toBe('15 January–14 February');
  expect(dateRange('2027-12-15', '2028-01-15')).toBe('15 December 2027–14 January 2028');
});
// access.test.ts: add 'managePersonalData' to the table: founder true, owner true, staff false; viewBilling: owner true
// setup.test.ts
it('an owner may change how long recordings are kept, within limits, but not the go-live list', async () => {
  // recordingDays 30 and 365 save; 29 and 366 throw /30 to 365/; handlesHealth and agreementSignedOn throw ForbiddenError; the founder may set both
});
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/billing src/core/access.test.ts src/core/setup.test.ts` — Expected: FAIL, modules and fields missing.
- [ ] **Step 3: Change the schema, generate the migration, write the two helpers and the setup fields.** `addMonths` always counts from the date it is given and clamps to the month's last day.
- [ ] **Step 4: Run them again.** Expected: PASS. Then `npx tsc --noEmit` — Expected: no output.
- [ ] **Step 5: Commit** `feat(billing): tables, money and billing dates`

---

### Task 2: Minutes and billing months

**Files:**
- Create: `src/core/billing/usage.ts`, `src/core/billing/periods.ts`
- Test: `src/core/billing/usage.test.ts`, `src/core/billing/periods.test.ts`

**Interfaces:**
- Consumes: Task 1 tables and dates; `each` from `src/core/run.ts`; `localDate`, `localDateTime`, `addDays` from `src/core/time.ts`.
- Produces:
  - `usedSeconds(db: Db, businessId: string, p: { startsOn: string; endsOn: string }): Promise<number>`
  - `toMinutes(seconds: number): number` (rounded up)
  - `startSubscription(tx: Db, subscriptionId: string, on: string): Promise<void>`: `awaiting` → `trial` or `active`; sets `anchorOn` and adds the first period (`seq` 0 for a trial, otherwise 1). Does nothing for any other status.
  - `currentPeriod(db: Db, businessId: string, now: Date): Promise<{ sub: Subscription; period: BillingPeriod } | null>`
  - `rollPeriods(db: Db, now: Date): Promise<number>`: adds every period now due; the next prices move into the subscription when a paid period starts and the `next…` columns are cleared; `trial` → `active`; at `endsOn` the status becomes `ended` and no period is added.
  - `closePeriods(db: Db, now: Date): Promise<number>`: for each finished period with `extrasPence` null, stores `usedSeconds`, `extraMinutes` and `extrasPence`. Waits while a call that started in it is still `in_progress`. A trial period stores 0 extras.

- [ ] **Step 1: Write the failing tests**

```ts
// usage.test.ts (periods 2027-01-01 to 2027-02-01 unless said)
it('counts answered calls and answered call-backs, by when they started', async () => {
  // inbound 100s on 31 Jan 23:59:30 UK → counted; inbound on 1 Feb 00:00 → not; outbound 'faq' 50s → counted; outbound 'no_answer' 20s → not
  // another business's 500s → not
  expect(await usedSeconds(db, biz, JAN)).toBe(150);
});
it('follows UK time when the clocks change', async () => {
  // period 2027-03-01 to 2027-04-01: a call at 2027-03-31T22:59:59Z counts, one at 2027-03-31T23:00:00Z (midnight UK) does not
});
it('rounds up once', () => expect([0, 1, 60, 61, 18000].map(toMinutes)).toEqual([0, 1, 1, 2, 300]));

// periods.test.ts
it('a plan with no trial starts its first paid month that day', …); // startSubscription(sub, '2027-01-31') → active, seq 1, 2027-01-31 → 2027-02-28
it('a trial comes first, and the paid months count from the day it ends', …); // 14 days from 2027-01-01 → seq 0 to 2027-01-15; next seq 1 to 2027-02-15; anchorOn 2027-01-15
it('starting twice changes nothing', …);
it('after months of downtime, every month is made, at the right price', async () => {
  // active from 2027-01-01 at £99/300/25p, next price £120/300/30p; rollPeriods at 2027-04-10 → 3 new periods
  // seq 2, 3 and 4 all at 12000/300/30; the first keeps 9900/300/25; running again → 0
});
it('two runs at once make each month once', …); // Promise.all of two rollPeriods → 4 periods in total
it('a plan told to end stops at the end of the paid month', …); // endsOn 2027-02-01 → status ended, no February period
it('works out the extras once the month is over', async () => {
  // 300 included at 25p: exactly 18000s → 0 extra, £0; 18001s → 1 extra, 25p; 342 minutes → 42 extra, 1050
  // a period ending today is closed; one ending tomorrow is not; running again does not recount after a call is added
});
it('waits for a call still going on at midnight', …); // in_progress call started 23:58 on the last day → not closed; ended → closed with its seconds
it('charges nothing extra for a trial', …); // 600 minutes in a trial → extraMinutes 0, extrasPence 0
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/billing` — Expected: FAIL, modules missing.
- [ ] **Step 3: Implement both files.** Lock the subscription row (`for('update')`) while adding periods, and insert with `onConflictDoNothing`. Period `seq` n ends on `addMonths(anchorOn, n)`.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): count minutes and keep billing months`

---

### Task 3: Payments interface, pretend payments and payment news

**Files:**
- Create: `src/core/billing/payments.ts`, `src/core/billing/test-payments.ts`, `src/core/billing/events.ts`, `src/core/billing/webhook.ts`, `src/app/api/payments/route.ts`
- Test: `src/core/billing/events.test.ts`, `src/core/billing/webhook.test.ts`

**Interfaces:**
- Consumes: Task 2 `startSubscription`; Task 1 `vatOn`, `company`.
- Produces, in `payments.ts`:

```ts
export type InvoiceNews = { providerInvoiceId: string; number: string | null; status: 'open' | 'paid' | 'failed' | 'void';
  lines: InvoiceLine[]; vatPence: number; totalPence: number; issuedAt: Date; url: string | null };
export type PaymentEvent = { id: string; at: Date; subscriptionId: string } & (
  | { type: 'subscribed'; providerCustomerId: string; providerSubscriptionId: string }
  | { type: 'invoice'; invoice: InvoiceNews }
  | { type: 'ended' });
export interface Payments {
  name: string;
  /** The page where the owner enters a card. Asking twice for one subscription must not create two. */
  startCheckout(r: { subscriptionId: string; email: string; monthlyPence: number; trialDays: number; vat: boolean; returnUrl: string }): Promise<{ url: string }>;
  cardPage(r: { providerCustomerId: string; returnUrl: string }): Promise<{ url: string }>;
  changePrice(r: { providerSubscriptionId: string; monthlyPence: number; from: string }): Promise<void>;
  /** On the open bill if there is one, otherwise the next; final = no next bill, so bill it now. The same key adds it once. */
  addExtras(r: { providerSubscriptionId: string; key: string; description: string; pence: number; vat: boolean; final: boolean }): Promise<void>;
  endPlan(r: { providerSubscriptionId: string; when: 'now' | 'period-end' }): Promise<void>;
  /** The news in a webhook request, or null if the signature is wrong or it is not something we use. */
  readEvent(rawBody: string, signature: string | null, now: Date): PaymentEvent | null;
}
export function getPayments(): Payments; // throws 'Live payments are not available yet' unless PAYMENTS_MODE is unset or 'test'
```
  - `checkSignature(rawBody: string, header: string | null, secret: string | undefined, now: Date): boolean`: Stripe's scheme. Header `t=<unix seconds>,v1=<hex>`, HMAC-SHA256 of `<t>.<rawBody>`, compared in constant time, refused when more than 5 minutes from `now`. Several `v1` values are allowed.
- Produces, in `test-payments.ts`: `testPayments(): Payments` (`startCheckout` and `cardPage` return `${returnUrl}/test-payment`; the rest succeed and do nothing; `readEvent` checks `PAYMENTS_WEBHOOK_SECRET` and parses the event with Zod) and `playPayment(db: Db, businessId: string, what: 'sign-up' | 'paid' | 'failed', now: Date): Promise<'done' | 'repeat' | 'ignored'>`. The pretend bill's id is `test-<periodId>`. Its lines are the monthly fee plus every closed period with extras and no `invoiceId`, each with its key. `sign-up` sends `subscribed`, then a paid bill if there is no trial.
- Produces, in `events.ts`: `applyPaymentEvent(db: Db, e: PaymentEvent): Promise<'done' | 'repeat' | 'ignored'>`, one transaction including the `payment_events` row, with the subscription locked.
- Produces, in `webhook.ts`: `handlePaymentWebhook(req: Request, d: { db: Db; payments: Payments; now: Date }): Promise<Response>`: 400 on a bad signature, 200 otherwise, 500 if applying throws.

- [ ] **Step 1: Write the failing tests**

```ts
// events.test.ts
it('signing up starts the plan once, however many times the news arrives', async () => {
  // same event twice → 'done', 'repeat'; a second 'subscribed' with a new id and another providerSubscriptionId → 'ignored', first ids kept, one period
});
it('a paid bill never goes back to failed', …); // paid at 10:05, then failed at 10:00 and failed at 10:10 → stays paid; one invoice row
it('failed then paid keeps when it first failed', …); // failed Mon, failed Wed, paid Thu → status paid, firstFailedAt Mon, paidAt Thu
it('older news does not overwrite newer', …); // open at 10:05 then failed at 10:01 → open
it('a bill that arrives before the sign-up news is kept', …); // invoice first, then subscribed → both stored, plan active
it('marks which month\'s extras a bill included', …); // line key 'extras:<periodId>' → that period's invoiceId is set; a key from another business is ignored
it('news about a plan we do not have is ignored, not an error', …); // 'ignored', nothing stored but the event
it('if applying fails, the same news can be sent again', …); // breakRow on invoices → throws, no payment_events row
it('pressing Pay twice makes one plan and one bill', …); // two playPayment 'sign-up' at once → one period, one invoice of 9900, or 11880 with VAT on
it('refuses to run in any other mode', …); // vi.stubEnv('PAYMENTS_MODE','live') → getPayments throws 'Live payments are not available yet'
// webhook.test.ts
it('accepts correctly signed news and refuses everything else', async () => {
  // good → 200 and applied; no header, wrong secret, changed body, 6 minutes old, no secret set → 400 and nothing stored
});
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/billing` — Expected: FAIL, modules missing.
- [ ] **Step 3: Implement.** An invoice is updated only if `e.at` is later than `lastEventAt`, and never from `paid` to anything but `void`. `ended` sets status `ended` and moves the current period's `endsOn` to the day after that UK date, so that day's calls still count.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): payments interface, pretend payments and safe payment news`

---

### Task 4: Setting, changing and ending a plan; billing the extras

**Files:**
- Create: `src/core/billing/plans.ts`
- Modify: `src/core/billing/periods.ts`
- Test: `src/core/billing/plans.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3; `insertMessage` from `src/core/notify/queue.ts`; `ValidationError` from `src/core/setup.ts`.
- Produces:
  - `type PlanInput = { monthlyPence: number; includedMinutes: number; extraPence: number; trialDays: number }`
  - `liveSubscription(db: Db, businessId: string): Promise<Subscription | null>`
  - `setPlan(db: Db, payments: Payments, actor: SessionUser, businessId: string, input: PlanInput): Promise<Subscription>`: founder only. Limits: fee 100–1,000,000 pence, minutes 0–100,000, extra 0–500 pence, trial 0–90 days.
  - `endPlan(db: Db, payments: Payments, actor: SessionUser, businessId: string, now: Date, when?: 'now' | 'period-end'): Promise<void>`
  - in `periods.ts`: `sendExtras(db: Db, payments: Payments, now: Date): Promise<number>`: for closed periods with `extrasPence > 0` and no `extrasSentAt`.

- [ ] **Step 1: Write the failing tests**

```ts
it('only the founder sets a plan, within sensible limits', …); // owner → ForbiddenError; fee 0 → ValidationError 'Enter a monthly fee of at least £1'
it('before the owner has paid, changes apply straight away', …); // awaiting: setPlan twice → one row, latest figures, no message
it('after that, they wait for the next billing month and the owner is told', async () => {
  // active: setPlan(£120/300/30p) → monthlyPence still 9900, next* set, payments.changePrice called once with from = current period's endsOn, one 'owner.price-change' email queued
  // setting it back to the current figures clears next*; setting the same thing twice queues one email per real change
});
it('ending waits for the paid month', …); // active → endsOn = period end, payments.endPlan 'period-end'; status still active
it('ending before a card was entered ends at once', …);
it('ending during a trial means nothing is ever charged', …); // rollPeriods after the trial → ended, no paid period
it('a plan that is ending cannot be changed', …); // ValidationError 'This plan ends on 31 January. You can set up a new one after that.'
it('a new plan can follow one that ended', …);
it('extras go on the bill once', async () => {
  // January 342 of 300 at 25p, closed: sendExtras → addExtras called with
  // { key: `extras:${id}`, description: '42 extra minutes, 1–31 January, at 25p', pence: 1050, final: false }; again → 0 calls
  // when addExtras throws, extrasSentAt stays null, other businesses are still billed, and the next run uses the same key and amount
});
it('the last month\'s extras are billed after the plan ends', …); // status ended → final: true
it('ending now still counts today\'s calls', …); // endPlan 'now' at 15:00 → status ended, period endsOn = tomorrow; closed and billed by the first run tomorrow
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/billing/plans.test.ts` — Expected: FAIL, module missing.
- [ ] **Step 3: Implement.** Call the payments service after the database change is saved, never inside its transaction. If `changePrice` fails, the `next…` columns are put back and the error is shown.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): plans, price changes and extra minutes`

---

### Task 5: Billing emails and the minute-by-minute run

**Files:**
- Create: `src/core/billing/notices.ts`, `src/core/billing/emails.ts`, `src/core/notify/words.ts` (moves `Skip`, `Words`, `Ctx` out of `render.ts` so both can use them)
- Modify: `src/core/notify/types.ts`, `render.ts`, `view.ts`, `tick.ts`, `src/app/api/notify/route.ts`, `scripts/notify.ts`, `src/core/billing/plans.ts`
- Test: `src/core/billing/notices.test.ts`, `src/core/notify/tick.test.ts`

**Interfaces:**
- Consumes: Tasks 2–4; `emailBody` parts from `src/core/notify/format.ts`.
- Produces:
  - `MessageKind` gains `owner.payment-link`, `owner.price-change`, `owner.minutes-80`, `owner.minutes-100`, `owner.payment-failed`, `founder.payment-failed`, `owner.closing` (used in Task 12). `KINDS` labels: "Payment link", "Price change", "80% of minutes used", "All minutes used", "Payment failed", "Payment failed", "Account closing". `messageLabel` shows "the founder" for that audience.
  - `billingEmail(db: Db, businessId: string): Promise<string | null>`: `notifyEmail`, else the first owner login's email, else null. Owner billing emails go there whatever `notificationPrefs` says. Founder emails go to every founder login, one message each (`data.to`).
  - `sendPaymentLink(db: Db, actor: SessionUser, businessId: string, now: Date): Promise<void>` in `plans.ts`: `awaiting` only; with no address, ValidationError "Add an email address for the owner first".
  - `queueBillingNotices(db: Db, now: Date): Promise<number>`: keys `minutes:<periodId>:80|100` and `payment-failed:<invoiceId>:0|7|14:<audience or user id>`
  - `billingWords(c: Ctx): Promise<Words>`
  - `TickDeps.payments: () => Payments`; `TickResult` gains `billing: number` and `extras: number`
- Tick order: stuckCalls, reminders, reports, **billing** (`rollPeriods`, `closePeriods`, `queueBillingNotices`), send, callBacks, jobSheets, **extras** (`sendExtras`), recordings.

Every email links to `<base>/b/<slug>/billing`, never to a payment page: those links expire. Subjects:

| Kind | Subject |
|---|---|
| `owner.payment-link` | Set up payment for your AI receptionist |
| `owner.price-change` | Your plan changes on 1 February |
| `owner.minutes-80` | You've used 240 of your 300 minutes |
| `owner.minutes-100` | You've used all 300 of your minutes *(body: calls are still answered; each extra minute costs 25p)* |
| `owner.payment-failed` | Your payment of £99 didn't go through *(body: your phone line is still working)* |
| `founder.payment-failed` | Payment failed: Demo Salon, £99 |

- [ ] **Step 1: Write the failing tests**

```ts
// notices.test.ts
it('tells the owner at 80% and 100%, once each a month', async () => {
  // 239 min → none; 240 → 80%; run again → none; 300 → 100%; next month 240 → 80% again
  // from 0 straight to 310 → only the 100% email
});
it('says nothing about minutes in a trial, or when none are included', …);
it('chases a failed payment on day 0, 7 and 14, and tells the founder each time', async () => {
  // firstFailedAt 4 Jan 10:00 → owner + founder now; 11 Jan 10:00 → again; 18 Jan → again; 25 Jan → nothing
  // paid on 9 Jan → nothing more; an email already queued when it was paid is skipped with 'It has been paid'
});
it('after an outage sends only the latest reminder', …); // first run on 12 Jan → only the day-7 pair
it('goes to the owner\'s login when no address is set, even with job-sheet emails off', …);
it('with nobody to email, the founder is still told and nothing breaks', …);
it('the payment link needs an address, and can be sent again', …);
it('VAT is mentioned only when it is charged', …); // vatRegistered → '£99 + VAT'
it('a price change that was undone is not announced', …); // skip 'The price has changed since'
// tick.test.ts
it('billing runs with everything else, and payments being switched wrongly never stops messages', async () => {
  // payments: () => { throw } → errors ['extras'], messages still sent
});
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/billing src/core/notify` — Expected: new tests FAIL, old ones pass.
- [ ] **Step 3: Implement.** Subject lines are built from the figures at sending time.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(billing): billing emails and dates in the regular run`

---

### Task 6: Billing screens

**Files:**
- Create: `src/core/billing/view.ts`, `src/app/b/[businessSlug]/billing/page.tsx`, `src/app/b/[businessSlug]/billing/actions.ts`, `src/app/b/[businessSlug]/billing/test-payment/page.tsx`, `src/app/admin/company/page.tsx`, `src/components/settings/PlanForm.tsx`, `src/lib/safe-next.ts`
- Modify: `src/app/b/[businessSlug]/layout.tsx`, `src/app/admin/page.tsx`, `src/app/admin/layout.tsx`, `src/app/admin/[businessId]/page.tsx`, `src/lib/settings-actions.ts`, `src/app/login/actions.ts`, `src/app/login/page.tsx`
- Test: `src/core/billing/view.test.ts`, `src/lib/safe-next.test.ts`, `src/components/settings/PlanForm.test.tsx`

**Interfaces:**
- Consumes: Tasks 1–5.
- Produces:
  - `type PayStatus = 'Payment failed' | 'Waiting for card' | 'Trial' | 'Paid' | 'No plan' | 'Ended'`
  - `billingView(db: Db, user: SessionUser, businessId: string, now: Date): Promise<BillingView>`; `ForbiddenError` without `viewBilling`. Holds `status`, `plan` line ("£99 a month · 300 minutes included · 25p per extra minute"), `month` ("1–31 January"), `used`, `included`, `resetsOn`, `next` (a pending change, in words), `endsOn`, and `invoices` newest first (`date`, `total`, `status`, `extras` line or null, `url`).
  - `billingOverview(db: Db, now: Date): Promise<{ id; name; slug; phoneNumber; plan: string | null; used: number; included: number | null; status: PayStatus; paused: boolean; closed: boolean }[]>`, in the order of `PayStatus` above, then by name.
  - `safeNext(v: unknown): string`: a path on this site, else `/`.
- Owner page as drawn in the spec, with **Set up payment** (while waiting for a card) or **Manage card**. Nav link "Billing" only with `viewBilling`.
- Founder: list columns Plan, Minutes this month, Payment. Setup page gains a "Plan" section: the four fields, **Save plan**, **Send payment link**, **End plan**, and in test mode "Pretend: the next bill is paid" and "Pretend: the next bill fails".
- `/test-payment` (owner or founder; 404 unless payments are in test mode) says "Pretend payment page. Nobody is charged." with **Pay** and **Go back**.
- `/admin/company`: company name, "We are VAT registered".

- [ ] **Step 1: Write the failing tests**

```ts
// view.test.ts
it('shows the plan, this month and the bills', …); // figures from the spec: 241 of 300, resets 1 February, £109.50 with '42 extra minutes'
it('staff cannot see billing, and an owner cannot see another business\'s', …); // ForbiddenError, NotFoundError
it('the founder\'s list puts problems first', …); // six businesses, one per status → order as PayStatus
it('a failed bill shows as failed until it is paid, whatever else happened', …);
it('minutes match the calls page', …); // sum of listCalls rows' seconds for the month, rounded up = used
// safe-next.test.ts
it('only goes to pages on this site', () => {
  expect(['/b/x/billing', '//evil.test', 'https://evil.test', '/\\evil.test', '', null].map(safeNext)).toEqual(['/b/x/billing', '/', '/', '/', '/', '/']);
});
// PlanForm.test.tsx
it('shows the figures in pounds and pence, and says when a change will start', …);
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/billing/view.test.ts src/lib src/components/settings` — Expected: FAIL.
- [ ] **Step 3: Implement the view, then the pages.** Every action checks the role again on the server. Signing in goes to `safeNext(next)`, so an emailed link lands on Billing.
- [ ] **Step 4: Run them again**, then `npx tsc --noEmit && npx eslint .` — Expected: PASS, no output.
- [ ] **Step 5: Commit** `feat(billing): billing pages for owners and the founder`

---

### Task 7: Pause phone line

**Files:**
- Modify: `src/core/voice/call-lifecycle.ts`, `src/voice/vapi.ts`, `src/core/notify/callbacks.ts`, `src/core/setup.ts`, `src/app/admin/[businessId]/page.tsx`, `src/app/b/[businessSlug]/layout.tsx`, `src/lib/settings-actions.ts`
- Test: `src/voice/vapi.test.ts`, `src/core/notify/callbacks.test.ts`, `src/core/setup.test.ts`

**Interfaces:**
- Produces:
  - `setPhonePaused(db: Db, actor: SessionUser, businessId: string, paused: boolean, now: Date): Promise<void>` (founder only)
  - `PAUSED_MESSAGE = "Sorry, we can't take your call right now. Please try again later."`
  - `startCall` returns `null` for a call it has never seen when the business is paused or closed; a call already open carries on. A new `phoneLineState(db: Db, toNumber: string): Promise<'open' | 'stopped' | 'unknown'>` lets `handleVoice` answer `{ error: PAUSED_MESSAGE }`.
- Button text: "Pause phone line", with "Callers will hear that you can't take their call. This doesn't pause the subscription." The owner's pages show a banner while paused.

- [ ] **Step 1: Write the failing tests**

```ts
it('callers to a paused line hear why, and nothing is recorded or charged', …); // assistant-request → { error: PAUSED_MESSAGE }; its end report → no calls row
it('a call already going on when the line is paused finishes normally', …); // book works, the end report is stored
it('a failed payment does not pause anything', …); // failed invoice 30 days old → assistant-request still returns an assistant
it('call-backs stop while paused, and the owner is asked to ring', …); // due row → cancelled 'Phone line paused' + inbox item; new hang-ups queue none
it('a closed business\'s line is stopped too', …);
it('only the founder can pause', …);
```

- [ ] **Step 2: Run them.** `npx vitest run src/voice/vapi.test.ts src/core/notify/callbacks.test.ts src/core/setup.test.ts` — Expected: new tests FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(phone): the founder can pause a phone line`

---

### Task 8: Deleting a person

**Files:**
- Create: `src/core/privacy/erase.ts`
- Modify: `src/core/voice/recordings.ts` (`RecordingStore` gains `delete(key): Promise<void>`, fine if missing; `copyRecording` stores the path only while `erasedAt` is null, otherwise deletes the file it just wrote), `src/core/voice/call-lifecycle.ts` (a late report never fills in an erased call), `src/voice/vapi.ts` (a late tool call on an erased call is refused), `src/core/clients.ts` (search and lists leave out the shared "Deleted client")
- Test: `src/core/privacy/erase.test.ts`, `src/test/find-text.ts` (helper: every table and column containing a string)

**Interfaces:**
- Consumes: Task 1 columns.
- Produces:
  - `eraseClient(db: Db, store: RecordingStore, actor: SessionUser, businessId: string, clientId: string, typedName: string, now: Date): Promise<void>`
  - `eraseCaller(db: Db, store: RecordingStore, actor: SessionUser, businessId: string, callId: string, typed: string, now: Date): Promise<void>`: for calls with no client. Covers every call from that number without a client, or just this one when the number is withheld. `typed` must be `delete`.
  - `eraseCalls(db: Db, store: RecordingStore, businessId: string, callIds: string[], now: Date): Promise<void>`: finishes any deletion that was interrupted when run again.
  - `sameName(a: string, b: string): boolean`
  - `findText(db: Db, text: string): Promise<string[]>` in `src/test/find-text.ts`, returning `table.column`.

**What is removed.** Three steps, in this order, so a failure part-way can be run again:
1. In one transaction: set `erasedAt`, `summaryStatus = 'none'`, `recordingUrl = null` on the calls. From here nothing can write to them.
2. Delete `<callId>.mp3` for every one of those calls, whether or not a path is stored.
3. In one transaction, everything else:

| Table | What happens |
|---|---|
| `calls` | `fromNumber = 'deleted'`; client, transcript, job sheet, summary, tool results, actions and path cleared. Date, length, direction, outcome and provider id stay |
| `bookings` | Moved to one shared client per business (`name 'Deleted client'`, `phone 'deleted'`); client notes, answers and owner notes cleared |
| `inbox_items`, `callbacks`, `messages` | Deleted: any linked to the client, their calls or their bookings, or sent to their number or email |
| `outbox` | Kept (it holds only ids, and the weekly report counts it); unprocessed ones are marked processed |
| `clients` | The row is deleted last |

**Which calls** belong to a client: linked to them; from their number; or that booked, moved or cancelled one of their bookings from any phone.

- [ ] **Step 1: Write the failing tests**

```ts
it('leaves no trace of the person anywhere', async () => {
  // Emma with: past booking (notes, answers, owner notes), a call with transcript, sheet, tool results and recording, inbox item, call-back,
  // sent client/owner/staff messages, a call from 07700 900888 that moved Emma's booking and says her name
  // after: findText for 'Emma', '7700900123', 'emma@example.com', her address and 'scalp' → []; the recordings folder is empty
  // her past booking still shows in getCalendar as 'Deleted client'; usedSeconds and weeklyReport are unchanged
});
it('does not touch anyone else', …); // same number at another business, and another client of this one → rows and files unchanged
it('is refused while a booking is coming up, or while they are on the phone', …);
// 'Cancel their booking on Tue 5 Jan 10:00 first' ; 'They are on the phone now. Try again when the call has ended.'
it('needs the name typed, but not exactly', …); // ' emma o’neill ' matches "Emma O'Neill"; 'Emma' does not → 'Type the client's name to confirm'
it('staff cannot, and an owner cannot reach another business', …); // ForbiddenError, NotFoundError
it('can be finished if it stops half way', …); // store.delete throws once → client still there, nothing lost to the owner's view but the recording; again → no trace
it('nothing that finishes late brings them back', async () => {
  // job sheet still being written, recording still downloading, a late end report on a 'no-report' call, a waiting message, an unprocessed event, a late tool call
  // → after all of them finish, findText → [] and no file
});
it('a caller who never became a client can be deleted the same way', …); // both their calls; the withheld-number call only itself
it('ringing again afterwards starts a fresh record', …);
it('two clients deleted share one "Deleted client", which search never shows', …);
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/privacy` — Expected: FAIL, module missing.
- [ ] **Step 3: Implement.** `sameName` compares lower-cased text with spaces collapsed and `’` read as `'`.
- [ ] **Step 4: Run them again**, with `src/core/voice src/voice src/core/clients.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(privacy): delete a client or caller completely`

---

### Task 9: Who opened what

**Files:**
- Create: `src/core/privacy/access-log.ts`, `src/app/b/[businessSlug]/settings/access/page.tsx`
- Modify: `src/app/b/[businessSlug]/calls/[callId]/page.tsx`, `.../clients/[clientId]/page.tsx`, `.../calendar/booking/[bookingId]/page.tsx`, `src/app/api/recordings/[callId]/route.ts`, `src/app/b/[businessSlug]/settings/page.tsx`, `src/core/privacy/erase.ts`
- Test: `src/core/privacy/access-log.test.ts`

**Interfaces:**
- Produces:
  - `type AccessAction = 'call.opened' | 'recording.played' | 'client.opened' | 'client.downloaded' | 'client.deleted' | 'caller.deleted' | 'business.downloaded'`
  - `logAccess(db: Db, user: SessionUser, businessId: string, action: AccessAction, targetId: string | null, now: Date): Promise<void>`: the same person, action and target within 5 minutes is one entry (pages reload, and players fetch a recording in pieces).
  - `listAccess(db: Db, user: SessionUser, businessId: string, page: number): Promise<{ rows: { at: Date; who: string; what: string }[]; pages: number }>`: 50 a page, needs `managePersonalData`.
- `what` reads "Opened the call on Mon 4 Jan 10:00", "Downloaded Emma Clarke's data", "Deleted a client". Names are looked up when shown, never stored, so a deleted person leaves none behind: then it reads "Downloaded a client's data (since deleted)".

- [ ] **Step 1: Write the failing tests**

```ts
it('records who, what and when, and counts a reload once', …); // twice in 5 min → 1 row; after 6 min → 2; another user → own row
it('includes the founder', …);
it('never keeps the name of someone who was deleted', …); // log, erase Emma, findText('Emma') → []; the entry still lists
it('is for the owner and founder of that business only', …);
it('deleting is recorded, even though the person is gone', …);
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/privacy` — Expected: FAIL.
- [ ] **Step 3: Implement, then add the calls.** The client page and the booking panel show transcripts and job sheets, so they record too. A recording is logged only when bytes are returned. A failure to log never blocks the page.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(privacy): record who opened call details`

---

### Task 10: Downloads, and the delete buttons

**Files:**
- Create: `src/core/privacy/export.ts`, `src/app/api/export/client/[clientId]/route.ts`, `src/app/api/export/business/[businessId]/route.ts`, `src/components/ConfirmDelete.tsx`
- Modify: `package.json` (`npm install fflate`), `src/app/b/[businessSlug]/clients/[clientId]/page.tsx`, `src/app/b/[businessSlug]/calls/[callId]/page.tsx`
- Test: `src/core/privacy/export.test.ts`, `src/components/ConfirmDelete.test.tsx`

**Interfaces:**
- Consumes: Tasks 8 and 9.
- Produces:
  - `type ExportFile = { name: string; data: () => Promise<Uint8Array | null> }` (null = left out)
  - `zipStream(files: AsyncIterable<ExportFile>): ReadableStream<Uint8Array>`: one file in memory at a time, stored without compression
  - `clientFiles(db: Db, store: RecordingStore, user: SessionUser, businessId: string, clientId: string): Promise<AsyncIterable<ExportFile>>`
  - `businessFiles(db: Db, store: RecordingStore, user: SessionUser, businessId: string): Promise<AsyncIterable<ExportFile>>`
- Client zip: `summary.html` (readable, everything escaped), `data.json`, `recordings/2027-01-04-1000.mp3`. Business zip: `clients.csv`, `bookings.csv`, `calls.csv`, `data.json`, `recordings/…`. CSV cells starting `=`, `+`, `-` or `@` get a leading `'`, so a spreadsheet can't run them.
- The client file holds the same calls that deleting would remove, minus other people's: a call made from someone else's phone appears as date and outcome only.

- [ ] **Step 1: Write the failing tests**

```ts
it('holds everything we have about them', …); // unzip: details, bookings, transcript, sheet, message wording, recording bytes
it('gives away nobody else', …); // the friend's call: no transcript, no number; other clients' names absent from every file
it('a recording that is missing is left out, and the rest still downloads', …);
it('is safe to open', …); // name '<script>x</script>' escaped in the page; name '=HYPERLINK(1)' has a leading ' in the CSV
it('never holds more than one recording at a time', …); // two 'data' calls are never both unread
it('staff and other businesses get nothing', …); // both routes 404 and no log entry
it('the button stays off until the name matches', …); // ConfirmDelete
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/privacy src/components` — Expected: FAIL.
- [ ] **Step 3: Implement.** Routes set `Cache-Control: private, no-store` and a file name of `client-data-<date>.zip` (no personal name in it), and log before streaming.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(privacy): download or delete a person's data from their page`

---

### Task 11: The nightly clean-up

**Files:**
- Create: `src/core/privacy/retention.ts`
- Modify: `src/core/notify/tick.ts`
- Test: `src/core/privacy/retention.test.ts`, `src/core/notify/tick.test.ts`

**Interfaces:**
- Consumes: Task 8 `eraseCalls`; `each`.
- Produces:
  - `runCleanUp(db: Db, store: RecordingStore, now: Date): Promise<{ recordings: number; callers: number; messages: number; log: number; businesses: number }>`
  - `cleanUpIfDue(db: Db, store: RecordingStore, now: Date): Promise<number>`: once per UK day, from 03:00, claimed through `job_runs`. Returns how many things were removed.
  - `TickResult` gains `cleanedUp: number`; it is the last part of the tick.
- "Kept for N days" means it is still there on day N and gone on day N+1, counted in UK dates.

- [ ] **Step 1: Write the failing tests**

```ts
it.each([[89, true], [90, true], [91, false]])('a recording %i days old is kept: %s', …); // the file and the path; recordingDays 30 and 365 also honoured
it('forgets where a recording was if it was never copied', …); // recordingUrl cleared at the same age
it('callers who never became clients go after 12 months; clients stay', async () => {
  // no client, 12 months and 1 day → erased, inbox items gone, still counted in usedSeconds; exactly 12 months → kept
  // an old call from a number that has since become a client → kept
});
it('message wording goes after 90 days, leaving the date and type', …); // to, subject, text, html and data cleared; kind, status, sentAt and bookingId stay; a queued one is untouched
it('the access record goes after 12 months', …);
it('finishes a deletion that was interrupted', …); // erasedAt set, number still there → removed
it('runs once a night, even with two runs at once', …); // 02:59 → no; 03:00 twice at once → one; the next day again
it('one thing that cannot be removed does not stop the rest', …); // store.delete throws for one key → the others go, and it is tried again the next night
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/privacy/retention.test.ts src/core/notify/tick.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** Delete the file before clearing its path.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(privacy): nightly clean-up`

---

### Task 12: Closing a business

**Files:**
- Create: `src/core/privacy/closing.ts`
- Modify: `src/core/notify/render.ts`, `src/core/billing/emails.ts`, `src/core/privacy/retention.ts`, `src/app/admin/[businessId]/page.tsx`, `src/app/b/[businessSlug]/layout.tsx`, `src/lib/settings-actions.ts`
- Test: `src/core/privacy/closing.test.ts`

**Interfaces:**
- Consumes: Task 4 `endPlan(…, 'now')`; Task 7 (a closed business's line is stopped); Task 10 `businessFiles`.
- Produces:
  - `closeBusiness(db: Db, payments: Payments, actor: SessionUser, businessId: string, typedName: string, now: Date): Promise<void>`: founder only. Ends the plan now (its last extras are billed by the first run the next day), cancels waiting call-backs, and queues `owner.closing`.
  - `reopenBusiness(db: Db, actor: SessionUser, businessId: string): Promise<void>`: within the 30 days. The plan stays ended.
  - `removeBusiness(db: Db, store: RecordingStore, businessId: string): Promise<void>`: recordings first, then the row. Called by the clean-up once `closedAt` is more than 30 days ago.
- While closed, `render` skips every message with "The business has closed", except `owner.closing` and `owner.payment-failed`.
- The confirm box says how many bookings are still to come, and that those clients will not be told. The owner's pages show "This account is closed. Download your data by 3 February." with the button.

- [ ] **Step 1: Write the failing tests**

```ts
it('stops the line, the messages and the call-backs, and ends the plan', …); // reminder skipped 'The business has closed'; the next day's run sends the last extras with final: true
it('the owner is told, and can download everything for 30 days', …);
it('can be undone within the 30 days', …);
it('after 30 days everything is gone but the invoices', async () => {
  // day 30 → still there; day 31 → no rows in any table with that businessId, no files, invoice kept with businessName and businessId null
  // another business is untouched; bookings do not block the delete
});
it('a recording that cannot be removed keeps the business for another night', …);
it('news about a closed business\'s last bill is still kept', …); // invoice event after closing → stored
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/privacy` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(privacy): close a business and remove its data`

---

### Task 13: Privacy page, settings and the go-live list

**Files:**
- Create: `src/app/privacy/[businessSlug]/page.tsx`, `src/core/privacy/notice.ts`, `src/core/go-live.ts`
- Modify: `src/components/settings/SettingsForms.tsx`, `src/lib/settings-forms.ts`, `src/lib/settings-actions.ts`, `src/app/admin/[businessId]/page.tsx`
- Test: `src/core/privacy/notice.test.ts`, `src/core/go-live.test.ts`

**Interfaces:**
- Produces:
  - `privacyNotice(b: Business, companyName: string): { heading: string; paragraphs: string[] }[]`, headings: "Who is responsible", "What happens when you call", "What we keep and why", "How long we keep it", "Your rights", "How to complain".
  - `goLiveList(b: Business, sub: Subscription | null): { label: string; done: boolean; note: string }[]`
- Settings gains "Privacy" (owner and founder): days to keep recordings, privacy contact, a link to the page. The founder also gets "Ready to go live": handles health information, and the dates the agreement was signed, the page was linked and the risk assessment was done.
- The page needs no login, shows only public facts, and is marked `noindex` until the business has a phone number.

- [ ] **Step 1: Write the failing tests**

```ts
it('says how long recordings are kept, from the setting', …); // 45 → 'Recordings are deleted after 45 days'
it('says calls are answered by an AI assistant and recorded', …);
it('gives a way to ask and to complain', …); // privacyContact, else the phone number, else 'Ask any member of the team'; says a complaint is acknowledged within 30 days and the ICO can be contacted
it('says more for a business that hears health details', …); // health paragraph only with handlesHealth
it('never shows the owner\'s own mobile or email', …); // notifyMobile and notifyEmail absent
it('lists what is left before going live', …); // four items for a salon; six for a clinic, including 'Keep details out of messages' switched on
```

- [ ] **Step 2: Run them.** `npx vitest run src/core/privacy src/core/go-live.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement.** The list warns and never blocks.
- [ ] **Step 4: Run them again**, then `npx tsc --noEmit && npx eslint .` — Expected: PASS, no output.
- [ ] **Step 5: Commit** `feat(privacy): privacy page and go-live list`

---

### Task 14: Paperwork, guide and the whole journey

**Files:**
- Create: `docs/legal/data-processing-agreement.md`, `docs/legal/risk-assessment.md`, `docs/legal/founder-checklist.md` (repository root `docs/`)
- Modify: `README.md`, `.env.example`, `e2e/owner-journey.spec.ts`, `playwright.config.ts`

**Contents the documents must have:**
- **Agreement:** the parties; subject, length, nature and purpose; types of data and people; the processor duties of UK GDPR Article 28(3)(a) to (h), one clause each; outside services in a table (phone service, texts, email, AI writing, payments, hosting) with what each receives and "to be confirmed at go-live" where not yet chosen; transfers abroad; telling the business of a leak "without undue delay"; what happens at the end (30 days, then deletion).
- **Risk assessment:** what is done and why; whether it is necessary; the risks (health details overheard or misheard, wrong person told, recordings leaked, AI mistakes, people not realising it is AI, children ringing), each with likelihood, harm, what the app already does about it, and what is left; sign-off lines.
- **Checklist:** ICO registration, insurance, contracts signed with outside services, the first hour, first day and 72-hour steps for a leak, and how to handle a request for a copy, a deletion and a complaint using the app's own buttons.

- [ ] **Step 1: Write the failing browser test**

```ts
test('the founder sets a plan, the owner pays, and both see it', async ({ page }) => {
  // founder: /admin → Demo Salon → Plan: £99, 300, 25p, no trial → Save plan → Send payment link → list shows 'Waiting for card'
  // owner (opens /b/demo-salon/billing signed out, signs in, lands on Billing): 'Set up payment' → 'Nobody is charged' → Pay → '£99 a month', a Paid invoice of £99
  // founder: list shows 'Paid'; 'Pretend: the next bill fails' → 'Payment failed' at the top of the list
  // staff: no Billing link, and /billing is a 404
});
test('an owner downloads and then deletes a client', async ({ page }) => {
  // seed client Sofia Rossi: delete is refused while she has bookings; cancel both; download starts; type her name; Delete → client list without her
});
test('anyone can read the privacy page', async ({ page }) => { /* signed out: /privacy/demo-salon shows 'answered by an AI assistant' */ });
```

- [ ] **Step 2: Run it.** `npx playwright test --trace off -g "plan|downloads|privacy"` — Expected: FAIL only where something is missing; fix the app, not the test.
- [ ] **Step 3: Write the documents and the guide.** `.env.example` gains `PAYMENTS_MODE=test` and `PAYMENTS_WEBHOOK_SECRET`. The README explains plans, pretending payments, the clean-up and deletion.
- [ ] **Step 4: Run everything,** one at a time: `npx vitest run --maxWorkers=3`, `npx playwright test --trace off`, `npx tsc --noEmit`, `npx eslint .`, `npm run build` — Expected: all pass.
- [ ] **Step 5: Commit** `docs: data protection drafts, guide and billing journey test`
