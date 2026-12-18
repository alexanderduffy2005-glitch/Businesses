import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { inboxItems } from '@/db/schema';
import { listInbox, markInboxDone } from './inbox';
import { NotFoundError } from './errors';

describe('inbox', () => {
  it('shows open items, hides done ones unless asked', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const [m, l] = await db.insert(inboxItems).values([
      { businessId: s.biz.id, kind: 'message', body: 'Call me back about prices', clientId: s.emma.id },
      { businessId: s.biz.id, kind: 'lead', body: 'Boiler repair', data: { postcode: 'M1 1AA' } },
    ]).returning();
    await markInboxDone(db, s.biz.id, m.id);
    const open = await listInbox(db, s.biz.id, {});
    expect(open.map((x) => x.id)).toEqual([l.id]);
    const all = await listInbox(db, s.biz.id, { includeDone: true });
    expect(all).toHaveLength(2);
    expect(all[0].id).toBe(l.id); // open items first
    expect(all.find((x) => x.id === m.id)?.clientName).toBe('Emma Clarke');
  });

  it('cannot mark another business\'s item done', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db, 'a');
    const b = await seedSalon(db, 'b');
    const [item] = await db.insert(inboxItems).values({ businessId: b.biz.id, kind: 'callback', body: 'x' }).returning();
    await expect(markInboxDone(db, a.biz.id, item.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
