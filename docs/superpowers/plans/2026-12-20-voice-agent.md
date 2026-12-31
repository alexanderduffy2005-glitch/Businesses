# Voice Agent (Simulated Calls) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each business's AI receptionist answer calls through Vapi. The work covers:
- per-business agent setup
- live call actions against the Plan 1 booking engine
- a call record and an owner-ready job sheet for every call

It is all proven with simulated Vapi calls.

**Architecture:**
- One webhook route (`/api/voice/vapi`) checks a shared secret, then parses Vapi's messages into provider-neutral events. Only `src/voice/vapi.ts` knows Vapi's shapes.
- It hands the events to core functions in `src/core/voice/`:
  - call lifecycle
  - actions
  - agent config
  - job sheet
  - recordings
- Those functions reuse Plan 1's `findSlots` / `createBooking` / `rescheduleBooking` / `cancelBooking` with `actor: 'ai'`.
- Slow work (job sheet, recording copy) runs after the response, using `after()` from `next/server`, with a retry script.

**Tech Stack:**
- Next.js 16.5 App Router, TypeScript strict, Drizzle 0.45 (PGlite in tests), Zod 4
- Vitest and Playwright
- `@anthropic-ai/sdk` (new dependency) for the job sheet

**Spec:** `docs/superpowers/specs/2026-12-20-voice-agent-design.md`. Also read `docs/superpowers/specs/2026-12-18-ai-receptionist-design.md` §4 (anti-goals) and §8 (compliance).

## Global Constraints

- Every core function takes `businessId`. For calls, the business is resolved **only from the dialled number** (`toNumber`), never from tool arguments.
- The webhook refuses any request whose `x-vapi-secret` header doesn't equal `process.env.VAPI_WEBHOOK_SECRET`, using a constant-time comparison. It returns 401 and touches no data. If the env var is unset, every request is refused.
- AI bookings always use `actor: 'ai'` and `source: 'ai'`, so notice and max-days rules apply.
- A caller can move or cancel only bookings that belong to them: the client matched by caller ID, or by exact name plus booking date when calling from another number.
- Mid-call actions do database work only, with no network calls.
- Phone numbers are stored in `+44` format via `normaliseUkPhone`. `businesses.phone_number` is unique.
- The job sheet model is `claude-opus-5-5`, called with `client.beta.messages.parse`, `betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`, and `output_config: { effort: 'medium', format: <JobSheet schema> }`. Check `stop_reason === 'refusal'` and treat it as a failure.
- The live-call model in the Vapi config is `process.env.VAPI_MODEL ?? 'claude-sonnet-5'` (provider `anthropic`). It's confirmed at go-live.
- Only `viewCalls` users (owner, founder) see job sheets, transcripts, recordings and caller answers on the call page. Staff keep seeing bookings, as in Plan 1.
- New env vars, all documented in `.env.example`:
  - `VAPI_WEBHOOK_SECRET`
  - `PUBLIC_BASE_URL`
  - `VAPI_MODEL`
  - `ANTHROPIC_API_KEY` (optional)
  - `RECORDINGS_DIR` (default `.data/recordings`)
- Commit messages end with the two attribution lines used in Plan 1.

## Review Focus

1. **Replayed or out-of-order webhooks.** Vapi retries, so `assistant-request` or `end-of-call-report` can arrive twice, and a report can arrive before any tool call. Expect: one call row per `providerCallId`, no duplicate inbox items, and no double summarising.
2. **Model-supplied ids from another business or another caller.** A `serviceId`, `staffId` or `bookingId` that's valid but belongs elsewhere. Expect a friendly "not found" result and no change.
3. **Garbage tool arguments.** Missing fields, a non-ISO time, an unknown tool name, or `arguments` that isn't JSON. Expect an `error` result the agent can recover from, never a 500 mid-call.
4. **Caller ID withheld or not a UK number** (`customer.number` missing or `anonymous`). Expect the call to still be recorded with `fromNumber: 'withheld'`. Booking then needs the caller to give a number, which must pass `normaliseUkPhone`.
5. **Summary failure.** No API key, a refusal, or a thrown error. Expect `summaryStatus: 'failed'`, attempts counted, the call still fully visible, and the retry script picking it up. The `BasicJobSheetWriter` is used when no key is set.

---

## File Structure

