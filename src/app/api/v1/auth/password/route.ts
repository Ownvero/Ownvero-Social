import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { ensureWorkspace, issueToken, resetPassword } from '@/server/accounts';
import { getDb } from '@/server/db';
import { isEmailEnabled, sendResetEmail } from '@/server/email';
import { fail, handleRouteError, ok, readJson, signedInResponse } from '@/server/http';
import { clientIp, limitKey, takeAttempt, tooManyMessage } from '@/server/rate-limit';

export const dynamic = 'force-dynamic';

const PasswordActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('forgot'), email: z.string().email().max(254) }),
  z.object({ action: z.literal('reset'), token: z.string().min(20).max(200), password: z.string().min(10).max(1024) }),
]);

export async function POST(req: NextRequest) {
  try {
    const db = await getDb();
    const body = PasswordActionSchema.parse(await readJson(req));
    const limit = await takeAttempt(db, 'passwordIp', clientIp(req));
    if (!limit.allowed) return fail(tooManyMessage(limit.retryMinutes), 429);

    if (body.action === 'reset') {
      const { userId, email } = await resetPassword(db, body.token, body.password);
      // Wrong guesses before the reset, by them or a stranger, should not keep them out now.
      await db.query('DELETE FROM rate_limits WHERE key = $1 OR key LIKE $2', [
        limitKey('loginAccount', email),
        `${limitKey('loginPair', email)}:%`,
      ]);
      return signedInResponse(db, userId, await ensureWorkspace(db, userId));
    }

    if (!isEmailEnabled()) {
      return fail('Password reset by email is not set up on this site yet. Contact the site owner.', 503);
    }
    // Not waited for: the reply must look and take the same whether or not the account exists.
    void (async () => {
      const user = await db.query<{ id: string; email: string }>('SELECT id, email FROM users WHERE email = $1', [
        body.email.trim().toLowerCase(),
      ]);
      const found = user.rows[0];
      if (!found || !(await takeAttempt(db, 'emailAddress', 'reset', found.email)).allowed) return;
      await sendResetEmail(found.email, await issueToken(db, found.id, 'reset'));
    })().catch((err) => console.error('[auth] password reset failed:', err instanceof Error ? err.message : err));
    return ok({ sent: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
