// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NewBookingForm } from './NewBookingForm';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const services = [{ id: 'cut', name: 'Cut & colour', durationMinutes: 60 }];
const staff = [{ id: 's1', name: 'Sarah', serviceIds: ['cut'] }];
const slot = { staffId: 's1', start: '2027-01-05T10:00:00.000Z', label: '10:00' };

function setup(over: Partial<Parameters<typeof NewBookingForm>[0]> = {}) {
  const create = vi.fn(async () => ({ ok: false as const, message: 'That time has just been taken. Pick another.' }));
  const loadSlots = vi.fn(async () => [slot]);
  render(<NewBookingForm services={services} staff={staff} requiresAddress={false} defaults={{ date: '2027-01-05' }}
    create={create} loadSlots={loadSlots} closeHref="/x" {...over} />);
  return { create, loadSlots };
}

describe('NewBookingForm', () => {
  it('shows the "just been taken" message when the action returns it', async () => {
    const { create, loadSlots } = setup();
    await userEvent.type(screen.getByLabelText('Client name'), 'Tom Hughes');
    await userEvent.type(screen.getByLabelText('Phone'), '07700 900999');
    await userEvent.click(await screen.findByRole('button', { name: '10:00 with Sarah' }));
    expect(loadSlots).toHaveBeenCalledWith('cut', '', '2027-01-05');
    await userEvent.click(screen.getByRole('button', { name: 'Book' }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Tom Hughes', phone: '07700 900999', serviceId: 'cut', staffId: 's1', startsAt: slot.start }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That time has just been taken. Pick another.');
  });

  it('asks for an address only when the business needs one', () => {
    setup();
    expect(screen.queryByLabelText('Address')).toBeNull();
  });

  it('shows the address field for businesses that visit clients', () => {
    setup({ requiresAddress: true });
    expect(screen.getByLabelText('Address')).toBeInTheDocument();
  });

  it('will not book until a time is picked', async () => {
    const { create } = setup();
    await userEvent.type(screen.getByLabelText('Client name'), 'Tom');
    await userEvent.type(screen.getByLabelText('Phone'), '07700 900999');
    await userEvent.click(screen.getByRole('button', { name: 'Book' }));
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a time');
  });
});
