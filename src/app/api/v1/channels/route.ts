import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getAppOrigin, getDb, isDemoMode } from '@/server/db';
import { encryptSecret, randomId } from '@/server/crypto';
import { assertLivePlatforms, sandboxAllowed } from '@/server/access';
import { recordAuditLog } from '@/server/auth';
import { getProviderReadiness } from '@/server/providers/registry';
import { authenticateBlueskyCredentials } from '@/server/providers/social-adapters';
import { PROVIDER_IDS } from '@/shared/contracts';
import { fail, handleRouteError, ok, readJson, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

const ConnectChannelSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('sandbox'),
    provider: z.enum(PROVIDER_IDS),
    username: z.string().min(2).max(60),
    displayName: z.string().min(2).max(80).optional(),
  }),
  z.object({
    kind: z.literal('bluesky'),
    handle: z.string().min(3).max(120),
    appPassword: z.string().min(4).max(120),
    serviceUrl: z.string().url().optional(),
  }),
  z.object({
    kind: z.literal('direct-token'),
    provider: z.enum(PROVIDER_IDS),
    externalAccountId: z.string().min(1).max(120),
    username: z.string().min(1).max(80),
    displayName: z.string().min(1).max(120),
    profileUrl: z.string().url().optional().nullable(),
    avatarUrl: z.string().url().optional().nullable(),
    accessToken: z.string().min(1),
    refreshToken: z.string().optional().nullable(),
    expiresInSeconds: z.number().int().positive().optional().nullable(),
    scopes: z.array(z.string()).default([]),
    status: z.enum(['CONNECTED', 'REFRESH_REQUIRED']).default('CONNECTED'),
    connectionMode: z.enum(['live', 'sandbox']).default('live'),
    lastError: z.string().max(400).optional().nullable(),
  }),
]);

const SANDBOX_REFUSED = 'Sandbox connections are disabled in production mode. Use live OAuth.';

