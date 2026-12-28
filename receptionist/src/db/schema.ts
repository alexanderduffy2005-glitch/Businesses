import {
  type AnyPgColumn, pgTable, pgEnum, uuid, text, timestamp, integer, boolean, jsonb, time, date, primaryKey, unique, uniqueIndex, index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const tz = (name: string) => timestamp(name, { withTimezone: true });

export const roleEnum = pgEnum('role', ['founder', 'owner', 'staff']);
export const bookingStatusEnum = pgEnum('booking_status', ['booked', 'cancelled']);
export const bookingSourceEnum = pgEnum('booking_source', ['ai', 'owner']);
export const callOutcomeEnum = pgEnum('call_outcome', [
  'booked', 'rescheduled', 'cancelled', 'faq', 'message', 'lead', 'callback_requested', 'abandoned', 'no_answer',
]);
export const inboxKindEnum = pgEnum('inbox_kind', ['message', 'lead', 'callback']);
export const callStatusEnum = pgEnum('call_status', ['in_progress', 'ended']);
export const callDirectionEnum = pgEnum('call_direction', ['inbound', 'outbound']);
export const audienceEnum = pgEnum('message_audience', ['owner', 'staff', 'client', 'founder']);
export const channelEnum = pgEnum('message_channel', ['sms', 'email']);
export const messageStatusEnum = pgEnum('message_status', ['queued', 'sending', 'sent', 'failed', 'skipped', 'unsure']);
export const callbackStatusEnum = pgEnum('callback_status', ['queued', 'dialling', 'done', 'cancelled', 'failed']);
export const summaryStatusEnum = pgEnum('summary_status', ['none', 'pending', 'done', 'failed']);

export const subscriptionStatusEnum = pgEnum('subscription_status', ['awaiting', 'trial', 'active', 'ended']);
export const invoiceStatusEnum = pgEnum('invoice_status', ['open', 'paid', 'failed', 'void']);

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
  /** Did the caller get what they rang for? Absent on older sheets. */
  resolved?: boolean;
};

/** One line of a bill, before VAT. `key` ties a line of extra minutes to the billing month it is for. */
export type InvoiceLine = { description: string; pence: number; key?: string };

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
  /** Where the owner's messages go; nothing is sent until one is entered. */
  notifyMobile: text('notify_mobile'),
  notifyEmail: text('notify_email'),
  /** Ring back callers who hang up before getting help. */
  callBackHangUps: boolean('call_back_hang_ups').notNull().default(true),
  /** Keep services, answers and job sheets out of every message (health businesses). */
  privateMessages: boolean('private_messages').notNull().default(false),
  /** Set while the founder has stopped the phone line. */
  phonePausedAt: tz('phone_paused_at'),
  /** Set when the business left; everything but its invoices is deleted 30 days later. */
  closedAt: tz('closed_at'),
  recordingDays: integer('recording_days').notNull().default(90),
  /** Who callers can ask about their data, shown on the privacy page. */
  privacyContact: text('privacy_contact'),
  /** Callers may mention their health. */
  handlesHealth: boolean('handles_health').notNull().default(false),
  agreementSignedOn: date('agreement_signed_on'),
  privacyLinkedOn: date('privacy_linked_on'),
  dpiaDoneOn: date('dpia_done_on'),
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
  mobile: text('mobile'),
  email: text('email'),
  sendJobSheets: boolean('send_job_sheets').notNull().default(false),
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
  direction: callDirectionEnum('direction').notNull().default('inbound'),
  /** The other person's number, whoever rang whom. */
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
  /** Failed tries at copying it; those tried least go first. */
  recordingAttempts: integer('recording_attempts').notNull().default(0),
  /** Set when the caller's details were removed; nothing may be written to the call after this. */
  erasedAt: tz('erased_at'),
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
  /** When the current time was set: a booking made or moved after its reminder was due gets no reminder. */
  timeSetAt: tz('time_set_at').notNull().defaultNow(),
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

/** One text or email: who it is for, when it is due, and what happened to it. */
export const messages = pgTable('messages', {
  id: id(),
  businessId: businessId(),
  /** Names the message uniquely, so queueing it twice does nothing. */
  key: text('key').notNull().unique(),
  /** Messages about the same event share this, e.g. a confirmation's text and email. */
  groupKey: text('group_key').notNull(),
  audience: audienceEnum('audience').notNull(),
  channel: channelEnum('channel').notNull(),
  kind: text('kind').notNull(),
  bookingId: uuid('booking_id').references(() => bookings.id, { onDelete: 'set null' }),
  callId: uuid('call_id').references(() => calls.id, { onDelete: 'set null' }),
  staffId: uuid('staff_id').references(() => staff.id, { onDelete: 'set null' }),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  dueAt: tz('due_at').notNull(),
  status: messageStatusEnum('status').notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  claimedAt: tz('claimed_at'),
  sentAt: tz('sent_at'),
  error: text('error'),
  to: text('to'),
  subject: text('subject'),
  text: text('text'),
  html: text('html'),
  provider: text('provider'),
  providerId: text('provider_id'),
  createdAt: createdAt(),
}, (t) => [index('messages_status_due').on(t.status, t.dueAt), index('messages_booking').on(t.bookingId)]);

