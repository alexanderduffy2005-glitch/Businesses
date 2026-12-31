/**
 * Scripted calls, one per kind of call the receptionist handles. They run in the tests (src/voice/scenarios.test.ts)
 * and against a running copy of the app (npm run sim-call). Tool arguments use placeholders filled in from
 * earlier tool results during the call: {{service:<name>}}, {{slot0}}, {{slotStaff0}}, {{booking0}}, {{workday1}}…
 * Sector-specific caller lines will be added per business once one is chosen.
 */
import type { Scenario, Turn } from '../sim';

const EMMA = '+447700900123';
const NEW = '+447700900999';

const findCut = (day = '{{workday1}}'): Turn[] => [
  { tool: 'list_services', args: {} },
  { tool: 'find_times', args: { serviceId: '{{service:Cut & colour}}', date: day } },
];
const bookCut = (extra: Record<string, unknown> = {}): Turn => ({
  tool: 'book', args: { serviceId: '{{service:Cut & colour}}', staffId: '{{slotStaff0}}', startsAt: '{{slot0}}', name: 'Jane Doe', ...extra },
});

export const scenarios: Scenario[] = [
  {
    name: 'new-booking', description: 'A new caller books a cut and colour for tomorrow morning.', from: NEW, endedReason: 'assistant-ended-call',
    turns: [
      { agent: 'Hello, thanks for calling. How can I help?' },
      { caller: 'Hiya, could I book a cut and colour for tomorrow, please? Morning if possible.' },
      ...findCut(),
      { agent: 'I have 9 o’clock with Sarah. Shall I book that?' },
      { caller: 'Perfect. It’s Jane Doe. I’d like to go a shade lighter.' },
      bookCut({ notes: 'Wants to go a shade lighter.' }),
      { agent: 'You’re booked in for 9 o’clock tomorrow with Sarah. Anything else?' },
      { caller: 'No, that’s lovely, thanks.' },
    ],
  },
  {
    name: 'booking-with-questions', description: 'The business needs a postcode; the agent asks, then books.', from: NEW, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Can I book a cut and colour tomorrow?' },
      ...findCut(),
      { caller: '9 o’clock is fine. Jane Doe.' },
      bookCut(),
      { agent: 'Before I book that, what’s your postcode?' },
      { caller: 'SW4 7QR.' },
      bookCut({ answers: { Postcode: 'SW4 7QR' } }),
      { agent: 'All booked.' },
    ],
  },
  {
    name: 'reschedule', description: 'Emma moves her booking to another day.', from: EMMA, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Hi, it’s Emma. I need to move my appointment, something’s come up.' },
      { tool: 'find_my_bookings', args: {} },
      { agent: 'I can see your cut and colour on Thursday. When would suit instead?' },
      { caller: 'Wednesday morning?' },
      { tool: 'list_services', args: {} },
      { tool: 'find_times', args: { serviceId: '{{service:Cut & colour}}', date: '{{workday2}}' } },
      { caller: 'The first one, please.' },
      { tool: 'move_booking', args: { bookingId: '{{booking0}}', startsAt: '{{slot0}}', staffId: '{{slotStaff0}}' } },
      { agent: 'Done, you’re moved.' },
    ],
  },
  {
    name: 'late-cancel', description: 'Emma tries to cancel today’s booking; it’s too late, so the agent takes a message.', from: EMMA, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'I need to cancel my appointment this afternoon, I’m poorly.' },
      { tool: 'find_my_bookings', args: {} },
      { tool: 'cancel_booking', args: { bookingId: '{{booking0}}' } },
      { agent: 'I’m sorry, it’s too close to the appointment for me to cancel. I’ll pass a message to the team.' },
      { tool: 'take_message', args: { name: 'Emma Clarke', message: 'Wants to cancel this afternoon’s appointment: unwell. Too late to cancel by phone.' } },
    ],
  },
  {
    name: 'faq', description: 'A caller asks about parking and opening hours, then hangs up happy.', from: NEW, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Do you have parking nearby?' },
      { agent: 'There’s a pay and display car park just behind us.' },
      { caller: 'And are you open on Saturdays?' },
      { agent: 'Yes, Saturdays from 9 until 5.' },
      { caller: 'Great, thanks. Bye.' },
    ],
  },
  {
    name: 'message', description: 'Tom leaves a message for the owner.', from: '+447700900456', endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Can you tell Sarah I left my scarf there yesterday?' },
      { tool: 'take_message', args: { name: 'Tom Hughes', message: 'Left a grey scarf in the salon yesterday. Can it be kept aside?' } },
      { agent: 'I’ve passed that on.' },
    ],
  },
  {
    name: 'lead', description: 'A caller asks about bridal hair for a wedding party.', from: NEW, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'I’m getting married in June and want hair for me and four bridesmaids.' },
      { tool: 'record_lead', args: { name: 'Hannah Lee', summary: 'Bridal hair for bride and four bridesmaids, June wedding.', answers: { Budget: '£200', Date: '14 June' } } },
      { agent: 'I’ve passed your details on and someone will be in touch.' },
    ],
  },
  {
    name: 'callback', description: 'A caller wants the owner to ring back after work.', from: NEW, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Could someone call me back about colour correction? After 5 is best.' },
      { tool: 'request_callback', args: { name: 'Lucy Grant', reason: 'Colour correction after a home dye went wrong.', bestTime: 'after 5pm' } },
      { agent: 'I’ve asked them to call you back after 5.' },
    ],
  },
  {
    name: 'new-caller', description: 'Someone who has never called before books.', from: '+447700900777', endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Hi, first time calling. Can I get a cut and colour tomorrow?' },
      ...findCut(),
      { caller: 'Yes please, Priya Shah.' },
      bookCut({ name: 'Priya Shah' }),
    ],
  },
  {
    name: 'hang-up-mid-booking', description: 'The caller hangs up while times are being offered.', from: NEW, endedReason: 'customer-ended-call',
    turns: [
      { caller: 'Can I book a cut and colour tomorrow?' },
      ...findCut(),
      { agent: 'I have 9 o’clock with Sarah. Shall I book that?' },
    ],
  },
  {
    name: 'slot-taken', description: 'Someone books the offered time before the caller confirms.', from: NEW, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Can I book a cut and colour tomorrow?' },
      ...findCut(),
      { hook: 'owner-books-first-slot' },
      { caller: 'The first one, please.' },
      bookCut(),
      { agent: 'Sorry, that time has just gone. Let me look again.' },
      { tool: 'find_times', args: { serviceId: '{{service:Cut & colour}}', date: '{{workday1}}' } },
      bookCut(),
    ],
  },
  {
    name: 'server-error', description: 'The booking system fails mid-call; the agent apologises.', from: NEW, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Can I book a cut and colour tomorrow?' },
      ...findCut(),
      bookCut(),
      { agent: 'I’m so sorry, something’s gone wrong on my side. I’ll make sure the team calls you back.' },
    ],
  },
  {
    name: 'unknown-number', description: 'A call to a number no business uses.', from: NEW, to: '+441632960999', endedReason: 'customer-ended-call',
    turns: [{ tool: 'list_services', args: {} }],
  },
  {
    name: 'forged', description: 'A request that does not come from Vapi.', from: NEW, secret: 'not-the-secret', endedReason: 'assistant-ended-call',
    turns: [...findCut(), bookCut()],
  },
  {
    name: 'withheld-number', description: 'A caller with a withheld number books once they give their number.', from: null, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Can I book a cut and colour tomorrow?' },
      ...findCut(),
      bookCut({ name: 'Tom Hughes' }),
      { agent: 'Your number is withheld. What’s the best number for you?' },
      { caller: '07700 900456.' },
      bookCut({ name: 'Tom Hughes', phone: '07700900456' }),
    ],
  },
  {
    name: 'happy-hang-up', description: 'A caller asks about parking, gets the answer and hangs up: no call-back.', from: NEW, endedReason: 'customer-ended-call',
    turns: [
      { caller: 'Is there parking nearby?' },
      { agent: 'Yes, there’s a car park on Back Lane, just behind us.' },
      { caller: 'Brilliant, thanks. Bye!' },
    ],
  },
  {
    name: 'rings-again', description: 'The person who hung up mid-booking rings again and books: the call-back is dropped.', from: NEW, endedReason: 'assistant-ended-call',
    turns: [
      { caller: 'Hi, I got cut off. Can I book that cut and colour tomorrow?' },
      ...findCut(),
      { caller: 'The first one, please. Jane Doe.' },
      bookCut(),
      { agent: 'You’re booked in.' },
    ],
  },
  {
    name: 'call-back-books', description: 'We ring back someone who hung up, and they book.', from: NEW, outbound: true, endedReason: 'assistant-ended-call',
    turns: [
      { agent: 'Hi, this is Sophie. We got cut off a moment ago, so I’m ringing you back. How can I help?' },
      { caller: 'Oh, thanks for ringing. I wanted a cut and colour tomorrow.' },
      ...findCut(),
      { caller: 'The first one, please. Jane Doe.' },
      bookCut(),
      { agent: 'You’re booked in.' },
    ],
  },
];
