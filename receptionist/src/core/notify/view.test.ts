import { describe, it, expect, beforeEach } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking, addCall } from '@/test/fixtures';
import { callbacks, messages } from '@/db/schema';
import type { Db } from '@/db/client';
import type { SessionUser } from '../access';
import { bookingMessages, clientNotice, newestMessages } from './view';

const at = (s: string) => new Date(s);
const now = at('2027-01-04T08:00:00Z');
let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, bookingId: string, n = 0;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  bookingId = (await addBooking(db, s, at('2027-01-05T10:00:00Z'))).id;
});
const user = (role: 'owner' | 'staff', businessId = s.biz.id): SessionUser => ({ id: 'u', role, businessId });
const add = (over: Partial<typeof messages.$inferInsert> = {}) => db.insert(messages).values({
  businessId: s.biz.id, key: `k${n++}`, groupKey: 'g', audience: 'client', channel: 'sms', kind: 'client.booked', bookingId, dueAt: now, createdAt: new Date(now.getTime() + n * 1000), ...over,
});

describe('messages about a booking', () => {
  it('says what was sent, when, and what went wrong', async () => {
    await add({ status: 'sent', sentAt: at('2027-01-04T08:01:00Z'), to: '+447700900123', text: 'You are booked' });
    await add({ channel: 'email', status: 'skipped', error: 'No email address' });
    await add({ kind: 'client.reminder', dueAt: at('2027-01-04T10:00:00Z') });
    await add({ kind: 'client.moved', status: 'failed', error: 'number blocked', to: '+447700900123', text: 'Moved' });
    await add({ kind: 'client.cancelled', status: 'unsure', error: 'It is not known whether this arrived' });
    const rows = await bookingMessages(db, user('owner'), s.biz.id, bookingId);
    expect(rows.map((r) => [r.label, r.status, r.reason])).toEqual([
      ['Confirmation · text to 07700 900123', 'Sent', null],
      ['Confirmation · email', 'Not sent', 'No email address'],
      ['Reminder · text', 'Waiting', null],
      ['Change of time · text to 07700 900123', 'Not delivered', 'number blocked'],
      ['Cancellation · text', 'May not have arrived', null],
    ]);
    expect(rows[0]).toMatchObject({ at: at('2027-01-04T08:01:00Z'), text: 'You are booked' });
    expect(rows[2].at).toEqual(at('2027-01-04T10:00:00Z'));
  });

  it('staff logins see that the owner and staff were told, but not what was said or their numbers', async () => {
    await add({ status: 'sent', sentAt: now, to: '+447700900123', text: 'You are booked' });
    await add({ audience: 'owner', kind: 'owner.call', status: 'sent', sentAt: now, to: '+447700900001', text: 'Secret' });
    await add({ audience: 'staff', kind: 'staff.sheet', staffId: s.sarah.id, channel: 'email', status: 'sent', sentAt: now, to: 'sarah@example.com', text: 'Secret' });
    const staffSee = await bookingMessages(db, user('staff'), s.biz.id, bookingId);
    expect(staffSee.map((r) => [r.label, r.text])).toEqual([
      ['Confirmation · text to 07700 900123', 'You are booked'], ['Job sheet · text to the owner', null], ['Job sheet · email to Sarah', null],
    ]);
    expect(JSON.stringify(staffSee)).not.toMatch(/Secret|900001|sarah@/);
    expect((await bookingMessages(db, user('owner'), s.biz.id, bookingId)).map((r) => r.text)).toEqual(['You are booked', 'Secret', 'Secret']);
  });

  it('never shows another business’s messages', async () => {
    await add();
    const other = await seedSalon(db, 'other');
    expect(await bookingMessages(db, user('owner', other.biz.id), other.biz.id, bookingId)).toEqual([]);
    await expect(bookingMessages(db, user('owner', other.biz.id), s.biz.id, bookingId)).rejects.toThrow();
  });
});

describe('what the cancel box promises', () => {
  it('matches how the client can be reached', () => {
    const c = { name: 'Jane', phone: '+447700900123', email: 'jane@example.com' };
    expect(clientNotice(c)).toBe('Jane will be told by text and email.');
    expect(clientNotice({ ...c, email: null })).toBe('Jane will be told by text.');
    expect(clientNotice({ ...c, email: 'jane at gmail' })).toBe('Jane will be told by text.');
    expect(clientNotice({ ...c, phone: '+441632960555' })).toBe('Jane will be told by email.');
    expect(clientNotice({ ...c, phone: '+441632960555', email: '' })).toBe("Jane can't be texted or emailed, so please ring them.");
    expect(clientNotice(c, true)).toBe('This booking has already started, so Jane will not be told.');
  });
});

describe('the messages page', () => {
  it('lists messages and call-backs, newest first, for one business or all', async () => {
    await add({ text: 'first' }); await add({ text: 'second' });
    const other = await seedSalon(db, 'other');
    await add({ businessId: other.biz.id, bookingId: null, text: 'theirs' });
    const call = await addCall(db, s.biz.id, null);
    await db.insert(callbacks).values({ businessId: s.biz.id, callId: call.id, phone: '+447700900999', dueAt: now });
    const all = await newestMessages(db, {});
    expect(all.messages.map((m) => [m.text, m.businessName])).toEqual([['theirs', 'Salon other'], ['second', 'Salon salon'], ['first', 'Salon salon']]);
    expect(all.callbacks).toHaveLength(1);
    const one = await newestMessages(db, { businessId: other.biz.id });
    expect([one.messages.length, one.callbacks.length]).toEqual([1, 0]);
    expect((await newestMessages(db, { businessId: 'nonsense' })).messages).toEqual([]);
  });
});

it('staff are not told that a business is practising', async () => {
  await add({ status: 'skipped', error: 'Practice: not sent' });
  expect((await bookingMessages(db, user('owner'), s.biz.id, bookingId))[0].reason).toBe('Practice: not sent');
  expect((await bookingMessages(db, user('staff'), s.biz.id, bookingId))[0].reason).toBeNull();
});
