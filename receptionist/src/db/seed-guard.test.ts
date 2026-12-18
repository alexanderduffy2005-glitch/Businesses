import { describe, it, expect } from 'vitest';
import { assertSeedAllowed } from './seed-guard';

describe('assertSeedAllowed', () => {
  it('allows the built-in local database', () => {
    expect(() => assertSeedAllowed('pglite:.data/dev', [])).not.toThrow();
  });
  it('refuses a real Postgres URL unless --i-know-this-is-not-production is passed', () => {
    expect(() => assertSeedAllowed('postgres://u:p@db.example.com/prod', [])).toThrow(/sample logins/);
    expect(() => assertSeedAllowed('postgres://u:p@localhost/dev', ['--i-know-this-is-not-production'])).not.toThrow();
  });
});
