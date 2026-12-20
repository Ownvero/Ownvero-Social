import { NextResponse, type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { hasMinRole, resolveAuthFromRequest, type AuthenticatedContext } from './auth';
import type { WorkspaceRole } from '@/shared/contracts';

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function fail(message: string, status = 400, details?: unknown): NextResponse {
  return NextResponse.json(
    { error: message, ...(details !== undefined ? { details } : {}) },
    { status }
  );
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
  const message = err instanceof Error ? err.message : 'Internal server error';
  const status = message.toLowerCase().includes('not found') ? 404 : 500;
  return fail(message, status);
}