/** One call back to someone who hung up before getting help. */
export const callbacks = pgTable('callbacks', {
  id: id(),
  businessId: businessId(),
  callId: uuid('call_id').notNull().unique().references(() => calls.id, { onDelete: 'cascade' }),
  clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
  phone: text('phone').notNull(),
  dueAt: tz('due_at').notNull(),
  status: callbackStatusEnum('status').notNull().default('queued'),
  reason: text('reason'),
  startedAt: tz('started_at'),
  resultCallId: uuid('result_call_id').references(() => calls.id, { onDelete: 'set null' }),
  provider: text('provider'),
  createdAt: createdAt(),
}, (t) => [
  index('callbacks_status_due').on(t.status, t.dueAt),
  // Two runs at once can both decide to ring someone; only one of them gets to.
  uniqueIndex('callbacks_one_waiting').on(t.businessId, t.phone).where(sql`status in ('queued', 'dialling')`),
]);

/** The founder's own company: a single row. */
export const company = pgTable('company', {
  id: integer('id').primaryKey().default(1),
  name: text('name').notNull().default(''),
  vatRegistered: boolean('vat_registered').notNull().default(false),
});

/** What a business pays. Money is whole pence, before VAT. */
export const subscriptions = pgTable('subscriptions', {
  id: id(),
  businessId: businessId(),
  status: subscriptionStatusEnum('status').notNull().default('awaiting'),
  monthlyPence: integer('monthly_pence').notNull(),
  includedMinutes: integer('included_minutes').notNull(),
  extraPence: integer('extra_pence').notNull(),
  trialDays: integer('trial_days').notNull().default(0),
  /** A change waiting for the next billing month: all three set, or none. */
  nextMonthlyPence: integer('next_monthly_pence'),
  nextIncludedMinutes: integer('next_included_minutes'),
  nextExtraPence: integer('next_extra_pence'),
  /** The first day of the first paid month; every later month is counted from it. */
  anchorOn: date('anchor_on'),
  /** The day after the last paid month, once the plan has been told to end. */
  endsOn: date('ends_on'),
  providerCustomerId: text('provider_customer_id'),
  providerSubscriptionId: text('provider_subscription_id').unique(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('subscriptions_one_live').on(t.businessId).where(sql`status <> 'ended'`)]);

/** One billing month (or the trial), with the prices it was started at. The end date is the day after the last. */
export const billingPeriods = pgTable('billing_periods', {
  id: id(),
  businessId: businessId(),
  subscriptionId: uuid('subscription_id').notNull().references(() => subscriptions.id, { onDelete: 'cascade' }),
  /** 0 is the trial; paid months count from 1. */
  seq: integer('seq').notNull(),
  startsOn: date('starts_on').notNull(),
  endsOn: date('ends_on').notNull(),
  monthlyPence: integer('monthly_pence').notNull(),
  includedMinutes: integer('included_minutes').notNull(),
  extraPence: integer('extra_pence').notNull(),
  /** These three are null until the month is over and has been added up. */
  usedSeconds: integer('used_seconds'),
  extraMinutes: integer('extra_minutes'),
  extrasPence: integer('extras_pence'),
  extrasSentAt: tz('extras_sent_at'),
  /** The bill the extra minutes went on. */
  invoiceId: uuid('invoice_id').references((): AnyPgColumn => invoices.id, { onDelete: 'set null' }),
}, (t) => [unique('billing_periods_start').on(t.subscriptionId, t.startsOn)]);

/** Bills outlive the business: accounts have to be kept. */
export const invoices = pgTable('invoices', {
  id: id(),
  businessId: uuid('business_id').references(() => businesses.id, { onDelete: 'set null' }),
  businessName: text('business_name').notNull(),
  subscriptionId: uuid('subscription_id').references(() => subscriptions.id, { onDelete: 'set null' }),
  providerInvoiceId: text('provider_invoice_id').notNull().unique(),
  number: text('number'),
  status: invoiceStatusEnum('status').notNull(),
  lines: jsonb('lines').$type<InvoiceLine[]>().notNull().default([]),
  vatPence: integer('vat_pence').notNull().default(0),
  totalPence: integer('total_pence').notNull(),
  issuedAt: tz('issued_at').notNull(),
  paidAt: tz('paid_at'),
  firstFailedAt: tz('first_failed_at'),
  /** When the newest news about it happened; older news is ignored. */
  lastEventAt: tz('last_event_at').notNull(),
  url: text('url'),
  createdAt: createdAt(),
}, (t) => [index('invoices_business').on(t.businessId, t.issuedAt)]);

/** News from the payments service that has been dealt with, so a repeat does nothing. */
export const paymentEvents = pgTable('payment_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: tz('received_at').notNull().defaultNow(),
});

/** Who opened, played, downloaded or deleted a caller's details. */
export const accessLog = pgTable('access_log', {
  id: id(),
  businessId: businessId(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  userName: text('user_name').notNull(),
  action: text('action').notNull(),
  targetId: uuid('target_id'),
  createdAt: createdAt(),
}, (t) => [index('access_log_business').on(t.businessId, t.createdAt)]);

/** The UK date each once-a-day job last ran. */
export const jobRuns = pgTable('job_runs', {
  name: text('name').primaryKey(),
  lastRunOn: date('last_run_on').notNull(),
});

export type Subscription = typeof subscriptions.$inferSelect;
export type BillingPeriod = typeof billingPeriods.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Callback = typeof callbacks.$inferSelect;
export type Business = typeof businesses.$inferSelect;
export type User = typeof users.$inferSelect;
export type Staff = typeof staff.$inferSelect;
export type Service = typeof services.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type Booking = typeof bookings.$inferSelect;
export type CallRow = typeof calls.$inferSelect;
export type InboxItem = typeof inboxItems.$inferSelect;
