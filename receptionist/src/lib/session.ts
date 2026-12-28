import 'server-only';
import { redirect, notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { auth } from '@/auth';
import { getDb } from '@/db';
import { businesses, type Business } from '@/db/schema';
import { resolveBusinessId, type SessionUser } from '@/core/access';
import { NotFoundError } from '@/core/errors';

export async function getSessionUser(): Promise<SessionUser> {
  const session = await auth();
  const u = session?.user as (SessionUser & { name?: string }) | undefined;
  if (!u?.id || !u.role) redirect('/login');
  return { id: u.id, role: u.role, businessId: u.businessId ?? null, name: u.name ?? undefined };
}

/** The signed-in user for an API route, or null. */
export async function apiUser(): Promise<SessionUser | null> {
  const u = (await auth())?.user as SessionUser | undefined;
  return u?.id && u.role ? { id: u.id, role: u.role, businessId: u.businessId ?? null } : null;
}

/** The signed-in user and the business named by the URL slug, or a 404 if they may not see it. */
export async function requireBusiness(slug: string): Promise<{ user: SessionUser; business: Business; db: Awaited<ReturnType<typeof getDb>> }> {
  const user = await getSessionUser();
  const db = await getDb();
  const [business] = await db.select().from(businesses).where(eq(businesses.slug, slug));
  if (!business) notFound();
  try { resolveBusinessId(user, business.id); } catch (e) { if (e instanceof NotFoundError) notFound(); throw e; }
  return { user, business, db };
}

export async function requireFounder(): Promise<{ user: SessionUser; db: Awaited<ReturnType<typeof getDb>> }> {
  const user = await getSessionUser();
  if (user.role !== 'founder') notFound();
  return { user, db: await getDb() };
}

export { orNotFound } from './not-found';
