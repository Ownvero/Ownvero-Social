import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy } from './server/csp';

/** Gives every page its own script nonce, which Next.js picks up from the request header. */
export function proxy(req: NextRequest) {
  const policy = contentSecurityPolicy(crypto.randomBytes(16).toString('base64'));
  const headers = new Headers(req.headers);
  headers.set('Content-Security-Policy', policy);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', policy);
  // Not through robots.txt: Facebook refuses to fetch media from a site whose robots.txt turns visitors away.
  if (process.env.APP_ENVIRONMENT?.trim().toLowerCase() === 'staging') res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return res;
}

export const config = {
  matcher: ['/((?!api/|_next/|.*\\.(?:png|ico|svg|webp|txt)$).*)'],
};
