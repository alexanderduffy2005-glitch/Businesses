import { describe, it, expect } from 'vitest';
import { atUk, textDueAt } from './timing';

const at = (s: string) => new Date(s);

describe('when owner and staff texts go out', () => {
  it.each([
    ['20:59 goes now', '2027-01-04T20:59:00Z', {}, '2027-01-04T20:59:00Z'],
    ['21:00 waits for 7am', '2027-01-04T21:00:00Z', {}, '2027-01-05T07:00:00Z'],
    ['06:59 waits a minute', '2027-01-05T06:59:00Z', {}, '2027-01-05T07:00:00Z'],
    ['07:00 goes now', '2027-01-05T07:00:00Z', {}, '2027-01-05T07:00:00Z'],
    ['urgent goes now', '2027-01-04T23:00:00Z', { urgent: true }, '2027-01-04T23:00:00Z'],
    ['a booking at 8am goes now', '2027-01-04T23:00:00Z', { startsAt: at('2027-01-05T08:00:00Z') }, '2027-01-04T23:00:00Z'],
    ['a booking in 3 days waits', '2027-01-04T23:00:00Z', { startsAt: at('2027-01-07T08:00:00Z') }, '2027-01-05T07:00:00Z'],
    ['summer time counts as UK time', '2027-07-05T20:30:00Z', {}, '2027-07-06T06:00:00Z'],
    ['held across the clocks going forward', '2027-03-27T22:00:00Z', {}, '2027-03-28T06:00:00Z'],
  ])('%s', (_, now, o, want) => expect(textDueAt(at(now), o)).toEqual(at(want)));

  it('atUk gives an hour of a UK day', () => {
    expect(atUk('2027-01-04', 10)).toEqual(at('2027-01-04T10:00:00Z'));
    expect(atUk('2027-07-05', 8)).toEqual(at('2027-07-05T07:00:00Z'));
  });
});
