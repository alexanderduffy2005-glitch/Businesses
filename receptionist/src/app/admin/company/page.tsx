import { ActionForm } from '@/components/ActionForm';
import { getCompany } from '@/core/billing/company';
import { requireFounder } from '@/lib/session';
import { saveCompanyAction } from '@/lib/settings-actions';

export default async function CompanyPage() {
  const { db } = await requireFounder();
  const c = await getCompany(db);
  return (
    <div className="stack" style={{ maxWidth: 600 }}>
      <h1>Your company</h1>
      <section className="card">
        <ActionForm action={saveCompanyAction}>
          <label>Company name<input id="company-name" name="name" defaultValue={c.name} /></label>
          <p className="note">Shown on billing emails and on each business&apos;s privacy page.</p>
          <label className="row" style={{ display: 'flex' }}><input id="company-vat" name="vatRegistered" type="checkbox" style={{ width: 'auto' }} defaultChecked={c.vatRegistered} /> We are VAT registered</label>
          <p className="note">Prices then say &ldquo;+ VAT&rdquo;, and 20% is added to every bill.</p>
        </ActionForm>
      </section>
    </div>
  );
}
