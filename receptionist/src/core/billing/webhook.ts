/** News sent to us by the payments service. */
import { createHmac } from 'node:crypto';
import type { Db } from '@/db/client';
import { checkSecret } from '../secret';
import { applyPaymentEvent } from './events';
import type { Payments } from './payments';

const MAX_AGE_SECONDS = 5 * 60;

/** Stripe's scheme: "t=<unix seconds>,v1=<hex>", signing "<t>.<body>". Old signatures are refused, so a copied one can't be used later. */
export function checkSignature(rawBody: string, header: string | null, secret: string | undefined, now: Date): boolean {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1] ?? '';
  if (!/^\d+$/.test(t) || Math.abs(now.getTime() / 1000 - Number(t)) > MAX_AGE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return parts.some(([k, v]) => k === 'v1' && checkSecret(v ?? null, expected));
}

/** Anything but a 2xx is sent again later, so only a failure to save says so. */
export async function handlePaymentWebhook(req: Request, d: { db: Db; payments: Payments; now: Date }): Promise<Response> {
  const e = d.payments.readEvent(await req.text(), req.headers.get('stripe-signature'), d.now);
  if (e === 'refused') return Response.json({ error: 'Signature not accepted' }, { status: 400 });
  if (!e) return Response.json({ result: 'ignored' });
  try {
    return Response.json({ result: await applyPaymentEvent(d.db, e) });
  } catch (err) {
    console.error(`payment news ${e.id} failed`, err);
    return Response.json({ error: 'Please send this again' }, { status: 500 });
  }
}
