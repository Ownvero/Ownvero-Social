import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { assertLivePlatforms } from '@/server/access';
import { getDb } from '@/server/db';
import { generatePkcePair } from '@/server/crypto';
import { getProviderAdapter } from '@/server/providers/registry';
import { fail, handleRouteError, requireAuth, resolveRequestOrigin } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    assertLivePlatforms();
    const { provider } = await context.params;
    const adapter = getProviderAdapter(provider);
    const origin = resolveRequestOrigin(req);

    if (!adapter.isConfigured()) {
      const missing = adapter.getMissingEnvVars().join(', ');
      return fail(
        `Operator OAuth keys not configured for ${provider}. Set ${missing} in server environment.`,
        400,
        { missingEnvVars: adapter.getMissingEnvVars(), redirectUri: adapter.getRedirectUri(origin) }
      );
    }

    const db = await getDb();
    const state = crypto.randomBytes(24).toString('base64url');
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();

    await db.query(
      `INSERT INTO oauth_states (state, workspace_id, user_id, provider, code_verifier, redirect_after, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
      [state, guard.ctx.workspace.id, guard.ctx.user.id, provider, codeVerifier, '/channels', expiresAt]
    );

    const authUrl = adapter.buildAuthUrl({ origin, state, codeChallenge, codeVerifier });

    if (req.nextUrl.searchParams.get('format') === 'json') {
      return NextResponse.json({ url: authUrl, redirectUri: adapter.getRedirectUri(origin) });
    }

    return NextResponse.redirect(authUrl);
  } catch (err) {
    return handleRouteError(err);
  }
}