```
receptionist/
  drizzle/0001_voice.sql                       (generated)
  src/db/schema.ts                             modify: calls, bookings, businesses columns
  src/core/phone.ts                            (exists) normaliseUkPhone
  src/core/setup.ts                            modify: phone uniqueness, voiceId, callerQuestions
  src/core/voice/types.ts                      provider-neutral event + action types
  src/core/voice/agent-config.ts               system prompt + tool list + assistant object
  src/core/voice/call-lifecycle.ts             startCall, endCall, outcome rules
  src/core/voice/actions.ts                    runAction + one handler per tool
  src/core/voice/job-sheet.ts                  JobSheet schema, writers, summariseCall, retry
  src/core/voice/recordings.ts                 RecordingStore, LocalRecordingStore, copyRecording
  src/voice/vapi.ts                            parse Vapi bodies → events; format responses
  src/voice/sim.ts                             build Vapi-shaped bodies from a scenario
  src/voice/scenarios/*.ts                     the simulated calls
  src/app/api/voice/vapi/route.ts              the webhook
  src/app/api/recordings/[callId]/route.ts     modify: serve stored recordings
  src/components/calls/JobSheet.tsx            job sheet display
  src/components/booking/BookingPanel.tsx      modify: job sheet + caller answers
  src/app/b/[businessSlug]/calls/...           modify: job sheet, in-progress state
  src/app/b/[businessSlug]/inbox/page.tsx      modify: headline
  src/app/b/[businessSlug]/clients/[clientId]/page.tsx  modify: headline
  src/components/settings/SettingsForms.tsx    modify: Phone section
  src/lib/settings-actions.ts                  modify: parse new fields
  scripts/sim-call.ts, scripts/retry-summaries.ts
  scripts/seed.ts                              modify: phone + caller questions
```

---

### Task 1: Schema for calls, answers and phone settings

**Files:**
- Modify: `src/db/schema.ts`, `src/core/calls.ts` (types only), `src/test/fixtures.ts`
- Create: `drizzle/0001_voice.sql` (via `npm run db:generate`)
- Test: `src/core/schema-voice.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type CallerQuestion = { id: string; label: string; question: string; required: boolean; serviceIds: string[] | null };
  export type CallAction =
    | { kind: 'booked' | 'rescheduled' | 'cancelled'; bookingId: string }
    | { kind: 'message' | 'lead' | 'callback'; inboxItemId: string }
    | { kind: 'error'; tool: string }; // a tool failed unexpectedly
  export type JobSheet = {
    headline: string; wants: string; todo: string[]; where: string | null; when: string | null;
    details: { label: string; value: string }[]; promised: string[]; urgency: 'normal' | 'soon' | 'urgent';
  };
  export const callStatusEnum = pgEnum('call_status', ['in_progress', 'ended']);
  export const summaryStatusEnum = pgEnum('summary_status', ['none', 'pending', 'done', 'failed']);
  ```
- `businesses`: add `voiceId text`, `callerQuestions jsonb CallerQuestion[] default []`, unique index on `phone_number`. Drop `lead_questions`, and remove its uses in `setup.ts`, `settings-actions.ts` and `SettingsForms.tsx` (Task 2 replaces the form).
- `calls`: add
  - `providerCallId text unique`
  - `toNumber text`
  - `status call_status not null default 'ended'`
  - `endedReason text`
  - `actions jsonb CallAction[] not null default []`
  - `jobSheet jsonb JobSheet`
  - `summaryStatus summary_status not null default 'none'`
  - `summaryAttempts integer not null default 0`
  
  Make `outcome` nullable (null while in progress).
- `bookings`: add `callerAnswers jsonb Record<string,string> not null default {}`.
- `OUTCOME_LABELS` is unchanged. Callers of `outcome` must handle `null` and show "In progress".

- [ ] **Step 1: Write the failing test** `schema-voice.test.ts`:
  - `it('rejects two businesses with the same phone number')`: insert two businesses with `phoneNumber: '+441632960001'` and expect the second insert to reject.
  - `it('allows a call with no outcome while in progress')`: insert a call with `status: 'in_progress', outcome: null, providerCallId: 'v1'`. Read it back and assert `actions` equals `[]` and `summaryStatus` equals `'none'`.
  - `it('rejects a duplicate providerCallId')`.
- [ ] **Step 2: Run** `npx vitest run src/core/schema-voice.test.ts`. Expected: FAIL (unknown columns).
- [ ] **Step 3: Edit the schema, run `npm run db:generate -- --name voice`, and fix compile errors from the removed `leadQuestions` and nullable `outcome`.** Run `npx tsc --noEmit` and fix the call sites: calls list badge, call detail, client page.
- [ ] **Step 4: Run** `npx vitest run`. Expected: all pass, including the Plan 1 tests.
- [ ] **Step 5: Commit** `feat(db): voice call, caller answer and phone setting columns`.

### Task 2: Phone settings in founder admin

**Files:**
- Modify: `src/core/setup.ts`, `src/lib/settings-actions.ts`, `src/components/settings/SettingsForms.tsx`, `src/app/admin/page.tsx` (no change needed beyond display)
- Test: `src/core/setup.test.ts` (extend), `src/lib/settings-forms.test.ts` (extend)

