import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { createUserWithWorkspace } from '../src/server/auth';
import { getAccessToken } from '../src/server/channel-token';
import { decryptSecret, encryptSecret } from '../src/server/crypto';
import { createDbClient, runMigrations, type DbClient } from '../src/server/db';
import { workerHealth } from '../src/server/health';
import { polling } from '../src/server/providers/publish-media';
import { PROVIDER_ADAPTERS } from '../src/server/providers/registry';
import { ProviderHttpError, type PublishRequest } from '../src/server/providers/types';
import { processDueVariants, publishPostNow, type PublishExecutor } from '../src/server/scheduler';
import type { PostFormat, ProviderId } from '../src/shared/contracts';

const migrations = path.resolve('migrations');
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-safety-'));
fs.symlinkSync(migrations, path.join(workdir, 'migrations'));
process.chdir(workdir);
fs.mkdirSync('.data/media', { recursive: true });
fs.writeFileSync('.data/media/v.mp4', Buffer.alloc(9 * 1024 * 1024, 1));
test.before(() => sharp({ create: { width: 60, height: 40, channels: 3, background: '#c33' } }).jpeg().toFile('.data/media/p.jpg'));
test.after(() => fs.rmSync(workdir, { recursive: true, force: true }));
polling.scale = 0;
process.env.YOUTUBE_CLIENT_ID = process.env.YOUTUBE_CLIENT_SECRET = 'x';
process.env.TIKTOK_CLIENT_KEY = process.env.TIKTOK_CLIENT_SECRET = 'x';

const HOUR = 3600_000;
const later = (hours: number) => new Date(Date.now() + hours * HOUR);
const live = async () => ({ externalPostId: '1', externalUrl: 'https://x.test/1' });

async function setup(t: test.TestContext, post: { repeat?: string; due?: string; channels?: number } = {}): Promise<DbClient> {
  const db = await createDbClient('pglite://memory');
  t.after(() => db.close());
  await runMigrations(db);
  const { workspaceId } = await createUserWithWorkspace(db, { email: 'a@b.test', name: 'A', password: 'Password!2026' });
  const due = post.due ?? "NOW() - interval '1 minute'";
  await db.query(
    `INSERT INTO posts (id, workspace_id, title, global_content, status, repeat_interval, scheduled_at)
     VALUES ('p', $1, 't', 'c', 'QUEUED', $2, ${due})`,
    [workspaceId, post.repeat ?? 'NONE']
  );
  for (let i = 0; i < (post.channels ?? 1); i++) {
    await db.query(
      `INSERT INTO social_channels (id, workspace_id, provider, external_account_id, username, display_name,
         connection_mode, status, access_token_enc)
       VALUES ($2, $1, 'x', $2, 'u', 'U', 'live', 'CONNECTED', $3)`,
      [workspaceId, `ch${i}`, encryptSecret('t')]
    );
    await db.query(
      `INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, items, settings, status, scheduled_at)
       VALUES ($2, 'p', $1, $3, 'x', 'POST', '[{"id":"s","text":"hi","mediaIds":[]}]', '{}', 'QUEUED', ${due})`,
      [workspaceId, `v${i}`, `ch${i}`]
    );
  }
  return db;
}
const variant = async (db: DbClient, id = 'v0') =>
  (await db.query<{ status: string; last_error: string | null; attempt_count: number; external_post_id: string | null }>(
    'SELECT status, last_error, attempt_count, external_post_id FROM post_variants WHERE id = $1', [id])).rows[0]!;
const run = (db: DbClient, executor: PublishExecutor, hours = 0) =>
  processDueVariants(db, { executor, now: later(hours), skipWebhooks: true });

test('a failure after the post went out never publishes it again', async (t) => {
  t.mock.method(console, 'error', () => {});
  const db = await setup(t);
  await db.exec('ALTER TABLE webhooks RENAME TO broken');
  let sent = 0;
  for (let i = 0; i < 6; i++) await processDueVariants(db, { now: later(i), executor: async () => (sent++, live()) });
  assert.equal(sent, 1);
  assert.equal((await variant(db)).status, 'PUBLISHED');
});

