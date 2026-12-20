import { describe, it, expect } from 'vitest';
import { getAvailableSlots, type AvailabilityInput } from './availability';

const SARAH = 's1', JAMES = 's2', CUT = 'cut';
const weekdays = [0, 1, 2, 3, 4];
function base(over: Partial<AvailabilityInput> = {}): AvailabilityInput {
  return {
    now: new Date('2027-01-04T08:00:00Z'), // Monday 08:00 UK (GMT)
    timezone: 'Europe/London',
    minNoticeMinutes: 120,
    maxDaysAhead: 60,
    openingHours: [0, 1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens: '09:00', closes: '17:00' })),
    staff: [{ id: SARAH, serviceIds: [CUT], hours: weekdays.map((weekday) => ({ weekday, starts: '09:00', ends: '17:00' })) }],
    closures: [],
    busy: [],
    service: { id: CUT, durationMinutes: 60, bufferMinutes: 15 },
    ...over,
  };
}
const monday = { from: new Date('2027-01-04T00:00:00Z'), to: new Date('2027-01-05T00:00:00Z') };
const hhmm = (d: Date) => d.toISOString().slice(11, 16); // January: UK time == UTC

describe('getAvailableSlots', () => {
  it('first slot respects minimum notice', () => {
    expect(hhmm(getAvailableSlots(base(), monday)[0].start)).toBe('10:00');
  });

  it('excludes busy time including buffer', () => {
    const busy = [{ staffId: SARAH, start: new Date('2027-01-04T11:00:00Z'), end: new Date('2027-01-04T12:15:00Z') }];
    const starts = getAvailableSlots(base({ busy }), monday).map((s) => hhmm(s.start));
    for (const t of ['10:00', '10:15', '11:00', '11:45', '12:00']) expect(starts).not.toContain(t);
    expect(starts[0]).toBe('12:15');
  });

  it('never runs past closing or end of shift', () => {
    const starts = getAvailableSlots(base(), monday).map((s) => hhmm(s.start));
    expect(starts.at(-1)).toBe('15:45');
    expect(starts).not.toContain('16:00');
    const shortShift = base({ staff: [{ id: SARAH, serviceIds: [CUT], hours: [{ weekday: 0, starts: '09:00', ends: '13:00' }] }] });
    expect(getAvailableSlots(shortShift, monday).map((s) => hhmm(s.start)).at(-1)).toBe('11:45');
  });

  it('skips whole-business and staff closures', () => {
    const closures = [
      { staffId: null, start: new Date('2027-01-04T00:00:00Z'), end: new Date('2027-01-04T13:00:00Z') },
      { staffId: SARAH, start: new Date('2027-01-04T14:30:00Z'), end: new Date('2027-01-04T15:00:00Z') },
    ];
    const starts = getAvailableSlots(base({ closures }), monday).map((s) => hhmm(s.start));
    expect(starts).toEqual(['13:00', '13:15', '15:00', '15:15', '15:30', '15:45']);
  });

  it('honours max days ahead', () => {
    const week = { from: new Date('2027-01-04T00:00:00Z'), to: new Date('2027-01-09T00:00:00Z') };
    const slots = getAvailableSlots(base({ maxDaysAhead: 2 }), week);
    const days = new Set(slots.map((s) => s.start.toISOString().slice(0, 10)));
    expect([...days]).toEqual(['2027-01-04', '2027-01-05']);
  });

  it('any-staff query returns each start time once', () => {
    const both = base({ staff: [
      { id: SARAH, serviceIds: [CUT], hours: [{ weekday: 0, starts: '09:00', ends: '17:00' }] },
      { id: JAMES, serviceIds: [CUT], hours: [{ weekday: 0, starts: '09:00', ends: '17:00' }] },
    ] });
    const slots = getAvailableSlots(both, monday);
    expect(new Set(slots.map((s) => s.start.getTime())).size).toBe(slots.length);
    expect(slots[0].staffId).toBe(SARAH);
    expect(getAvailableSlots(both, { ...monday, staffId: JAMES })[0].staffId).toBe(JAMES);
  });

  it('only offers staff who do the service, and respects limit', () => {
    const notHers = base({ staff: [{ id: SARAH, serviceIds: ['other'], hours: [{ weekday: 0, starts: '09:00', ends: '17:00' }] }] });
    expect(getAvailableSlots(notHers, monday)).toEqual([]);
    expect(getAvailableSlots(base(), { ...monday, limit: 3 })).toHaveLength(3);
  });

  it('returns correct local times on the day clocks go forward', () => {
    const input = base({
      now: new Date('2027-03-27T08:00:00Z'),
      openingHours: [{ weekday: 6, opens: '09:00', closes: '12:00' }],
      staff: [{ id: SARAH, serviceIds: [CUT], hours: [{ weekday: 6, starts: '09:00', ends: '12:00' }] }],
    });
    const slots = getAvailableSlots(input, { from: new Date('2027-03-28T00:00:00Z'), to: new Date('2027-03-29T00:00:00Z') });
    expect(slots[0].start.toISOString()).toBe('2027-03-28T08:00:00.000Z'); // 09:00 BST
    expect(slots).toHaveLength(8); // 09:00 … 10:45
    expect(slots.at(-1)!.start.toISOString()).toBe('2027-03-28T09:45:00.000Z'); // 10:45 BST
  });

  it('returns correct local times on the day clocks go back', () => {
    const input = base({
      now: new Date('2027-10-30T08:00:00Z'),
      openingHours: [{ weekday: 6, opens: '09:00', closes: '12:00' }],
      staff: [{ id: SARAH, serviceIds: [CUT], hours: [{ weekday: 6, starts: '09:00', ends: '12:00' }] }],
    });
    const slots = getAvailableSlots(input, { from: new Date('2027-10-30T23:00:00Z'), to: new Date('2027-11-01T00:00:00Z') });
    expect(slots[0].start.toISOString()).toBe('2027-10-31T09:00:00.000Z'); // 09:00 GMT
    expect(slots).toHaveLength(8);
  });
});
