import { NextResponse, type NextRequest } from 'next/server';
import { assertLivePlatforms } from '@/server/access';
import { getDb } from '@/server/db';
import { encryptSecret, randomId } from '@/server/crypto';
import { recordAuditLog, resolveAuthFromRequest } from '@/server/auth';
import { getProviderAdapter } from '@/server/providers/registry';
import { resolveRequestOrigin } from '@/server/http';
import { PROVIDER_CATALOG, type ProviderId } from '@/shared/contracts';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const origin = resolveRequestOrigin(req);
  const { provider } = await context.params;
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const error = req.nextUrl.searchParams.get('error');
  const errorDesc = req.nextUrl.searchParams.get('error_description');

  const back = (message: string) => {
    const dest = new URL('/channels', origin);
    dest.searchParams.set('oauthError', message);
    return NextResponse.redirect(dest);
  };
  const name = PROVIDER_CATALOG[provider as ProviderId]?.name ?? provider;

  if (error === 'access_denied' || error === 'user_cancelled_login' || error === 'user_cancelled_authorize') {
    return back(
      `${name} was not connected because access was not given. If you did not press Cancel, this account may not be a tester of the ${name} app yet.`
    );
  }
  if (error) return back(`${name} answered: ${(errorDesc || error).slice(0, 200)}`);
  if (!code || !state) return back('Missing authorization code or state. Please click Connect again.');

  try {
    assertLivePlatforms();
    const db = await getDb();
    const auth = await resolveAuthFromRequest(req, db);
    if (!auth) return back(`Sign in at ${origin} first, then click Connect again.`);

    // Only the person who clicked Connect may finish it, and only once. Otherwise someone could send their own
    // unfinished link to another person and receive access to that person's social account.
    const stRes = await db.query<{
      workspace_id: string;
      user_id: string;
      code_verifier: string;
      redirect_after: string;
    }>(
      `UPDATE oauth_states s SET consumed_at = NOW()
       WHERE state = $1 AND provider = $2 AND user_id = $3 AND consumed_at IS NULL AND expires_at > NOW()
         AND EXISTS (SELECT 1 FROM workspace_members m
                     WHERE m.workspace_id = s.workspace_id AND m.user_id = s.user_id AND m.role <> 'VIEWER')
       RETURNING workspace_id, user_id, code_verifier, redirect_after`,
      [state, provider, auth.user.id]
    );
    const row = stRes.rows[0];
    if (!row) return back('This connection link expired, was already used, or was started by someone else. Please click Connect again.');

    const adapter = getProviderAdapter(provider);
    const account = await adapter.exchangeCode({
      origin,
      code,
      codeVerifier: row.code_verifier,
    });

    const channelId = randomId('ch');
    const expiresAt = account.expiresInSeconds
      ? new Date(Date.now() + account.expiresInSeconds * 1000).toISOString()
      : null;

    await db.query(
      `INSERT INTO social_channels (
         id, workspace_id, provider, external_account_id, username, display_name,
         avatar_url, profile_url, connection_mode, status,
         access_token_enc, refresh_token_enc, token_expires_at, scopes, metadata, last_synced_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'live', 'CONNECTED', $9, $10, $11::timestamptz, $12::jsonb, $13::jsonb, NOW())
       ON CONFLICT (workspace_id, provider, external_account_id) DO UPDATE
       SET username = EXCLUDED.username,
           display_name = EXCLUDED.display_name,
           avatar_url = EXCLUDED.avatar_url,
           profile_url = EXCLUDED.profile_url,
           connection_mode = 'live',
           status = 'CONNECTED',
           access_token_enc = EXCLUDED.access_token_enc,
           refresh_token_enc = COALESCE(EXCLUDED.refresh_token_enc, social_channels.refresh_token_enc),
           token_expires_at = EXCLUDED.token_expires_at,
           scopes = EXCLUDED.scopes,
           metadata = EXCLUDED.metadata,
           last_error = NULL,
           last_synced_at = NOW(),
           updated_at = NOW()`,
      [
        channelId,
        row.workspace_id,
        provider,
        account.externalAccountId,
        account.username,
        account.displayName,
        account.avatarUrl ?? null,
        account.profileUrl ?? null,
        encryptSecret(account.accessToken),
        account.refreshToken ? encryptSecret(account.refreshToken) : null,
        expiresAt,
        JSON.stringify(account.scopes),
        JSON.stringify(account.metadata ?? {}),
      ]
    );

    await recordAuditLog(db, {
      workspaceId: row.workspace_id,
      actorId: row.user_id,
      action: 'channel.connected',
      targetType: 'social_channel',
      targetId: account.externalAccountId,
      details: { provider, username: account.username, mode: 'live' },
    });

    const dest = new URL(row.redirect_after || '/channels', origin);
    dest.searchParams.set('connected', provider);
    dest.searchParams.set('handle', account.username);
    return NextResponse.redirect(dest);
  } catch (err) {
    console.error(`[oauth] connecting ${provider} failed:`, err);
    return back(`${name} was not connected. ${err instanceof Error ? err.message.slice(0, 200) : 'Please try again.'}`);
  }
}
