import assert from 'node:assert/strict';
import test from 'node:test';
import { createUserWithWorkspace } from '../src/server/auth';
import { getAccessToken, renewExpiringLogins } from '../src/server/channel-token';
import { decryptSecret, encryptSecret } from '../src/server/crypto';
import { createDbClient, runMigrations } from '../src/server/db';
import { refreshStalePostStats, syncPostStats } from '../src/server/post-stats';
import type { ProviderId } from '../src/shared/contracts';

const POSTS: Array<[ProviderId, string]> = [
  ['youtube', 'yt1'], ['tiktok', 'v_inbox~1'], ['tiktok', 'v_inbox~2'], ['instagram-unified', 'ig1'], ['instagram-unified', 'gone'],
  ['threads', 'th1'], ['facebook', '7_8'], ['facebook', '99'], ['bluesky', 'at://did/app.bsky.feed.post/1'], ['x', 'x1'],
  ['youtube', 'sim_youtube_1'],
];

test('reads numbers per platform, keeps the last known value, and renews long logins', async (t) => {
  const db = await createDbClient('pglite://memory');
  try {
    await runMigrations(db);
    const { workspaceId } = await createUserWithWorkspace(db, { email: 'a@b.test', name: 'Al', password: 'x'.repeat(12) });
    for (const p of new Set(POSTS.map(([p]) => p))) {
      await db.query(
        `INSERT INTO social_channels (id, workspace_id, provider, external_account_id, username, display_name, connection_mode, status, access_token_enc, refresh_token_enc, token_expires_at)
         VALUES ($1, $2, $1, $1, 'u', 'U', 'live', 'CONNECTED', $3, $3, NOW() + interval '5 days')`,
        [p, workspaceId, encryptSecret('old')]
      );
    }
    await db.query(`INSERT INTO posts (id, workspace_id, title, global_content, status) VALUES ('p', $1, 't', 'c', 'PUBLISHED')`, [workspaceId]);
    for (const [provider, id] of POSTS) {
      await db.query(
        `INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, status, published_at, external_post_id)
         VALUES ($1, 'p', $2, $3, $3, 'POST', 'PUBLISHED', NOW(), $1)`,
        [id, workspaceId, provider]
      );
    }

    let igFails = false;
    const asked: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit = {}) => {
      const url = String(input);
      asked.push(url);
      if (url.includes('googleapis')) return Response.json({ items: [{ id: 'yt1', statistics: { viewCount: '3000000000', likeCount: '5' } }] });
      // A real TikTok id is larger than JavaScript can hold exactly.
      if (url.includes('status/fetch')) {
        return new Response(String(init.body).includes('~1') ? '{"data":{"publicaly_available_post_id":[7561234567890123457]}}' : '{"data":{"status":"SEND_TO_USER_INBOX"}}');
      }
      if (url.includes('video/query')) {
        assert.deepEqual(JSON.parse(String(init.body)).filters.video_ids, ['7561234567890123457']);
        return Response.json({ data: { videos: [{ id: '7561234567890123457', share_url: 'https://tiktok.com/v/1', view_count: 9, like_count: 1, comment_count: 0, share_count: 2 }] } });
      }
      if (url.includes('/gone')) return new Response('deleted', { status: 400 });
      if (url.includes('/ig1/insights')) return igFails ? new Response('no', { status: 400 }) : Response.json({ data: [{ name: 'views', values: [{ value: 40 }] }, { name: 'shares', values: [{ value: 3 }] }] });
      if (url.includes('/ig1')) return Response.json({ like_count: igFails ? 8 : 7, comments_count: 2 });
      if (url.includes('/th1/')) return Response.json({ data: [['views', 10], ['likes', 4], ['replies', 1], ['reposts', 2], ['quotes', 1]].map(([name, value]) => ({ name, values: [{ value }] })) });
      if (url.includes('/7_8') || url.includes('/99')) {
        assert.equal(url.includes(',shares'), url.includes('/7_8'));
        return Response.json({ likes: { summary: { total_count: 6 } }, comments: { summary: { total_count: 1 } } });
      }
      if (url.includes('bsky')) return Response.json({ posts: [{ uri: POSTS[8]![1], likeCount: 2, replyCount: 0, repostCount: 1, quoteCount: 1 }] });
      if (url.includes('refresh_access_token')) return url.includes('threads') ? Response.json({ access_token: 'new', expires_in: 5184000 }) : new Response('x', { status: 400 });
      throw new Error(`unexpected ${url}`);
    });

    const sync = async (provider: ProviderId) => syncPostStats(db, { id: provider, provider, workspaceId, accessToken: 't' });
    for (const p of new Set(POSTS.map(([p]) => p))) await sync(p);
    const read = async (id: string) => {
      const r = (await db.query<Record<string, unknown>>('SELECT views, likes, comments, shares FROM post_metrics WHERE variant_id = $1', [id])).rows[0];
      return r && ['views', 'likes', 'comments', 'shares'].map((k) => (r[k] === null ? null : Number(r[k])));
    };
    assert.deepEqual(await read('yt1'), [3_000_000_000, 5, null, null]);
    assert.deepEqual(await read('v_inbox~1'), [9, 1, 0, 2]);
    assert.equal(await read('v_inbox~2'), undefined);
    assert.deepEqual(await read('ig1'), [40, 7, 2, 3]);
    assert.equal(await read('gone'), undefined);
    assert.deepEqual(await read('th1'), [10, 4, 1, 3]);
    assert.deepEqual(await read('7_8'), [null, 6, 1, 0]);
    assert.deepEqual(await read('99'), [null, 6, 1, null]);
    assert.deepEqual(await read(POSTS[8]![1]), [null, 2, 0, 2]);
    assert.equal(await read('x1'), undefined);
    assert.ok(!asked.some((u) => u.includes('sim_') || u.includes('api.x.com')));
    const link = await db.query<{ external_url: string; external_post_id: string }>(`SELECT external_url, external_post_id FROM post_variants WHERE id = 'v_inbox~1'`);
    assert.deepEqual(link.rows[0], { external_url: 'https://tiktok.com/v/1', external_post_id: '7561234567890123457' });

    igFails = true;
    await sync('instagram-unified');
    assert.deepEqual(await read('ig1'), [40, 8, 2, 3]);

    // In the background: each channel once a day, one at a time, and a failing one does not block the rest.
    igFails = false;
    await db.query(`UPDATE social_channels SET token_expires_at = NOW() + interval '60 days' WHERE id <> 'threads'`);
    await db.query('DELETE FROM post_metrics');
    const start = Date.now();
    const seen: Array<string | null> = [];
    for (let i = 0; i < 7; i++) seen.push(await refreshStalePostStats(db, start));
    assert.deepEqual(seen.slice(0, 6).sort(), ['bluesky', 'facebook', 'instagram-unified', 'threads', 'tiktok', 'youtube']);
    assert.equal(seen[6], null);
    assert.deepEqual(await read('ig1'), [40, 7, 2, 3]);
    assert.equal(await refreshStalePostStats(db, start + 3_600_000), null);
    await db.query(`UPDATE social_channels SET access_token_enc = 'broken' WHERE id = 'youtube'`);
    const nextDay = new Set<string | null>();
    for (let i = 0; i < 6; i++) nextDay.add(await refreshStalePostStats(db, start + 25 * 3_600_000));
    assert.equal(nextDay.size, 6); // Five channels, and null for the broken one.

    assert.equal(await renewExpiringLogins(db), 1);
    assert.equal(await renewExpiringLogins(db), 0); // At most once an hour.
    const ch = (await db.query<any>(`SELECT * FROM social_channels WHERE id = 'threads'`)).rows[0];
    assert.equal(decryptSecret(ch.access_token_enc), 'new');
    assert.ok(new Date(ch.token_expires_at).getTime() > Date.now() + 50 * 86_400_000);
    assert.equal(await getAccessToken(db, ch), 'new');
  } finally {
    await db.close();
  }
});
