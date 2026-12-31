// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RescheduleForm } from './RescheduleForm';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

it('says whether the client will hear about the new time', async () => {
  render(<RescheduleForm service={{ id: 's', name: 'Cut', durationMinutes: 30 }} staff={[{ id: 'm', name: 'Sarah', serviceIds: ['s'] }]}
    initial={{ staffId: 'm', date: '2027-01-05' }} loadSlots={async () => []} move={async () => ({ ok: true })}
    notice="Jane can't be texted or emailed, so please ring them." />);
  expect(await screen.findByText("Jane can't be texted or emailed, so please ring them.")).toBeInTheDocument();
});
