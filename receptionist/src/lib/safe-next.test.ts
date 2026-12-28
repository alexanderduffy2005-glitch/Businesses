import { it, expect } from 'vitest';
import { safeNext } from './safe-next';

it('only goes to pages on this site', () => {
  expect(['/b/x/billing', '//evil.test', 'https://evil.test', '/\\evil.test', '/\t/evil.test', '', null].map(safeNext)).toEqual(['/b/x/billing', '/', '/', '/', '/', '/', '/']);
});
