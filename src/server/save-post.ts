import type { NextRequest } from 'next/server';
import { recordAuditLog } from './auth';
import { randomId } from './crypto';
import { getDb } from './db';
import { computeNextQueueSlot } from './domain/queue';
import { fail, handleRouteError, ok, readJson, requireAuth } from './http';
import { publishPostNow, type PublishOutcome } from './scheduler';
import {
  CreatePostSchema,
  PROVIDER_CATALOG,
  validateVariantContent,
  type PostingSlot,
  type ProviderId,
} from '@/shared/contracts';

/**
 * Creates a post, or replaces the contents of an existing one. Both go through the same checks, so
 * editing can never save something that creating would refuse.
 */
export async function savePost(req: NextRequest, existingId?: string) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const input = CreatePostSchema.parse(await readJson(req));

    const channelIds = [...new Set(input.variants.map((v) => v.channelId))];
    const chRes = await db.query<{
      id: string;
      provider: ProviderId;
      posting_slots: PostingSlot[];
    }>(
      `SELECT id, provider, posting_slots
       FROM social_channels
       WHERE workspace_id = $1 AND id = ANY($2::text[])`,
      [guard.ctx.workspace.id, channelIds]
    );
    const channelMap = new Map(chRes.rows.map((c) => [c.id, c]));

    const mediaIds = [...new Set(input.variants.flatMap((v) => v.items.flatMap((i) => i.mediaIds)))];
    const mediaRes = await db.query<{ id: string; kind: 'image' | 'video'; bytes: number; mime_type: string }>(
      'SELECT id, kind, bytes, mime_type FROM media_assets WHERE workspace_id = $1 AND id = ANY($2::text[])',
      [guard.ctx.workspace.id, mediaIds]
    );
    const mediaById = Object.fromEntries(mediaRes.rows.map((m) => [m.id, m]));

    // Validate all selected channels belong to workspace & pass provider content rules
    for (const variant of input.variants) {
      const ch = channelMap.get(variant.channelId);
      if (!ch) return fail(`Channel ${variant.channelId} not found in active workspace.`, 400);
      if (input.mode === 'DRAFT') continue; // Drafts may be unfinished.
      const issues = validateVariantContent(ch.provider, variant.format, variant.items, mediaById);
      const errors = issues.filter((i) => i.severity === 'error');
      if (errors.length > 0) {
        return fail(`${PROVIDER_CATALOG[ch.provider].shortName}: ${errors[0]!.message}`, 400, { issues });
      }
    }

    // Determine effective status & schedule timestamp
    const enforceApproval =
      guard.ctx.workspace.requireApproval &&
      guard.ctx.workspace.role === 'EDITOR' &&
      (input.mode === 'SCHEDULE' || input.mode === 'QUEUE' || input.mode === 'PUBLISH_NOW');

    let status: string;
    let scheduledAt: Date | null = input.scheduledAt ? new Date(input.scheduledAt) : null;

    if (input.mode === 'DRAFT') {
      status = 'DRAFT';
    } else if (input.mode === 'IN_REVIEW' || enforceApproval) {
      status = 'IN_REVIEW';
    } else if (input.mode === 'PUBLISH_NOW') {
      status = 'QUEUED';
      scheduledAt = new Date();
    } else if (input.mode === 'QUEUE') {
      status = 'QUEUED';
      const firstChannel = channelMap.get(input.variants[0]!.channelId)!;
      const existingRes = await db.query<{ scheduled_at: string }>(
        `SELECT scheduled_at FROM post_variants
         WHERE workspace_id = $1 AND channel_id = $2 AND status IN ('QUEUED', 'APPROVED')
           AND scheduled_at IS NOT NULL AND ($3::text IS NULL OR post_id <> $3)`,
        [guard.ctx.workspace.id, firstChannel.id, existingId ?? null]
      );
      scheduledAt = computeNextQueueSlot(
        Array.isArray(firstChannel.posting_slots) ? firstChannel.posting_slots : [],
        existingRes.rows.map((r) => new Date(r.scheduled_at))
      );
    } else {
      status = 'QUEUED';
      if (!scheduledAt) {
        scheduledAt = new Date(Date.now() + 60 * 60_000);
      }
    }

    const postId = existingId ?? randomId('pst');
    const title =
      input.title.trim() ||
      input.globalContent.trim().split('\n')[0]?.slice(0, 72) ||
      input.variants[0]?.items[0]?.text.trim().slice(0, 72) ||
      'Untitled Post';

    const conflict = await db.transaction(async (tx) => {
      if (existingId) {
        const found = await tx.query('SELECT id FROM posts WHERE id = $1 AND workspace_id = $2 FOR UPDATE', [
          existingId,
          guard.ctx.workspace.id,
        ]);
        if (!found.rows[0]) return fail('Post not found.', 404);
        // Locking the rows keeps the worker from starting to publish the version being replaced.
        const deliveries = await tx.query<{ status: string }>(
          'SELECT status FROM post_variants WHERE post_id = $1 FOR UPDATE',
          [existingId]
        );
        if (deliveries.rows.some((v) => v.status === 'PUBLISHED' || v.status === 'PUBLISHING')) {
          return fail(
            'This post has already gone out, or is going out now, so it can no longer be edited.',
            409
          );
        }
        await tx.query('DELETE FROM post_variants WHERE post_id = $1', [existingId]);
        await tx.query('DELETE FROM post_tags WHERE post_id = $1', [existingId]);
        await tx.query(
          `UPDATE posts
           SET title = $2, global_content = $3, status = $4, scheduled_at = $5::timestamptz,
               repeat_interval = $6, repeat_until = CASE WHEN $7 THEN $8::timestamptz ELSE repeat_until END,
               approved_by = NULL, approved_at = NULL, approval_note = NULL, updated_at = NOW()
           WHERE id = $1`,
          [
            existingId,
            title,
            input.globalContent,
            status,
            scheduledAt ? scheduledAt.toISOString() : null,
            input.repeatInterval,
            input.repeatUntil !== undefined,
            input.repeatUntil ?? null,
          ]
        );
      } else
        await tx.query(
          `INSERT INTO posts (
           id, workspace_id, created_by, title, global_content, status,
           scheduled_at, repeat_interval, repeat_until, short_link_enabled
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::timestamptz, $8, $9::timestamptz, $10)`,
          [
            postId,
            guard.ctx.workspace.id,
            guard.ctx.user.id,
            title,
            input.globalContent,
            status,
            scheduledAt ? scheduledAt.toISOString() : null,
            input.repeatInterval,
            input.repeatUntil ?? null,
            input.shortLinkEnabled,
          ]
        );

      for (const tagId of input.tagIds) {
        await tx.query('INSERT INTO post_tags (post_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
          postId,
          tagId,
        ]);
      }

      for (const variant of input.variants) {
        const ch = channelMap.get(variant.channelId)!;
        await tx.query(
          `INSERT INTO post_variants (
             id, post_id, workspace_id, channel_id, provider, format, items,
             settings, first_comment, first_comment_delay_minutes, status, scheduled_at, next_attempt_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11, $12::timestamptz, $12::timestamptz)`,
          [
            randomId('var'),
            postId,
            guard.ctx.workspace.id,
            ch.id,
            ch.provider,
            variant.format,
            JSON.stringify(variant.items),
            JSON.stringify(variant.settings ?? {}),
            variant.firstComment ?? null,
            variant.firstCommentDelayMinutes ?? 0,
            status,
            scheduledAt ? scheduledAt.toISOString() : null,
          ]
        );
      }

      if (status === 'IN_REVIEW') {
        await tx.query(
          `INSERT INTO post_approvals (id, post_id, workspace_id, actor_id, decision, comment)
           VALUES ($1, $2, $3, $4, 'SUBMITTED', 'Submitted for workspace approval')`,
          [randomId('apr'), postId, guard.ctx.workspace.id, guard.ctx.user.id]
        );
      }
      return null;
    });
    if (conflict) return conflict;

    await recordAuditLog(db, {
      workspaceId: guard.ctx.workspace.id,
      actorId: guard.ctx.user.id,
      action: existingId ? 'post.edited' : 'post.created',
      targetType: 'post',
      targetId: postId,
      details: { status, variantCount: input.variants.length, mode: input.mode },
    });

    // If user chose Publish Now and approval is not blocking, execute immediately!
    let publish: PublishOutcome | undefined;
    if (input.mode === 'PUBLISH_NOW' && status === 'QUEUED') {
      publish = await publishPostNow(db, postId);
    }

    return ok(
      {
        id: postId,
        status: publish?.state === 'published' ? 'PUBLISHED' : status,
        scheduledAt: scheduledAt?.toISOString() ?? null,
        publish,
      },
      existingId ? 200 : 201
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
