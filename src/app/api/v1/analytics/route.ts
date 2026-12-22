import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { ANALYTICS_METRICS, summarizeSnapshots } from '@/server/domain/analytics';
import { handleRouteError, ok, requireAuth } from '@/server/http';
import type { ProviderId } from '@/shared/contracts';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'VIEWER');
    if ('response' in guard) return guard.response;
    const db = await getDb();

    const daysParam = Number(req.nextUrl.searchParams.get('days') || '30');
    const days = [7, 14, 30, 90].includes(daysParam) ? daysParam : 30;
    const channelId = req.nextUrl.searchParams.get('channelId') || null;

    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

    const channelRes = await db.query<{
      id: string;
      provider: ProviderId;
      username: string;
      display_name: string;
    }>(
      `SELECT id, provider, username, display_name FROM social_channels
       WHERE workspace_id = $1 AND ($2::text IS NULL OR id = $2)
       ORDER BY created_at ASC`,
      [guard.ctx.workspace.id, channelId]
    );
    const snapshotRes = await db.query<{
      channel_id: string;
      date: string;
      followers: number;
      impressions: number;
      likes: number;
    }>(
      `SELECT channel_id, metric_date::text AS date, followers, impressions, likes
       FROM channel_analytics_daily
       WHERE workspace_id = $1 AND ($2::text IS NULL OR channel_id = $2)`,
      [guard.ctx.workspace.id, channelId]
    );

    // Only count what a platform really reports, so the chart always adds up to the totals above it.
    const metricsOf = new Map(channelRes.rows.map((c) => [c.id, ANALYTICS_METRICS[c.provider]]));
    const growth = summarizeSnapshots(
      snapshotRes.rows.map((r) => ({
        channelId: r.channel_id,
        date: r.date.slice(0, 10),
        followers: Number(r.followers),
        views: metricsOf.get(r.channel_id)?.views ? Number(r.impressions) : 0,
        likes: metricsOf.get(r.channel_id)?.likes ? Number(r.likes) : 0,
      })),
      cutoff
    );
    const channels = channelRes.rows.map((c) => {
      const metrics = ANALYTICS_METRICS[c.provider];
      const g = growth.channels[c.id];
      return {
        channelId: c.id,
        provider: c.provider,
        username: c.username,
        displayName: c.display_name,
        followers: g?.followers ?? null,
        followerDelta: g?.followerDelta ?? 0,
        views: metrics?.views && g ? g.views : null,
        likes: metrics?.likes && g ? g.likes : null,
      };
    });
    const total = (key: 'followers' | 'views' | 'likes') => {
      const known = channels.flatMap((c) => c[key] ?? []);
      return known.length ? known.reduce((a, b) => a + b, 0) : null;
    };

    return ok({
      days,
      lastSyncedOn: snapshotRes.rows.map((r) => r.date.slice(0, 10)).sort().at(-1) ?? null,
      summary: {
        followers: total('followers'),
        followerDelta: channels.reduce((sum, c) => sum + c.followerDelta, 0),
        views: total('views'),
        likes: total('likes'),
      },
      series: growth.series,
      channels,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
