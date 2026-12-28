import { after } from 'next/server';
import { getDb } from '@/db';
import { defaultWriter } from '@/core/voice/job-sheet';
import { getStore } from '@/core/stores';
import { handleVoice } from '@/voice/vapi';

/** The most seconds the host lets this run. */
export const maxDuration = 60;

/** Vapi's server URL: call start, mid-call tool calls and the end-of-call report. */
export async function POST(req: Request) {
  return handleVoice(req, {
    db: await getDb(), now: () => new Date(), writer: defaultWriter(),
    store: getStore(), fetchFn: fetch, defer: (fn) => after(fn),
  });
}
