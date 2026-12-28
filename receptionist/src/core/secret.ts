import { timingSafeEqual } from 'node:crypto';

/** Compares a secret sent with a request to the one we expect, taking the same time however wrong it is. No secret set means no entry. */
export function checkSecret(sent: string | null, secret: string | undefined): boolean {
  if (!secret || !sent) return false;
  const a = Buffer.from(sent), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
