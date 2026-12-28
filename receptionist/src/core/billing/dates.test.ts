import { describe, it, expect } from 'vitest';
import { addMonths, dateRange, lastDay } from './dates';

describe('billing dates', () => {
  it('a plan started on the 31st bills on the last day of shorter months, then goes back', () => {
    expect([1, 2, 3, 13].map((n) => addMonths('2027-01-31', n))).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2028-02-29']);
    expect(addMonths('2027-01-31', -2)).toBe('2026-11-30');
  });

  it('names a range the way people say it', () => {
    expect(dateRange('2027-01-01', '2027-02-01')).toBe('1–31 January');
    expect(dateRange('2027-01-15', '2027-02-15')).toBe('15 January–14 February');
    expect(dateRange('2027-12-15', '2028-01-15')).toBe('15 December 2027–14 January 2028');
    expect(dateRange('2027-01-05', '2027-01-06')).toBe('5 January');
    expect(lastDay('2027-02-01')).toBe('31 January');
  });
});