**Interfaces:**
- Consumes: `CallerQuestion` (Task 1), `normaliseUkPhone(raw: string): string | null`.
- Produces:
  - `businessPatch` gains `phoneNumber` (normalised; an invalid number throws `ValidationError('Phone number is not a valid UK number')`; one in use throws `ValidationError('That number is already used by another business')`), `voiceId: string max 100 nullable`, and `callerQuestions: CallerQuestion[] max 20`. Each question has `label` 1–40, `question` 1–200, and `serviceIds` that must belong to this business, or it throws `ValidationError`.
  - `parseCallerQuestions(f: FormData): CallerQuestion[]` in `src/lib/settings-forms.ts`. It reads repeated `cq_label`, `cq_question`, `cq_required`, `cq_services` fields by index, keeps an existing `cq_id` or makes a new `crypto.randomUUID()`, and drops rows whose label and question are both blank.

- [ ] **Step 1: Write failing tests:**
  - `updateBusiness` with `phoneNumber: '01632 960001'` stores `'+441632960001'`.
  - The same number on a second business throws `ValidationError` with the message above.
  - `phoneNumber: 'abc'` throws.
  - A question whose `serviceIds` includes another business's service id throws.
  - An owner patching `callerQuestions` throws `ForbiddenError`.
  - `parseCallerQuestions` turns two filled rows and one blank row into 2 questions, with `required` true only when ticked.
- [ ] **Step 2: Run** `npx vitest run src/core/setup.test.ts src/lib/settings-forms.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** The form gets a "Phone" card with: number, voice id, and a questions list with four empty rows plus existing ones. Each row has a label, the question, a "Required" checkbox and a services multi-select. The placeholder changes from "Set up in plan 2" to "+44…".
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): phone number, voice and caller questions per business`.

### Task 3: Agent instructions builder

**Files:**
- Create: `src/core/voice/agent-config.ts`, `src/core/voice/types.ts`
- Test: `src/core/voice/agent-config.test.ts`

**Interfaces:**
- Consumes: `Settings` from `getSettings`, `formatDay`/`formatTime` from `core/time`.
- Produces:
  ```ts
  export const TOOL_NAMES = ['list_services','find_times','book','find_my_bookings','move_booking','cancel_booking','take_message','request_callback','record_lead'] as const;
  export type ToolName = typeof TOOL_NAMES[number];
  export function buildSystemPrompt(s: Settings, now: Date): string;
  export function toolDefinitions(): { name: ToolName; description: string; parameters: object }[]; // JSON Schema, additionalProperties:false
  export type AssistantConfig = { name: string; firstMessage: string; model: { provider: 'anthropic'; model: string; messages: { role: 'system'; content: string }[]; tools: object[] };
    voice: { provider: '11labs'; voiceId: string }; recordingEnabled: true; endCallFunctionEnabled: true;
    serverMessages: ['tool-calls','end-of-call-report','status-update']; server: { url: string; headers: { 'x-vapi-secret': string } } };
  export function buildAssistant(s: Settings, now: Date, opts: { serverUrl: string; secret: string; model: string }): AssistantConfig;
  ```
- The prompt must contain, worded so these tests pass:
  - the business name and agent name
  - the current UK date and time
  - each **active** service with its duration and `priceText`
  - each FAQ question and answer
  - opening hours
  - each caller question, with its service names when filtered
  - `requiresAddress` guidance
  - **fixed rules**, each a separate line beginning `RULE:`:
    - never claim to be human, and if asked, say you're the business's AI assistant
    - never give medical, legal or safety advice
    - if the caller describes an emergency, tell them to call 999, or 111 for urgent medical help, and stop booking
    - never state a price, time or fact that isn't in these instructions or a tool result, and take a message instead
    - always use `find_times` before offering times
    - read the booking back before calling `book`
    - end the call yourself after saying goodbye
- `firstMessage` is `business.greeting`, or by default `Hi, thanks for calling ${name}, this is ${agentName}. Just so you know, calls are recorded. How can I help?`. The voice id defaults to the constant `DEFAULT_VOICE_ID` from `types.ts`, set at go-live.

- [ ] **Step 1: Write failing tests:**
  - The prompt includes `'Cut & colour'`, `'£85'`, the FAQ text, and every `RULE:` line containing `999`, `111`, `human`, `medical`.
  - An inactive service is absent.
  - The default `firstMessage` matches the spec greeting exactly. A custom greeting overrides it.
  - Every tool in `toolDefinitions()` has `additionalProperties: false`, and its names equal `TOOL_NAMES`.
  - `buildAssistant(...).server.headers['x-vapi-secret']` equals the secret passed in.
