import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { handleRouteError, ok, requireAuth } from '@/server/http';
import type { PostReading } from '@/shared/best-times';

export const dynamic = 'force-dynamic';

/** What the composer needs to suggest times. The browser does the sums, because it knows the time zone. */
export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();
    const [readings, taken] = await Promise.all([
      // Posts from the last two days are left out: they are still collecting views.
      db.query<Record<string, unknown> & { channel_id: string; published_at: string }>(
        `SELECT v.channel_id, v.published_at, m.views, m.likes, m.comments, m.shares
         FROM post_variants v JOIN post_metrics m ON m.variant_id = v.id
         WHERE v.workspace_id = $1 AND v.status = 'PUBLISHED'
           AND v.published_at BETWEEN NOW() - interval '90 days' AND NOW() - interval '2 days'
         ORDER BY v.published_at DESC LIMIT 1000`,
        [guard.ctx.workspace.id]
      ),
      db.query<{ post_id: string; channel_id: string; scheduled_at: string }>(
        `SELECT v.post_id, v.channel_id, p.scheduled_at
         FROM post_variants v JOIN posts p ON p.id = v.post_id
         WHERE v.workspace_id = $1 AND p.status IN ('QUEUED', 'APPROVED', 'IN_REVIEW')
           AND p.scheduled_at BETWEEN NOW() AND NOW() + interval '8 days'`,
        [guard.ctx.workspace.id]
      ),
    ]);
    // Postgres returns BIGINT as text.
    const count = (value: unknown) => (value === null || value === undefined ? null : Number(value));
    return ok({
      readings: readings.rows.map(
        (r): PostReading => ({
          channelId: r.channel_id,
          publishedAt: r.published_at,
          views: count(r.views),
          likes: count(r.likes),
          comments: count(r.comments),
          shares: count(r.shares),
        })
      ),
      taken: taken.rows.map((r) => ({ postId: r.post_id, channelId: r.channel_id, at: r.scheduled_at })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
