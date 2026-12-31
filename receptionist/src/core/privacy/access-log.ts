/** Who opened, played, downloaded or deleted personal details. Names are looked up when it is shown, never stored. */
import { and, count, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { accessLog, calls, clients, users } from '@/db/schema';
import { can, resolveBusinessId, type SessionUser } from '../access';
import { ForbiddenError } from '../errors';
import { formatDateTime } from '../time';

export type AccessAction = 'call.opened' | 'recording.played' | 'client.opened' | 'client.downloaded' | 'client.deleted' | 'caller.deleted' | 'business.downloaded';

const SAME_VISIT_MS = 5 * 60_000;
const PAGE = 50;

/** Records one visit; the same person doing the same thing again within five minutes is one visit. A failure is logged, never thrown. */
export async function logAccess(db: Db, user: SessionUser, businessId: string, action: AccessAction, targetId: string | null, now: Date): Promise<void> {
  try {
    const [u] = /^[0-9a-f-]{36}$/i.test(user.id) ? await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, user.id)) : [];
    const entry = { businessId, userId: u?.id ?? null, userName: u?.name || user.name || user.role, action, targetId };
    const [recent] = await db.select({ id: accessLog.id }).from(accessLog).where(and(
      eq(accessLog.businessId, businessId), eq(accessLog.action, action), gt(accessLog.createdAt, new Date(now.getTime() - SAME_VISIT_MS)),
      entry.userId ? eq(accessLog.userId, entry.userId) : and(isNull(accessLog.userId), eq(accessLog.userName, entry.userName)),
      targetId ? eq(accessLog.targetId, targetId) : isNull(accessLog.targetId),
    )).limit(1);
    if (!recent) await db.insert(accessLog).values({ ...entry, createdAt: now });
  } catch (e) {
    console.error(`could not record ${action}`, e);
  }
}

type Target = { calls: Map<string, Date>; clients: Map<string, string> };

function describe(action: AccessAction, id: string | null, t: Target): string {
  const call = id ? t.calls.get(id) : undefined;
  const name = id ? t.clients.get(id) : undefined;
  const theCall = call ? `the call on ${formatDateTime(call)}` : 'a call (since deleted)';
  switch (action) {
    case 'call.opened': return `Opened ${theCall}`;
    case 'recording.played': return `Played the recording of ${theCall}`;
    case 'client.opened': return name ? `Opened ${name}'s page` : "Opened a client's page (since deleted)";
    case 'client.downloaded': return name ? `Downloaded ${name}'s data` : "Downloaded a client's data (since deleted)";
    case 'client.deleted': return 'Deleted a client';
    case 'caller.deleted': return 'Deleted a caller';
    case 'business.downloaded': return "Downloaded all of the business's data";
  }
}

export async function listAccess(db: Db, user: SessionUser, businessId: string, page: number): Promise<{ rows: { at: Date; who: string; what: string }[]; pages: number }> {
  if (!can(user, 'managePersonalData')) throw new ForbiddenError();
  resolveBusinessId(user, businessId);
  const mine = eq(accessLog.businessId, businessId);
  const rows = await db.select().from(accessLog).where(mine).orderBy(desc(accessLog.createdAt), desc(accessLog.id))
    .limit(PAGE).offset((Math.max(1, Math.floor(page) || 1) - 1) * PAGE);
  const [{ n }] = await db.select({ n: count() }).from(accessLog).where(mine);
  const ids = [...new Set(rows.flatMap((r) => (r.targetId ? [r.targetId] : [])))];
  const target: Target = {
    calls: new Map(ids.length ? (await db.select({ id: calls.id, at: calls.startedAt }).from(calls).where(and(eq(calls.businessId, businessId), inArray(calls.id, ids)))).map((c) => [c.id, c.at]) : []),
    clients: new Map(ids.length ? (await db.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.businessId, businessId), inArray(clients.id, ids)))).map((c) => [c.id, c.name]) : []),
  };
  return {
    rows: rows.map((r) => ({ at: r.createdAt, who: r.userName, what: describe(r.action as AccessAction, r.targetId, target) })),
    pages: Math.max(1, Math.ceil(Number(n) / PAGE)),
  };
}
