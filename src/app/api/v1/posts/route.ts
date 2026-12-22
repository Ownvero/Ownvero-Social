import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { savePost } from '@/server/save-post';
import { handleRouteError, ok, requireAuth } from '@/server/http';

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
  return savePost(req);
}
