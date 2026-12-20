import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { users } from '@/db/schema';
import type { Role } from '@/core/access';
import { AttemptLimiter } from '@/core/rate-limit';

const WINDOW = 15 * 60_000;
const g = globalThis as unknown as { __loginLimits?: { email: AttemptLimiter; ip: AttemptLimiter } };
const limits = (g.__loginLimits ??= { email: new AttemptLimiter(5, WINDOW), ip: new AttemptLimiter(30, WINDOW) });

export class TooManyAttempts extends CredentialsSignin {
  code = 'too_many_attempts';
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: 'jwt', maxAge: 60 * 60 * 24 * 14 },
  pages: { signIn: '/login' },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(c, request) {
        const email = String(c?.email ?? '').trim().toLowerCase();
        const password = String(c?.password ?? '');
        if (!email || !password) return null;
        const ip = request?.headers?.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
        if (limits.email.blocked(email) || limits.ip.blocked(ip)) throw new TooManyAttempts();
        const db = await getDb();
        const [u] = await db.select().from(users).where(eq(users.email, email));
        if (!u || !(await bcrypt.compare(password, u.passwordHash))) {
          limits.email.fail(email);
          limits.ip.fail(ip);
          return null;
        }
        limits.email.succeed(email);
        return { id: u.id, name: u.name, email: u.email, role: u.role, businessId: u.businessId };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        const u = user as { id: string; role: Role; businessId: string | null };
        token.uid = u.id; token.role = u.role; token.businessId = u.businessId;
      }
      return token;
    },
    session({ session, token }) {
      Object.assign(session.user ?? {}, { id: token.uid, role: token.role, businessId: token.businessId ?? null });
      return session;
    },
  },
});
