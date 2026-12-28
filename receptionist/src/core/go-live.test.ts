import { expect, it } from 'vitest';
import type { Business, Subscription } from '@/db/schema';
import { goLiveList } from './go-live';

const biz = (over: Partial<Business> = {}) => ({ phoneNumber: null, handlesHealth: false, privateMessages: false, agreementSignedOn: null, privacyLinkedOn: null, dpiaDoneOn: null, callerIdCheckedOn: null, name: 'Salon One', textSender: null, ...over }) as Business;
const sub = (status: string) => ({ status }) as Subscription;

it('lists what is left before going live', () => {
  const list = goLiveList(biz(), null);
  expect(list.map((x) => x.label)).toEqual(['Agreement signed', 'Privacy page linked from their website', 'Phone number set', "Test call shows the caller's own number", 'Name shown on texts chosen', 'Payment set up']);
  expect(list.every((x) => !x.done && x.note)).toBe(true);
});

it('asks for more from a business that hears health details', () => {
  const list = goLiveList(biz({ handlesHealth: true, privateMessages: true }), null);
  expect(list).toHaveLength(8);
  expect(list.filter((x) => x.done).map((x) => x.label)).toEqual(['Keep details out of messages switched on']);
  expect(list.map((x) => x.label)).toContain('Risk assessment done');
});

it('ticks things off, with the date', () => {
  const list = goLiveList(biz({ agreementSignedOn: '2027-01-04', privacyLinkedOn: '2027-01-05', phoneNumber: '+441632960001', callerIdCheckedOn: '2027-01-06', textSender: 'SalonOne' }), sub('trial'));
  expect(list.every((x) => x.done)).toBe(true);
  expect(list[0].note).toBe('4 January');
  expect(goLiveList(biz(), sub('awaiting')).at(-1)).toMatchObject({ done: false, note: 'Waiting for the owner to enter their card' });
});
