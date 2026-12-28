/** What should be done before a business takes real calls. It reminds the founder; it never stops anything. */
import type { Business, Subscription } from '@/db/schema';
import { formatDate } from './billing/dates';
import { textSenderFor } from './notify/text-sender';

export type GoLiveItem = { label: string; done: boolean; note: string };

export function goLiveList(b: Business, sub: Subscription | null): GoLiveItem[] {
  const dated = (label: string, on: string | null, todo: string): GoLiveItem => ({ label, done: !!on, note: on ? formatDate(on) : todo });
  const paying = !!sub && ['trial', 'active'].includes(sub.status);
  return [
    dated('Agreement signed', b.agreementSignedOn, 'Both of you sign the data processing agreement'),
    dated('Privacy page linked from their website', b.privacyLinkedOn, 'Give them the link to their privacy page'),
    { label: 'Phone number set', done: !!b.phoneNumber, note: b.phoneNumber ? '' : 'Add it under Phone' },
    dated("Test call shows the caller's own number", b.callerIdCheckedOn, 'Ring their usual number from a mobile, and look at the number on the call page'),
    { label: 'Name shown on texts chosen', done: !!b.textSender, note: b.textSender ?? `Without one it will be ${textSenderFor(b)}` },
    { label: 'Payment set up', done: paying, note: paying ? '' : sub?.status === 'awaiting' ? 'Waiting for the owner to enter their card' : 'Set up a plan and send the payment link' },
    ...(b.handlesHealth ? [
      dated('Risk assessment done', b.dpiaDoneOn, 'Needed because callers may mention their health'),
      { label: 'Keep details out of messages switched on', done: b.privateMessages, note: b.privateMessages ? '' : 'Switch it on under Business details' },
    ] : []),
  ];
}

/** What the founder is asked before a business goes live. */
export function goLiveQuestion(todo: string[], coming: number): string {
  const [are, clients, reminders, any] = coming === 1
    ? ['1 booking is', 'That client', 'a real reminder', 'it was'] : [`${coming} bookings are`, 'Those clients', 'real reminders', 'any were'];
  const parts = [
    ...(todo.length ? [`Still to do:\n${todo.map((x) => `- ${x}`).join('\n')}`] : []),
    ...(coming ? [`${are} still to come. ${clients} will get ${reminders}. If ${any} only for practice, press Cancel and cancel ${coming === 1 ? 'it' : 'them'} in the calendar first.`] : []),
  ];
  return parts.length ? [...parts, 'Go live anyway?'].join('\n\n') : 'Go live? Anyone will be able to ring, and clients will get real messages.';
}
