/** Where messages go: the test versions, which accept everything and send nothing, or the real ones. */
import { vapiApi } from '@/voice/vapi-api';
import { mode, type Env } from '../env';
import { sesApi } from './ses';
import { twilioApi } from './twilio';
import type { MessageSender, Senders } from './types';

const testSender: MessageSender = { name: 'test', send: async (_, key) => ({ ok: true, id: `test-${key}` }) };

export const testSenders = (): Senders => ({
  sms: testSender, email: testSender, dialler: { name: 'test', dial: async () => ({ ok: true, providerCallId: null }) },
});

/** Live sending has to be asked for by name, so a missing setting can never text a real person. Once live, a missing key throws. */
export function getSenders(env: Env = process.env): Senders {
  if (mode(env, 'MESSAGING_MODE') === 'test') return testSenders();
  return { sms: twilioApi(env), email: sesApi(env), dialler: { name: 'vapi', dial: vapiApi(env).dial } };
}
