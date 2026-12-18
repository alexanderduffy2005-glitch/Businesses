import { and, desc, eq, isNull, isNotNull } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { inboxItems, clients } from '@/db/schema';
import { NotFoundError } from './errors';

export async function listInbox(db: Db, businessId: string, q: { includeDone?: boolean }) {
  return db.select({
    id: inboxItems.id, kind: inboxItems.kind, body: inboxItems.body, data: inboxItems.data, doneAt: inboxItems.doneAt,
    createdAt: inboxItems.createdAt, callId: inboxItems.callId, clientId: inboxItems.clientId,
    clientName: clients.name, clientPhone: clients.phone,
  }).from(inboxItems).leftJoin(clients, eq(clients.id, inboxItems.clientId))
    .where(and(eq(inboxItems.businessId, businessId), q.includeDone ? undefined : isNull(inboxItems.doneAt)))
    .orderBy(isNotNull(inboxItems.doneAt), desc(inboxItems.createdAt));
}

export async function markInboxDone(db: Db, businessId: string, id: string, done = true) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundError();
  const [row] = await db.update(inboxItems).set({ doneAt: done ? new Date() : null })
    .where(and(eq(inboxItems.id, id), eq(inboxItems.businessId, businessId))).returning();
  if (!row) throw new NotFoundError();
  return row;
}
