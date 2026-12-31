import { describe, it, expect } from 'vitest';
import { localDateTime, localDate, addDays, formatTime, spokenTime } from './time';

describe('time helpers', () => {
  it('converts UK local date-times across summer time', () => {
    expect(localDateTime('2027-01-04', 9 * 60).toISOString()).toBe('2027-01-04T09:00:00.000Z');
    expect(localDateTime('2027-07-04', 9 * 60).toISOString()).toBe('2027-07-04T08:00:00.000Z');
    expect(localDate(new Date('2027-07-04T23:30:00Z'))).toBe('2027-07-05');
    expect(addDays('2027-03-28', 1)).toBe('2027-03-29');
    expect(formatTime(new Date('2027-07-04T08:00:00Z'))).toBe('09:00');
  });
});

describe('spokenTime', () => {
  it('reads a time the way the agent says it, with "at" once', () => {
    expect(spokenTime(new Date('2027-01-07T10:00:00Z'))).toBe('Thursday 7 January at 10:00');
    expect(spokenTime(new Date('2027-07-07T08:30:00Z'))).toBe('Wednesday 7 July at 09:30');
  });
});
