import { NextResponse, type NextRequest } from 'next/server';

/** Signed-out visitors go to the login page. The session itself is verified on every page (lib/session). */
export function proxy(req: NextRequest) {
  const hasSession = req.cookies.has('authjs.session-token') || req.cookies.has('__Secure-authjs.session-token');
  if (hasSession) return NextResponse.next();
  const url = new URL('/login', req.url);
  url.searchParams.set('next', req.nextUrl.pathname);
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/admin/:path*', '/b/:path*', '/account/:path*'] };
