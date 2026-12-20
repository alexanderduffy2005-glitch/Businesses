import { describe, it, expect } from 'vitest';
import { localDateTime, localDate, addDays, formatTime } from './time';

describe('time helpers', () => {
  it('converts UK local date-times across summer time', () => {
    expect(localDateTime('2027-01-04', 9 * 60).toISOString()).toBe('2027-01-04T09:00:00.000Z');
    expect(localDateTime('2027-07-04', 9 * 60).toISOString()).toBe('2027-07-04T08:00:00.000Z');
    expect(localDate(new Date('2027-07-04T23:30:00Z'))).toBe('2027-07-05');
    expect(addDays('2027-03-28', 1)).toBe('2027-03-29');
    expect(formatTime(new Date('2027-07-04T08:00:00Z'))).toBe('09:00');
  });
});
