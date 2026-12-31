import Link from 'next/link';
import { requireFounder } from '@/lib/session';
import { SignOut } from '@/components/SignOut';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireFounder();
  return (
    <div className="shell">
      <nav className="side" aria-label="Admin">
        <div className="brand">Receptionist admin</div>
        <Link href="/admin">Businesses</Link>
        <Link href="/admin/outbox">Messages</Link>
        <Link href="/admin/approved">Approved list</Link>
        <Link href="/admin/system">System</Link>
        <Link href="/admin/company">Your company</Link>
        <div className="foot">{user.name}<SignOut /></div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}
