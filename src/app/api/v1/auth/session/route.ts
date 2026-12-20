import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb, isDemoMode } from '@/server/db';
import {
  SESSION_COOKIE_NAME,
  authenticatePassword,
  createSession,
  createUserWithWorkspace,
  recordAuditLog,
  resolveAuthFromRequest,
  revokeSession,
} from '@/server/auth';
import { fail, handleRouteError, ok } from '@/server/http';

export const dynamic = 'force-dynamic';

const AuthActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('login'),
    email: z.string().email(),
    password: z.string().min(6),
  }),
  z.object({
    action: z.literal('register'),
    email: z.string().email(),
    name: z.string().min(2).max(80),
    password: z.string().min(10, 'Password must be at least 10 characters.'),
    workspaceName: z.string().max(80).optional(),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    const ctx = await resolveAuthFromRequest(req);
    return ok({
      authenticated: Boolean(ctx),
      demoMode: isDemoMode(),
      ...(ctx ?? {}),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = await getDb();
    const body = AuthActionSchema.parse(await req.json());

    let userId: string;
    let workspaceId: string | null = null;

    if (body.action === 'register') {
      const existing = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
        body.email.trim().toLowerCase(),
      ]);
      if (existing.rows.length > 0) {
        return fail('An account with that email already exists.', 409);
      }
      const created = await createUserWithWorkspace(db, {
        email: body.email,
        name: body.name,
        password: body.password,
        workspaceName: body.workspaceName,
      });
      userId = created.userId;
      workspaceId = created.workspaceId;
      await recordAuditLog(db, {
        workspaceId,
        actorId: userId,
        action: 'user.registered',
        targetType: 'user',
        targetId: userId,
      });
    } else {
      const auth = await authenticatePassword(db, body.email, body.password);
      if (!auth) {
        return fail('Invalid email or password.', 401);
      }
      userId = auth.userId;
      workspaceId = auth.defaultWorkspaceId;
      await recordAuditLog(db, {
        workspaceId,
        actorId: userId,
        action: 'user.logged_in',
        targetType: 'user',
        targetId: userId,
      });
    }

    const session = await createSession(db, userId, workspaceId);
    const res = NextResponse.json({ authenticated: true, userId, workspaceId }, { status: 200 });
    res.cookies.set(SESSION_COOKIE_NAME, session.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      expires: session.expiresAt,
    });
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const db = await getDb();
    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      await revokeSession(db, token);
    }
    const res = NextResponse.json({ ok: true });
    res.cookies.delete(SESSION_COOKIE_NAME);
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}
