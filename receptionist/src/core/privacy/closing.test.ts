import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { businesses, callbacks, calls, inboxItems, invoices, messages, staff, subscriptions, users } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { findText } from '@/test/find-text';
import { addBooking, addCall, addPlan, seedSalon } from '@/test/fixtures';
import type { SessionUser } from '../access';
import { applyPaymentEvent } from '../billing/events';
import { closePeriods, rollPeriods, sendExtras } from '../billing/periods';
import { playPayment, testPayments } from '../billing/test-payments';
import { ForbiddenError, NotFoundError } from '../errors';
import { insertMessage } from '../notify/queue';
import { sendDue } from '../notify/send';
import { testSenders } from '../notify/senders';
import { phoneLineState } from '../voice/call-lifecycle';
import { closeBusiness, deletedOn, reopenBusiness, upcomingBookings } from './closing';
import { businessDownload } from './export';
import { runCleanUp } from './retention';
import { fakeStore } from '@/test/store';

const LINE = '+441632960001';
const founder: SessionUser = { id: 'f', role: 'founder', businessId: null };
const at = (t: string) => new Date(`${t}:00Z`);
const NOW = at('2027-01-04T10:00');

let db: Db, s: Awaited<ReturnType<typeof seedSalon>>, files: Map<string, Uint8Array>, broken: boolean, owner: SessionUser;
const store = fakeStore({ put: async (k: string, d: Uint8Array) => { files.set(k, d); }, get: async (k: string) => files.get(k) ?? null, delete: async (k: string) => { if (broken) throw new Error('disk'); files.delete(k); } });
beforeEach(async () => {
  [files, broken] = [new Map(), false];
  db = await createTestDb();
  s = await seedSalon(db);
  await db.update(businesses).set({ phoneNumber: LINE, notifyEmail: 'owner@salon.test', notifyMobile: '+447700900001' }).where(eq(businesses.id, s.biz.id));
  owner = { id: 'o', role: 'owner', businessId: s.biz.id };
});
afterEach(() => vi.restoreAllMocks());

const close = (now = NOW) => closeBusiness(db, testPayments(), founder, s.biz.id, 'salon SALON', now);
const biz = async () => (await db.select().from(businesses).where(eq(businesses.id, s.biz.id)))[0];
const send = (now: Date) => sendDue(db, testSenders(), now, 'https://app.test');
const message = async (kind: string) => (await db.select().from(messages).where(eq(messages.kind, kind)));
const recorded = async (businessId: string, clientId: string) => {
  const id = crypto.randomUUID();
  files.set(`${id}.mp3`, new Uint8Array([1]));
  return addCall(db, businessId, clientId, { id, startedAt: at('2027-01-03T10:00'), recordingPath: `${id}.mp3`, toNumber: LINE });
};