- [ ] **Step 2: Run** `npx vitest run src/core/voice/agent-config.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Tool parameter schemas:
  - `find_times {serviceId, date (YYYY-MM-DD), staffId?}`
  - `book {serviceId, staffId, startsAt (ISO), name, phone?, email?, address?, notes?, answers?: object}`
  - `find_my_bookings {name?, date?}`
  - `move_booking {bookingId, startsAt, staffId?}`
  - `cancel_booking {bookingId}`
  - `take_message {name?, message}`
  - `request_callback {name?, reason, bestTime?}`
  - `record_lead {name?, summary, answers?: object}`
  - `list_services {}`
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(voice): per-business agent instructions and tool list`.

### Task 4: Call lifecycle

**Files:**
- Create: `src/core/voice/call-lifecycle.ts`
- Modify: `src/core/voice/types.ts`
- Test: `src/core/voice/call-lifecycle.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type CallStart = { providerCallId: string; toNumber: string; fromNumber: string | null; startedAt: Date };
  export type CallEnd = { providerCallId: string; toNumber: string; fromNumber: string | null; startedAt: Date; endedAt: Date;
    endedReason: string; transcript: TranscriptLine[]; recordingUrl: string | null };
  export type ActiveCall = { call: CallRow; businessId: string };
  export async function startCall(db: Db, e: CallStart): Promise<ActiveCall | null>; // null = number not in use
  export async function getActiveCall(db: Db, providerCallId: string, toNumber: string): Promise<ActiveCall | null>;
  export async function recordAction(db: Db, callId: string, a: CallAction): Promise<void>;
  export async function endCall(db: Db, e: CallEnd): Promise<{ call: CallRow; firstEnd: boolean } | null>;
  export function outcomeFor(actions: CallAction[], endedReason: string): CallOutcome;
  ```
- `startCall`:
  - normalises `toNumber` and finds the business
  - upserts on `providerCallId`, so a second call returns the existing row
  - links the client when `fromNumber` matches an existing client
  - stores `fromNumber ?? 'withheld'`
- `getActiveCall` calls `startCall` if no row exists, which covers a tool call or report arriving before `assistant-request`.
- `endCall`:
  - is idempotent: `firstEnd` is false if the row was already `ended`, and the data is not rewritten
  - sets the duration in seconds and the outcome
  - sets `summaryStatus: 'pending'` and `status: 'ended'`
- `outcomeFor` priority: booked > rescheduled > cancelled > lead > callback (outcome `callback_requested`) > message. `error` actions don't count. With no other actions, `endedReason === 'customer-ended-call'` gives `abandoned`; anything else gives `faq`.
- **Safe failure:** on the first end, if `actions` holds an `error` and no other action, `endCall` inserts an inbox `message` item linked to the call: `'Follow up needed: the system had a problem during this call. Listen to the recording or read the transcript.'`. It records that as a `message` action, so the outcome is `message`.

- [ ] **Step 1: Write failing tests:**
  - `startCall` with an unknown `toNumber` returns null.
  - The same `providerCallId` twice gives one row.
  - `fromNumber: null` stores `'withheld'`.
  - A known caller links `clientId`.
  - `endCall` twice gives `firstEnd` true then false, with one row and the first transcript kept.
  - `outcomeFor([], 'customer-ended-call')` is `'abandoned'`, and `outcomeFor([], 'assistant-ended-call')` is `'faq'`.
  - `[message, booked]` gives `'booked'`.
  - `endCall` with only an `error` action creates one follow-up inbox item and gives outcome `message`. Ending a second time creates no second item.
  - `getActiveCall` on an unseen id creates the row.
- [ ] **Step 2: Run** `npx vitest run src/core/voice/call-lifecycle.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** using `insert … onConflictDoNothing` on `providerCallId`, then a select.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(voice): call start/end lifecycle and outcome rules`.

### Task 5: Call actions

**Files:**
- Create: `src/core/voice/actions.ts`
- Test: `src/core/voice/actions.test.ts`

**Interfaces:**
- Consumes: `findSlots`, `createBooking`, `rescheduleBooking`, `cancelBooking` (Plan 1), `findOrCreateClient`, `recordAction`, `ActiveCall`, `ToolName`.
- Produces:
  ```ts
  export type ActionContext = { db: Db; active: ActiveCall; callerNumber: string | null; now: Date };
  export type ActionResult = { ok: true; say: string; data?: unknown } | { ok: false; error: string };
  export async function runAction(ctx: ActionContext, name: string, rawArgs: unknown): Promise<ActionResult>;
  ```
- `runAction` validates `rawArgs` with a per-tool Zod schema. An unknown name, bad arguments or a thrown error returns `{ ok: false, error }` and never throws. Errors map as follows:
  - `SlotTakenError` → `'That time has just been taken. Use find_times again and offer other times.'`
  - `RuleError(code)`:
    - `min_notice` → `'That is too soon to book.'`
    - `cancel_notice` → `'It is too late to cancel this booking online. Offer to take a message for the owner.'`
    - `outside_hours` → `'That time is outside opening hours.'`
    - `max_days_ahead` → `'That is too far ahead to book.'`
    - `staff_cannot_do_service` → `'That person does not do that service.'`
  - `NotFoundError` → `'I could not find that.'`
  - Any other thrown error → `'Sorry, something went wrong. Apologise and take a message instead.'`. A best-effort `recordAction({kind:'error', tool})` runs inside its own try/catch.
  - `InvalidPhoneError` → `'I need a valid UK phone number.'`
  - A required caller question for the booked service that's missing from `answers` → `'Missing: <labels joined by ", ">'`.
