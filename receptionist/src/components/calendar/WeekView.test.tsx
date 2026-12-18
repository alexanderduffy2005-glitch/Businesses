// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { WeekView } from './WeekView';

describe('WeekView', () => {
  it('shows seven day columns and puts a booking on its day with the staff initial', () => {
    const days = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10'];
    render(<WeekView basePath="/b/x/calendar" query="date=2027-01-04&view=week" data={{
      staff: [{ id: 's1', name: 'Sarah' }], days, startHour: 9, endHour: 17,
      bookings: [{ id: 'b1', staffId: 's1', clientName: 'Emma Clarke', serviceName: 'Cut & colour', source: 'owner',
        startsAt: new Date('2027-01-06T09:00:00Z'), endsAt: new Date('2027-01-06T10:00:00Z') }],
    }} />);
    expect(screen.getAllByRole('region')).toHaveLength(7);
    const wed = screen.getByRole('region', { name: 'Wed 6 Jan' });
    expect(within(wed).getByRole('link')).toHaveTextContent('Emma Clarke');
    expect(within(wed).getByRole('link')).toHaveTextContent('S');
  });
});
