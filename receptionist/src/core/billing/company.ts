import type { Db } from '@/db/client';
import { company } from '@/db/schema';

/** The founder's own company. Until it is filled in: no name, no VAT. */
export async function getCompany(db: Db): Promise<{ name: string; vatRegistered: boolean }> {
  const [c] = await db.select({ name: company.name, vatRegistered: company.vatRegistered }).from(company);
  return c ?? { name: '', vatRegistered: false };
}
