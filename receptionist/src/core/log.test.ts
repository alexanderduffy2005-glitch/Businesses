import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { clients } from '@/db/schema';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { scrub, scrubConsole } from './log';

describe('scrub', () => {
  it.each([
    ['ring +447700900123 now', 'ring [number] now'],
    ['07700 900 123', '[number]'],
    ['0161-496-0000, please', '[number], please'],
    ['447700900123', '[number]'],
    ['to emma@example.com', 'to [email]'],
    ['call 3f2b8c1e-0000-4000-8000-123456789012 failed', 'call 3f2b8c1e-0000-4000-8000-123456789012 failed'],
    ['2027-01-04T09:00:00.000Z took 1200 ms', '2027-01-04T09:00:00.000Z took 1200 ms'],
    ['Failed query: insert into clients\nparams: Emma,+447700900123', 'Failed query'],
  ])('%s', (a, b) => expect(scrub(a)).toBe(b));

  describe('a real database error', () => {
    let db: Db, businessId: string;
    beforeEach(async () => { db = await createTestDb(); businessId = (await seedSalon(db)).biz.id; });
    const fail = () => db.insert(clients).values({ businessId, name: 'Emma Clarke', phone: '+447700900123' }).then(() => null, (x: unknown) => x);

    it('keeps its kind and code, and loses its message', async () => {
      const out = scrub(await fail());
      expect(out).toContain('23505');
      expect(out).toContain('clients_business_phone');
      expect(out).toMatch(/\n\s+at /);
      expect(out).not.toMatch(/Emma|7700900123|params|insert into/);
    });

    it('is found inside other errors, lists of errors and objects', async () => {
      const e = await fail();
      for (const x of [new Error('saving Emma Clarke', { cause: e }), new AggregateError([e], 'two went wrong'), { error: e, id: 7 }]) {
        const out = scrub(x);
        expect(out).toContain('23505');
        expect(out).not.toMatch(/Emma|7700900123|params/);
      }
    });
  });

  it('keeps an ordinary message, without numbers', () => {
    expect(scrub(new TypeError('Cannot ring +447700900123'))).toMatch(/^TypeError: Cannot ring \[number\]\n\s+at /);
  });
  it('drops the message of a parsing error, which quotes what it was reading', () => {
    let e: unknown;
    try { JSON.parse('Emma Clarke has eczema'); } catch (x) { e = x; }
    expect(scrub(e)).toMatch(/^SyntaxError/);
    expect(scrub(e)).not.toMatch(/Emma|eczema/);
  });
  it('copes with things that go round in circles, and with nothing', () => {
    const a: Record<string, unknown> = { id: 1 };
    a.self = a;
    expect(scrub(a)).toContain('id: 1');
    expect(scrub(undefined)).toBe('undefined');
    expect(scrub(null)).toBe('null');
  });
});

describe('scrubConsole', () => {
  afterEach(() => { vi.restoreAllMocks(); });
  it('cleans everything logged, and wraps only once', () => {
    const seen: unknown[][] = [];
    const fake = { error: (...a: unknown[]) => seen.push(a), warn: vi.fn(), log: vi.fn(), info: vi.fn() } as unknown as Console;
    scrubConsole(fake);
    const wrapped = fake.error;
    scrubConsole(fake);
    expect(fake.error).toBe(wrapped);
    fake.error('text to %s', '+447700900123', 3);
    expect(seen).toEqual([['text to %s', '[number]', 3]]);
  });
});
