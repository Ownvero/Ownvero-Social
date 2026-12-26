import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { recordAuditLog } from '@/server/auth';
import { PostingSlotSchema } from '@/shared/contracts';
import { fail, handleRouteError, ok, readJson, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

const UpdateChannelSchema = z.object({
  displayName: z.string().min(1).max(80).optional(),
  postingSlots: z.array(PostingSlotSchema).max(50).optional(),
  defaultSignatureId: z.string().nullable().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const { id } = await context.params;
    const body = UpdateChannelSchema.parse(await readJson(req));
    const db = await getDb();

    const existing = await db.query<{ id: string }>(
      'SELECT id FROM social_channels WHERE id = $1 AND workspace_id = $2',
      [id, guard.ctx.workspace.id]
    );
    if (!existing.rows[0]) return fail('Channel not found.', 404);

    await db.query(
      `UPDATE social_channels
       SET display_name = COALESCE($1, display_name),
           posting_slots = COALESCE($2::jsonb, posting_slots),
           default_signature_id = CASE WHEN $3::boolean THEN $4 ELSE default_signature_id END,
           updated_at = NOW()
       WHERE id = $5 AND workspace_id = $6`,
      [
        body.displayName ?? null,
        body.postingSlots ? JSON.stringify(body.postingSlots) : null,
        body.defaultSignatureId !== undefined,
        body.defaultSignatureId ?? null,
        id,
        guard.ctx.workspace.id,
      ]
    );

    return ok({ updated: true, id });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const guard = await requireAuth(req, 'ADMIN');
    if ('response' in guard) return guard.response;
    const { id } = await context.params;
    const db = await getDb();

    const deleted = await db.query<{ id: string; provider: string; username: string }>(
      'DELETE FROM social_channels WHERE id = $1 AND workspace_id = $2 RETURNING id, provider, username',
      [id, guard.ctx.workspace.id]
    );
    if (!deleted.rows[0]) return fail('Channel not found.', 404);

    await recordAuditLog(db, {
      workspaceId: guard.ctx.workspace.id,
      actorId: guard.ctx.user.id,
      action: 'channel.disconnected',
      targetType: 'social_channel',
      targetId: id,
      details: { provider: deleted.rows[0].provider, username: deleted.rows[0].username },
    });

    return ok({ deleted: true, id });
  } catch (err) {
    return handleRouteError(err);
  }
}
