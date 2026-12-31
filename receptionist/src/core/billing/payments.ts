/** Taking money, behind one small interface. Only the pretend version exists: it charges nobody. */
import type { InvoiceLine } from '@/db/schema';
import { testMode, testPayments } from './test-payments';

export type InvoiceNews = {
  providerInvoiceId: string; number: string | null; status: 'open' | 'paid' | 'failed' | 'void';
  lines: InvoiceLine[]; vatPence: number; totalPence: number; issuedAt: Date; url: string | null;
};

/** Something that happened at the payments service. It may arrive twice, late or out of order. */
export type PaymentEvent = { id: string; at: Date; subscriptionId: string } & (
  | { type: 'subscribed'; providerCustomerId: string; providerSubscriptionId: string }
  | { type: 'invoice'; invoice: InvoiceNews }
  | { type: 'ended' }
);

export interface Payments {
  name: string;
  /** The page where the owner enters a card. Asking twice for one subscription must not create two. */
  startCheckout(r: { subscriptionId: string; email: string; monthlyPence: number; trialDays: number; vat: boolean; returnUrl: string }): Promise<{ url: string }>;
  cardPage(r: { providerCustomerId: string; returnUrl: string }): Promise<{ url: string }>;
  changePrice(r: { providerSubscriptionId: string; monthlyPence: number; from: string }): Promise<void>;
  /** On the open bill if there is one, otherwise the next; final = no next bill, so bill it now. The same key adds it once. */
  addExtras(r: { providerSubscriptionId: string; key: string; description: string; pence: number; vat: boolean; final: boolean }): Promise<void>;
  endPlan(r: { providerSubscriptionId: string; when: 'now' | 'period-end' }): Promise<void>;
  /** The news in a webhook request: 'refused' if the signature is wrong, null if it is genuine but nothing we use. */
  readEvent(rawBody: string, signature: string | null, now: Date): PaymentEvent | 'refused' | null;
}

/** Real payments have to be asked for by name, so a missing setting can never charge a real card. */
export function getPayments(): Payments {
  if (!testMode()) throw new Error('Live payments are not available yet');
  return testPayments();
}
