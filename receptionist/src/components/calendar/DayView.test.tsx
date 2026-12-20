// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { DayView } from './DayView';

const data = {
  staff: [{ id: 's1', name: 'Sarah' }, { id: 's2', name: 'James' }],
  days: ['2027-01-05'],
  startHour: 8,
  endHour: 18,
  bookings: [{
    id: 'b1', staffId: 's1', clientName: 'Emma Clarke', serviceName: 'Cut & colour', source: 'ai' as const,
    startsAt: new Date('2027-01-05T09:00:00Z'), endsAt: new Date('2027-01-05T10:15:00Z'),
  }],
};

describe('DayView', () => {
  it('puts the booking in Sarah\'s column, sized by time', () => {
    render(<DayView data={data} basePath="/b/salon/calendar" query="date=2027-01-05&view=day" />);
    const col = screen.getByRole('region', { name: 'Sarah' });
    const block = within(col).getByRole('link', { name: 'Emma Clarke, Cut & colour, 09:00–10:15' });
    expect(block).toHaveTextContent('Emma Clarke');
    expect(block).toHaveTextContent('Cut & colour');
    expect(block.style.top).toBe('10%');
    expect(block.style.height).toBe('12.5%');
    expect(block.getAttribute('href')).toBe('/b/salon/calendar/booking/b1?date=2027-01-05&view=day');
    expect(within(screen.getByRole('region', { name: 'James' })).queryByText('Emma Clarke')).toBeNull();
  });

  it('marks bookings of 30 minutes or less as short so they fit on one line', () => {
    const short = { ...data.bookings[0], id: 'b2', endsAt: new Date('2027-01-05T09:30:00Z') };
    render(<DayView data={{ ...data, bookings: [short] }} basePath="/b/salon/calendar" query="q=1" />);
    expect(screen.getByRole('link', { name: /^Emma Clarke/ })).toHaveClass('short');
  });
});
