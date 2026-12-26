import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { AccountError } from './accounts';
import { SESSION_COOKIE_NAME, createSession, hasMinRole, resolveAuthFromRequest, type AuthenticatedContext } from './auth';
import { getAppOrigin, type DbClient } from './db';
import { PermanentPublishError } from './providers/types';
import type { WorkspaceRole } from '@/shared/contracts';

export function resolveRequestOrigin(req: NextRequest): string {
  const fwdHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const fwdProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() || 'https';
  if (fwdHost && !fwdHost.startsWith('localhost') && !fwdHost.startsWith('127.0.0.1')) {
    return `${fwdProto}://${fwdHost}`.replace(/\/+$/, '');
  }
  const host = req.headers.get('host')?.trim();
  if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
    return `https://${host}`.replace(/\/+$/, '');
  }
  return getAppOrigin();
}

/** Far above any real post, and small enough that a flood of requests cannot fill the server's memory. */
const MAX_JSON_BYTES = 1024 * 1024;

class BadRequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

/** Use instead of req.json(), which reads a body of any size into memory, even before sign-in. */
export async function readJson(req: Request): Promise<unknown> {
  const tooLarge = () => new BadRequestError('This request is too large.', 413);
  if (Number(req.headers.get('content-length')) > MAX_JSON_BYTES) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (req.body) {
    for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_JSON_BYTES) throw tooLarge();
      chunks.push(chunk);
    }
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BadRequestError('The request is not valid JSON.', 400);
  }
}

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function fail(message: string, status = 400, details?: unknown): NextResponse {
  return NextResponse.json(
    { error: message, ...(details !== undefined ? { details } : {}) },
    { status }
  );
}

/** Starts a session and hands the browser its cookie. */
export async function signedInResponse(db: DbClient, userId: string, workspaceId: string): Promise<NextResponse> {
  const session = await createSession(db, userId, workspaceId);
  const res = NextResponse.json({ authenticated: true, userId, workspaceId });
  res.cookies.set(SESSION_COOKIE_NAME, session.token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: session.expiresAt,
  });
  return res;
}

export async function requireAuth(
  req: NextRequest,
  minRole: WorkspaceRole = 'VIEWER'
): Promise<{ ctx: AuthenticatedContext } | { response: NextResponse }> {
  const ctx = await resolveAuthFromRequest(req);
  if (!ctx) {
    return { response: fail('Authentication required.', 401) };
  }
  if (!hasMinRole(ctx.workspace.role, minRole)) {
    return { response: fail(`Requires at least ${minRole} workspace permission.`, 403) };
  }
  return { ctx };
}

export function handleRouteError(err: unknown): NextResponse {
  if (err instanceof ZodError) {
    return fail('Invalid request payload.', 400, err.flatten());
  }
  if (err instanceof BadRequestError) return fail(err.message, err.status);
  if (err instanceof PermanentPublishError) return fail(err.message, 400);
  if (err instanceof AccountError) return fail(err.message, err.status);
  // Database errors name tables and values, which are for the server log only.
  if (/^[0-9A-Z]{5}$/.test(String((err as { code?: unknown })?.code))) {
    console.error('[api] database error:', err);
    return fail('Something went wrong on the server. Please try again.', 500);
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  const status = message.toLowerCase().includes('not found') ? 404 : 500;
  return fail(message, status);
}