test('a worker that dies after sending is reported, one that dies before is retried', async (t) => {
  const db = await setup(t, { channels: 2 });
  await db.query(`UPDATE post_variants SET status = 'PUBLISHING', attempt_count = 1, lease_until = NOW() - interval '1 minute'`);
  await db.query(`UPDATE post_variants SET publish_started_at = NOW() - interval '6 minutes' WHERE id = 'v0'`);
  let sent = 0;
  assert.equal((await workerHealth(db)).problem, 'No worker is running, so scheduled posts are not going out.');
  await run(db, async () => (sent++, live()));
  assert.equal(sent, 1);
  const uncertain = await variant(db, 'v0');
  assert.equal(uncertain.status, 'FAILED');
  assert.match(uncertain.last_error!, /may already be live\. Check X/);
  assert.equal((await variant(db, 'v1')).status, 'PUBLISHED');
  assert.equal((await db.query<{ status: string }>('SELECT status FROM posts')).rows[0]!.status, 'PARTIAL');
});

test('a lost reply stops, and a clear refusal is tried again', async (t) => {
  const db = await setup(t, { channels: 3 });
  const calls: Record<string, number> = {};
  const failures: Record<string, Error> = {
    ch0: new TypeError('socket hang up'),
    ch1: new ProviderHttpError('Bad gateway', 502),
    ch2: new ProviderHttpError('Slow down', 429),
  };
  for (let i = 0; i < 3; i++) {
    await run(db, async (_p, _m, req) => {
      calls[req.externalAccountId] = (calls[req.externalAccountId] ?? 0) + 1;
      await req.beforePublish!();
      throw failures[req.externalAccountId]!;
    }, i * 3);
  }
  assert.deepEqual(calls, { ch0: 1, ch1: 1, ch2: 3 });
  assert.match((await variant(db, 'v0')).last_error!, /may already be live/);
});

test('a weekly post returns once after a long outage, on its usual day', async (t) => {
  const db = await setup(t, { repeat: 'WEEKLY', due: "NOW() - interval '36 days'" });
  let sent = 0;
  for (let i = 0; i < 8; i++) await processDueVariants(db, { skipWebhooks: true, executor: async () => (sent++, live()) });
  assert.equal(sent, 1);
  const next = await db.query<{ scheduled_at: string }>(`SELECT scheduled_at FROM posts WHERE id <> 'p'`);
  assert.equal(next.rows.length, 1);
  const days = (new Date(next.rows[0]!.scheduled_at).getTime() - Date.now()) / 86_400_000;
  assert.ok(days > 5.9 && days < 6.1, `next in ${days} days`);
});

test('a series continues when a worker stopped between publishing and bookkeeping', async (t) => {
  const db = await setup(t, { repeat: 'WEEKLY' });
  await db.query(`UPDATE post_variants SET status = 'PUBLISHED', updated_at = NOW() - interval '5 minutes'`);
  await db.query(`UPDATE posts SET updated_at = NOW() - interval '5 minutes'`);
  await run(db, live);
  assert.deepEqual((await db.query<{ status: string }>('SELECT status FROM posts ORDER BY status')).rows.map((r) => r.status), ['PUBLISHED', 'QUEUED']);
});

test('one account sends one post at a time, while other accounts continue', async (t) => {
  const db = await setup(t, { channels: 2 });
  await db.query(
    `INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, items, settings, status, scheduled_at)
     SELECT 'v9', post_id, workspace_id, channel_id, provider, format, items, settings, status, scheduled_at FROM post_variants WHERE id = 'v0'`
  );
  const active = new Map<string, number>();
  let together = 0;
  let sent = 0;
  const executor: PublishExecutor = async (_p, _m, req) => {
    const id = req.externalAccountId;
    active.set(id, (active.get(id) ?? 0) + 1);
    assert.equal(active.get(id), 1);
    together = Math.max(together, [...active.values()].reduce((a, b) => a + b, 0));
    await new Promise((r) => setTimeout(r, 60));
    active.set(id, 0);
    sent++;
    return live();
  };
  await processDueVariants(db, { executor, skipWebhooks: true, concurrency: 4 });
  await processDueVariants(db, { executor, skipWebhooks: true, concurrency: 4 });
  assert.equal(sent, 3);
  assert.equal(together, 2);
});

