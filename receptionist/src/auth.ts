import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { users } from '@/db/schema';
import type { Role } from '@/core/access';

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: 'jwt', maxAge: 60 * 60 * 24 * 14 },
  pages: { signIn: '/login' },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      async authorize(c) {
        const email = String(c?.email ?? '').trim().toLowerCase();
        const password = String(c?.password ?? '');
        if (!email || !password) return null;
        const db = await getDb();
        const [u] = await db.select().from(users).where(eq(users.email, email));
        if (!u || !(await bcrypt.compare(password, u.passwordHash))) return null;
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
