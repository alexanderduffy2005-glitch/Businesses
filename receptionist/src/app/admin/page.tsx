import Link from 'next/link';
import { asc } from 'drizzle-orm';
import { requireFounder } from '@/lib/session';
import { businesses } from '@/db/schema';
import { ActionForm } from '@/components/ActionForm';
import { createBusinessAction } from '@/lib/settings-actions';

export default async function AdminHome() {
  const { db } = await requireFounder();
  const list = await db.select().from(businesses).orderBy(asc(businesses.name));
  return (
    <div className="stack" style={{ maxWidth: 800 }}>
      <h1>Businesses</h1>
      <table>
        <thead><tr><th>Name</th><th>Phone line</th><th></th></tr></thead>
        <tbody>
          {list.map((b) => (
            <tr key={b.id}>
              <td><Link href={`/admin/${b.id}`}>{b.name}</Link></td>
              <td>{b.phoneNumber ?? <span className="muted">Not set up</span>}</td>
              <td><Link href={`/b/${b.slug}/calendar`}>Open dashboard</Link></td>
            </tr>
          ))}
          {list.length === 0 && <tr><td colSpan={3} className="muted">No businesses yet.</td></tr>}
        </tbody>
      </table>
      <section className="card">
        <h2>New business</h2>
        <ActionForm action={createBusinessAction} submitLabel="Create business">
          <label>Business name<input id="new-business-name" name="name" required /></label>
        </ActionForm>
      </section>
    </div>
  );
}
