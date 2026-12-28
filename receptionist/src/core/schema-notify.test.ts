import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import { createTestDb } from '@/test/db';
import { seedSalon, addCall } from '@/test/fixtures';
import { businesses, callbacks, messages, staff } from '@/db/schema';

const due = new Date('2027-01-05T10:00:00Z');

describe('notification tables', () => {
  it('a message key can only be used once', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const row = { businessId: s.biz.id, key: 'k1', groupKey: 'g', audience: 'client', channel: 'sms', kind: 'client.booked', dueAt: due } as const;
    const [m] = await db.insert(messages).values(row).returning();
    expect(m).toMatchObject({ status: 'queued', attempts: 0, data: {} });
    await expect(db.insert(messages).values(row)).rejects.toThrow();
  });

  it('a call can only have one call-back', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const call = await addCall(db, s.biz.id, null);
    const row = { businessId: s.biz.id, callId: call.id, phone: '+447700900123', dueAt: due };
    const [c] = await db.insert(callbacks).values(row).returning();
    expect(c.status).toBe('queued');
    await expect(db.insert(callbacks).values(row)).rejects.toThrow();
  });

  it('defaults: call back hang-ups, no staff job sheets, not private', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const [b] = await db.select().from(businesses).where(eq(businesses.id, s.biz.id));
    expect(b).toMatchObject({ callBackHangUps: true, privateMessages: false, notifyMobile: null, notifyEmail: null });
    const [m] = await db.select().from(staff).where(eq(staff.id, s.sarah.id));
    expect(m).toMatchObject({ sendJobSheets: false, mobile: null, email: null });
  });

  it('the migration clears the old queue, so past bookings send nothing', () => {
    const sql = fs.readFileSync(path.resolve(__dirname, '../../drizzle/0004_notifications.sql'), 'utf8');
    expect(sql).toMatch(/UPDATE "outbox" SET "processed_at" = now\(\)/i);
    expect(sql).toMatch(/UPDATE "bookings" SET "time_set_at" = "created_at"/i);
  });
});
