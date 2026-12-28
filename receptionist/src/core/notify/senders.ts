/** Where messages go. Only the test versions exist: they accept everything and send nothing (see the Test outbox). */
import type { MessageSender, Senders } from './types';

const testSender: MessageSender = { name: 'test', send: async (_, key) => ({ ok: true, id: `test-${key}` }) };

export const testSenders = (): Senders => ({
  sms: testSender, email: testSender, dialler: { name: 'test', dial: async () => ({ ok: true, providerCallId: null }) },
});

/** Live sending has to be asked for by name, so a missing setting can never text a real person. */
export function getSenders(): Senders {
  const mode = process.env.MESSAGING_MODE || 'test';
  if (mode !== 'test') throw new Error('Live sending is not available yet');
  return testSenders();
}
