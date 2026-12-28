/** Who may sign in, and who a session belongs to. */
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { users, type User } from '@/db/schema';
import type { SessionUser } from './access';
import { clearFailures, noteFailure, tooMany } from './rate-limit';
import { spendCode } from './two-step';

const PER_EMAIL = 5, PER_ADDRESS = 30;
/** Checked when nobody has the email typed, so that the answer takes as long either way. */
const NOBODY = '$2b$10$x.Iy68kUqox863/l27rweOpbyM35LUPqnSqqaXutLBiOPi1xy7YEa';

/** What an email's failures are counted under. */
export const emailKey = (email: string) => `email:${email}`;

export type LoginResult = { ok: true; user: User } | { ok: false; why: 'wrong' | 'too-many' | 'code-needed' | 'code-wrong' };

export async function checkLogin(db: Db, r: { email: string; password: string; code: string; ip: string }, now: Date): Promise<LoginResult> {
  const email = r.email.trim().toLowerCase();
  if (!email || !r.password) return { ok: false, why: 'wrong' };
  const [byEmail, byAddress] = [emailKey(email), `ip:${r.ip}`];
  if (await tooMany(db, byEmail, PER_EMAIL, now) || await tooMany(db, byAddress, PER_ADDRESS, now)) return { ok: false, why: 'too-many' };
  const wrong = async (why: 'wrong' | 'code-wrong'): Promise<LoginResult> => {
    await noteFailure(db, byEmail, now);
    await noteFailure(db, byAddress, now);
    return { ok: false, why };
  };
  const [u] = await db.select().from(users).where(eq(users.email, email));
  const right = await bcrypt.compare(r.password, u?.passwordHash ?? NOBODY);
  if (!u || !right) return wrong('wrong');
  if (u.twoStepOnAt) {
    if (!r.code.trim()) return { ok: false, why: 'code-needed' };
    if (!(await spendCode(db, u, r.code, now))) return wrong('code-wrong');
  }
  await clearFailures(db, byEmail);
  return { ok: true, user: u };
}

export type SignedIn = SessionUser & { mustSetUpTwoStep: boolean };

/** Looked up on every request, so a removed login, a new role or a new password counts at once. */
export async function sessionUser(db: Db, token: { uid?: unknown; sv?: unknown }, env: { DATABASE_URL?: string } = process.env as { DATABASE_URL?: string }): Promise<SignedIn | null> {
  if (typeof token.uid !== 'string' || !/^[0-9a-f-]{36}$/i.test(token.uid) || typeof token.sv !== 'number') return null;
  const [u] = await db.select().from(users).where(eq(users.id, token.uid));
  if (!u || u.sessionVersion !== token.sv) return null;
  return {
    id: u.id, role: u.role, businessId: u.businessId, name: u.name,
    // The founder's login opens every business. The built-in database only ever holds made-up data.
    mustSetUpTwoStep: u.role === 'founder' && !u.twoStepOnAt && !env.DATABASE_URL?.startsWith('pglite:'),
  };
}
