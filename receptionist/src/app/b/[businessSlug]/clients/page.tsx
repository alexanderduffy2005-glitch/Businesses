import Link from 'next/link';
import { requireBusiness } from '@/lib/session';
import { searchClients } from '@/core/clients';
import { ukPhone } from '@/components/calls/CallDetail';

export default async function ClientsPage({ params, searchParams }: { params: Promise<{ businessSlug: string }>; searchParams: Promise<{ q?: string }> }) {
  const { businessSlug } = await params;
  const q = ((await searchParams).q ?? '').slice(0, 100);
  const { db, business } = await requireBusiness(businessSlug);
  const list = await searchClients(db, business.id, q);
  return (
    <div className="stack" style={{ maxWidth: 820 }}>
      <h1>Clients</h1>
      <form className="row" role="search">
        <input id="client-search" name="q" defaultValue={q} placeholder="Search by name or phone" aria-label="Search clients" style={{ flex: 1 }} />
        <button type="submit">Search</button>
      </form>
      <table>
        <thead><tr><th>Name</th><th>Phone</th><th>Email</th></tr></thead>
        <tbody>
          {list.map((c) => (
            <tr key={c.id}>
              <td><Link href={`/b/${business.slug}/clients/${c.id}`}>{c.name}</Link></td>
              <td>{ukPhone(c.phone)}</td>
              <td>{c.email ?? ''}</td>
            </tr>
          ))}
          {list.length === 0 && <tr><td colSpan={3} className="muted">{q ? 'No clients match that search.' : 'No clients yet.'}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
