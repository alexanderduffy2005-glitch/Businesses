import { createHmac } from 'node:crypto';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { invoices } from '@/db/schema';
import { breakRow, createTestDb } from '@/test/db';
import { addPlan, seedSalon } from '@/test/fixtures';
import { getPayments } from './payments';
import { checkSignature, handlePaymentWebhook } from './webhook';

const now = new Date('2027-01-04T10:00:00Z');
const SECRET = 'whsec_test';
const sign = (body: string, { secret = SECRET, t = now.getTime() / 1000 } = {}) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
const request = (body: string, signature: string | null) =>
  new Request('http://x/api/payments', { method: 'POST', body, headers: signature === null ? {} : { 'stripe-signature': signature } });

afterEach(() => { vi.unstubAllEnvs(); });

describe('payment news', () => {
  it('accepts correctly signed news and refuses everything else', async () => {
    vi.stubEnv('PAYMENTS_WEBHOOK_SECRET', SECRET);
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    const sub = await addPlan(db, biz.id);
    const event = { id: 'evt_1', at: now, subscriptionId: sub.id, type: 'invoice', invoice: { providerInvoiceId: 'in_1', number: 'A-1', status: 'paid', lines: [], vatPence: 0, totalPence: 9900, issuedAt: now, url: null } };
    const body = JSON.stringify(event);
    const send = async (b: string, s: string | null) => (await handlePaymentWebhook(request(b, s), { db, payments: getPayments(), now })).status;
    const stored = async () => (await db.select().from(invoices)).length;
    expect(await send(body, null)).toBe(400);
    expect(await send(body, 'nonsense')).toBe(400);
    expect(await send(body, sign(body, { secret: 'other' }))).toBe(400);
    expect(await send(body.replace('9900', '1'), sign(body))).toBe(400);
    expect(await send(body, sign(body, { t: now.getTime() / 1000 - 360 }))).toBe(400);
    expect(await stored()).toBe(0);
    vi.stubEnv('PAYMENTS_WEBHOOK_SECRET', '');
    expect(await send(body, sign(body, { secret: '' }))).toBe(400);
    vi.stubEnv('PAYMENTS_WEBHOOK_SECRET', SECRET);
    expect(await send(body, sign(body))).toBe(200);
    expect(await stored()).toBe(1);
    // Signed, but nothing we use: accepted, so it is not sent again.
    for (const odd of ['{"type":"something.else"}', 'not json']) expect(await send(odd, sign(odd))).toBe(200);
  });

  it('asks for the news again when it could not be saved', async () => {
    vi.stubEnv('PAYMENTS_WEBHOOK_SECRET', SECRET);
    const db = await createTestDb();
    const { biz } = await seedSalon(db);
    const sub = await addPlan(db, biz.id);
    await breakRow(db, 'payment_events', 'id', 'evt_1');
    const body = JSON.stringify({ id: 'evt_1', at: now, subscriptionId: sub.id, type: 'ended' });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await handlePaymentWebhook(request(body, sign(body)), { db, payments: getPayments(), now })).status).toBe(500);
    quiet.mockRestore();
  });

  it('accepts any of several signatures, as when a secret is being changed', () => {
    const good = sign('x'), old = sign('x', { secret: 'old' });
    expect(checkSignature('x', `${old},${good.split(',')[1]}`, SECRET, now)).toBe(true);
  });
});
