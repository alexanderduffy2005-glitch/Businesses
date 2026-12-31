import type { Business } from '@/db/schema';

/** The rule phone networks have for a name in place of a number. */
export const TEXT_SENDER = /^(?=.*[A-Za-z])[A-Za-z0-9]{3,11}$/;

/** The name a business's texts come from: the one chosen, or the start of its own. */
export function textSenderFor(b: Pick<Business, 'name' | 'textSender'>): string {
  if (b.textSender) return b.textSender;
  const made = b.name.normalize('NFD').replace(/[^A-Za-z0-9]/g, '').slice(0, 11);
  return TEXT_SENDER.test(made) ? made : 'Reception';
}
