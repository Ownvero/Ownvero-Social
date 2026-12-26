import { FACEBOOK_GRAPH, INSTAGRAM_GRAPH } from './providers/types';
import { getAccessToken, type ChannelCredentials } from './channel-token';
import type { DbClient } from './db';
import { fetchJsonOrThrow } from './providers/types';
import type { ProviderId } from '@/shared/contracts';

export interface PostStats {
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
}

interface PublishedPost {
  variantId: string;
  externalId: string;
}

interface StatsChannel {
  id: string;
  provider: ProviderId;
  workspaceId: string;
  accessToken: string;
}

type Fetcher = (posts: PublishedPost[], channel: StatsChannel, db: DbClient) => Promise<Map<string, PostStats>>;

const MAX_POSTS_PER_CHANNEL = 50;
const num = (value: unknown) => (value === undefined || value === null || !Number.isFinite(Number(value)) ? null : Number(value));
const sum = (...values: Array<number | null>) =>
  values.every((v) => v === null) ? null : values.reduce<number>((a, b) => a + (b ?? 0), 0);

function batches<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** For platforms that only answer about one post at a time. A deleted post must not hide the others. */
async function oneByOne(posts: PublishedPost[], read: (post: PublishedPost) => Promise<PostStats>) {
  const stats = new Map<string, PostStats>();
  let lastError: unknown;
  for (const group of batches(posts, 5)) {
    await Promise.all(
      group.map(async (post) => {
        try {
          stats.set(post.variantId, await read(post));
        } catch (err) {
          lastError = err;
        }
      })
    );
  }
  if (!stats.size && lastError) throw lastError;
  return stats;
}

const instagram =
  (base: string): Fetcher =>
  (posts, { accessToken }) => {
    const token = `access_token=${encodeURIComponent(accessToken)}`;
    return oneByOne(posts, async ({ externalId }) => {
      const media = await fetchJsonOrThrow<{ like_count?: number; comments_count?: number }>(
        `${base}/${externalId}?fields=like_count,comments_count&${token}`
      );
      // Views need an extra permission, and Stories stop reporting them after 24 hours.
      const insights = await fetchJsonOrThrow<{ data?: Array<{ name: string; values?: Array<{ value?: number }> }> }>(
        `${base}/${externalId}/insights?metric=views,shares&${token}`
      ).catch(() => ({ data: [] }));
      const metric = (name: string) => num(insights.data?.find((d) => d.name === name)?.values?.[0]?.value);
      return { views: metric('views'), likes: num(media.like_count), comments: num(media.comments_count), shares: metric('shares') };
    });
  };

/**
 * X charges for every post read, and LinkedIn does not let apps read numbers for personal profiles,
 * so neither is here.
 */
