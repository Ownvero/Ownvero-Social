import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { randomId } from '@/server/crypto';
import { fail, handleRouteError, ok, readJson, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

const CreatePlugSchema = z.object({
  name: z.string().min(2).max(100),
  channelId: z.string().nullable().optional(),
  // Like and comment triggers were offered once but nothing ever checked them, so they are refused.
  triggerType: z.literal('AFTER_PUBLISH').default('AFTER_PUBLISH'),
  delayMinutes: z.number().int().min(0).max(1440).default(2),
  content: z.string().min(2).max(2000),
});

const PatchPlugSchema = z.object({
  id: z.string().min(1),
  enabled: z.boolean().optional(),
  content: z.string().min(2).max(2000).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const res = await db.query(
      `SELECT p.*, c.provider AS channel_provider, c.display_name AS channel_name
       FROM auto_plugs p
       LEFT JOIN social_channels c ON c.id = p.channel_id
       WHERE p.workspace_id = $1
       ORDER BY p.created_at DESC`,
      [guard.ctx.workspace.id]
    );
    return ok({ plugs: res.rows });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const body = CreatePlugSchema.parse(await readJson(req));
    const id = randomId('plg');
    await db.query(
      `INSERT INTO auto_plugs (
         id, workspace_id, channel_id, name, trigger_type, trigger_threshold, delay_minutes, content
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        guard.ctx.workspace.id,
        body.channelId ?? null,
        body.name.trim(),
        body.triggerType,
        0,
        body.delayMinutes,
        body.content.trim(),
      ]
    );
    return ok({ id }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const body = PatchPlugSchema.parse(await readJson(req));
    const updated = await db.query(
      `UPDATE auto_plugs
       SET enabled = COALESCE($1, enabled),
           content = COALESCE($2, content),
           updated_at = NOW()
       WHERE id = $3 AND workspace_id = $4
       RETURNING id`,
      [body.enabled ?? null, body.content ?? null, body.id, guard.ctx.workspace.id]
    );
    if (!updated.rows[0]) return fail('Auto-plug not found.', 404);
    return ok({ updated: true, id: body.id });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const id = req.nextUrl.searchParams.get('id');
    if (!id) return fail('Query parameter "id" is required.', 400);
    const db = await getDb();
    await db.query('DELETE FROM auto_plugs WHERE id = $1 AND workspace_id = $2', [
      id,
      guard.ctx.workspace.id,
    ]);
    return ok({ deleted: true, id });
  } catch (err) {
    return handleRouteError(err);
  }
}
