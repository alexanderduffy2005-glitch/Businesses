import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { breakRow, createTestDb } from '@/test/db';
import { seedSalon, addBooking, addPlan } from '@/test/fixtures';
import { approvedContacts, bookings, businesses, clients, inboxItems, messages, services, staff, users } from '@/db/schema';
import type { Db } from '@/db/client';
import { sendDue } from './send';
import { getSenders } from './senders';
import type { Content, MessageSender, SendResult, Senders } from './types';

const BASE = 'https://app.test';
const now = new Date('2027-01-04T08:00:00Z');
const later = (minutes: number, from = now) => new Date(from.getTime() + minutes * 60_000);
const TUE10 = new Date('2027-01-05T10:00:00Z');

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, bookingId: string, n = 0;
beforeEach(async () => {
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: '+441632960001', notifyMobile: '+447700900001' }).where(eq(businesses.id, s.biz.id));
  await db.update(clients).set({ email: 'emma@example.com' }).where(eq(clients.id, s.emma.id));
  bookingId = (await addBooking(db, s, TUE10)).id;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

/** Answers each send with the next scripted result; "ok" once the script runs out. */
class Fake implements MessageSender {
  name = 'fake';
  sent: { c: Content; key: string }[] = [];
  constructor(private script: (SendResult | 'throw')[] = [], private always?: SendResult) {}
  async send(c: Content, key: string): Promise<SendResult> {
    this.sent.push({ c, key });
    await new Promise((r) => setTimeout(r, 1));
    const next = this.script.shift() ?? this.always ?? { ok: true as const, id: `id-${key}` };
    if (next === 'throw') throw new Error('timed out');
    return next;
  }
}
const FAIL: SendResult = { ok: false, retry: true, error: 'provider busy' };
const NEVER: SendResult = { ok: false, retry: false, error: 'number blocked' };
const senders = (sms: MessageSender, email: MessageSender = sms): Senders =>
  ({ sms, email, dialler: { name: 'none', dial: async () => ({ ok: false, error: 'no' }) } });

async function queue(over: Partial<typeof messages.$inferInsert> = {}) {
  const [m] = await db.insert(messages).values({
    businessId: s.biz.id, key: `k${n++}`, groupKey: 'g', audience: 'client', channel: 'sms', kind: 'client.booked', bookingId, dueAt: now,
    data: { startsAt: TUE10.toISOString(), staffId: s.sarah.id }, ...over,
  }).returning();
  return m;
}
const row = async (id: string) => (await db.select().from(messages).where(eq(messages.id, id)))[0];
const inbox = () => db.select().from(inboxItems);

describe('sending', () => {
  it('sends what is due, once, and keeps what was sent', async () => {
    const m = await queue();
    const notYet = await queue({ dueAt: later(1) });
    const f = new Fake();
    expect(await sendDue(db, senders(f), now, BASE)).toEqual({ sent: 1, failed: 0, skipped: 0 });
    expect(await sendDue(db, senders(f), now, BASE)).toEqual({ sent: 0, failed: 0, skipped: 0 });
    expect(await row(m.id)).toMatchObject({ status: 'sent', sentAt: now, to: '+447700900123', provider: 'fake', providerId: `id-${m.key}`, attempts: 1,
      text: expect.stringContaining("you're booked") });
    expect((await row(notYet.id)).status).toBe('queued');
  });

  it('two copies running together never send the same message twice', async () => {
    for (let i = 0; i < 5; i++) await queue();
    const f = new Fake();
    const [a, b] = await Promise.all([sendDue(db, senders(f), now, BASE), sendDue(db, senders(f), now, BASE)]);
    expect(a.sent + b.sent).toBe(5);
    expect(new Set(f.sent.map((x) => x.key)).size).toBe(5);
    expect(f.sent).toHaveLength(5);
  });

  it('tries again after 1, 5, 15 and 40 minutes', async () => {
    const m = await queue();
    const f = new Fake([FAIL, FAIL, FAIL, FAIL]);
    let t = now;
    for (const wait of [1, 5, 15, 40]) {
      await sendDue(db, senders(f), t, BASE);
      expect(await row(m.id)).toMatchObject({ status: 'queued', dueAt: later(wait, t), error: 'provider busy' });
      await sendDue(db, senders(f), later(wait - 0.5, t), BASE); // too soon
      t = later(wait, t);
    }
    await sendDue(db, senders(f), t, BASE);
    expect(await row(m.id)).toMatchObject({ status: 'sent', attempts: 5, error: null });
    expect(f.sent).toHaveLength(5);
  });

  it('gives up after five tries, or at once when it can never work', async () => {
    const m = await queue({ attempts: 4 });
    expect(await sendDue(db, senders(new Fake([FAIL])), now, BASE)).toEqual({ sent: 0, failed: 1, skipped: 0 });
    expect(await row(m.id)).toMatchObject({ status: 'failed', attempts: 5, error: 'provider busy' });
    const blocked = await queue();
    await sendDue(db, senders(new Fake([NEVER])), now, BASE);
    expect(await row(blocked.id)).toMatchObject({ status: 'failed', attempts: 1, error: 'number blocked' });
  });

  it('flags a message when it is not known whether it went, and never repeats it', async () => {
    const m = await queue();
    const f = new Fake(['throw']);
    await sendDue(db, senders(f), now, BASE);
    expect((await row(m.id)).status).toBe('unsure');
    const crashed = await queue({ status: 'sending', claimedAt: later(-11), attempts: 1 });
    const busy = await queue({ status: 'sending', claimedAt: later(-9), attempts: 1 });
    await sendDue(db, senders(f), later(0), BASE);
    expect((await row(crashed.id)).status).toBe('unsure');
    expect((await row(busy.id)).status).toBe('sending');
    expect(f.sent).toHaveLength(1);
  });

  it('checks again before each retry: a message that is no longer true is dropped', async () => {
    const m = await queue();
    const f = new Fake([FAIL]);
    await sendDue(db, senders(f), now, BASE);
    await db.update(bookings).set({ startsAt: new Date('2027-01-05T12:00:00Z') }).where(eq(bookings.id, bookingId));
    expect(await sendDue(db, senders(f), later(1), BASE)).toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(await row(m.id)).toMatchObject({ status: 'skipped', error: 'The booking has changed since' });
    expect(f.sent).toHaveLength(1);
  });

  it('one message that cannot be written does not hold up the next', async () => {
    await db.update(staff).set({ sendJobSheets: true, mobile: '+447700900003' }).where(eq(staff.id, s.james.id));
    const bad = await queue({ kind: 'staff.gone', audience: 'staff', staffId: s.james.id, data: { startsAt: 'not a time' }, dueAt: later(-1) });
    const good = await queue();
    await sendDue(db, senders(new Fake()), now, BASE);
    expect((await row(good.id)).status).toBe('sent');
    // Nothing was sent, so it is safe to try again.
    expect(await row(bad.id)).toMatchObject({ status: 'queued', dueAt: later(1), error: 'The message could not be written' });
  });
});

