import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getAppOrigin, getDb } from '@/server/db';
import { encryptSecret, hashToken, randomId } from '@/server/crypto';
import { recordAuditLog } from '@/server/auth';
import { removeMember } from '@/server/accounts';
import { inviteLink, isEmailEnabled, sendInviteEmail } from '@/server/email';
import { assertPublicUrl } from '@/server/net-guard';
import { takeAttempt, tooManyMessage } from '@/server/rate-limit';
import { getProviderReadiness } from '@/server/providers/registry';
import { fail, handleRouteError, ok, readJson, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

const MAX_WEBHOOKS = 20;

const SettingsActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('tag'), name: z.string().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) }),
  z.object({ kind: z.literal('signature'), name: z.string().min(1).max(60), content: z.string().min(1).max(1000), autoAppend: z.boolean().default(false) }),
  z.object({ kind: z.literal('api_key'), name: z.string().min(2).max(60) }),
  z.object({ kind: z.literal('webhook'), name: z.string().min(2).max(60), url: z.string().url(), events: z.array(z.string()).min(1) }),
  z.object({ kind: z.literal('invite'), email: z.string().email(), role: z.enum(['ADMIN', 'EDITOR', 'VIEWER']) }),
]);

export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const wsId = guard.ctx.workspace.id;

    const [tags, signatures, apiKeys, webhooks, members, invites] = await Promise.all([
      db.query('SELECT id, name, color FROM tags WHERE workspace_id = $1 ORDER BY name ASC', [wsId]),
      db.query('SELECT id, name, content, auto_append FROM signatures WHERE workspace_id = $1 ORDER BY created_at ASC', [wsId]),
      db.query('SELECT id, name, key_prefix, scopes, last_used_at, created_at FROM api_keys WHERE workspace_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC', [wsId]),
      db.query('SELECT id, name, url, events, enabled, last_status, last_triggered_at FROM webhooks WHERE workspace_id = $1 ORDER BY created_at DESC', [wsId]),
      db.query(
        `SELECT u.id, u.email, u.name, m.role, m.created_at
         FROM workspace_members m
         JOIN users u ON u.id = m.user_id
         WHERE m.workspace_id = $1
         ORDER BY m.created_at ASC`,
        [wsId]
      ),
      db.query(
        `SELECT id, email, role, expires_at, created_at
         FROM workspace_invites
         WHERE workspace_id = $1 AND accepted_at IS NULL AND expires_at > NOW()
         ORDER BY created_at DESC`,
        [wsId]
      ),
    ]);

    const origin = getAppOrigin();
    return ok({
      origin,
      workspace: guard.ctx.workspace,
      tags: tags.rows,
      signatures: signatures.rows,
      apiKeys: apiKeys.rows,
      webhooks: webhooks.rows,
      members: members.rows,
      invites: invites.rows,
      providerReadiness: getProviderReadiness(origin, guard.ctx.user.isOperator),
      complianceUrls: {
        privacy: `${origin}/privacy`,
        dataDeletion: `${origin}/data-deletion`,
        terms: `${origin}/terms`,
      },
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
    const body = SettingsActionSchema.parse(await readJson(req));
    const wsId = guard.ctx.workspace.id;

    if (body.kind === 'tag') {
      const id = randomId('tag');
      await db.query('INSERT INTO tags (id, workspace_id, name, color) VALUES ($1, $2, $3, $4)', [
        id,
        wsId,
        body.name.trim(),
        body.color,
      ]);
      return ok({ id }, 201);
    }

    if (body.kind === 'signature') {
      const id = randomId('sig');
      await db.query(
        'INSERT INTO signatures (id, workspace_id, name, content, auto_append) VALUES ($1, $2, $3, $4, $5)',
        [id, wsId, body.name.trim(), body.content.trim(), body.autoAppend]
      );
      return ok({ id }, 201);
    }

    if (body.kind === 'api_key') {
      if (guard.ctx.workspace.role !== 'OWNER' && guard.ctx.workspace.role !== 'ADMIN') {
        return fail('Only Owners or Admins can create API keys.', 403);
      }
      const id = randomId('key');
      const rawKey = `ovp_live_${crypto.randomBytes(24).toString('base64url')}`;
      const prefix = rawKey.slice(0, 16);
      await db.query(
        `INSERT INTO api_keys (id, workspace_id, name, key_prefix, key_hash, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, wsId, body.name.trim(), prefix, hashToken(rawKey), guard.ctx.user.id]
      );
      await recordAuditLog(db, {
        workspaceId: wsId,
        actorId: guard.ctx.user.id,
        action: 'api_key.created',
        targetType: 'api_key',
        targetId: id,
      });
      return ok({ id, key: rawKey, prefix }, 201);
    }

    if (body.kind === 'webhook') {
      if (guard.ctx.workspace.role !== 'OWNER' && guard.ctx.workspace.role !== 'ADMIN') {
        return fail('Only Owners or Admins can manage webhooks.', 403);
      }
      await assertPublicUrl(body.url, { httpsOnly: true });
      const existing = await db.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM webhooks WHERE workspace_id = $1', [wsId]);
      if (Number(existing.rows[0]!.n) >= MAX_WEBHOOKS) return fail(`A team can have up to ${MAX_WEBHOOKS} webhooks.`, 409);
      const id = randomId('wh');
      const signingSecret = `whsec_${crypto.randomBytes(20).toString('hex')}`;
      await db.query(
        `INSERT INTO webhooks (id, workspace_id, name, url, secret_enc, events)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
        [id, wsId, body.name.trim(), body.url, encryptSecret(signingSecret), JSON.stringify(body.events)]
      );
      return ok({ id, signingSecret }, 201);
    }

    // Team invite
    if (guard.ctx.workspace.role !== 'OWNER' && guard.ctx.workspace.role !== 'ADMIN') {
      return fail('Only Owners or Admins can invite teammates.', 403);
    }
    const email = body.email.trim().toLowerCase();
    const member = await db.query(
      'SELECT 1 FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = $1 AND u.email = $2',
      [wsId, email]
    );
    if (member.rows.length) return fail('That person is already in this team.', 409);
    const limit = await takeAttempt(db, 'invitesPerUser', guard.ctx.user.id);
    if (!limit.allowed) return fail(tooManyMessage(limit.retryMinutes), 429);
    // A new invite replaces the old one, so a wrong role or a lost link leaves nothing usable behind.
    await db.query('DELETE FROM workspace_invites WHERE workspace_id = $1 AND email = $2 AND accepted_at IS NULL', [wsId, email]);
    const id = randomId('inv');
    const rawToken = crypto.randomBytes(20).toString('base64url');
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    await db.query(
      `INSERT INTO workspace_invites (id, workspace_id, email, role, token_hash, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
      [id, wsId, email, body.role, hashToken(rawToken), guard.ctx.user.id, expiresAt]
    );
    const emailed =
      isEmailEnabled() && (await sendInviteEmail(email, rawToken, guard.ctx.workspace.name, guard.ctx.user.name));
    return ok({ id, inviteUrl: inviteLink(rawToken), emailed }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'ADMIN');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const kind = req.nextUrl.searchParams.get('kind');
    const id = req.nextUrl.searchParams.get('id');
    if (!kind || !id) return fail('Parameters "kind" and "id" are required.', 400);

    const wsId = guard.ctx.workspace.id;
    if (kind === 'tag') await db.query('DELETE FROM tags WHERE id = $1 AND workspace_id = $2', [id, wsId]);
    else if (kind === 'signature') await db.query('DELETE FROM signatures WHERE id = $1 AND workspace_id = $2', [id, wsId]);
    else if (kind === 'api_key') await db.query('UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND workspace_id = $2', [id, wsId]);
    else if (kind === 'webhook') await db.query('DELETE FROM webhooks WHERE id = $1 AND workspace_id = $2', [id, wsId]);
    else if (kind === 'invite') await db.query('DELETE FROM workspace_invites WHERE id = $1 AND workspace_id = $2', [id, wsId]);
    else if (kind === 'member') {
      if (guard.ctx.authMethod === 'api_key') return fail('Sign in to manage the team.', 403);
      await removeMember(db, { workspaceId: wsId, actorId: guard.ctx.user.id, actorRole: guard.ctx.workspace.role, userId: id });
    } else return fail('Unknown settings resource kind.', 400);

    return ok({ deleted: true, kind, id });
  } catch (err) {
    return handleRouteError(err);
  }
}
