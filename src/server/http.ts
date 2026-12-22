import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { AccountError } from './accounts';
import { SESSION_COOKIE_NAME, createSession, hasMinRole, resolveAuthFromRequest, type AuthenticatedContext } from './auth';
import { getAppOrigin, type DbClient } from './db';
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
  if (err instanceof AccountError) return fail(err.message, err.status);
  const message = err instanceof Error ? err.message : 'Internal server error';
  const status = message.toLowerCase().includes('not found') ? 404 : 500;
  return fail(message, status);
}
