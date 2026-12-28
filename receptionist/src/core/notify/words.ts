/** What every message writer shares. */
import type { Db } from '@/db/client';
import type { Business, Message } from '@/db/schema';
import type { EmailPart } from './format';

/** Thrown instead of writing a message that should not go; the text is the reason shown to people. */
export class Skip extends Error {}
export const GONE = 'No longer exists';

/** What a message says: its first sentence, what follows, an ending that is never cut from a text, and the email's body. */
export type Words = { head: string; after?: string; tail?: string; parts: EmailPart[] };
export type Ctx = { db: Db; m: Message; now: Date; baseUrl: string; business: Business };
