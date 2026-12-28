/** Provider-neutral types for texts, emails and outgoing calls. */
import type { AssistantConfig } from '../voice/agent-config';

/** Emails about the plan and payments. */
export type BillingKind = 'owner.payment-link' | 'owner.price-change' | 'owner.minutes-80' | 'owner.minutes-100' | 'owner.payment-failed'
  | 'founder.payment-failed' | 'owner.closing';

export type MessageKind = 'client.booked' | 'client.moved' | 'client.cancelled' | 'client.reminder'
  | 'owner.call' | 'owner.weekly' | 'staff.sheet' | 'staff.booked' | 'staff.moved' | 'staff.cancelled' | 'staff.gone'
  | BillingKind;

/** sender: the name a text comes from. */
export type Content = { to: string; fromName: string; sender: string | null; replyTo: string | null; subject: string | null; text: string; html: string | null };
export type Rendered = { send: Content } | { skip: string };

/** ok: false means certainly not sent. Throwing means it is not known, so it is never retried. */
export type SendResult = { ok: true; id: string } | { ok: false; retry: boolean; error: string };
export interface MessageSender { name: string; send(c: Content, key: string): Promise<SendResult> }

export type DialRequest = { callbackId: string; to: string; from: string; assistant: AssistantConfig };
export interface Dialler { name: string; dial(r: DialRequest): Promise<{ ok: true; providerCallId: string | null } | { ok: false; error: string }> }

export type Senders = { sms: MessageSender; email: MessageSender; dialler: Dialler };