const FETCHERS: Partial<Record<ProviderId, Fetcher>> = {
  'instagram-unified': instagram(FACEBOOK_GRAPH),
  'instagram-standalone': instagram(INSTAGRAM_GRAPH),

  async youtube(posts, { accessToken }) {
    const stats = new Map<string, PostStats>();
    for (const group of batches(posts, 50)) {
      const res = await fetchJsonOrThrow<{
        items?: Array<{ id: string; statistics?: { viewCount?: string; likeCount?: string; commentCount?: string } }>;
      }>(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${group.map((p) => encodeURIComponent(p.externalId)).join(',')}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      for (const post of group) {
        const s = res.items?.find((i) => i.id === post.externalId)?.statistics;
        if (s) stats.set(post.variantId, { views: num(s.viewCount), likes: num(s.likeCount), comments: num(s.commentCount), shares: null });
      }
    }
    return stats;
  },

  async tiktok(posts, { accessToken }, db) {
    const call = <T,>(path: string, body: unknown) =>
      fetchJsonOrThrow<{ data?: T }>(`https://open.tiktokapis.com/v2/${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(body),
      });
    // A video sent to the inbox only gets its public id once the person posts it in TikTok.
    let lookups = 0;
    const known: PublishedPost[] = [];
    for (const post of posts) {
      if (/^\d+$/.test(post.externalId)) {
        known.push(post);
      } else if (lookups++ < 20) {
        // TikTok's JSON holds these ids as bare numbers too large for JavaScript, so read them as text.
        const res = await fetch('https://open.tiktokapis.com/v2/post/publish/status/fetch/', {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json; charset=UTF-8' },
          body: JSON.stringify({ publish_id: post.externalId }),
        });
        const id = (await res.text()).match(/"publicaly_available_post_id"\s*:\s*\[\s*"?(\d+)/)?.[1];
        if (!id) continue;
        await db.query('UPDATE post_variants SET external_post_id = $1 WHERE id = $2', [id, post.variantId]);
        known.push({ ...post, externalId: id });
      }
    }
    const stats = new Map<string, PostStats>();
    for (const group of batches(known, 20)) {
      const res = await call<{
        videos?: Array<{ id: string; share_url?: string; view_count?: number; like_count?: number; comment_count?: number; share_count?: number }>;
      }>('video/query/?fields=id,share_url,view_count,like_count,comment_count,share_count', {
        filters: { video_ids: group.map((p) => p.externalId) },
      });
      for (const post of group) {
        const v = res.data?.videos?.find((x) => String(x.id) === post.externalId);
        if (!v) continue;
        stats.set(post.variantId, { views: num(v.view_count), likes: num(v.like_count), comments: num(v.comment_count), shares: num(v.share_count) });
        if (v.share_url?.startsWith('https://')) {
          await db.query('UPDATE post_variants SET external_url = $1 WHERE id = $2', [v.share_url, post.variantId]);
        }
      }
    }
    return stats;
  },

  threads: (posts, { accessToken }) =>
    oneByOne(posts, async ({ externalId }) => {
      const res = await fetchJsonOrThrow<{ data?: Array<{ name: string; values?: Array<{ value?: number }> }> }>(
        `https://graph.threads.net/v1.0/${externalId}/insights?metric=views,likes,replies,reposts,quotes&access_token=${encodeURIComponent(accessToken)}`
      );
      const metric = (name: string) => num(res.data?.find((d) => d.name === name)?.values?.[0]?.value);
      return { views: metric('views'), likes: metric('likes'), comments: metric('replies'), shares: sum(metric('reposts'), metric('quotes')) };
    }),

  facebook: (posts, { accessToken }) =>
    oneByOne(posts, async ({ externalId }) => {
      // Videos and Reels have no "shares" field, and asking for it would fail the whole request.
      const fields = `likes.limit(0).summary(true),comments.limit(0).summary(true)${externalId.includes('_') ? ',shares' : ''}`;
      const res = await fetchJsonOrThrow<{
        likes?: { summary?: { total_count?: number } };
        comments?: { summary?: { total_count?: number } };
        shares?: { count?: number };
      }>(`${FACEBOOK_GRAPH}/${externalId}?fields=${fields}&access_token=${encodeURIComponent(accessToken)}`);
      return {
        views: null,
        likes: num(res.likes?.summary?.total_count),
        comments: num(res.comments?.summary?.total_count),
        // Facebook leaves the field out when nobody has shared the post.
        shares: externalId.includes('_') ? (num(res.shares?.count) ?? 0) : null,
      };
    }),

  async bluesky(posts) {
    const stats = new Map<string, PostStats>();
    for (const group of batches(posts, 25)) {
      const query = group.map((p) => `uris=${encodeURIComponent(p.externalId)}`).join('&');
      const res = await fetchJsonOrThrow<{
        posts?: Array<{ uri: string; likeCount?: number; replyCount?: number; repostCount?: number; quoteCount?: number }>;
      }>(`https://public.api.bsky.app/xrpc/app.bsky.feed.getPosts?${query}`);
      for (const post of group) {
        const p = res.posts?.find((x) => x.uri === post.externalId);
        if (p) stats.set(post.variantId, { views: null, likes: num(p.likeCount), comments: num(p.replyCount), shares: sum(num(p.repostCount), num(p.quoteCount)) });
      }
    }
    return stats;
  },
};

