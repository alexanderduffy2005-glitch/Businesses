import type { Db } from '@/db/client';
import { company } from '@/db/schema';
import { can, type SessionUser } from '../access';
import { ForbiddenError } from '../errors';

export type Company = { name: string; vatRegistered: boolean };

/** The founder's own company. Until it is filled in: no name, no VAT. */
export async function getCompany(db: Db): Promise<Company> {
  const [c] = await db.select({ name: company.name, vatRegistered: company.vatRegistered }).from(company);
  return c ?? { name: '', vatRegistered: false };
}

export async function updateCompany(db: Db, actor: SessionUser, input: Company): Promise<void> {
  if (!can(actor, 'manageBusinesses')) throw new ForbiddenError();
  const values = { name: input.name.trim().slice(0, 120), vatRegistered: input.vatRegistered };
  await db.insert(company).values({ id: 1, ...values }).onConflictDoUpdate({ target: company.id, set: values });
}
