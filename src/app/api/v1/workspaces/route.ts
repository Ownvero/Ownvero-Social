import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { SESSION_COOKIE_NAME } from '@/server/auth';
import { hashToken, randomId } from '@/server/crypto';
import { maxOwnedWorkspaces, signupMode } from '@/server/access';
import { fail, handleRouteError, ok, readJson, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

const CreateWorkspaceSchema = z.object({
  name: z.string().min(2).max(80),
  timezone: z.string().min(2).max(60).default('UTC'),
  requireApproval: z.boolean().default(false),
});

const PatchWorkspaceSchema = z.object({
  switchToWorkspaceId: z.string().optional(),
  name: z.string().min(2).max(80).optional(),
  timezone: z.string().min(2).max(60).optional(),
  requireApproval: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req);
    if ('response' in guard) return guard.response;
    return ok({
      active: guard.ctx.workspace,
      workspaces: guard.ctx.workspaces,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req);
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const body = CreateWorkspaceSchema.parse(await readJson(req));
    if (guard.ctx.authMethod === 'api_key') return fail('Sign in to create a workspace.', 403);
    if (signupMode() === 'invite' && !guard.ctx.user.isOperator) {
      return fail('Only the person who runs this server can create workspaces here.', 403);
    }

    const id = randomId('ws');
    const slugBase = body.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
    const slug = `${slugBase || 'workspace'}-${crypto.randomBytes(3).toString('hex')}`;

    // Storage is limited per workspace, so an unlimited number of them would be unlimited storage.
    const allowed = await db.transaction(async (tx) => {
      await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [guard.ctx.user.id]);
      const owned = await tx.query<{ n: string }>(
        `SELECT COUNT(*)::text AS n FROM workspace_members WHERE user_id = $1 AND role = 'OWNER'`,
        [guard.ctx.user.id]
      );
      if (Number(owned.rows[0]!.n) >= maxOwnedWorkspaces()) return false;
      await tx.query(
        `INSERT INTO workspaces (id, name, slug, timezone, require_approval)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, body.name.trim(), slug, body.timezone, body.requireApproval]
      );
      await tx.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'OWNER')`,
        [id, guard.ctx.user.id]
      );
      return true;
    });
    if (!allowed) return fail(`You can own up to ${maxOwnedWorkspaces()} workspaces.`, 409);

    const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      await db.query('UPDATE sessions SET active_workspace_id = $1 WHERE token_hash = $2', [
        id,
        hashToken(token),
      ]);
    }

    return ok({ id, name: body.name.trim(), slug, timezone: body.timezone }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const guard = await requireAuth(req);
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const body = PatchWorkspaceSchema.parse(await readJson(req));

    if (body.switchToWorkspaceId) {
      const target = guard.ctx.workspaces.find((w) => w.id === body.switchToWorkspaceId);
      if (!target) return fail('Workspace not found or not accessible.', 404);
      const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
      if (token) {
        await db.query('UPDATE sessions SET active_workspace_id = $1 WHERE token_hash = $2', [
          target.id,
          hashToken(token),
        ]);
      }
      return ok({ active: target });
    }

    if (guard.ctx.workspace.role !== 'OWNER' && guard.ctx.workspace.role !== 'ADMIN') {
      return fail('Only workspace Owners or Admins can update workspace settings.', 403);
    }

    await db.query(
      `UPDATE workspaces
       SET name = COALESCE($1, name),
           timezone = COALESCE($2, timezone),
           require_approval = COALESCE($3, require_approval),
           updated_at = NOW()
       WHERE id = $4`,
      [body.name?.trim() ?? null, body.timezone ?? null, body.requireApproval ?? null, guard.ctx.workspace.id]
    );

    return ok({ updated: true });
  } catch (err) {
    return handleRouteError(err);
  }
}
