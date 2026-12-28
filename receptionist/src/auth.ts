import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { getDb } from '@/db';
import { checkLogin } from '@/core/login';

/** Says why a sign-in was refused, for the login page to put into words. */
class Refused extends CredentialsSignin {
  constructor(code: string) { super(); this.code = code; }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: 'jwt', maxAge: 60 * 60 * 24 * 14 },
  pages: { signIn: '/login' },
  // A wrong password is not a fault in the app.
  logger: { error: (e) => { if (!(e instanceof CredentialsSignin)) console.error('sign-in failed', e); } },
  providers: [
    Credentials({
      credentials: { email: {}, password: {}, code: {} },
      async authorize(c, request) {
        const ip = request?.headers?.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
        const r = await checkLogin(await getDb(), { email: String(c?.email ?? ''), password: String(c?.password ?? ''), code: String(c?.code ?? ''), ip }, new Date());
        if (!r.ok) throw new Refused(r.why);
        return { id: r.user.id, sv: r.user.sessionVersion };
      },
    }),
  ],
  callbacks: {
    // Only who, and which version of their login. Everything else is looked up each time (core/login sessionUser).
    jwt({ token, user }) {
      if (user) { token.uid = user.id; token.sv = (user as { sv?: number }).sv; }
      return token;
    },
    session({ session, token }) {
      Object.assign(session.user ?? {}, { id: token.uid, sv: token.sv });
      return session;
    },
  },
});
