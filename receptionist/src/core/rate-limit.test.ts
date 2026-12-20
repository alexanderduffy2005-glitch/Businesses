import { describe, it, expect } from 'vitest';
import { AttemptLimiter } from './rate-limit';

describe('AttemptLimiter', () => {
  it('locks a key after 5 failures within 15 minutes, then unlocks', () => {
    const l = new AttemptLimiter(5, 15 * 60_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) { expect(l.blocked('a@x.com', t0 + i)).toBe(false); l.fail('a@x.com', t0 + i); }
    expect(l.blocked('a@x.com', t0 + 10)).toBe(true);
    expect(l.blocked('b@x.com', t0 + 10)).toBe(false);
    expect(l.blocked('a@x.com', t0 + 15 * 60_000 + 10)).toBe(false);
  });

  it('a successful sign-in clears the count', () => {
    const l = new AttemptLimiter(3, 60_000);
    l.fail('k', 1); l.fail('k', 2); l.succeed('k'); l.fail('k', 3);
    expect(l.blocked('k', 4)).toBe(false);
  });

  it('old failures fall out of the window', () => {
    const l = new AttemptLimiter(2, 1000);
    l.fail('k', 0); l.fail('k', 2000);
    expect(l.blocked('k', 2001)).toBe(false);
  });
});