describe('when a client could not be told', () => {
  const pair = async (kind = 'client.booked') => [await queue({ kind, groupKey: 'p' }), await queue({ kind, groupKey: 'p', channel: 'email' })];

  it('nothing for the owner to do if either the text or the email arrived', async () => {
    await pair();
    await sendDue(db, senders(new Fake([], NEVER), new Fake()), now, BASE);
    expect(await inbox()).toHaveLength(0);
  });

  it('waits while the other one may still arrive', async () => {
    await pair();
    await sendDue(db, senders(new Fake([], NEVER), new Fake([], FAIL)), now, BASE);
    expect(await inbox()).toHaveLength(0);
  });

  it('asks the owner to ring when neither did, once, without saying what the booking is for', async () => {
    await pair();
    await sendDue(db, senders(new Fake([], NEVER)), now, BASE);
    const items = await inbox();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'message', clientId: s.emma.id, businessId: s.biz.id,
      body: "We couldn't reach Emma Clarke about their booking on Tue 5 Jan 10:00. Please ring them on 07700 900123." });
    const [svc] = await db.select().from(services).where(eq(services.id, s.cut.id)).orderBy(asc(services.name));
    expect(items[0].body).not.toContain(svc.name);
  });

  it('counts "not sure" as not told, and a skipped email as no help', async () => {
    await queue({ groupKey: 'q', channel: 'email', status: 'skipped', error: 'No email address' });
    await queue({ groupKey: 'q' });
    await sendDue(db, senders(new Fake(['throw'])), now, BASE);
    expect(await inbox()).toHaveLength(1);
  });

  it('two runs clearing up after the same crash ask only once', async () => {
    await queue({ status: 'sending', claimedAt: later(-11), attempts: 1 });
    await Promise.all([sendDue(db, senders(new Fake()), now, BASE), sendDue(db, senders(new Fake()), now, BASE)]);
    expect(await inbox()).toHaveLength(1);
  });

  it('a reminder that failed is not worth a call', async () => {
    await pair('client.reminder');
    await sendDue(db, senders(new Fake([], NEVER)), now, BASE);
    expect(await inbox()).toHaveLength(0);
  });
});

describe('choosing senders', () => {
  it('the test senders accept everything', async () => {
    vi.stubEnv('MESSAGING_MODE', '');
    const t = getSenders();
    expect([t.sms.name, t.email.name, t.dialler.name]).toEqual(['test', 'test', 'test']);
    expect(await t.sms.send({ to: 'x', fromName: 'x', sender: null, replyTo: null, subject: null, text: 'x', html: null }, 'k')).toEqual({ ok: true, id: 'test-k' });
  });
});