describe('closing a business', () => {
  it('stops the line, the messages and the call-backs, and ends the plan', async () => {
    await addPlan(db, s.biz.id);
    await playPayment(db, s.biz.id, 'sign-up', at('2027-01-01T09:00'));
    const call = await addCall(db, s.biz.id, s.emma.id, { startedAt: at('2027-01-02T10:00'), durationSeconds: 310 * 60 });
    const booking = await addBooking(db, s, at('2027-01-06T10:00'));
    await db.insert(callbacks).values({ businessId: s.biz.id, callId: call.id, phone: s.emma.phone, dueAt: NOW });
    await insertMessage(db, { businessId: s.biz.id, key: 'r', groupKey: 'r', audience: 'client', channel: 'sms', kind: 'client.reminder', bookingId: booking.id, dueAt: NOW });
    await close();
    expect(await upcomingBookings(db, s.biz.id, NOW)).toBe(1);
    expect(await phoneLineState(db, LINE)).toBe('stopped');
    expect((await db.select().from(callbacks))[0]).toMatchObject({ status: 'cancelled', reason: 'The business has closed' });
    expect(await db.select().from(inboxItems)).toHaveLength(0);
    expect((await db.select().from(subscriptions))[0]).toMatchObject({ status: 'ended', endsOn: '2027-01-05' });
    await send(NOW);
    expect(await message('client.reminder')).toMatchObject([{ status: 'skipped', error: 'The business has closed' }]);

    const next = at('2027-01-05T03:00'), addExtras = vi.fn(async () => {});
    await rollPeriods(db, next); await closePeriods(db, next);
    await sendExtras(db, { ...testPayments(), addExtras }, next);
    expect(addExtras).toHaveBeenCalledWith(expect.objectContaining({ pence: 250, final: true }));
  });

  it('the owner is told, and can download everything for 30 days', async () => {
    await close();
    await send(NOW);
    const [m] = await message('owner.closing');
    expect(m).toMatchObject({ status: 'sent', to: 'owner@salon.test', subject: 'Your account for Salon salon is closed' });
    expect(m.text).toContain('until 3 February');
    expect(m.text).toContain('https://app.test/b/salon/billing');
    expect(deletedOn((await biz()).closedAt!)).toBe('2027-02-04');
    expect((await businessDownload(db, store, owner, s.biz.id, at('2027-02-03T10:00'))).status).toBe(200);
  });

  it('news of a failed payment still reaches the owner and the founder', async () => {
    await db.insert(users).values({ email: 'founder@x.test', passwordHash: 'x', role: 'founder', name: 'Fred' });
    const [bill] = await db.insert(invoices).values({ businessId: s.biz.id, businessName: 'x', providerInvoiceId: 'i', status: 'failed', totalPence: 100, issuedAt: NOW, firstFailedAt: NOW, lastEventAt: NOW }).returning();
    await close();
    const row = { businessId: s.biz.id, channel: 'email' as const, dueAt: NOW };
    await insertMessage(db, { ...row, key: 'a', groupKey: 'a', audience: 'owner', kind: 'owner.payment-failed', data: { invoiceId: bill.id } });
    await insertMessage(db, { ...row, key: 'b', groupKey: 'b', audience: 'founder', kind: 'founder.payment-failed', data: { invoiceId: bill.id, to: 'founder@x.test' } });
    await send(NOW);
    expect([(await message('owner.payment-failed'))[0], (await message('founder.payment-failed'))[0]]).toMatchObject([{ status: 'sent' }, { status: 'sent' }]);
  });

  it('can be undone within the 30 days, but the plan stays ended', async () => {
    await addPlan(db, s.biz.id);
    await playPayment(db, s.biz.id, 'sign-up', at('2027-01-01T09:00'));
    await close();
    await reopenBusiness(db, founder, s.biz.id);
    expect(await biz()).toMatchObject({ closedAt: null });
    expect(await phoneLineState(db, LINE)).toBe('open');
    expect((await db.select().from(subscriptions))[0].status).toBe('ended');
    await send(NOW);
    expect(await message('owner.closing')).toMatchObject([{ status: 'skipped' }]);
    await close(at('2027-01-10T10:00'));
    expect(await message('owner.closing')).toHaveLength(2);
  });

  it('is only for the founder, who types the name; doing it twice keeps the first date', async () => {
    await expect(closeBusiness(db, testPayments(), owner, s.biz.id, 'Salon salon', NOW)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(reopenBusiness(db, owner, s.biz.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(closeBusiness(db, testPayments(), founder, s.biz.id, 'Salon', NOW)).rejects.toThrow("Type the business's name to confirm");
    await expect(closeBusiness(db, testPayments(), founder, crypto.randomUUID(), 'Salon', NOW)).rejects.toBeInstanceOf(NotFoundError);
    expect((await biz()).closedAt).toBeNull();
    await close(); await close(at('2027-01-20T10:00'));
    expect((await biz()).closedAt).toEqual(NOW);
    expect(await message('owner.closing')).toHaveLength(1);
  });
});

describe('after 30 days', () => {
  const night = (d: string) => at(`${d}T03:00`);
  async function busy() {
    await addPlan(db, s.biz.id);
    await playPayment(db, s.biz.id, 'sign-up', at('2027-01-01T09:00'));
    const call = await recorded(s.biz.id, s.emma.id);
    await addBooking(db, s, at('2027-01-03T10:00'), { callId: call.id });
    await db.insert(users).values({ businessId: s.biz.id, email: 'o@x.test', passwordHash: 'x', role: 'owner', name: 'Olive' });
  }

  it('everything is gone but the invoices, and no other business is touched', async () => {
    await busy();
    const other = await seedSalon(db, 'other');
    const theirs = await recorded(other.biz.id, other.emma.id);
    await close();
    expect((await runCleanUp(db, store, night('2027-02-03'))).businesses).toBe(0);
    expect(await biz()).toBeTruthy();
    expect((await runCleanUp(db, store, night('2027-02-04'))).businesses).toBe(1);
    expect(await findText(db, s.biz.id)).toEqual([]);
    expect([...files.keys()].filter((f) => f.endsWith('.mp3'))).toEqual([`${theirs.id}.mp3`]);
    expect(await db.select().from(invoices)).toMatchObject([{ businessId: null, businessName: 'Salon salon', status: 'paid', totalPence: 9900 }]);
    expect(await db.select().from(users)).toHaveLength(0);
    expect(await db.select().from(staff)).toHaveLength(2);
    expect((await db.select().from(calls))[0].id).toBe(theirs.id);
  });

  it('a recording that cannot be removed keeps the business for another night', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await busy();
    await close();
    broken = true;
    expect((await runCleanUp(db, store, night('2027-02-04'))).businesses).toBe(0);
    expect(await biz()).toBeTruthy();
    broken = false;
    expect((await runCleanUp(db, store, night('2027-02-05'))).businesses).toBe(1);
    expect([...files.keys()].filter((f) => f.endsWith('.mp3'))).toEqual([]);
  });

  it("news about a closed business's last bill is still kept", async () => {
    await busy();
    const [sub] = await db.select().from(subscriptions);
    await close();
    const bill = { providerInvoiceId: 'last', number: 'L1', status: 'open' as const, lines: [], vatPence: 0, totalPence: 250, issuedAt: NOW, url: null };
    expect(await applyPaymentEvent(db, { id: 'e1', at: NOW, subscriptionId: sub.id, type: 'invoice', invoice: bill })).toBe('done');
    await runCleanUp(db, store, night('2027-02-04'));
    expect(await applyPaymentEvent(db, { id: 'e2', at: at('2027-02-10T10:00'), subscriptionId: sub.id, type: 'invoice', invoice: { ...bill, status: 'paid' } })).toBe('done');
    expect((await db.select().from(invoices)).find((i) => i.providerInvoiceId === 'last')).toMatchObject({ status: 'paid', businessName: 'Salon salon', businessId: null });
  });
});
