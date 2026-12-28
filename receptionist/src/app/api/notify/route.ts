import { getDb } from '@/db';
import { getPayments } from '@/core/billing/payments';
import { getSenders } from '@/core/notify/senders';
import { handleNotify } from '@/core/notify/tick';
import { defaultWriter } from '@/core/voice/job-sheet';
import { getStore } from '@/core/stores';

/** The most seconds the host lets this run. */
export const maxDuration = 300;

/** Call this every minute to send what is due. */
export async function POST(req: Request) {
  return handleNotify(req, async () => ({
    db: await getDb(), now: () => new Date(), writer: defaultWriter(), store: getStore(), fetchFn: fetch, senders: getSenders(), payments: getPayments,
  }));
}

/** For hosts whose timer can only ask for a page. The secret is needed either way. */
export const GET = POST;
