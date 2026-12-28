import Link from 'next/link';
import { requireBusiness } from '@/lib/session';
import { NavLinks } from '@/components/NavLinks';
import { SignOut } from '@/components/SignOut';
import { can } from '@/core/access';
import { lastDay } from '@/core/billing/dates';
import { deletedOn } from '@/core/privacy/dates';

export default async function BusinessLayout({ children, params }: { children: React.ReactNode; params: Promise<{ businessSlug: string }> }) {
  const { businessSlug } = await params;
  const { user, business } = await requireBusiness(businessSlug);
  const base = `/b/${business.slug}`;
  const links = [
    { href: `${base}/calendar`, label: 'Calendar' },
    ...(can(user, 'viewCalls') ? [{ href: `${base}/calls`, label: 'Calls' }] : []),
    { href: `${base}/inbox`, label: 'Inbox' },
    { href: `${base}/clients`, label: 'Clients' },
    ...(can(user, 'viewBilling') ? [{ href: `${base}/billing`, label: 'Billing' }] : []),
    ...(can(user, 'editSettings') ? [{ href: `${base}/settings`, label: 'Settings' }] : []),
  ];
  return (
    <div className="shell">
      <nav className="side" aria-label="Main">
        <div className="brand">{business.name}</div>
        <NavLinks links={links} />
        <div className="foot">
          {user.role === 'founder' && <Link href="/admin" style={{ padding: 0, color: 'var(--lime)' }}>← All businesses</Link>}
          <div>{user.name}</div>
          <SignOut />
        </div>
      </nav>
      <main className="main">
        {business.phonePausedAt && !business.closedAt && <p className="banner" role="status">Your phone line is paused, so callers can&apos;t get through. Please get in touch with us to restart it.</p>}
        {business.closedAt && (can(user, 'managePersonalData')
          ? <p className="banner" role="status">This account is closed. Download your data by {lastDay(deletedOn(business.closedAt))}. <a className="btn" href={`/api/export/business/${business.id}`} download>Download your data</a></p>
          : <p className="banner" role="status">This account is closed.</p>)}
        {children}
      </main>
    </div>
  );
}
