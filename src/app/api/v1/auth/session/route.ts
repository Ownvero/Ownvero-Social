import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb, isDemoMode } from '@/server/db';
import {
  SESSION_COOKIE_NAME,
  authenticatePassword,
  createUser,
  createUserWithWorkspace,
  recordAuditLog,
  resolveAuthFromRequest,
  revokeSession,
} from '@/server/auth';
import { acceptInvite, assertInviteFor, confirmEmail, ensureWorkspace, findInvite, issueToken } from '@/server/accounts';
import { assertSetupCode, needsSetup, signupMode } from '@/server/access';
import { hashPassword } from '@/server/crypto';
import { isEmailEnabled, sendAccountExistsEmail, sendVerifyEmail } from '@/server/email';
import { fail, handleRouteError, ok, readJson, signedInResponse } from '@/server/http';
import { clientIp, limitKey, returnAttempt, takeAttempt, tooManyMessage } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

const AuthActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('login'),
    email: z.string().email().max(254),
    password: z.string().min(6).max(1024),
    verifyToken: z.string().max(200).optional(),
    inviteToken: z.string().max(200).optional(),
  }),
  z.object({
    action: z.literal('register'),
    email: z.string().email().max(254),
    name: z.string().trim().min(2).max(80),
    password: z.string().min(10, 'Password must be at least 10 characters.').max(1024),
    workspaceName: z.string().max(80).optional(),
    setupCode: z.string().max(200).optional(),
    inviteToken: z.string().max(200).optional(),
  }),
]);
type LoginBody = Extract<z.infer<typeof AuthActionSchema>, { action: 'login' }>;
type RegisterBody = Extract<z.infer<typeof AuthActionSchema>, { action: 'register' }>;

const EMAIL_FAILED = 'We could not send the email. Try again in a few minutes.';

export async function GET(req: NextRequest) {
  try {
    const ctx = await resolveAuthFromRequest(req);
    return ok({
      authenticated: Boolean(ctx),
      demoMode: isDemoMode(),
      emailEnabled: isEmailEnabled(),
      signup: !ctx && (await needsSetup(await getDb())) ? 'setup' : signupMode(),
      ...(ctx ?? {}),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = AuthActionSchema.parse(await readJson(req));
    return body.action === 'register' ? await register(req, body) : await login(req, body);
  } catch (err) {
    return handleRouteError(err);
  }
}

async function register(req: NextRequest, body: RegisterBody): Promise<NextResponse> {
  const db = await getDb();
  const email = body.email.trim().toLowerCase();
  const limit = await takeAttempt(db, 'registerIp', clientIp(req));
  if (!limit.allowed) return fail(tooManyMessage(limit.retryMinutes), 429);

  const setup = await needsSetup(db);
  if (setup) assertSetupCode(body.setupCode);
  const { inviteToken } = body;
  if (!setup && !inviteToken && signupMode() === 'invite') {
    return fail('New accounts on this server are by invitation only. Ask the person who runs it for an invite.', 403);
  }
  if (inviteToken) assertInviteFor(await findInvite(db, inviteToken), email);

  const existing = await db.query('SELECT 1 FROM users WHERE email = $1', [email]);
  if (existing.rows.length > 0) {
    if (!isEmailEnabled()) return fail('An account with that email already exists.', 409);
    // Tell the inbox owner, not the visitor, so sign-up cannot be used to find out who has an account.
    hashPassword(body.password);
    if ((await takeAttempt(db, 'emailAddress', 'signup', email)).allowed && !(await sendAccountExistsEmail(email))) {
      return fail(EMAIL_FAILED, 502);
    }
    return ok({ checkEmail: true }, 202);
  }

  // Someone invited joins that team instead of also getting an empty workspace of their own.
  const userId = inviteToken
    ? await db.transaction((tx) => createUser(tx, { ...body, email }))
    : (await createUserWithWorkspace(db, { ...body, email })).userId;
  await recordAuditLog(db, { actorId: userId, action: 'user.registered', targetType: 'user', targetId: userId });

  if (setup) {
    // Whoever has the code runs the server, so a mistyped address or missing email service must not lock them out.
    await db.query('UPDATE users SET email_verified_at = NOW() WHERE id = $1', [userId]);
    await recordAuditLog(db, { actorId: userId, action: 'server.set_up', targetType: 'user', targetId: userId });
    return signedInResponse(db, userId, await ensureWorkspace(db, userId));
  }
  if (isEmailEnabled()) {
    await takeAttempt(db, 'emailAddress', 'signup', email);
    const sent = await sendVerifyEmail(email, await issueToken(db, userId, 'verify'), inviteToken);
    return sent ? ok({ checkEmail: true }, 202) : fail(`Your account was created, but: ${EMAIL_FAILED} Signing in sends a new one.`, 502);
  }
  if (inviteToken) await acceptInvite(db, userId, inviteToken);
  return signedInResponse(db, userId, await ensureWorkspace(db, userId));
}

async function login(req: NextRequest, body: LoginBody): Promise<NextResponse> {
  const db = await getDb();
  const email = body.email.trim().toLowerCase();
  const ip = clientIp(req);
  // The narrowest limit goes first, so one visitor cannot use up the shared allowance of an account.
  for (const [name, ...parts] of [['loginPair', email, ip], ['loginIp', ip], ['loginAccount', email]] as const) {
    const limit = await takeAttempt(db, name, ...parts);
    if (!limit.allowed) return fail(tooManyMessage(limit.retryMinutes), 429);
  }

  const auth = await authenticatePassword(db, email, body.password);
  if (!auth) return fail('Invalid email or password.', 401);
  await db.query('DELETE FROM rate_limits WHERE key = $1', [limitKey('loginPair', email, ip)]);
  await returnAttempt(db, 'loginIp', ip);
  await returnAttempt(db, 'loginAccount', email);

  const { userId } = auth;
  const confirmed =
    auth.emailVerified || Boolean(body.verifyToken && (await confirmEmail(db, userId, body.verifyToken)));
  if (!confirmed && isEmailEnabled()) {
    if ((await takeAttempt(db, 'emailAddress', 'signup', email)).allowed) {
      const sent = await sendVerifyEmail(email, await issueToken(db, userId, 'verify'), body.inviteToken);
      if (!sent) return fail(EMAIL_FAILED, 502);
    }
    return NextResponse.json(
      { error: 'Confirm your email first. We sent a link to your inbox; check spam too.', checkEmail: true },
      { status: 403 }
    );
  }

  const invite = body.inviteToken ? await acceptInvite(db, userId, body.inviteToken) : null;
  const workspaceId = invite?.workspaceId ?? (await ensureWorkspace(db, userId));
  await recordAuditLog(db, { workspaceId, actorId: userId, action: 'user.logged_in', targetType: 'user', targetId: userId });
  return signedInResponse(db, userId, workspaceId);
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
