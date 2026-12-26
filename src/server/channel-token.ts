import { assertLivePlatforms, livePlatformsAllowed } from './access';
import { decryptSecret, encryptSecret } from './crypto';
import type { DbClient } from './db';
import { getProviderAdapter } from './providers/registry';
import { ReconnectRequiredError } from './providers/types';
import { PROVIDER_CATALOG, type ProviderId } from '@/shared/contracts';

export interface ChannelCredentials {
  id: string;
  provider: ProviderId;
  access_token_enc: string;
  refresh_token_enc: string | null;
  token_expires_at: string | null;
}

const reconnectMessage = (provider: ProviderId) =>
  `${PROVIDER_CATALOG[provider].shortName} access has expired or was revoked. Reconnect it on the Channels page, then publish again.`;

/** Shown on the Channels page and in the sidebar until the channel is connected again. */
export async function markReconnectRequired(db: DbClient, channel: { id: string; provider: ProviderId }): Promise<string> {
  const message = reconnectMessage(channel.provider);
  await db.query(
    `UPDATE social_channels SET status = 'REFRESH_REQUIRED', last_error = $1, updated_at = NOW() WHERE id = $2`,
    [message, channel.id]
  );
  return message;
}

/**
 * Renews a login. X and TikTok replace the refresh token every time and refuse the old one, so two
 * renewals at once (publishing and Analytics, say) would lock the account out. The row lock makes the
 * second wait and then use the first one's result.
 */
async function refreshChannelToken(db: DbClient, channelId: string, expiresBefore: number): Promise<string> {
  const outcome = await db.transaction<{ token: string } | { reconnect: ProviderId; reason: string }>(async (tx) => {
    // NO KEY UPDATE, so saving a post that refers to this channel does not have to wait.
    const res = await tx.query<ChannelCredentials>(
      `SELECT id, provider, access_token_enc, refresh_token_enc, token_expires_at
       FROM social_channels WHERE id = $1 FOR NO KEY UPDATE`,
      [channelId]
    );
    const ch = res.rows[0];
    if (!ch) throw new Error('Connected social channel is missing or disconnected.');
    const current = decryptSecret(ch.access_token_enc);
    const adapter = getProviderAdapter(ch.provider);
    if (!adapter.refreshToken || !ch.refresh_token_enc || !expiresSoon(ch, expiresBefore)) return { token: current };

    let refreshed;
    try {
      refreshed = await adapter.refreshToken(decryptSecret(ch.refresh_token_enc), current);
    } catch (err) {
      if (err instanceof ReconnectRequiredError) return { reconnect: ch.provider, reason: err.message };
      throw err;
    }
    await tx.query(
      `UPDATE social_channels
       SET access_token_enc = $1,
           refresh_token_enc = COALESCE($2, refresh_token_enc),
           token_expires_at = COALESCE($3::timestamptz, token_expires_at),
           status = 'CONNECTED',
           last_error = NULL,
           updated_at = NOW()
       WHERE id = $4`,
      [
        encryptSecret(refreshed.accessToken),
        refreshed.refreshToken ? encryptSecret(refreshed.refreshToken) : null,
        refreshed.expiresInSeconds ? new Date(Date.now() + refreshed.expiresInSeconds * 1000).toISOString() : null,
        ch.id,
      ]
    );
    return { token: refreshed.accessToken };
  });
  if ('token' in outcome) return outcome.token;
  console.error(`[logins] ${outcome.reconnect} must be reconnected:`, outcome.reason.slice(0, 300));
  throw new ReconnectRequiredError(await markReconnectRequired(db, { id: channelId, provider: outcome.reconnect }));
}

const expiresSoon = (ch: { token_expires_at: string | null }, before: number) =>
  ch.token_expires_at !== null && new Date(ch.token_expires_at).getTime() < before;

/** The channel's access token, renewed first when it is about to expire. */
export async function getAccessToken(db: DbClient, ch: ChannelCredentials, now = Date.now()): Promise<string> {
  // Every use of a real login passes here, so this holds even for channels from a copied database.
  assertLivePlatforms();
  const before = now + 15 * 60_000;
  return expiresSoon(ch, before) && ch.refresh_token_enc
    ? refreshChannelToken(db, ch.id, before)
    : decryptSecret(ch.access_token_enc);
}

const CHECK_EVERY_MS = 60 * 60_000;
const RENEW_AHEAD_MS = 14 * 86_400_000;
let nextCheck = 0;

/**
 * These logins last 60 days and can only be renewed while they still work. Renewing at publishing
 * time alone would lose any channel that happens not to post in its last minutes.
 */
export async function renewExpiringLogins(db: DbClient, now = Date.now()): Promise<number> {
  if (now < nextCheck || !livePlatformsAllowed()) return 0;
  nextCheck = now + CHECK_EVERY_MS;
  const due = await db.query<ChannelCredentials>(
    `SELECT id, provider, access_token_enc, refresh_token_enc, token_expires_at
     FROM social_channels
     WHERE connection_mode = 'live' AND status = 'CONNECTED' AND refresh_token_enc IS NOT NULL
       AND provider IN ('instagram-standalone', 'threads')
       AND token_expires_at > $1::timestamptz AND token_expires_at < $2::timestamptz
     LIMIT 25`,
    [new Date(now).toISOString(), new Date(now + RENEW_AHEAD_MS).toISOString()]
  );
  let renewed = 0;
  for (const ch of due.rows) {
    try {
      await refreshChannelToken(db, ch.id, now + RENEW_AHEAD_MS);
      renewed++;
    } catch (err) {
      console.error(`[logins] could not renew ${ch.provider}:`, err instanceof Error ? err.message : err);
    }
  }
  return renewed;
}
