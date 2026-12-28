import 'server-only';
import { redirect, notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { auth } from '@/auth';
import { sessionUser, type SignedIn } from '@/core/login';
import { getDb } from '@/db';
import { businesses, type Business } from '@/db/schema';
import { resolveBusinessId, type SessionUser } from '@/core/access';
import { NotFoundError } from '@/core/errors';

/** Who is signed in, as the database has them now. */
async function signedIn(): Promise<SignedIn | null> {
  const token = (await auth())?.user as { id?: unknown; sv?: unknown } | undefined;
  return token?.id ? sessionUser(await getDb(), { uid: token.id, sv: token.sv }) : null;
}

/** For the Security page alone: everywhere else sends someone who still has to set up two-step there first. */
export async function getAccount(): Promise<SignedIn> {
  return (await signedIn()) ?? redirect('/login');
}

export async function getSessionUser(): Promise<SessionUser> {
  const { mustSetUpTwoStep, ...user } = await getAccount();
  if (mustSetUpTwoStep) redirect('/account/security');
  return user;
}

/** The signed-in user for an API route, or null. */
export async function apiUser(): Promise<SessionUser | null> {
  const u = await signedIn();
  if (!u || u.mustSetUpTwoStep) return null;
  return { id: u.id, role: u.role, businessId: u.businessId, name: u.name };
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
