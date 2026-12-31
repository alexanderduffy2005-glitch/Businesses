import { getDb } from '@/db';
import { getPayments } from '@/core/billing/payments';
import { handlePaymentWebhook } from '@/core/billing/webhook';

/** News from the payments service: card entered, bill paid, payment failed, plan ended. */
export async function POST(req: Request) {
  return handlePaymentWebhook(req, { db: await getDb(), payments: getPayments(), now: new Date() });
}