test('Publish Now sends only its own post', async (t) => {
  const db = await setup(t);
  await db.exec(`INSERT INTO posts (id, workspace_id, title, global_content, status) SELECT 'q', workspace_id, 't', 'c', 'QUEUED' FROM posts;
    INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, items, settings, status, scheduled_at)
    SELECT 'vq', 'q', workspace_id, channel_id, provider, format, items, settings, status, scheduled_at FROM post_variants`);
  await db.exec(`UPDATE social_channels SET connection_mode = 'sandbox'`);
  assert.equal((await publishPostNow(db, 'q')).state, 'published');
  assert.equal((await variant(db, 'v0')).status, 'QUEUED');
});

test('worker health reports a missing worker, late posts and unfinished posts', async (t) => {
  const db = await setup(t);
  await db.query(`INSERT INTO worker_heartbeats (worker_id, last_seen_at) VALUES ('w', NOW())`);
  assert.equal((await workerHealth(db)).healthy, true);
  await db.query(`UPDATE post_variants SET scheduled_at = NOW() - interval '20 minutes'`);
  const late = await workerHealth(db);
  assert.equal(late.problem, 'Posts are going out late.');
  assert.equal(late.queue.due, 1);
  await db.query(`UPDATE post_variants SET status = 'PUBLISHING', lease_until = NOW() - interval '5 minutes'`);
  assert.equal((await workerHealth(db)).queue.stuck, 1);
  await db.query(`UPDATE worker_heartbeats SET last_seen_at = NOW() - interval '3 minutes'`);
  assert.match((await workerHealth(db)).problem!, /No worker/);
});

test('a revoked login asks for a reconnect; a temporary problem does not', async (t) => {
  t.mock.method(console, 'error', () => {});
  const db = await setup(t);
  await db.query(
    `UPDATE social_channels SET provider = 'tiktok', refresh_token_enc = $1, token_expires_at = NOW() + interval '5 minutes'`,
    [encryptSecret('r1')]
  );
  const channel = async () =>
    (await db.query<Parameters<typeof getAccessToken>[1] & { status: string }>('SELECT * FROM social_channels')).rows[0]!;
  let answer: () => Response = () => Response.json({ error: 'server_error' }, { status: 503 });
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    seen.push(new URLSearchParams(String(init.body)).get('refresh_token')!);
    return answer();
  });
  await assert.rejects(getAccessToken(db, await channel()));
  assert.equal((await channel()).status, 'CONNECTED');

  answer = () => Response.json({ access_token: 'new', refresh_token: 'r2', expires_in: 86400 });
  // Two at once: the replaced refresh token must not be used twice.
  const ch = await channel();
  assert.deepEqual(await Promise.all([getAccessToken(db, ch), getAccessToken(db, ch)]), ['new', 'new']);
  assert.deepEqual(seen, ['r1', 'r1']);
  assert.equal(decryptSecret((await channel()).refresh_token_enc!), 'r2');

  // TikTok answers 200 even when it refuses.
  await db.query(`UPDATE social_channels SET token_expires_at = NOW()`);
  answer = () => Response.json({ error: 'invalid_grant', error_description: 'Refresh token is invalid or expired.' });
  await assert.rejects(getAccessToken(db, await channel()), /Reconnect it on the Channels page/);
  assert.equal((await channel()).status, 'REFRESH_REQUIRED');
});