describe('night time', () => {
  const NIGHT = new Date('2027-01-04T20:50:00Z'), MORNING = new Date('2027-01-05T07:00:00Z');
  const WED = new Date('2027-01-06T10:00:00Z');
  const staffText = async (over: Partial<typeof messages.$inferInsert> = {}) => {
    await db.update(staff).set({ mobile: '+447700900002', sendJobSheets: true }).where(eq(staff.id, s.sarah.id));
    const b = await addBooking(db, s, WED);
    return queue({ audience: 'staff', kind: 'staff.booked', staffId: s.sarah.id, bookingId: b.id, dueAt: NIGHT,
      data: { startsAt: WED.toISOString(), staffId: s.sarah.id, hold: { startsAt: WED.toISOString() } }, ...over });
  };

  it('a retry that would land after 9pm waits for the morning', async () => {
    const m = await staffText();
    const f = new Fake([], FAIL);
    for (const wait of [0, 1, 6, 21, 61]) await sendDue(db, senders(f), later(wait, NIGHT), BASE);
    expect(f.sent).toHaveLength(3); // 20:50, 20:51 and 20:56
    expect((await row(m.id)).dueAt).toEqual(MORNING);
  });

  it('a text left over from the day waits too, without using up a try', async () => {
    const m = await staffText();
    const f = new Fake();
    await sendDue(db, senders(f), later(30, NIGHT), BASE);
    expect(f.sent).toHaveLength(0);
    expect(await row(m.id)).toMatchObject({ status: 'queued', dueAt: MORNING, attempts: 0 });
    await sendDue(db, senders(f), MORNING, BASE);
    expect(f.sent).toHaveLength(1);
  });

  it('urgent ones, clients and emails do not wait', async () => {
    await staffText({ data: { startsAt: WED.toISOString(), staffId: s.sarah.id, hold: { urgent: true, startsAt: WED.toISOString() } } });
    await queue({ dueAt: NIGHT });
    const f = new Fake();
    await sendDue(db, senders(f), later(30, NIGHT), BASE);
    expect(f.sent).toHaveLength(2);
  });
});

describe('clients who cannot be reached', () => {
  it('a refused text and an email address that cannot work: the owner is asked to ring', async () => {
    await db.update(clients).set({ email: 'jane at gmail' }).where(eq(clients.id, s.emma.id));
    await queue({ createdAt: now });
    await queue({ channel: 'email', createdAt: later(1) });
    await sendDue(db, senders(new Fake([NEVER])), now, BASE);
    expect(await inbox()).toHaveLength(1);
  });

  it('nothing to do when the booking has simply changed since', async () => {
    await db.update(bookings).set({ status: 'cancelled' }).where(eq(bookings.id, bookingId));
    await queue(); await queue({ channel: 'email' });
    await sendDue(db, senders(new Fake()), now, BASE);
    expect(await inbox()).toHaveLength(0);
  });
});

describe('long and broken runs', () => {
  it('a long run reads the clock as it goes, so another run does not think it has died', async () => {
    let time = now;
    const slow: MessageSender = { name: 'slow', send: async (_, key) => { time = later(11, time); return { ok: true, id: key }; } };
    const first = await queue({ createdAt: now }), second = await queue({ createdAt: later(1) });
    await sendDue(db, senders(slow), () => time, BASE);
    expect((await row(first.id)).sentAt).toEqual(later(11));
    expect((await row(second.id)).claimedAt).toEqual(later(11));
  });

  it('a message that cannot be saved does not stop the others', async () => {
    const bad = await queue({ status: 'sending', claimedAt: later(-20) });
    const good = await queue();
    await breakRow(db, 'messages', 'id', bad.id);
    await sendDue(db, senders(new Fake()), now, BASE);
    expect((await row(good.id)).status).toBe('sent');
  });
});

describe('a practice business', () => {
  beforeEach(async () => { await db.update(businesses).set({ stage: 'practice' }); });

  it('a text to a stranger is written, kept and not sent, and the owner is not asked to ring them', async () => {
    const m = await queue(), f = new Fake();
    expect(await sendDue(db, senders(f), now, BASE)).toEqual({ sent: 0, failed: 0, skipped: 1 });
    expect(await row(m.id)).toMatchObject({ status: 'skipped', error: 'Practice: not sent', to: '+447700900123', text: expect.stringContaining('booked') });
    expect(f.sent).toEqual([]);
    expect(await inbox()).toEqual([]);
  });
  it('approved people get theirs', async () => {
    await db.insert(approvedContacts).values([{ name: 'Emma', mobile: '+447700900123' }, { name: 'Emma', email: 'emma@example.com' }]);
    await queue(); await queue({ channel: 'email' });
    expect(await sendDue(db, senders(new Fake()), now, BASE)).toMatchObject({ sent: 2, skipped: 0 });
  });
  it('messages to the founder always go', async () => {
    vi.stubEnv('FOUNDER_EMAIL', 'me@example.com');
    await db.insert(users).values({ email: 'me@example.com', name: 'Me', role: 'founder', passwordHash: 'x' });
    await addPlan(db, s.biz.id, { status: 'active' });
    const m = await queue({ audience: 'founder', channel: 'email', kind: 'founder.payment-failed', bookingId: null, data: {} });
    await sendDue(db, senders(new Fake()), now, BASE);
    expect((await row(m.id)).error).not.toBe('Practice: not sent');
  });
});
