/** Turns one business's settings into the instructions and tools its phone agent runs with. */
import type { Settings } from '../settings';
import { TIMEZONE } from '../availability';
import { WEEKDAYS } from '../time';
import { mode, need, type Env } from '../env';
import { TOOL_NAMES, type ToolName } from './types';

export { TOOL_NAMES, type ToolName } from './types';

const obj = (properties: Record<string, object>, required: string[] = []) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const s = (description: string) => ({ type: 'string', description });
const answers = { type: 'object', description: 'Answers to the business questions, keyed by the question label', additionalProperties: { type: 'string' } };

const TOOLS: Record<ToolName, { description: string; parameters: object }> = {
  list_services: { description: 'List the services, durations and prices this business offers.', parameters: obj({}) },
  find_times: {
    description: 'Find up to three free times for a service on one day. Always use this before offering any time.',
    parameters: obj({ serviceId: s('Service id'), date: s('Day in YYYY-MM-DD (UK date)'), staffId: s('Optional staff id the caller asked for') }, ['serviceId', 'date']),
  },
  book: {
    description: 'Book a time returned by find_times, after reading the details back to the caller and getting a yes.',
    parameters: obj({
      serviceId: s('Service id'), staffId: s('Staff id from find_times'), startsAt: s('startsAt exactly as find_times returned it'),
      name: s("Caller's full name"), phone: s('Only if the caller gives a different number'), email: s('Email if given'),
      address: s('Address if the business needs it'), notes: s('Short notes or reason for visit, in the caller’s words'), answers,
    }, ['serviceId', 'staffId', 'startsAt', 'name']),
  },
  find_my_bookings: {
    description: "Find the caller's upcoming bookings. Uses their phone number; give name and date if they are calling from another phone.",
    parameters: obj({ name: s('Name on the booking'), date: s('Day of the booking, YYYY-MM-DD') }),
  },
  move_booking: {
    description: 'Move one of the caller’s bookings (from find_my_bookings) to a new time from find_times.',
    parameters: obj({ bookingId: s('Booking id from find_my_bookings'), startsAt: s('New start from find_times'), staffId: s('Staff id from find_times'), name: s('Name on the booking, if calling from another phone') }, ['bookingId', 'startsAt']),
  },
  cancel_booking: { description: 'Cancel one of the caller’s bookings (from find_my_bookings).', parameters: obj({ bookingId: s('Booking id'), name: s('Name on the booking, if calling from another phone') }, ['bookingId']) },
  take_message: { description: 'Take a message for the business owner.', parameters: obj({ name: s("Caller's name"), message: s('The message, in full') }, ['message']) },
  request_callback: {
    description: 'Ask the owner to call the caller back.',
    parameters: obj({ name: s("Caller's name"), reason: s('What it is about'), bestTime: s('When suits them') }, ['reason']),
  },
  record_lead: {
    description: 'Save a quote request or enquiry for the owner, with the answers to the business questions.',
    parameters: obj({ name: s("Caller's name"), summary: s('What they want, in full'), answers }, ['summary']),
  },
};

export function toolDefinitions() {
  return TOOL_NAMES.map((name) => ({ name, ...TOOLS[name] }));
}

const RULES = [
  'Never claim to be a human. If asked whether you are a person or a machine, say honestly that you are the business’s AI assistant, then carry on helping.',
  'Never give medical, legal or safety advice. For health questions, only book or take a message.',
  'If the caller describes an emergency, tell them to call 999 now, or 111 for urgent medical help, and stop booking.',
  'Never state a price, time, policy or fact that is not in these instructions or a tool result. If you do not know, say so and take a message.',
  'Always use find_times before offering any time, and offer at most three.',
  'Read the booking back (service, day, time, name) and get a yes before calling book.',
  'If a tool returns an error, follow what it says. If something went wrong, apologise and take a message.',
  'Ask the business questions listed below when they apply, and pass the answers to book or record_lead.',
  'Keep replies short and natural, warm and professional, in British English.',
  'When the caller has what they need, say goodbye and end the call yourself.',
];

const CALL_BACK_RULES = [
  'You are ringing this person back because they rang earlier and hung up. Do not say what the earlier call was about unless they do: someone else may have answered.',
  'If you reach voicemail, hang up without leaving a message.',
];

