import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { acceptInvite, findInvite } from '@/server/accounts';
import { SESSION_COOKIE_NAME, resolveAuthFromRequest } from '@/server/auth';
import { hashToken } from '@/server/crypto';
import { getDb } from '@/server/db';
import { fail, handleRouteError, ok, readJson } from '@/server/http';

export const dynamic = 'force-dynamic';

const TokenSchema = z.string().min(20).max(200);

/** What an invite is for, so the sign-in page can explain it. Only the link holder can ask. */
export async function GET(req: NextRequest) {
  try {
    const db = await getDb();
    const invite = await findInvite(db, TokenSchema.parse(req.nextUrl.searchParams.get('token')));
    const account = await db.query('SELECT 1 FROM users WHERE email = $1', [invite.email]);
    return ok({
      workspaceName: invite.workspaceName,
      email: invite.email,
      role: invite.role,
      hasAccount: account.rows.length > 0,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

/** Accepts an invite for someone who is already signed in. */
export async function POST(req: NextRequest) {
  try {
    const ctx = await resolveAuthFromRequest(req);
    if (ctx?.authMethod !== 'session') return fail('Sign in to accept this invite.', 401);
    const db = await getDb();
    const { token } = z.object({ token: TokenSchema }).parse(await readJson(req));
    const invite = await acceptInvite(db, ctx.user.id, token);
    await db.query('UPDATE sessions SET active_workspace_id = $1 WHERE token_hash = $2', [
      invite.workspaceId,
      hashToken(req.cookies.get(SESSION_COOKIE_NAME)?.value ?? ''),
    ]);
    return ok({ workspaceId: invite.workspaceId, workspaceName: invite.workspaceName });
  } catch (err) {
    return handleRouteError(err);
  }
}
