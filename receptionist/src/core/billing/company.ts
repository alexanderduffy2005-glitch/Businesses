import type { Db } from '@/db/client';
import { company } from '@/db/schema';
import { can, type SessionUser } from '../access';
import { ForbiddenError } from '../errors';
import { day, parse } from '../setup';

export type Company = {
  name: string; vatRegistered: boolean;
  /** When a solicitor agreed to ringing people back. Until then live businesses do not. */
  callBacksAgreedOn: string | null;
};

/** The founder's own company. Until it is filled in: no name, no VAT. */
export async function getCompany(db: Db): Promise<Company> {
  const [c] = await db.select({ name: company.name, vatRegistered: company.vatRegistered, callBacksAgreedOn: company.callBacksAgreedOn }).from(company);
  return c ?? { name: '', vatRegistered: false, callBacksAgreedOn: null };
}

export async function updateCompany(db: Db, actor: SessionUser, input: Company): Promise<void> {
  if (!can(actor, 'manageBusinesses')) throw new ForbiddenError();
  const values = { name: input.name.trim().slice(0, 120), vatRegistered: input.vatRegistered, callBacksAgreedOn: parse(day, input.callBacksAgreedOn) };
  await db.insert(company).values({ id: 1, ...values }).onConflictDoUpdate({ target: company.id, set: values });
}
