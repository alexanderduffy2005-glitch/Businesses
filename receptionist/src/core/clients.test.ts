import { describe, it, expect } from 'vitest';
import { createTestDb } from '@/test/db';
import { seedSalon, addBooking, addCall } from '@/test/fixtures';
import { normaliseUkPhone } from './phone';
import { findOrCreateClient, searchClients, getClientDetail } from './clients';
import { NotFoundError } from './errors';

describe('normaliseUkPhone', () => {
  it('normalises UK formats to E.164', () => {
    for (const x of ['07700 900123', '+44 7700 900123', '0044 7700900123']) expect(normaliseUkPhone(x)).toBe('+447700900123');
    expect(normaliseUkPhone('020 7946 0018')).toBe('+442079460018');
    expect(normaliseUkPhone('12345')).toBeNull();
  });
});

describe('clients', () => {
  it('same caller written three ways is one client', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    const a = await findOrCreateClient(db, s.biz.id, { phone: '07700 900999', name: 'Tom Hughes' });
    const b = await findOrCreateClient(db, s.biz.id, { phone: '+44 7700 900999', name: 'Tom' });
    const c = await findOrCreateClient(db, s.biz.id, { phone: '0044 7700900999', name: 'T' });
    expect(new Set([a.id, b.id, c.id]).size).toBe(1);
    expect(c.name).toBe('Tom Hughes');
  });

  it('does not overwrite an existing email but fills empty fields', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    await findOrCreateClient(db, s.biz.id, { phone: '07700900555', name: 'Aisha', email: 'aisha@example.com' });
    const c = await findOrCreateClient(db, s.biz.id, { phone: '07700900555', name: 'Aisha', email: 'other@example.com', address: '1 High St' });
    expect(c.email).toBe('aisha@example.com');
    expect(c.address).toBe('1 High St');
  });

  it('rejects an invalid phone number', async () => {
    const db = await createTestDb();
    const s = await seedSalon(db);
    await expect(findOrCreateClient(db, s.biz.id, { phone: '123', name: 'X' })).rejects.toThrow(/phone/i);
  });

  it('searches by name or phone within the business only', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db, 'a');
    await seedSalon(db, 'b');
    expect((await searchClients(db, a.biz.id, 'emma')).map((c) => c.name)).toEqual(['Emma Clarke']);
    expect(await searchClients(db, a.biz.id, '900123')).toHaveLength(1);
  });

  it('client detail lists bookings and calls, and hides other businesses', async () => {
    const db = await createTestDb();
    const a = await seedSalon(db, 'a');
    const b = await seedSalon(db, 'b');
    await addBooking(db, a, new Date('2027-01-05T09:00:00Z'));
    await addCall(db, a.biz.id, a.emma.id);
    const d = await getClientDetail(db, a.biz.id, a.emma.id);
    expect(d.bookings).toHaveLength(1);
    expect(d.calls).toHaveLength(1);
    await expect(getClientDetail(db, a.biz.id, b.emma.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
