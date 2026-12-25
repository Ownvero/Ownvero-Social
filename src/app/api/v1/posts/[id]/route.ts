import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/server/db';
import { randomId } from '@/server/crypto';
import { hasMinRole, recordAuditLog } from '@/server/auth';
import { savePost } from '@/server/save-post';
import { publishPostNow } from '@/server/scheduler';
import { fail, handleRouteError, ok, readJson, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

const PatchPostSchema = z.object({
  action: z
    .enum(['reschedule', 'approve', 'request_changes', 'publish_now', 'duplicate', 'update_content'])
    .optional(),
  scheduledAt: z.string().datetime().optional(),
  comment: z.string().max(500).optional(),
  title: z.string().max(200).optional(),
  globalContent: z.string().max(10000).optional(),
});

/** Replaces everything in a post that has not gone out yet. Takes the same body as creating one. */
export async function PUT(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return savePost(req, (await context.params).id);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const { id } = await context.params;
    const body = PatchPostSchema.parse(await readJson(req));
    const db = await getDb();

    const postRes = await db.query<{
      id: string;
      status: string;
      scheduled_at: string | null;
      title: string;
      global_content: string;
    }>('SELECT id, status, scheduled_at, title, global_content FROM posts WHERE id = $1 AND workspace_id = $2', [
      id,
      guard.ctx.workspace.id,
    ]);
    const post = postRes.rows[0];
    if (!post) return fail('Post not found.', 404);

    // When approval is on, these would put an unapproved post live, going around the review.
    const goesLive =
      body.action === 'publish_now' ||
      (body.action === 'reschedule' && !['IN_REVIEW', 'APPROVED', 'QUEUED'].includes(post.status));
    if (goesLive && guard.ctx.workspace.requireApproval && !hasMinRole(guard.ctx.workspace.role, 'ADMIN')) {
      return fail('This team reviews posts before they go out. Open the post and choose Send for Review.', 403);
    }

    if (body.action === 'reschedule' && body.scheduledAt) {
      await db.transaction(async (tx) => {
        await tx.query(
          `UPDATE posts
           SET scheduled_at = $1::timestamptz,
               status = CASE WHEN status IN ('DRAFT', 'FAILED', 'PARTIAL') THEN 'QUEUED' ELSE status END,
               updated_at = NOW()
           WHERE id = $2`,
          [body.scheduledAt, id]
        );
        await tx.query(
          `UPDATE post_variants
           SET scheduled_at = $1::timestamptz,
               next_attempt_at = $1::timestamptz,
               status = CASE WHEN status IN ('DRAFT', 'FAILED') THEN 'QUEUED' ELSE status END,
               -- A new time is a fresh start; without this a post that used up its retries fails at once.
               attempt_count = 0,
               last_error = NULL,
               updated_at = NOW()
           WHERE post_id = $2 AND status NOT IN ('PUBLISHED', 'PUBLISHING')`,
          [body.scheduledAt, id]
        );
      });
      return ok({ id, scheduledAt: body.scheduledAt });
    }

    if (body.action === 'approve') {
      if (!hasMinRole(guard.ctx.workspace.role, 'ADMIN')) {
        return fail('Only Admins or Owners can approve posts.', 403);
      }
      const nextTime = post.scheduled_at ?? new Date(Date.now() + 30 * 60_000).toISOString();
      await db.transaction(async (tx) => {
        await tx.query(
          `UPDATE posts
           SET status = 'QUEUED',
               scheduled_at = COALESCE(scheduled_at, $1::timestamptz),
               approved_by = $2,
               approved_at = NOW(),
               approval_note = $3,
               updated_at = NOW()
           WHERE id = $4`,
          [nextTime, guard.ctx.user.id, body.comment ?? 'Approved', id]
        );
        await tx.query(
          `UPDATE post_variants
           SET status = 'QUEUED',
               scheduled_at = COALESCE(scheduled_at, $1::timestamptz),
               next_attempt_at = COALESCE(scheduled_at, $1::timestamptz),
               updated_at = NOW()
           WHERE post_id = $2 AND status IN ('IN_REVIEW', 'DRAFT')`,
          [nextTime, id]
        );
        await tx.query(
          `INSERT INTO post_approvals (id, post_id, workspace_id, actor_id, decision, comment)
           VALUES ($1, $2, $3, $4, 'APPROVED', $5)`,
          [randomId('apr'), id, guard.ctx.workspace.id, guard.ctx.user.id, body.comment ?? 'Approved']
        );
      });
      await recordAuditLog(db, {
        workspaceId: guard.ctx.workspace.id,
        actorId: guard.ctx.user.id,
        action: 'post.approved',
        targetType: 'post',
        targetId: id,
      });
      return ok({ id, status: 'QUEUED' });
    }

    if (body.action === 'request_changes') {
      await db.transaction(async (tx) => {
        await tx.query(
          `UPDATE posts SET status = 'DRAFT', approval_note = $1, updated_at = NOW() WHERE id = $2`,
          [body.comment ?? 'Changes requested', id]
        );
        await tx.query(
          `UPDATE post_variants SET status = 'DRAFT', updated_at = NOW() WHERE post_id = $1 AND status NOT IN ('PUBLISHED', 'PUBLISHING')`,
          [id]
        );
        await tx.query(
          `INSERT INTO post_approvals (id, post_id, workspace_id, actor_id, decision, comment)
           VALUES ($1, $2, $3, $4, 'CHANGES_REQUESTED', $5)`,
          [randomId('apr'), id, guard.ctx.workspace.id, guard.ctx.user.id, body.comment ?? 'Changes requested']
        );
      });
      return ok({ id, status: 'DRAFT' });
    }

    if (body.action === 'publish_now') {
      const nowIso = new Date().toISOString();
      await db.transaction(async (tx) => {
        await tx.query(
          `UPDATE posts SET status = 'QUEUED', scheduled_at = $1::timestamptz, updated_at = NOW() WHERE id = $2`,
          [nowIso, id]
        );
        await tx.query(
          `UPDATE post_variants
           SET status = 'QUEUED', scheduled_at = $1::timestamptz, next_attempt_at = $1::timestamptz,
               attempt_count = 0, last_error = NULL, updated_at = NOW()
           WHERE post_id = $2 AND status NOT IN ('PUBLISHED', 'PUBLISHING')`,
          [nowIso, id]
        );
      });
      return ok({ id, publish: await publishPostNow(db, id) });
    }

    await db.query(
      `UPDATE posts
       SET title = COALESCE($1, title),
           global_content = COALESCE($2, global_content),
           updated_at = NOW()
       WHERE id = $3`,
      [body.title ?? null, body.globalContent ?? null, id]
    );
    return ok({ id, updated: true });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const { id } = await context.params;
    const db = await getDb();

    const deleted = await db.query<{ id: string }>(
      'DELETE FROM posts WHERE id = $1 AND workspace_id = $2 RETURNING id',
      [id, guard.ctx.workspace.id]
    );
    if (!deleted.rows[0]) return fail('Post not found.', 404);
    return ok({ deleted: true, id });
  } catch (err) {
    return handleRouteError(err);
  }
}