- **Behaviour per tool:**
  - `find_times`: up to 3 slots for that UK date (from local midnight to the next), with `actor: 'ai'`. Each slot gives `staffId`, `staffName`, `startsAt` ISO and a spoken `"Saturday 4 January at 10:00 with Sarah"`.
  - `book`:
    - the phone defaults to the caller number; client via `findOrCreateClient`
    - creates the booking with `callId`, and `callerAnswers` keyed by question `label`
    - records the `booked` action and returns the spoken confirmation
  - `find_my_bookings`: upcoming `booked` bookings for the caller's client by phone. If `name` and `date` are given and the phone doesn't match, it uses a case-insensitive exact client name match with a booking on that date. It returns ids, the service and the spoken time.
  - `move_booking` and `cancel_booking`: first check the booking is in the set `find_my_bookings` would return for this caller, otherwise `NotFoundError`. They then call the Plan 1 function with `actor: 'ai'` and record the action.
  - `take_message`, `request_callback` and `record_lead`: insert an `inboxItems` row (kinds `message`, `callback`, `lead`) with `callId`, `clientId` (find or create when the caller number is known), `body` and `data` (answers plus `bestTime`), then record the action.
  - `list_services`: active services with their prices.

- [ ] **Step 1: Write failing tests** (with `seedSalon`, a call made via `startCall`, and `now = 2027-01-04T08:00Z`, a Monday):
  - `find_times` for Cut & colour on 2027-01-05 returns 3 Sarah slots.
  - `book` creates a booking with `source: 'ai'` and `callId`, and adds `{kind:'booked'}` to `call.actions`.
  - `book` at a taken time returns the "just been taken" error.
  - `book` with another business's `serviceId` returns `ok: false` and creates no booking.
  - A required question missing returns `'Missing: Postcode'`.
  - `cancel_booking` on Emma's booking from a different caller number returns not-found and leaves the booking still `booked`.
  - Within the cancel notice period, it returns the cancel-notice message.
  - `take_message` creates an inbox item linked to the call.
  - An unknown tool returns `ok: false`, and `rawArgs = 'not json'` returns `ok: false`.
- [ ] **Step 2: Run** `npx vitest run src/core/voice/actions.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(voice): live call actions on the booking engine`.

### Task 6: Job sheet

**Files:**
- Create: `src/core/voice/job-sheet.ts`, `scripts/retry-summaries.ts`
- Modify: `package.json` (add `@anthropic-ai/sdk`; script `"summaries:retry": "tsx scripts/retry-summaries.ts"`, using the same runner as `seed`)
- Test: `src/core/voice/job-sheet.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const jobSheetSchema: z.ZodType<JobSheet>; // headline ≤120 chars, todo/promised ≤10 items
  export type JobSheetInput = { businessName: string; transcript: TranscriptLine[]; outcome: CallOutcome;
    facts: string[]; /* e.g. "Booked Cut & colour with Sarah, Tue 5 Jan 10:00", "Lead saved: …", "Caller answers: Postcode = SW4 7QR" */
    client: { name: string; phone: string; address: string | null } | null };
  export interface JobSheetWriter { write(input: JobSheetInput): Promise<JobSheet> }
  export class ClaudeJobSheetWriter implements JobSheetWriter { constructor(client?: Anthropic) }
  export class BasicJobSheetWriter implements JobSheetWriter {} // no AI: headline from outcome + first fact; todo from facts; where = client.address
  export function defaultWriter(): JobSheetWriter; // Claude if ANTHROPIC_API_KEY set, else Basic
  export async function buildJobSheetInput(db: Db, callId: string): Promise<JobSheetInput>;
  export async function summariseCall(db: Db, callId: string, writer: JobSheetWriter): Promise<'done' | 'failed' | 'skipped'>;
  export async function retryPendingSummaries(db: Db, writer: JobSheetWriter, maxAttempts = 3): Promise<number>;
  ```
- `summariseCall`:
  - returns `skipped` unless `summaryStatus` is `pending` or `failed` and `summaryAttempts < 3`
  - increments attempts, writes the sheet, and sets `summary = jobSheet.headline` so Plan 1 views keep working
  - sets each linked inbox item's `body` to `headline + "\n" + wants`
  - inserts an outbox row `{ kind: 'call.summarised', payload: { callId } }`
  - on a writer error, sets `failed`
