import {
  pgTable, pgEnum, uuid, text, timestamp, integer, boolean, jsonb, time, primaryKey, unique, index,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const tz = (name: string) => timestamp(name, { withTimezone: true });

export const roleEnum = pgEnum('role', ['founder', 'owner', 'staff']);
export const bookingStatusEnum = pgEnum('booking_status', ['booked', 'cancelled']);
export const bookingSourceEnum = pgEnum('booking_source', ['ai', 'owner']);
export const callOutcomeEnum = pgEnum('call_outcome', [
  'booked', 'rescheduled', 'cancelled', 'faq', 'message', 'lead', 'callback_requested', 'abandoned',
]);
export const inboxKindEnum = pgEnum('inbox_kind', ['message', 'lead', 'callback']);
export const callStatusEnum = pgEnum('call_status', ['in_progress', 'ended']);
export const summaryStatusEnum = pgEnum('summary_status', ['none', 'pending', 'done', 'failed']);

export type Faq = { question: string; answer: string };
export type TranscriptLine = { speaker: 'agent' | 'caller'; text: string };
export type NotificationPrefs = { sms: boolean; email: boolean; weeklyReport: boolean };
/** A question the agent asks callers; serviceIds null = every service. */
export type CallerQuestion = { id: string; label: string; question: string; required: boolean; serviceIds: string[] | null };
/** Something the server did during a call. */
export type CallAction =
  | { kind: 'booked' | 'rescheduled' | 'cancelled'; bookingId: string }
  | { kind: 'message' | 'lead' | 'callback'; inboxItemId: string }
  | { kind: 'error'; tool: string };
/** The owner-facing summary of a call. */
export type JobSheet = {
  headline: string; wants: string; todo: string[]; where: string | null; when: string | null;
  details: { label: string; value: string }[]; promised: string[]; urgency: 'normal' | 'soon' | 'urgent';
};

export const businesses = pgTable('businesses', {
  id: id(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  phoneNumber: text('phone_number').unique(),
  voiceId: text('voice_id'),
  minNoticeMinutes: integer('min_notice_minutes').notNull().default(120),
  cancelNoticeMinutes: integer('cancel_notice_minutes').notNull().default(1440),
  maxDaysAhead: integer('max_days_ahead').notNull().default(60),
  requiresAddress: boolean('requires_address').notNull().default(false),
  agentName: text('agent_name').notNull().default('Sophie'),
  greeting: text('greeting'),
  faqs: jsonb('faqs').$type<Faq[]>().notNull().default([]),
  callerQuestions: jsonb('caller_questions').$type<CallerQuestion[]>().notNull().default([]),
  notificationPrefs: jsonb('notification_prefs').$type<NotificationPrefs>().notNull()
    .default({ sms: true, email: true, weeklyReport: true }),
  createdAt: createdAt(),
});

const businessId = () => uuid('business_id').notNull().references(() => businesses.id, { onDelete: 'cascade' });

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: roleEnum('role').notNull(),
  businessId: uuid('business_id').references(() => businesses.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
});

export const staff = pgTable('staff', {
  id: id(),
  businessId: businessId(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: createdAt(),
});

export const services = pgTable('services', {
  id: id(),
  businessId: businessId(),
  name: text('name').notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  bufferMinutes: integer('buffer_minutes').notNull().default(0),
  priceText: text('price_text').notNull().default(''),
  locked: boolean('locked').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

export const staffServices = pgTable('staff_services', {
  staffId: uuid('staff_id').notNull().references(() => staff.id, { onDelete: 'cascade' }),
  serviceId: uuid('service_id').notNull().references(() => services.id, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.staffId, t.serviceId] })]);

export const openingHours = pgTable('opening_hours', {
  id: id(),
  businessId: businessId(),
  weekday: integer('weekday').notNull(), // 0 = Monday
  opens: time('opens').notNull(),
  closes: time('closes').notNull(),
});

export const staffHours = pgTable('staff_hours', {
  id: id(),
  staffId: uuid('staff_id').notNull().references(() => staff.id, { onDelete: 'cascade' }),
  weekday: integer('weekday').notNull(),
  starts: time('starts').notNull(),
  ends: time('ends').notNull(),
});

export const closures = pgTable('closures', {
  id: id(),
  businessId: businessId(),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'cascade' }),
  startsAt: tz('starts_at').notNull(),
  endsAt: tz('ends_at').notNull(),
  reason: text('reason').notNull().default(''),
  createdAt: createdAt(),
});

