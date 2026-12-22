import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { randomId } from '@/server/crypto';
import { recordAuditLog } from '@/server/auth';
import { computeNextQueueSlot } from '@/server/domain/queue';
import { publishPostNow, type PublishOutcome } from '@/server/scheduler';
import {
  CreatePostSchema,
  PROVIDER_CATALOG,
  validateVariantContent,
  type PostingSlot,
  type ProviderId,
} from '@/shared/contracts';
import { fail, handleRouteError, ok, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();

    const statusFilter = req.nextUrl.searchParams.get('status');
    const channelFilter = req.nextUrl.searchParams.get('channelId');

    const postsRes = await db.query<{
      id: string;
      title: string;
      global_content: string;
      status: string;
      scheduled_at: string | null;
      published_at: string | null;
      repeat_interval: string;
      short_link_enabled: boolean;
      approval_note: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT id, title, global_content, status, scheduled_at, published_at,
              repeat_interval, short_link_enabled, approval_note, created_at, updated_at
       FROM posts
       WHERE workspace_id = $1
         AND ($2::text IS NULL OR status = $2)
       ORDER BY COALESCE(scheduled_at, created_at) ASC`,
      [guard.ctx.workspace.id, statusFilter || null]
    );

    const variantsRes = await db.query<{
      id: string;
      post_id: string;
      channel_id: string;
      provider: string;
      format: string;
      items: unknown;
      settings: unknown;
      first_comment: string | null;
      first_comment_delay_minutes: number;
      status: string;
      scheduled_at: string | null;
      published_at: string | null;
      external_post_id: string | null;
      external_url: string | null;
      last_error: string | null;
      channel_username: string;
      channel_display_name: string;
    }>(
      `SELECT v.id, v.post_id, v.channel_id, v.provider, v.format, v.items, v.settings,
              v.first_comment, v.first_comment_delay_minutes, v.status, v.scheduled_at,
              v.published_at, v.external_post_id, v.external_url, v.last_error,
              c.username AS channel_username, c.display_name AS channel_display_name
       FROM post_variants v
       JOIN social_channels c ON c.id = v.channel_id
       WHERE v.workspace_id = $1
       ORDER BY v.created_at ASC`,
      [guard.ctx.workspace.id]
    );

    const tagsRes = await db.query<{ post_id: string; id: string; name: string; color: string }>(
      `SELECT pt.post_id, t.id, t.name, t.color
       FROM post_tags pt
       JOIN tags t ON t.id = pt.tag_id
       WHERE t.workspace_id = $1`,
      [guard.ctx.workspace.id]
    );

    const variantsByPost = new Map<string, typeof variantsRes.rows>();
    for (const v of variantsRes.rows) {
      const list = variantsByPost.get(v.post_id) ?? [];
      list.push(v);
      variantsByPost.set(v.post_id, list);
    }

    const tagsByPost = new Map<string, Array<{ id: string; name: string; color: string }>>();
    for (const t of tagsRes.rows) {
      const list = tagsByPost.get(t.post_id) ?? [];
      list.push({ id: t.id, name: t.name, color: t.color });
      tagsByPost.set(t.post_id, list);
    }

    let posts = postsRes.rows.map((p) => ({
      ...p,
      variants: variantsByPost.get(p.id) ?? [],
      tags: tagsByPost.get(p.id) ?? [],
    }));

    if (channelFilter) {
      posts = posts.filter((p) => p.variants.some((v) => v.channel_id === channelFilter));
    }

    return ok({ posts });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const input = CreatePostSchema.parse(await req.json());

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

    const mediaIds = [
      ...new Set(input.variants.flatMap((v) => v.items.flatMap((i) => i.mediaIds))),
    ];
    const mediaRes = await db.query<{ id: string; kind: 'image' | 'video'; bytes: number }>(
      'SELECT id, kind, bytes FROM media_assets WHERE workspace_id = $1 AND id = ANY($2::text[])',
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
           AND scheduled_at IS NOT NULL`,
        [guard.ctx.workspace.id, firstChannel.id]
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

    const postId = randomId('pst');
    const title =
      input.title.trim() ||
      input.globalContent.trim().split('\n')[0]?.slice(0, 72) ||
      input.variants[0]?.items[0]?.text.trim().slice(0, 72) ||
      'Untitled Post';

    await db.transaction(async (tx) => {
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
    });

    await recordAuditLog(db, {
      workspaceId: guard.ctx.workspace.id,
      actorId: guard.ctx.user.id,
      action: 'post.created',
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
      201
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
