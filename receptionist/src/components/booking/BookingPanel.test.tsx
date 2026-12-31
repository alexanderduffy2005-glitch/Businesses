// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BookingPanel, type PanelBooking } from './BookingPanel';

const base: PanelBooking = {
  id: 'b1', businessName: 'Demo Salon', source: 'ai',
  clientName: 'Emma Clarke', phone: '+447700900123', email: 'emma@example.com', address: null,
  serviceName: 'Cut & colour', staffName: 'Sarah',
  startsAt: new Date('2027-01-05T09:00:00Z'), endsAt: new Date('2027-01-05T10:15:00Z'),
  clientNotes: 'Sensitive scalp', ownerNotes: '',
  call: { id: 'c1', startedAt: new Date('2027-01-04T14:02:00Z'), summary: 'Returning client. Wants a shade lighter.', hasRecording: true,
    durationSeconds: 192, jobSheet: null, summaryStatus: 'none', transcript: [{ speaker: 'agent', text: 'Hi, thanks for calling.' }, { speaker: 'caller', text: 'I need a colour.' }] },
  callerAnswers: {}, messages: [], clientNotice: 'Emma Clarke will be told by text.',
  previousVisits: 4, lastVisit: { startsAt: new Date('2026-11-21T10:00:00Z'), serviceName: 'Cut & colour' },
};
const actions = { cancel: vi.fn(async () => {}), saveNotes: vi.fn(async () => {}) };

describe('BookingPanel', () => {
  it('shows the call summary, transcript toggle and visit history', async () => {
    render(<BookingPanel booking={base} {...actions} closeHref="/x" />);
    expect(screen.getByRole('heading', { name: 'Emma Clarke' })).toBeInTheDocument();
    expect(screen.getByText(/Cut & colour · Tue 5 Jan 09:00–10:15 · with Sarah/)).toBeInTheDocument();
    expect(screen.getByText('Returning client. Wants a shade lighter.')).toBeInTheDocument();
    expect(screen.getByText(/Booked by phone, Mon 4 Jan 14:02/)).toBeInTheDocument();
    expect(screen.queryByText('I need a colour.')).not.toBeVisible();
    await userEvent.click(screen.getByText('Transcript'));
    expect(screen.getByText('I need a colour.')).toBeVisible();
    expect(screen.getByText('4 previous visits · last: 21 Nov (Cut & colour)')).toBeInTheDocument();
    expect(document.querySelector('audio')?.getAttribute('src')).toBe('/api/recordings/c1');
  });

  it('owner-made first booking shows "First visit" and no call section', () => {
    render(<BookingPanel booking={{ ...base, source: 'owner', call: null, previousVisits: 0, lastVisit: null }} {...actions} closeHref="/x" />);
    expect(screen.getByText('First visit')).toBeInTheDocument();
    expect(screen.getByText('Added by Demo Salon team')).toBeInTheDocument();
    expect(screen.queryByText('Transcript')).toBeNull();
  });

  it('shows the job sheet from the call when there is one', () => {
    const jobSheet = { headline: 'Emma: shade lighter', wants: 'Colour a shade lighter.', todo: ['Patch test'], where: null, when: null,
      details: [], promised: [], urgency: 'normal' as const };
    render(<BookingPanel booking={{ ...base, call: { ...base.call!, jobSheet, summaryStatus: 'done' } }} {...actions} closeHref="/x" />);
    expect(screen.getByRole('region', { name: 'Job sheet' })).toBeInTheDocument();
    expect(screen.getByText('Patch test')).toBeInTheDocument();
  });

  it('shows the caller’s answers to owners', () => {
    render(<BookingPanel booking={{ ...base, callerAnswers: { Postcode: 'SW4 7QR' } }} {...actions} closeHref="/x" />);
    expect(screen.getByText('Caller’s answers')).toBeInTheDocument();
    expect(screen.getByText('Postcode')).toBeInTheDocument();
    expect(screen.getByText('SW4 7QR')).toBeInTheDocument();
  });

  it('hides the caller’s answers and job sheet from staff, as they can hold health details', () => {
    render(<BookingPanel booking={{ ...base, call: null, callHidden: true, callerAnswers: { Postcode: 'SW4 7QR' } }} {...actions} closeHref="/x" />);
    expect(screen.queryByText('Caller’s answers')).toBeNull();
    expect(screen.queryByText('SW4 7QR')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Job sheet' })).toBeNull();
    expect(screen.queryByText('Transcript')).toBeNull();
  });

  it('shows what was sent about the booking, and why something was not', () => {
    const at = new Date('2027-01-04T14:05:00Z');
    render(<BookingPanel booking={{ ...base, messages: [
      { id: 'm1', label: 'Confirmation · text to 07700 900123', status: 'Sent', at, reason: null, text: 'You are booked' },
      { id: 'm2', label: 'Reminder · email', status: 'Not delivered', at, reason: 'mailbox full', text: null },
    ] }} {...actions} closeHref="/x" />);
    const box = within(screen.getByRole('region', { name: 'Messages' }));
    expect(box.getByText('Confirmation · text to 07700 900123')).toBeInTheDocument();
    expect(box.getByText(/Sent, Mon 4 Jan 14:05/)).toBeInTheDocument();
    expect(box.getByText('You are booked')).toBeInTheDocument();
    expect(box.getByText(/Not delivered.*mailbox full/)).toBeInTheDocument();
  });

  it('cancelling needs a second click to confirm', async () => {
    const cancel = vi.fn(async () => {});
    render(<BookingPanel booking={base} cancel={cancel} saveNotes={actions.saveNotes} closeHref="/x" />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
    expect(cancel).not.toHaveBeenCalled();
    expect(screen.getByText('Cancel this booking? Emma Clarke will be told by text.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('says nothing about the call when the viewer may not see calls', () => {
    render(<BookingPanel booking={{ ...base, call: null, callHidden: true }} {...actions} closeHref="/x" />);
    expect(screen.queryByText(/No call recorded/)).toBeNull();
    expect(screen.queryByText('Call summary')).toBeNull();
  });
});