export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();

    const rows = await db.query(
      `SELECT id, workspace_id, provider, external_account_id, username, display_name,
              avatar_url, profile_url, connection_mode, status, token_expires_at,
              scopes, posting_slots, default_signature_id, metadata, last_synced_at, last_error, created_at
       FROM social_channels
       WHERE workspace_id = $1
       ORDER BY created_at ASC`,
      [guard.ctx.workspace.id]
    );

    return ok({
      channels: rows.rows,
      readiness: getProviderReadiness(getAppOrigin(), guard.ctx.user.isOperator),
      demoMode: isDemoMode(),
      practiceChannels: sandboxAllowed(),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const body = ConnectChannelSchema.parse(await readJson(req));

    if (body.kind === 'bluesky') {
      assertLivePlatforms();
      const account = await authenticateBlueskyCredentials({
        handle: body.handle,
        appPassword: body.appPassword,
        serviceUrl: body.serviceUrl,
      });
      const id = randomId('ch');
      await db.query(
        `INSERT INTO social_channels (
           id, workspace_id, provider, external_account_id, username, display_name,
           profile_url, connection_mode, status, access_token_enc, scopes, metadata, last_synced_at
         ) VALUES ($1, $2, 'bluesky', $3, $4, $5, $6, 'live', 'CONNECTED', $7, $8::jsonb, $9::jsonb, NOW())
         ON CONFLICT (workspace_id, provider, external_account_id) DO UPDATE
         SET access_token_enc = EXCLUDED.access_token_enc,
             username = EXCLUDED.username,
             display_name = EXCLUDED.display_name,
             profile_url = EXCLUDED.profile_url,
             metadata = social_channels.metadata || EXCLUDED.metadata,
             connection_mode = 'live',
             status = 'CONNECTED',
             last_error = NULL,
             updated_at = NOW()`,
        [
          id,
          guard.ctx.workspace.id,
          account.externalAccountId,
          account.username,
          account.displayName,
          account.profileUrl ?? null,
          encryptSecret(account.accessToken),
          JSON.stringify(account.scopes),
          JSON.stringify(account.metadata ?? {}),
        ]
      );
      await recordAuditLog(db, {
        workspaceId: guard.ctx.workspace.id,
        actorId: guard.ctx.user.id,
        action: 'channel.connected',
        targetType: 'social_channel',
        targetId: id,
        details: { provider: 'bluesky', username: account.username, mode: 'live' },
      });
      return ok({ id, provider: 'bluesky', username: account.username, mode: 'live' }, 201);
    }

    if (body.kind === 'direct-token') {
      if (guard.ctx.workspace.role !== 'OWNER' && guard.ctx.workspace.role !== 'ADMIN') {
        return fail('Only Owners or Admins can import direct channel tokens.', 403);
      }
      if (body.connectionMode === 'sandbox' && !sandboxAllowed()) return fail(SANDBOX_REFUSED, 403);
      if (body.connectionMode === 'live') assertLivePlatforms();
      const id = randomId('ch');
      const expiresAt = body.expiresInSeconds
        ? new Date(Date.now() + body.expiresInSeconds * 1000).toISOString()
        : null;
      const cleanHandle = body.username.trim().replace(/^@/, '');

      await db.query(
        `INSERT INTO social_channels (
           id, workspace_id, provider, external_account_id, username, display_name,
           avatar_url, profile_url, connection_mode, status,
           access_token_enc, refresh_token_enc, token_expires_at, scopes, last_error, last_synced_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::timestamptz, $14::jsonb, $15, NOW())
         ON CONFLICT (workspace_id, provider, external_account_id) DO UPDATE
         SET username = EXCLUDED.username,
             display_name = EXCLUDED.display_name,
             avatar_url = COALESCE(EXCLUDED.avatar_url, social_channels.avatar_url),
             profile_url = COALESCE(EXCLUDED.profile_url, social_channels.profile_url),
             connection_mode = EXCLUDED.connection_mode,
             status = EXCLUDED.status,
             access_token_enc = EXCLUDED.access_token_enc,
             refresh_token_enc = COALESCE(EXCLUDED.refresh_token_enc, social_channels.refresh_token_enc),
             token_expires_at = EXCLUDED.token_expires_at,
             scopes = EXCLUDED.scopes,
             last_error = EXCLUDED.last_error,
             last_synced_at = NOW(),
             updated_at = NOW()`,
        [
          id,
          guard.ctx.workspace.id,
          body.provider,
          body.externalAccountId.trim(),
          cleanHandle,
          body.displayName.trim(),
          body.avatarUrl ?? null,
          body.profileUrl ?? null,
          body.connectionMode,
          body.status,
          encryptSecret(body.accessToken),
          body.refreshToken ? encryptSecret(body.refreshToken) : null,
          expiresAt,
          JSON.stringify(body.scopes),
          body.lastError ?? null,
        ]
      );

      await recordAuditLog(db, {
        workspaceId: guard.ctx.workspace.id,
        actorId: guard.ctx.user.id,
        action: 'channel.connected',
        targetType: 'social_channel',
        targetId: body.externalAccountId,
        details: { provider: body.provider, username: cleanHandle, mode: body.connectionMode },
      });

      return ok({ id, provider: body.provider, username: cleanHandle, status: body.status }, 201);
    }

    // Sandbox connection for instant local evaluation/testing
    if (!sandboxAllowed()) return fail(SANDBOX_REFUSED, 403);

    const cleanHandle = body.username.trim().replace(/^@/, '').toLowerCase();
    const id = randomId('ch');
    const extId = `sbx_${body.provider}_${cleanHandle}`;
    const displayName = body.displayName?.trim() || `@${cleanHandle}`;
    const expiry = new Date(Date.now() + 60 * 86_400_000).toISOString();

    await db.query(
      `INSERT INTO social_channels (
         id, workspace_id, provider, external_account_id, username, display_name,
         connection_mode, status, access_token_enc, refresh_token_enc, token_expires_at,
         scopes, metadata, last_synced_at
       ) VALUES ($1, $2, $3, $4, $5, $6, 'sandbox', 'CONNECTED', $7, $8, $9::timestamptz, $10::jsonb, $11::jsonb, NOW())
       ON CONFLICT (workspace_id, provider, external_account_id) DO UPDATE
       SET display_name = EXCLUDED.display_name, status = 'CONNECTED', updated_at = NOW()`,
      [
        id,
        guard.ctx.workspace.id,
        body.provider,
        extId,
        cleanHandle,
        displayName,
        encryptSecret(`sandbox_tok_${id}`),
        encryptSecret(`sandbox_ref_${id}`),
        expiry,
        JSON.stringify(['basic', 'content_publish', 'insights']),
        JSON.stringify({ sandbox: true }),
      ]
    );

    await recordAuditLog(db, {
      workspaceId: guard.ctx.workspace.id,
      actorId: guard.ctx.user.id,
      action: 'channel.connected',
      targetType: 'social_channel',
      targetId: id,
      details: { provider: body.provider, username: cleanHandle, mode: 'sandbox' },
    });

    return ok({ id, provider: body.provider, username: cleanHandle, mode: 'sandbox' }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