- `ClaudeJobSheetWriter` system prompt:
  - write for a busy owner
  - use only the transcript and facts
  - the facts are true and override the transcript
  - no medical interpretation, so health reasons are quoted briefly as said
  - UK English
  - `where` is null when the service happens at the business
- `retryPendingSummaries` picks `pending`/`failed` rows with attempts < max and returns the count done.

- [ ] **Step 1: Write failing tests** with a stub writer that records its input:
  - After a `book` action, `buildJobSheetInput` facts contain `'Booked Cut & colour with Sarah'`.
  - `summariseCall` stores the sheet, sets `summary` to the headline, writes one outbox `call.summarised`, and a second call returns `skipped`.
  - A throwing writer gives `failed` with `summaryAttempts` 1. After 3 failures, `retryPendingSummaries` skips the call.
  - `BasicJobSheetWriter` gives a non-empty headline and `where` equal to the client address when one is set.
  - `defaultWriter()` is Basic when `ANTHROPIC_API_KEY` is unset.
  - `ClaudeJobSheetWriter` with a fake client whose `beta.messages.parse` returns `stop_reason: 'refusal'` throws.
- [ ] **Step 2: Run** `npx vitest run src/core/voice/job-sheet.test.ts`. Expected: FAIL.
- [ ] **Step 3: Install `@anthropic-ai/sdk` and implement.** Use `betaStandardSchemaOutputFormat(jobSheetSchema)` from `@anthropic-ai/sdk/helpers/beta/standard-schema` (Zod 4 implements Standard Schema), with `max_tokens: 4000`. Read `parsed_output` and throw if it's null.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(voice): job sheet writer, summarising and retries`.

### Task 7: Recordings

**Files:**
- Create: `src/core/voice/recordings.ts`
- Modify: `src/app/api/recordings/[callId]/route.ts`
- Test: `src/core/voice/recordings.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface RecordingStore { put(key: string, data: Uint8Array): Promise<void>; get(key: string): Promise<Uint8Array | null> }
  export class LocalRecordingStore implements RecordingStore { constructor(dir: string) } // rejects keys containing '/' or '..'
  export async function copyRecording(db: Db, callId: string, url: string, store: RecordingStore, fetchFn: typeof fetch = fetch): Promise<boolean>;
  ```
- The key is `${callId}.mp3`. `copyRecording` sets `calls.recordingPath = key`, and returns false (logged, not thrown) on a non-2xx response or network error.
- The route needs a session user with `can(user,'viewCalls')`, resolves the call via `getCall(db, businessId, callId)` (tenant check), and streams the file with `Content-Type: audio/mpeg`. Otherwise it returns 404.

- [ ] **Step 1: Write failing tests:**
  - `copyRecording` with a fake fetch returning bytes stores them, and `recordingPath` equals `${callId}.mp3`.
  - A 500 fetch returns false and leaves `recordingPath` null.
  - `LocalRecordingStore.put('../x', …)` rejects.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(voice): copy and serve call recordings`.

### Task 8: Vapi adapter and webhook route

**Files:**
- Create: `src/voice/vapi.ts`, `src/app/api/voice/vapi/route.ts`
- Test: `src/voice/vapi.test.ts`, `src/app/api/voice/vapi/route.test.ts`

**Interfaces:**
- Vapi body (`@vapi-ai/server-sdk` 3.0 types): `{ message: { type, call?: { id, startedAt?, endedAt? }, phoneNumber?: { number }, customer?: { number } , … } }`.
  - `tool-calls` carries `toolCallList: { id, type, function: { name, arguments: string } }[]`.
  - `end-of-call-report` carries `endedReason`, `startedAt?`, `endedAt?`, `artifact: { messages?: { role, message }[], recordingUrl? }`.
  - Transcript roles: `'user'` → caller and `'bot'`/`'assistant'` → agent; skip others.
- Produces:
  ```ts
  export type VoiceEvent =
    | { type: 'assistant-request'; start: CallStart }
    | { type: 'tool-calls'; start: CallStart; calls: { id: string; name: string; args: unknown }[] }
    | { type: 'end-of-call-report'; end: CallEnd }
    | { type: 'ignored' };
  export function parseVapi(body: unknown): VoiceEvent | null; // null = malformed
  export function checkSecret(header: string | null, secret: string | undefined): boolean; // timingSafeEqual
  export function toolResultsResponse(results: { id: string; name: string; r: ActionResult }[]): { results: { toolCallId: string; name: string; result?: string; error?: string }[] };
  export async function handleVoice(req: Request, deps: { db: Db; now: () => Date; writer: JobSheetWriter; store: RecordingStore; fetchFn: typeof fetch; defer: (fn: () => Promise<void>) => void }): Promise<Response>;
  ```
  The route's `POST` calls `handleVoice` with `getDb()`, `defaultWriter()`, `new LocalRecordingStore(RECORDINGS_DIR)`, and `defer = after` from `next/server`.
- `handleVoice`:
  - **401:** the secret check fails.
  - **400:** `parseVapi` returns null.
  - **assistant-request:** `startCall`. If null, it returns `{ error: 'This number is not set up.' }` with 200. Otherwise `{ assistant: buildAssistant(getSettings(...), now, {serverUrl: PUBLIC_BASE_URL + '/api/voice/vapi', secret, model}) }`.
  - **tool-calls:** `getActiveCall`, then `runAction` for each. Arguments are JSON-parsed safely, and a failure passes the raw string so `runAction` returns an error. The result string is `say` plus `data` as JSON. An unknown number gives each call `error: 'This number is not set up.'`.
  - **end-of-call-report:** `endCall`. If `firstEnd`, it defers `summariseCall` and, when there's a `recordingUrl`, `copyRecording`.
  - **ignored:** returns `{}`.

- [ ] **Step 1: Write failing tests:**
  - `parseVapi` maps each message type. `arguments: '{"serviceId":"x"}'` becomes the object. `customer` missing gives `fromNumber: null`.
  - The route with a wrong secret returns 401 and no DB rows. With the env unset, it also returns 401.
  - `assistant-request` for the seeded number returns an assistant whose `firstMessage` matches. An unknown number returns the error body.
  - `tool-calls` with two calls returns two results in order, and a bad call yields `error`, not a 500.
  - `end-of-call-report` sent twice calls `defer` once.
- [ ] **Step 2: Run** `npx vitest run src/voice src/app/api/voice`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(voice): Vapi webhook with secret check`.