export function buildSystemPrompt(st: Settings, now: Date, callBack = false): string {
  const b = st.business;
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: TIMEZONE, dateStyle: 'full', timeStyle: 'short' }).format(now);
  const active = st.services.filter((x) => x.active);
  const staffFor = (id: string) => st.staff.filter((m) => m.active && m.serviceIds.includes(id)).map((m) => `${m.name} (id ${m.id})`);
  const hours = WEEKDAYS.map((d, i) => {
    const rows = st.openingHours.filter((h) => h.weekday === i);
    return `${d}: ${rows.length ? rows.map((h) => `${h.opens}–${h.closes}`).join(', ') : 'closed'}`;
  });
  const serviceName = (id: string) => st.services.find((x) => x.id === id)?.name ?? 'unknown service';
  const questions = b.callerQuestions.map((q) =>
    `- ${q.label}: "${q.question}"${q.required ? ' (required)' : ''}${q.serviceIds ? ` — only for ${q.serviceIds.map(serviceName).join(', ')}` : ''}`);
  return [
    `You are ${b.agentName}, the receptionist answering the phone for ${b.name}.`,
    `It is now ${day} (UK time).`,
    '',
    ...[...RULES, ...(callBack ? CALL_BACK_RULES : [])].map((r) => `RULE: ${r}`),
    '',
    'Services (id, length, price):',
    ...active.map((x) => `- ${x.name} (id ${x.id}), ${x.durationMinutes} min, ${x.priceText || 'price on request'}. Staff: ${staffFor(x.id).join(', ') || 'none'}`),
    '',
    'Opening hours:',
    ...hours,
    '',
    `Booking rules: at least ${b.minNoticeMinutes} minutes' notice; up to ${b.maxDaysAhead} days ahead; cancellations need ${Math.round(b.cancelNoticeMinutes / 60)} hours' notice.`,
    b.requiresAddress ? 'This business visits customers: always ask for the full address and postcode.' : 'Customers come to the business; you do not need their address.',
    '',
    'Questions to ask callers:',
    ...(questions.length ? questions : ['- none']),
    '',
    'Facts you may share:',
    ...(b.faqs.length ? b.faqs.map((f) => `- Q: ${f.question} A: ${f.answer}`) : ['- none beyond the above']),
  ].join('\n');
}

/** The model the phone agent talks with. */
export const voiceModel = () => process.env.VAPI_MODEL || 'claude-sonnet-5';

export type AssistantConfig = {
  name: string;
  firstMessage: string;
  model: { provider: 'anthropic'; model: string; messages: { role: 'system'; content: string }[]; tools: object[] };
  voice: { provider: '11labs'; voiceId: string };
  transcriber: { provider: 'deepgram'; model: 'nova-3'; language: 'en-GB' };
  /** loggingEnabled: the phone service's own detailed log, for putting things right while practising. */
  artifactPlan: { recordingEnabled: true; recordingFormat: 'mp3'; pcapEnabled: false; loggingEnabled: boolean };
  analysisPlan: { summaryPlan: { enabled: false }; successEvaluationPlan: { enabled: false } };
  maxDurationSeconds: number;
  serverMessages: ['tool-calls', 'end-of-call-report', 'status-update'];
  server: { url: string; headers: { 'x-vapi-secret': string } };
};

/** Longest call, so one left open cannot run up a bill. */
const MAX_CALL_SECONDS = 900;

/** The voice used when a business has none of its own. Real calls need a real one. */
const defaultVoice = (env: Env = process.env) => (mode(env, 'MESSAGING_MODE') === 'live' ? need(env, 'DEFAULT_VOICE_ID') : env.DEFAULT_VOICE_ID || 'british-female-warm');

/** The business's own greeting, or the standard one. Either way the caller hears that the call is recorded. */
function greeting(own: string | null, name: string, agentName: string) {
  if (!own?.trim()) return `Hi, thanks for calling ${name}, this is ${agentName}. Just so you know, calls are recorded. How can I help?`;
  return /\b(is|are|be|being)\s+recorded\b|\bwe\s+(may\s+)?record\b/i.test(own) ? own : `${own.trim()} Just so you know, calls are recorded.`;
}

/** What someone hears when we ring them back. */
const callBackGreeting = (kind: 'just-now' | 'earlier', name: string, agentName: string) =>
  `Hi, this is ${agentName} from ${name}. ${kind === 'just-now' ? 'We got cut off a moment ago' : 'You rang us earlier'}, so I'm ringing you back. Just so you know, calls are recorded. How can I help?`;

export function buildAssistant(st: Settings, now: Date, opts: { serverUrl: string; secret: string; model: string; callBack?: 'just-now' | 'earlier' }): AssistantConfig {
  const b = st.business;
  const server = { url: opts.serverUrl, headers: { 'x-vapi-secret': opts.secret } as { 'x-vapi-secret': string } };
  return {
    name: `${b.name} receptionist`.slice(0, 40),
    firstMessage: opts.callBack ? callBackGreeting(opts.callBack, b.name, b.agentName) : greeting(b.greeting, b.name, b.agentName),
    model: {
      provider: 'anthropic',
      model: opts.model,
      messages: [{ role: 'system', content: buildSystemPrompt(st, now, !!opts.callBack) }],
      tools: [...toolDefinitions().map((t) => ({ type: 'function', function: t, server })), { type: 'endCall' }],
    },
    voice: { provider: '11labs', voiceId: b.voiceId || defaultVoice() },
    transcriber: { provider: 'deepgram', model: 'nova-3', language: 'en-GB' },
    artifactPlan: { recordingEnabled: true, recordingFormat: 'mp3', pcapEnabled: false, loggingEnabled: b.stage === 'practice' },
    analysisPlan: { summaryPlan: { enabled: false }, successEvaluationPlan: { enabled: false } }, // we write our own
    maxDurationSeconds: MAX_CALL_SECONDS,
    serverMessages: ['tool-calls', 'end-of-call-report', 'status-update'],
    server,
  };
}
