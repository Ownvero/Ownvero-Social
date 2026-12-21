import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { handleRouteError, ok, requireAuth } from '@/server/http';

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

    const seriesRes = await db.query<{
      metric_date: string;
      impressions: string;
      reach: string;
      engagements: string;
      likes: string;
      comments: string;
      shares: string;
      clicks: string;
      followers: string;
    }>(
      `SELECT metric_date::text AS metric_date,
              SUM(impressions)::text AS impressions,
              SUM(reach)::text AS reach,
              SUM(engagements)::text AS engagements,
              SUM(likes)::text AS likes,
              SUM(comments)::text AS comments,
              SUM(shares)::text AS shares,
              SUM(clicks)::text AS clicks,
              SUM(followers)::text AS followers
       FROM channel_analytics_daily
       WHERE workspace_id = $1
         AND metric_date >= $2::date
         AND ($3::text IS NULL OR channel_id = $3)
       GROUP BY metric_date
       ORDER BY metric_date ASC`,
      [guard.ctx.workspace.id, cutoff, channelId]
    );

    const byChannelRes = await db.query<{
      channel_id: string;
      provider: string;
      username: string;
      display_name: string;
      followers: string;
      impressions: string;
      reach: string;
      engagements: string;
      clicks: string;
    }>(
      `SELECT c.id AS channel_id, c.provider, c.username, c.display_name,
              MAX(a.followers)::text AS followers,
              SUM(a.impressions)::text AS impressions,
              SUM(a.reach)::text AS reach,
              SUM(a.engagements)::text AS engagements,
              SUM(a.clicks)::text AS clicks
       FROM social_channels c
       LEFT JOIN channel_analytics_daily a
         ON a.channel_id = c.id AND a.metric_date >= $2::date
       WHERE c.workspace_id = $1
       GROUP BY c.id, c.provider, c.username, c.display_name
       ORDER BY COALESCE(SUM(a.impressions), 0) DESC`,
      [guard.ctx.workspace.id, cutoff]
    );

    const series = seriesRes.rows.map((r) => ({
      date: r.metric_date.slice(0, 10),
      impressions: Number(r.impressions),
      reach: Number(r.reach),
      engagements: Number(r.engagements),
      likes: Number(r.likes),
      comments: Number(r.comments),
      shares: Number(r.shares),
      clicks: Number(r.clicks),
      followers: Number(r.followers),
    }));

    const totals = series.reduce(
      (acc, cur) => ({
        impressions: acc.impressions + cur.impressions,
        reach: acc.reach + cur.reach,
        engagements: acc.engagements + cur.engagements,
        clicks: acc.clicks + cur.clicks,
      }),
      { impressions: 0, reach: 0, engagements: 0, clicks: 0 }
    );
    const latestFollowers = series.length ? series[series.length - 1]!.followers : 0;
    const firstFollowers = series.length ? series[0]!.followers : 0;
    const followerDelta = latestFollowers - firstFollowers;
    const engagementRate =
      totals.impressions > 0 && totals.engagements <= totals.impressions
        ? Number(((totals.engagements / totals.impressions) * 100).toFixed(2))
        : null;

    return ok({
      days,
      summary: {
        ...totals,
        followers: latestFollowers,
        followerDelta,
        engagementRate,
      },
      series,
      channels: byChannelRes.rows.map((c) => ({
        channelId: c.channel_id,
        provider: c.provider,
        username: c.username,
        displayName: c.display_name,
        followers: Number(c.followers || 0),
        impressions: Number(c.impressions || 0),
        reach: Number(c.reach || 0),
        engagements: Number(c.engagements || 0),
        clicks: Number(c.clicks || 0),
      })),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
