import { after } from 'next/server';
import { getDb } from '@/db';
import { defaultWriter } from '@/core/voice/job-sheet';
import { LocalRecordingStore, recordingsDir } from '@/core/voice/recordings';
import { handleVoice } from '@/voice/vapi';

/** Vapi's server URL: call start, mid-call tool calls and the end-of-call report. */
export async function POST(req: Request) {
  return handleVoice(req, {
    db: await getDb(), now: () => new Date(), writer: defaultWriter(),
    store: new LocalRecordingStore(recordingsDir()), fetchFn: fetch, defer: (fn) => after(fn),
  });
}
