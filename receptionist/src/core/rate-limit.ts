/**
 * Counts failed attempts per key (an email or an IP address) in a sliding window.
 * In memory, so it is per server instance: enough to stop password guessing on one app server.
 */
export class AttemptLimiter {
  private failures = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number) {}

  private recent(key: string, now: number): number[] {
    const kept = (this.failures.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (kept.length) this.failures.set(key, kept); else this.failures.delete(key);
    return kept;
  }

  blocked(key: string, now = Date.now()): boolean {
    return this.recent(key, now).length >= this.max;
  }

  fail(key: string, now = Date.now()): void {
    this.failures.set(key, [...this.recent(key, now), now]);
  }

  succeed(key: string): void {
    this.failures.delete(key);
  }
}
