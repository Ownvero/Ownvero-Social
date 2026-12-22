import { decryptSecret, encryptSecret } from './crypto';
import type { DbClient } from './db';
import { getProviderAdapter } from './providers/registry';
import type { ProviderId } from '@/shared/contracts';

export interface ChannelCredentials {
  id: string;
  provider: ProviderId;
  access_token_enc: string;
  refresh_token_enc: string | null;
  token_expires_at: string | null;
}

async function refreshChannelToken(db: DbClient, ch: ChannelCredentials): Promise<string> {
  const current = decryptSecret(ch.access_token_enc);
  const adapter = getProviderAdapter(ch.provider);
  if (!adapter.refreshToken || !ch.refresh_token_enc) return current;
  const refreshed = await adapter.refreshToken(decryptSecret(ch.refresh_token_enc), current);
  await db.query(
    `UPDATE social_channels
     SET access_token_enc = $1,
         refresh_token_enc = COALESCE($2, refresh_token_enc),
         token_expires_at = COALESCE($3::timestamptz, token_expires_at),
         updated_at = NOW()
     WHERE id = $4`,
    [
      encryptSecret(refreshed.accessToken),
      refreshed.refreshToken ? encryptSecret(refreshed.refreshToken) : null,
      refreshed.expiresInSeconds ? new Date(Date.now() + refreshed.expiresInSeconds * 1000).toISOString() : null,
      ch.id,
    ]
  );
  return refreshed.accessToken;
}

/** The channel's access token, renewed first when it is about to expire. */
export async function getAccessToken(db: DbClient, ch: ChannelCredentials): Promise<string> {
  const expiring = ch.token_expires_at && new Date(ch.token_expires_at).getTime() < Date.now() + 10 * 60_000;
  return expiring ? refreshChannelToken(db, ch) : decryptSecret(ch.access_token_enc);
}

const CHECK_EVERY_MS = 60 * 60_000;
let nextCheck = 0;

/**
 * These logins last 60 days and can only be renewed while they still work. Renewing at publishing
 * time alone would lose any channel that happens not to post in its last minutes.
 */
export async function renewExpiringLogins(db: DbClient, now = Date.now()): Promise<number> {
  if (now < nextCheck) return 0;
  nextCheck = now + CHECK_EVERY_MS;
  const due = await db.query<ChannelCredentials>(
    `SELECT id, provider, access_token_enc, refresh_token_enc, token_expires_at
     FROM social_channels
     WHERE connection_mode = 'live' AND status = 'CONNECTED' AND refresh_token_enc IS NOT NULL
       AND provider IN ('instagram-standalone', 'threads')
       AND token_expires_at > $1::timestamptz AND token_expires_at < $2::timestamptz
     LIMIT 25`,
    [new Date(now).toISOString(), new Date(now + 14 * 86_400_000).toISOString()]
  );
  let renewed = 0;
  for (const ch of due.rows) {
    try {
      await refreshChannelToken(db, ch);
      renewed++;
    } catch (err) {
      console.error(`[logins] could not renew ${ch.provider}:`, err instanceof Error ? err.message : err);
    }
  }
  return renewed;
}
