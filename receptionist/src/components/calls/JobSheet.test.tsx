// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { JobSheet as Sheet } from '@/db/schema';
import { JobSheet } from './JobSheet';

const sheet: Sheet = {
  headline: 'Jane Doe: boiler not firing, visit Tuesday',
  wants: 'Boiler repair, no hot water since Sunday.',
  todo: ['Bring a replacement PCB', 'Park on Elm Road'],
  where: '12 Elm Road, London SW4 7QR', when: 'Tuesday 5 January at 09:00',
  details: [{ label: 'Boiler', value: 'Worcester Bosch 30i' }], promised: ['An engineer will text 30 minutes before arriving'],
  urgency: 'urgent',
};

describe('JobSheet', () => {
  it('shows the headline, the to-do list and the urgency', () => {
    render(<JobSheet sheet={sheet} status="done" />);
    const s = screen.getByRole('region', { name: 'Job sheet' });
    expect(within(s).getByRole('heading', { name: sheet.headline })).toBeInTheDocument();
    expect(within(s).getAllByRole('listitem').map((li) => li.textContent)).toEqual(expect.arrayContaining(sheet.todo));
    expect(within(s).getByText('Urgent')).toBeInTheDocument();
    expect(within(s).getByText('12 Elm Road, London SW4 7QR')).toBeInTheDocument();
    expect(within(s).getByText('Worcester Bosch 30i')).toBeInTheDocument();
    expect(within(s).getByText('An engineer will text 30 minutes before arriving')).toBeInTheDocument();
  });

  it('hides empty sections and the badge for a normal job', () => {
    render(<JobSheet sheet={{ ...sheet, urgency: 'normal', where: null, todo: [], details: [], promised: [] }} status="done" />);
    expect(screen.queryByText('Where')).toBeNull();
    expect(screen.queryByText('To do')).toBeNull();
    expect(screen.queryByText('Urgent')).toBeNull();
    expect(screen.getByText('What they want')).toBeInTheDocument();
  });

  it('says when the summary is coming or could not be written', () => {
    const { rerender, container } = render(<JobSheet sheet={null} status="failed" />);
    expect(screen.getByText('Summary not available')).toBeInTheDocument();
    rerender(<JobSheet sheet={null} status="pending" />);
    expect(screen.getByText('Summary being written…')).toBeInTheDocument();
    rerender(<JobSheet sheet={null} status="none" />);
    expect(container).toBeEmptyDOMElement();
  });
});
