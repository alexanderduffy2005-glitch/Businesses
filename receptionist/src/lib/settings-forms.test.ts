import { describe, it, expect } from 'vitest';
import { parseServiceForm, parseStaffForm } from './settings-forms';

const form = (entries: [string, string][]) => { const f = new FormData(); for (const [k, v] of entries) f.append(k, v); return f; };

describe('settings form parsing', () => {
  it('an unticked "Offered to callers" box hides the service', () => {
    const f = form([['id', 'x'], ['name', 'Cut'], ['durationMinutes', '30'], ['bufferMinutes', '0'], ['priceText', '£10'], ['activeField', '1']]);
    expect(parseServiceForm(f).active).toBe(false);
    f.append('active', 'on');
    expect(parseServiceForm(f).active).toBe(true);
  });

  it('a new service with no active box is offered', () => {
    expect(parseServiceForm(form([['name', 'Cut'], ['durationMinutes', '30']])).active).toBe(true);
  });

  it('an unticked "Taking bookings" box takes the staff member off bookings', () => {
    const f = form([['id', 'x'], ['name', 'Sarah'], ['activeField', '1'], ['starts_0', '09:00'], ['ends_0', '17:00'], ['serviceIds', 'a']]);
    const s = parseStaffForm(f);
    expect(s.active).toBe(false);
    expect(s.hours).toEqual([{ weekday: 0, starts: '09:00', ends: '17:00' }]);
    expect(s.serviceIds).toEqual(['a']);
  });
});
