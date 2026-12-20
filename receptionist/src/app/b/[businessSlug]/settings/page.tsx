import { notFound } from 'next/navigation';
import { requireBusiness } from '@/lib/session';
import { can } from '@/core/access';
import { getSettings } from '@/core/settings';
import { SettingsForms } from '@/components/settings/SettingsForms';

export default async function SettingsPage({ params }: { params: Promise<{ businessSlug: string }> }) {
  const { businessSlug } = await params;
  const { db, business, user } = await requireBusiness(businessSlug);
  if (!can(user, 'editSettings')) notFound();
  const s = await getSettings(db, business.id);
  return (
    <div className="stack">
      <h1>Settings</h1>
      <SettingsForms s={s} founder={user.role === 'founder'} />
    </div>
  );
}