### Task 9: Simulated calls

**Files:**
- Create: `src/voice/sim.ts`, `src/voice/scenarios/index.ts` (one exported array), `src/voice/scenarios.test.ts`, `scripts/sim-call.ts`
- Modify: `package.json` (`"sim-call": "tsx scripts/sim-call.ts"`)

**Interfaces:**
- Produces:
  ```ts
  export type Scenario = { name: string; description: string; from: string | null; to?: string; // defaults to the business's number
    turns: ({ caller: string } | { agent: string } | { tool: ToolName; args: Record<string, unknown> | string })[];
    endedReason: 'assistant-ended-call' | 'customer-ended-call'; secret?: string };
  export function scenarioBodies(s: Scenario, ctx: { providerCallId: string; to: string; startedAt: Date }): unknown[]; // assistant-request, one tool-calls body per tool turn, end-of-call-report with transcript from caller/agent turns
  export async function playScenario(s: Scenario, send: (body: unknown, secret: string) => Promise<Response>, ctx): Promise<Response[]>;
  ```
  Tool args may reference seeded ids with placeholders `{{cut}}`, `{{sarah}}`, `{{emmaBooking}}` and `{{slot0}}` (the first `startsAt` returned by the previous `find_times`). `playScenario` substitutes them.
- **Scenarios**, each with its assertions in `scenarios.test.ts` running through `handleVoice` with `BasicJobSheetWriter` and `defer` run inline:
  1. `new-booking`: one Sarah booking linked to the call, outcome `booked`, job sheet headline contains `Cut & colour`.
  2. `booking-with-questions`: the business has a required `Postcode` question. The first `book` without answers gets `Missing: Postcode`. The second with answers gives `callerAnswers.Postcode = 'SW4 7QR'`, and the job sheet details include it.
  3. `reschedule`: Emma calls and moves her booking. Its `startsAt` changes, outcome `rescheduled`.
  4. `late-cancel`: a cancel inside the notice period is refused and the booking is still `booked`. The agent then takes a message, so the outcome is `message`.
  5. `faq`: no tools, ended by the assistant, outcome `faq`, no inbox item.
  6. `message`: an inbox item of kind `message` linked to the call.
  7. `lead`: an inbox item of kind `lead` with the answers in `data`.
  8. `callback`: an inbox item of kind `callback` with `bestTime`.
  9. `new-caller`: an unknown number books, a client is created with the given name, and it's linked to the call.
  10. `hang-up-mid-booking`: `find_times` then a customer hang-up gives outcome `abandoned` and no booking.
  11. `slot-taken`: an owner booking is inserted between `find_times` and `book`, so `book` returns the taken error, and a second `find_times` and `book` succeed. One booking exists.
  12. `server-error`: `createBooking` is made to throw a plain `Error` (`vi.spyOn` on the bookings module), so `book` gets a 200 with the "something went wrong" error. The end report gives outcome `message` and one follow-up inbox item linked to the call.
  13. `unknown-number`: `to: '+441632960999'` gives the error body and no call row.
  14. `forged`: the wrong secret gives 401 and no rows.
  15. `withheld-number`: `from: null` and `book` without a phone gives the phone error. With `phone: '07700900456'` it books.
