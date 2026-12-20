import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getAppOrigin, getDb, isDemoMode } from '@/server/db';
import { encryptSecret, randomId } from '@/server/crypto';
import { recordAuditLog } from '@/server/auth';
import { getProviderReadiness } from '@/server/providers/registry';
import { authenticateBlueskyCredentials } from '@/server/providers/social-adapters';
import { PROVIDER_IDS } from '@/shared/contracts';
import { fail, handleRouteError, ok, requireAuth } from '@/server/http';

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
]);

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
      readiness: getProviderReadiness(getAppOrigin()),
      demoMode: isDemoMode(),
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
    const body = ConnectChannelSchema.parse(await req.json());

    if (body.kind === 'bluesky') {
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

    // Sandbox connection for instant local evaluation/testing
    if (!isDemoMode() && process.env.ALLOW_SANDBOX_CHANNELS !== 'true') {
      return fail('Sandbox connections are disabled in production mode. Use live OAuth.', 403);
    }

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