export const clients = pgTable('clients', {
  id: id(),
  businessId: businessId(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  address: text('address'),
  notes: text('notes'),
  createdAt: createdAt(),
}, (t) => [unique('clients_business_phone').on(t.businessId, t.phone)]);

export const calls = pgTable('calls', {
  id: id(),
  businessId: businessId(),
  clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
  providerCallId: text('provider_call_id').unique(),
  fromNumber: text('from_number').notNull(),
  toNumber: text('to_number'),
  status: callStatusEnum('status').notNull().default('ended'),
  startedAt: tz('started_at').notNull(),
  durationSeconds: integer('duration_seconds').notNull().default(0),
  endedReason: text('ended_reason'),
  /** Null while the call is in progress. */
  outcome: callOutcomeEnum('outcome'),
  actions: jsonb('actions').$type<CallAction[]>().notNull().default([]),
  jobSheet: jsonb('job_sheet').$type<JobSheet>(),
  summaryStatus: summaryStatusEnum('summary_status').notNull().default('none'),
  summaryAttempts: integer('summary_attempts').notNull().default(0),
  /** When a writer took the call; another may take it only once this is old (the first died). */
  summaryClaimedAt: tz('summary_claimed_at'),
  /** Answers already given to the agent's tool calls, by Vapi's tool call id, so a repeated request is not run twice. */
  toolResults: jsonb('tool_results').$type<Record<string, unknown>>().notNull().default({}),
  summary: text('summary'),
  transcript: jsonb('transcript').$type<TranscriptLine[]>(),
  recordingPath: text('recording_path'),
  /** Vapi's address for the recording, kept until the copy succeeds. */
  recordingUrl: text('recording_url'),
  createdAt: createdAt(),
}, (t) => [index('calls_business_started').on(t.businessId, t.startedAt)]);

export const bookings = pgTable('bookings', {
  id: id(),
  businessId: businessId(),
  clientId: uuid('client_id').notNull().references(() => clients.id, { onDelete: 'cascade' }),
  serviceId: uuid('service_id').notNull().references(() => services.id),
  staffId: uuid('staff_id').notNull().references(() => staff.id),
  startsAt: tz('starts_at').notNull(),
  endsAt: tz('ends_at').notNull(),
  status: bookingStatusEnum('status').notNull().default('booked'),
  source: bookingSourceEnum('source').notNull(),
  callId: uuid('call_id').references(() => calls.id, { onDelete: 'set null' }),
  clientNotes: text('client_notes'),
  callerAnswers: jsonb('caller_answers').$type<Record<string, string>>().notNull().default({}),
  ownerNotes: text('owner_notes'),
  cancelledAt: tz('cancelled_at'),
  createdAt: createdAt(),
}, (t) => [index('bookings_business_starts').on(t.businessId, t.startsAt)]);

export const inboxItems = pgTable('inbox_items', {
  id: id(),
  businessId: businessId(),
  callId: uuid('call_id').references(() => calls.id, { onDelete: 'set null' }),
  clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
  kind: inboxKindEnum('kind').notNull(),
  body: text('body').notNull(),
  data: jsonb('data').$type<Record<string, string>>().notNull().default({}),
  doneAt: tz('done_at'),
  createdAt: createdAt(),
});

export const outbox = pgTable('outbox', {
  id: id(),
  businessId: businessId(),
  kind: text('kind').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  processedAt: tz('processed_at'),
  createdAt: createdAt(),
});

export type Business = typeof businesses.$inferSelect;
export type User = typeof users.$inferSelect;
export type Staff = typeof staff.$inferSelect;
export type Service = typeof services.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type CallRow = typeof calls.$inferSelect;
export type InboxItem = typeof inboxItems.$inferSelect;