- `scripts/sim-call.ts <name> [--url http://localhost:3000]` posts the scenario bodies to the running dev server using `VAPI_WEBHOOK_SECRET`, then prints the outcome and `…/b/<slug>/calls/<id>`. With no name, it lists the scenarios.

- [ ] **Step 1: Write the scenario tests** (all 15) and **run** `npx vitest run src/voice/scenarios.test.ts`. Expected: FAIL (no `sim.ts`).
- [ ] **Step 2: Implement `sim.ts`, the scenarios and the script.** Fix any core bug a scenario exposes with a unit test in the owning task's test file first.
- [ ] **Step 3: Run** `npx vitest run`. Expected: all PASS.
- [ ] **Step 4: Commit** `test(voice): simulated calls for every call type`.

### Task 10: Job sheet in the dashboard

**Files:**
- Create: `src/components/calls/JobSheet.tsx`, `src/components/calls/JobSheet.test.tsx`
- Modify:
  - `src/components/booking/BookingPanel.tsx` (+ test, + the booking page that builds its props)
  - `src/core/tenant.ts` (include `callerAnswers`, `jobSheet`, `summaryStatus`)
  - `src/app/b/[businessSlug]/calls/[callId]/page.tsx`, the calls list page
  - `src/app/b/[businessSlug]/inbox/page.tsx`, `src/app/b/[businessSlug]/clients/[clientId]/page.tsx`
  - `src/app/globals.css`

**Interfaces:**
- `JobSheet({ sheet, status }: { sheet: JobSheet | null; status: 'none'|'pending'|'done'|'failed' })` renders a section with `aria-label="Job sheet"`:
  - the headline as `h3`
  - an urgency badge (`Urgent` / `Soon`, nothing for normal)
  - "What they want", "To do" as a checklist `ul`, "Where", "When", "Details" (a `dl`), and "We told them"
  - empty sections hidden
  - when `sheet` is null: `pending` shows "Summary being written…", `failed` shows "Summary not available", and `none` renders nothing
- `BookingPanel` replaces its "Call summary" paragraph with `<JobSheet>` (still hidden when `callHidden`). It shows `callerAnswers` as a "Caller's answers" `dl` to everyone who can see the booking, since these are booking details.
- The calls list shows "In progress" for a null outcome. The call detail shows `<JobSheet>` above the transcript. The inbox and client history show the headline where they showed `summary`.

- [ ] **Step 1: Write failing tests:**
  - `JobSheet` renders the headline, the to-do items as list items, and the urgent badge.
  - `failed` with no sheet shows "Summary not available".
  - `BookingPanel` with `callerAnswers {Postcode:'SW4 7QR'}` shows it, even with `callHidden`.
  - The `BookingPanel` job sheet is hidden when `callHidden`.
- [ ] **Step 2: Run** `npx vitest run src/components`. Expected: FAIL. **Step 3: Implement.** **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): job sheet on calls, bookings, inbox and clients`.

### Task 11: Seed, docs and end-to-end check

**Files:**
- Modify: `scripts/seed.ts`, `README.md`, `.env.example`, `e2e/owner-journey.spec.ts`, `playwright.config.ts` (webServer env `VAPI_WEBHOOK_SECRET=test-secret`)

**Interfaces:**
- Seed: Demo Salon `phoneNumber '+441632960001'` with a caller question `{label:'Allergies', question:'Do you have any allergies we should know about?', required:false, serviceIds:null}`. Other Salon gets `'+441632960002'`. `SEED_OUT` includes the numbers.
- README:
  - a "Simulated calls" section (`npm run dev`, then `npm run sim-call new-booking`, then open the printed link)
  - the env vars
  - "Going live (later plan)": a note that Vapi needs `PUBLIC_BASE_URL` reachable from the internet and the `x-vapi-secret` header set on the phone number's server URL

- [ ] **Step 1: Write the failing e2e test** `'a simulated call shows its job sheet to the owner'`:
  - play the `new-booking` scenario against the test server via `fetch` (using `scenarioBodies`, the secret and the seeded number)
  - log in as owner, open Calls, open the newest call
  - expect `role=region[name="Job sheet"]` to contain `Cut & colour`
  - log in as staff, open the booking, and expect no "Job sheet"
- [ ] **Step 2: Run** `npx playwright test --trace off`. Expected: the new test FAILS.
- [ ] **Step 3: Update the seed, config and docs.**
- [ ] **Step 4: Full verification:** `npx vitest run`, `npx playwright test --trace off`, `npx tsc --noEmit`, `npx eslint .` and `npx next build`. Expected: all pass, 0 lint problems, build exit 0.
- [ ] **Step 5: Commit** `feat(voice): seeded phone numbers, simulated-call docs and e2e check`.