/** Reads the numbers for a channel's most recent posts and stores the latest value of each. */
export async function syncPostStats(db: DbClient, channel: StatsChannel): Promise<number> {
  const fetcher = FETCHERS[channel.provider];
  if (!fetcher) return 0;
  const res = await db.query<{ id: string; external_post_id: string }>(
    `SELECT id, external_post_id FROM post_variants
     WHERE channel_id = $1 AND status = 'PUBLISHED' AND external_post_id <> ''
       AND external_post_id NOT LIKE 'sim\\_%' AND published_at > NOW() - interval '90 days'
     ORDER BY published_at DESC LIMIT $2`,
    [channel.id, MAX_POSTS_PER_CHANNEL]
  );
  if (!res.rows.length) return 0;
  const stats = await fetcher(
    res.rows.map((r) => ({ variantId: r.id, externalId: r.external_post_id })),
    channel,
    db
  );
  for (const [variantId, s] of stats) {
    await db.query(
      `INSERT INTO post_metrics (variant_id, workspace_id, views, likes, comments, shares)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (variant_id) DO UPDATE
       SET views = COALESCE(EXCLUDED.views, post_metrics.views),
           likes = COALESCE(EXCLUDED.likes, post_metrics.likes),
           comments = COALESCE(EXCLUDED.comments, post_metrics.comments),
           shares = COALESCE(EXCLUDED.shares, post_metrics.shares),
           fetched_at = NOW()`,
      [variantId, channel.workspaceId, s.views, s.likes, s.comments, s.shares]
    );
  }
  return stats.size;
}

const IDLE_MS = 10 * 60_000;
let nextLook = 0;
let reading = false;

/**
 * Reads the numbers of one channel that has not been checked for a day. Best times depend on these,
 * and would stay empty for anyone who never opens Analytics. Never throws, and the worker does not
 * wait for it: a platform that is slow to answer must not hold up posts that are due.
 */
export async function refreshStalePostStats(db: DbClient, now = Date.now()): Promise<string | null> {
  if (reading || now < nextLook) return null;
  reading = true;
  try {
    // Marked before reading, so a channel that keeps failing waits its turn like the others.
    const res = await db.query<ChannelCredentials & { workspace_id: string }>(
      `UPDATE social_channels SET stats_checked_at = $1::timestamptz
       WHERE id = (
         SELECT c.id FROM social_channels c
         WHERE c.connection_mode = 'live' AND c.status = 'CONNECTED' AND c.provider = ANY($2::text[])
           AND (c.stats_checked_at IS NULL OR c.stats_checked_at < $1::timestamptz - interval '1 day')
           AND EXISTS (
             SELECT 1 FROM post_variants v
             WHERE v.channel_id = c.id AND v.status = 'PUBLISHED' AND v.published_at > $1::timestamptz - interval '90 days'
           )
         ORDER BY c.stats_checked_at NULLS FIRST
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       RETURNING id, provider, workspace_id, access_token_enc, refresh_token_enc, token_expires_at`,
      [new Date(now).toISOString(), Object.keys(FETCHERS)]
    );
    const ch = res.rows[0];
    if (!ch) {
      nextLook = now + IDLE_MS;
      return null;
    }
    const accessToken = await getAccessToken(db, ch);
    await syncPostStats(db, { id: ch.id, provider: ch.provider, workspaceId: ch.workspace_id, accessToken });
    return ch.id;
  } catch (err) {
    console.error('[stats] a channel could not be read:', err instanceof Error ? err.message : err);
    return null;
  } finally {
    reading = false;
  }
}