// Every way a post becomes public, and the request that does it.
const url = (key: string) => `https://app.test/api/v1/media/file/${key}`;
const cases: Array<[ProviderId, PostFormat, string[], (url: string, init: RequestInit) => boolean]> = [
  ['x', 'POST', [], (u) => u.endsWith('/2/tweets')],
  ['linkedin', 'POST', [], (u) => u.endsWith('/rest/posts')],
  ['linkedin', 'POST', ['p'], (u) => u.endsWith('/rest/posts')],
  ['threads', 'POST', [], (u) => u.includes('/threads_publish')],
  ['threads', 'CAROUSEL', ['p', 'p2'], (u) => u.includes('/threads_publish')],
  ['facebook', 'POST', [], (u) => u.includes('/feed')],
  ['facebook', 'POST', ['p'], (u, i) => u.includes('/photos') && i.method === 'POST'],
  ['facebook', 'CAROUSEL', ['p', 'p2'], (u) => u.includes('/feed')],
  ['facebook', 'POST', ['v'], (u) => u.includes('/videos')],
  ['facebook', 'REEL', ['v'], (u, i) => u.includes('/video_reels') && /finish/i.test(u + String(i.body))],
  ['instagram-standalone', 'POST', ['p'], (u) => u.includes('/media_publish')],
  ['instagram-unified', 'REEL', ['v'], (u) => u.includes('/media_publish')],
  ['bluesky', 'POST', [], (u) => u.endsWith('createRecord')],
  ['bluesky', 'POST', ['p'], (u) => u.endsWith('createRecord')],
  ['youtube', 'SHORT', ['v'], (_u, i) => isLastPart(i)],
  ['tiktok', 'REEL', ['v'], (_u, i) => isLastPart(i)],
];
const SIZE = 9 * 1024 * 1024;
const isLastPart = (init: RequestInit) => new Headers(init.headers).get('content-range')?.includes(`-${SIZE - 1}/`) ?? false;

for (const [provider, format, media, goesLive] of cases) {
  test(`${provider} ${format} [${media}] says so right before it can go live`, async (t) => {
    const log: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit = {}) => {
      const u = String(input);
      const range = new Headers(init.headers).get('content-range');
      log.push(goesLive(u, init) ? 'LIVE' : u);
      const done = range === null || isLastPart(init);
      const body = {
        id: '1', uri: 'at://a/b/c', cid: 'c', did: 'did:plc:a', accessJwt: 'j', token: 't', blob: {}, video_id: '1',
        status_code: 'FINISHED', status: provider === 'facebook' ? { video_status: 'ready' } : 'FINISHED', success: true,
        upload_url: 'https://up.test/1', permalink: 'https://p.test/1', permalink_url: 'https://p.test/1',
        data: { id: '1', publish_id: 'p', upload_url: 'https://up.test/1' }, error: provider === 'tiktok' ? { code: 'ok' } : undefined,
        value: { image: 'urn:li:image:1', uploadUrl: 'https://up.test/1' },
      };
      return new Response(done || provider === 'tiktok' ? JSON.stringify(body) : null, {
        status: done ? 200 : provider === 'youtube' ? 308 : 206,
        headers: {
          location: 'https://up.test/1', 'x-restli-id': 'urn:li:share:1', 'content-type': 'application/json',
          ...(range && !done ? { range: `bytes=0-${range.match(/-(\d+)\//)![1]}` } : {}),
        },
      });
    });
    const file = (id: string, key: string) => ({
      id, kind: key.endsWith('mp4') ? ('video' as const) : ('image' as const), publicUrl: url(key),
      mimeType: key.endsWith('mp4') ? 'video/mp4' : 'image/jpeg', filename: key, bytes: 100,
    });
    const request: PublishRequest = {
      externalAccountId: '1', username: 'u', accessToken: 't', metadata: {}, format, settings: {},
      items: [{ id: 's', text: 'Hi', mediaIds: media }],
      mediaById: { p: file('p', 'p.jpg'), p2: file('p2', 'p.jpg'), v: file('v', 'v.mp4') },
    };
    await PROVIDER_ADAPTERS[provider].publish({ ...request, beforePublish: async () => void log.push('BEFORE') });
    assert.equal(log[log.indexOf('LIVE') - 1], 'BEFORE', log.join('\n'));
    log.length = 0;
    // Refused permission (another worker owns the post) must mean nothing goes out.
    await assert.rejects(
      PROVIDER_ADAPTERS[provider].publish({ ...request, beforePublish: async () => { throw new Error('not yours'); } }),
      /not yours/
    );
    assert.ok(!log.includes('LIVE'), log.join('\n'));
  });
}
