import { getDb } from '@/db';
import { getPayments } from '@/core/billing/payments';
import { getSenders } from '@/core/notify/senders';
import { handleNotify } from '@/core/notify/tick';
import { defaultWriter } from '@/core/voice/job-sheet';
import { LocalRecordingStore, recordingsDir } from '@/core/voice/recordings';

/** Call this every minute to send what is due. */
export async function POST(req: Request) {
  return handleNotify(req, async () => ({
    db: await getDb(), now: () => new Date(), writer: defaultWriter(), store: new LocalRecordingStore(recordingsDir()), fetchFn: fetch, senders: getSenders(), payments: getPayments,
  }));
}
