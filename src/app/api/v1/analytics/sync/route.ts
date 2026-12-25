import type { NextRequest } from 'next/server';
import { getDb } from '@/server/db';
import { getAccessToken } from '@/server/channel-token';
import { syncPostStats } from '@/server/post-stats';
import { FACEBOOK_GRAPH, INSTAGRAM_GRAPH } from '@/server/providers/types';
import { handleRouteError, ok, requireAuth } from '@/server/http';
import { ANALYTICS_METRICS } from '@/server/domain/analytics';
import type { ProviderId } from '@/shared/contracts';

export const dynamic = 'force-dynamic';

/**
 * Reads the numbers for recent posts on every live channel, and account totals where the platform has
 * them (TikTok, YouTube, Instagram), which are stored as today's reading in `channel_analytics_daily`.
 */
export async function POST(req: NextRequest) {
  try {
    const guard = await requireAuth(req, 'EDITOR');
    if ('response' in guard) return guard.response;
    const db = await getDb();

    const chRes = await db.query<{
      id: string;
      provider: ProviderId;
      external_account_id: string;
      connection_mode: 'live' | 'sandbox';
      access_token_enc: string;
      refresh_token_enc: string | null;
      token_expires_at: string | null;
    }>(
      `SELECT id, provider, external_account_id, connection_mode,
              access_token_enc, refresh_token_enc, token_expires_at
       FROM social_channels
       WHERE workspace_id = $1 AND status = 'CONNECTED' AND connection_mode = 'live'`,
      [guard.ctx.workspace.id]
    );

    const today = new Date().toISOString().slice(0, 10);
    const synced: Array<{
      channelId: string;
      provider: string;
      followers: number;
      impressions: number;
      engagements: number;
      error?: string;
    }> = [];

    const report = (ch: { id: string; provider: ProviderId }, error: string) =>
      synced.push({ channelId: ch.id, provider: ch.provider, followers: 0, impressions: 0, engagements: 0, error });

    for (const ch of chRes.rows) {
      let accessToken: string;
      try {
        accessToken = await getAccessToken(db, ch);
      } catch {
        report(ch, 'its login could not be renewed. Reconnect it on the Channels page');
        continue;
      }
      try {
        await syncPostStats(db, { id: ch.id, provider: ch.provider, workspaceId: guard.ctx.workspace.id, accessToken });
      } catch (err) {
        console.error(`[analytics] ${ch.provider} post stats failed:`, err instanceof Error ? err.message : err);
        report(ch, 'the numbers for its posts could not be read. If this keeps happening, reconnect it on the Channels page');
      }
      if (!ANALYTICS_METRICS[ch.provider]) continue;
      try {
        let followers = 0;
        let impressions = 0;
        let reach = 0;
        let likes = 0;
        let engagements = 0;

        if (ch.provider === 'tiktok') {
          const res = await fetch(
            'https://open.tiktokapis.com/v2/user/info/?fields=open_id,follower_count,likes_count,video_count',
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (!res.ok) throw new Error(`the platform refused to share its numbers (${res.status})`);
          {
            const json = (await res.json()) as {
              data?: { user?: { follower_count?: number; likes_count?: number } };
            };
            followers = Number(json.data?.user?.follower_count ?? 0);
            likes = Number(json.data?.user?.likes_count ?? 0);
            engagements = likes;
          }
        } else if (ch.provider === 'youtube') {
          const res = await fetch(
            'https://www.googleapis.com/youtube/v3/channels?part=statistics&mine=true',
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (!res.ok) throw new Error(`the platform refused to share its numbers (${res.status})`);
          {
            const json = (await res.json()) as {
              items?: Array<{
                statistics?: { subscriberCount?: string; viewCount?: string };
              }>;
            };
            const stats = json.items?.[0]?.statistics;
            followers = Number(stats?.subscriberCount ?? 0);
            impressions = Number(stats?.viewCount ?? 0);
            reach = impressions;
          }
        } else if (ch.provider === 'instagram-unified' || ch.provider === 'instagram-standalone') {
          const graph = ch.provider === 'instagram-standalone' ? INSTAGRAM_GRAPH : FACEBOOK_GRAPH;
          const res = await fetch(
            `${graph}/${encodeURIComponent(ch.external_account_id)}?fields=followers_count,media_count&access_token=${encodeURIComponent(accessToken)}`
          );
          if (!res.ok) throw new Error(`the platform refused to share its numbers (${res.status})`);
          {
            const json = (await res.json()) as { followers_count?: number };
            followers = Number(json.followers_count ?? 0);
          }
        }

        await db.query(
          `INSERT INTO channel_analytics_daily (
             channel_id, workspace_id, metric_date, followers, impressions, reach, engagements, likes
           ) VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8)
           ON CONFLICT (channel_id, metric_date) DO UPDATE
           SET followers = EXCLUDED.followers,
               impressions = EXCLUDED.impressions,
               reach = EXCLUDED.reach,
               engagements = EXCLUDED.engagements,
               likes = EXCLUDED.likes`,
          [ch.id, guard.ctx.workspace.id, today, followers, impressions, reach, engagements, likes]
        );

        await db.query('UPDATE social_channels SET last_synced_at = NOW() WHERE id = $1', [ch.id]);
        synced.push({ channelId: ch.id, provider: ch.provider, followers, impressions, engagements });
      } catch (err) {
        report(ch, err instanceof Error ? err.message : 'Sync failed');
      }
    }

    return ok({ syncedCount: synced.length, synced });
  } catch (err) {
    return handleRouteError(err);
  }
}
