import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { handleRouteError, ok, requireAuth } from '@/server/http';

export const dynamic = 'force-dynamic';

/** Published posts of the period with their latest numbers, or nulls when none are available. */
export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const wanted = Number(req.nextUrl.searchParams.get('days') || '30');
    const days = [7, 14, 30, 90].includes(wanted) ? wanted : 30;

    const res = await db.query<Record<string, unknown>>(
      `SELECT v.id, v.provider, v.format, v.items, v.settings, v.external_url, v.published_at,
              p.title, c.username, m.views, m.likes, m.comments, m.shares
       FROM post_variants v
       JOIN posts p ON p.id = v.post_id
       JOIN social_channels c ON c.id = v.channel_id
       LEFT JOIN post_metrics m ON m.variant_id = v.id
       WHERE v.workspace_id = $1 AND v.status = 'PUBLISHED'
         AND v.published_at > NOW() - make_interval(days => $2::int)
         AND ($3::text IS NULL OR v.channel_id = $3)
       ORDER BY v.published_at DESC
       LIMIT 200`,
      [guard.ctx.workspace.id, days, req.nextUrl.searchParams.get('channelId') || null]
    );
    // Postgres returns BIGINT as text.
    const count = (value: unknown) => (value === null || value === undefined ? null : Number(value));
    return ok({
      posts: res.rows.map((r) => ({
        ...r,
        views: count(r.views),
        likes: count(r.likes),
        comments: count(r.comments),
        shares: count(r.shares),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
