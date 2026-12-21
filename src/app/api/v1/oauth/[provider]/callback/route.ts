import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { encryptSecret, randomId } from '@/server/crypto';
import { recordAuditLog } from '@/server/auth';
import { getProviderAdapter } from '@/server/providers/registry';
import { resolveRequestOrigin } from '@/server/http';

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

  if (error) {
    const dest = new URL('/channels', origin);
    dest.searchParams.set('oauthError', errorDesc || error);
    return NextResponse.redirect(dest);
  }

  if (!code || !state) {
    const dest = new URL('/channels', origin);
    dest.searchParams.set('oauthError', 'Missing authorization code or state.');
    return NextResponse.redirect(dest);
  }

  try {
    const db = await getDb();
    const stRes = await db.query<{
      state: string;
      workspace_id: string;
      user_id: string;
      provider: string;
      code_verifier: string;
      redirect_after: string;
      expires_at: string;
      consumed_at: string | null;
    }>('SELECT * FROM oauth_states WHERE state = $1', [state]);

    const row = stRes.rows[0];
    if (
      !row ||
      row.provider !== provider ||
      row.consumed_at !== null ||
      new Date(row.expires_at).getTime() < Date.now()
    ) {
      const dest = new URL('/channels', origin);
      dest.searchParams.set('oauthError', 'OAuth session expired or invalid. Please click Connect again.');
      return NextResponse.redirect(dest);
    }

    await db.query('UPDATE oauth_states SET consumed_at = NOW() WHERE state = $1', [state]);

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
    const dest = new URL('/channels', origin);
    dest.searchParams.set('oauthError', err instanceof Error ? err.message.slice(0, 220) : 'OAuth failed');
    return NextResponse.redirect(dest);
  }
}
