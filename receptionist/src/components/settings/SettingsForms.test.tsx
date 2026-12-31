// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { Settings } from '@/core/settings';
import { createTestDb } from '@/test/db';
import { seedSalon } from '@/test/fixtures';
import { getSettings } from '@/core/settings';
import { SettingsForms } from './SettingsForms';

vi.mock('@/lib/settings-actions', () => Object.fromEntries([
  'saveBusinessAction', 'saveNotificationsAction', 'saveServiceAction', 'saveStaffAction', 'saveOpeningHoursAction',
  'addClosureAction', 'removeClosureAction', 'saveFaqsAction', 'createUserAction', 'savePhoneAction', 'savePrivacyAction',
  'removeUserAction', 'setUserRoleAction',
].map((k) => [k, vi.fn(async () => null)])));

async function settings(patch: Partial<Settings['business']> = {}): Promise<Settings> {
  const db = await createTestDb();
  const s = await seedSalon(db);
  const st = await getSettings(db, s.biz.id);
  return { ...st, business: { ...st.business, ...patch }, users: [
    { id: 'u1', name: 'Sam', email: 'sam@example.com', role: 'staff' }, { id: 'u2', name: 'Olive', email: 'olive@example.com', role: 'owner' },
  ] as Settings['users'] };
}
const card = (id: string) => within(document.getElementById(id)!);

describe('SettingsForms', () => {
  it('offers the owner their login email and says nothing is sent yet', async () => {
    render(<SettingsForms s={await settings()} founder={false} />);
    expect(card('notifications').getByLabelText('Email')).toHaveValue('olive@example.com');
    expect(card('notifications').getByLabelText('Mobile')).toHaveValue('');
    expect(card('notifications').getByText(/Nothing is sent until you save a mobile number or email/)).toBeInTheDocument();
    expect(card('notifications').getByLabelText(/Ring back callers who hang up before getting help/)).toBeChecked();
    expect(screen.queryByLabelText(/Keep details out of messages/)).toBeNull();
  });

  it('once set up, shows what is saved and does not put a removed email back', async () => {
    render(<SettingsForms s={await settings({ notifyMobile: '+447700900123' })} founder={false} />);
    expect(card('notifications').getByLabelText('Mobile')).toHaveValue('07700 900123');
    expect(card('notifications').getByLabelText('Email')).toHaveValue('');
    expect(card('notifications').queryByText(/Nothing is sent until/)).toBeNull();
  });

  it('the founder can keep details out of messages', async () => {
    render(<SettingsForms s={await settings()} founder />);
    expect(screen.getByLabelText(/Keep details out of messages/)).not.toBeChecked();
    expect(screen.getByText(/Switch this on for any business that handles health information/)).toBeInTheDocument();
  });

  it('each staff member has contact details and a job sheet switch', async () => {
    render(<SettingsForms s={await settings()} founder={false} />);
    // Sarah, James and the "add" card.
    expect(card('staff').getAllByLabelText(/Send this person job sheets for their bookings/)).toHaveLength(3);
    expect(card('staff').getAllByLabelText('Mobile')).toHaveLength(3);
  });
});
