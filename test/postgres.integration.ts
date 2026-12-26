import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createUserWithWorkspace } from '../src/server/auth';
import { getAccessToken, type ChannelCredentials } from '../src/server/channel-token';
import { decryptSecret, encryptSecret } from '../src/server/crypto';
import { createDbClient, listMigrations, runMigrations, type DbClient } from '../src/server/db';
import { processDueVariants, type PublishExecutor } from '../src/server/scheduler';
import { reserveUpload, storageUsage } from '../src/server/storage-quota';

/**
 * What only a real server can show: several processes at once, dropped connections, backup and restore.
 *   TEST_DATABASE_URL=postgres://user:password@localhost:5432/postgres npm run test:integration
 * The user must be allowed to create databases. Each test makes its own and removes it.
 */
const ADMIN = process.env.TEST_DATABASE_URL;
const options = { skip: ADMIN ? false : 'TEST_DATABASE_URL is not set' };
process.env.MASTER_KEY ||= crypto.randomBytes(32).toString('hex');
const root = process.cwd();
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-pg-'));
test.after(() => fs.rmSync(workdir, { recursive: true, force: true }));

async function database(t: test.TestContext) {
  const admin = await createDbClient(ADMIN);
  const name = `ovp_test_${crypto.randomBytes(5).toString('hex')}`;
  await admin.exec(`CREATE DATABASE ${name}`);
  const url = new URL(ADMIN!);
  url.pathname = `/${name}`;
  const clients: DbClient[] = [];
  t.after(async () => {
    for (const c of clients) await c.close();
    await admin.exec(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.close();
  });
  const connect = async () => {
    const db = await createDbClient(url.toString());
    clients.push(db);
    return db;
  };
  return { url: url.toString(), connect };
}

async function addPosts(db: DbClient, channels: number, perChannel: number, mode = 'live') {
  const { workspaceId } = await createUserWithWorkspace(db, { email: 'a@b.test', name: 'A', password: 'Password!2026' });
  for (let c = 0; c < channels; c++) {
    await db.query(
      `INSERT INTO social_channels (id, workspace_id, provider, external_account_id, username, display_name,
         connection_mode, status, access_token_enc)
       VALUES ($2, $1, 'x', $2, 'u', 'U', $4, 'CONNECTED', $3)`,
      [workspaceId, `ch${c}`, encryptSecret('t'), mode]
    );
    for (let p = 0; p < perChannel; p++) {
      const id = `${c}-${p}`;
      await db.query(
        `INSERT INTO posts (id, workspace_id, title, global_content, status) VALUES ($1, $2, 't', 'c', 'QUEUED')`,
        [`p${id}`, workspaceId]
      );
      await db.query(
        `INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, items, settings, status, scheduled_at)
         VALUES ($1, $2, $3, $4, 'x', 'POST', $5::jsonb, '{}', 'QUEUED', NOW() - interval '1 minute')`,
        [`v${id}`, `p${id}`, workspaceId, `ch${c}`, JSON.stringify([{ id: 's', text: id, mediaIds: [] }])]
      );
    }
  }
  return workspaceId;
}
const until = async (what: string, fn: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 200; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for: ${what}`);
};

function startWorker(t: test.TestContext, url: string, log: string, delayMs = 0) {
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', './test/fixtures/fake-x.mjs', 'src/server/worker.ts'], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: url, FAKE_X_LOG: log, FAKE_X_DELAY_MS: String(delayMs), WORKER_POLL_MS: '1000', WORKER_HEALTH_PORT: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  t.after(() => child.kill('SIGKILL'));
  return { child, output: () => output };
}
const exited = (child: ChildProcess) => new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
const sentCount = (log: string) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0);

test('web, worker and migrate starting together set up the database once', options, async (t) => {
  const { connect } = await database(t);
  const clients = await Promise.all([connect(), connect(), connect(), connect()]);
  const applied = await Promise.all(clients.map((c) => runMigrations(c)));
  assert.deepEqual(applied.flat().sort(), listMigrations().map((m) => m.file));
});

test('updating keeps existing drafts, posts and logins, and removes the made-up Facebook expiry', options, async (t) => {
  const { connect } = await database(t);
  const db = await connect();
  const old = path.join(workdir, 'old');
  fs.mkdirSync(path.join(old, 'migrations'), { recursive: true });
  for (const { file, sql } of listMigrations()) if (file < '005') fs.writeFileSync(path.join(old, 'migrations', file), sql);
  process.chdir(old);
  try {
    assert.equal((await runMigrations(db)).length, 4);
  } finally {
    process.chdir(root);
  }
  await addPosts(db, 2, 3);
  await db.exec(`UPDATE posts SET status = 'DRAFT' WHERE id LIKE 'p0%';
    UPDATE post_variants SET status = 'DRAFT' WHERE post_id LIKE 'p0%';
    UPDATE social_channels SET token_expires_at = NOW() + interval '3 days';
    UPDATE social_channels SET provider = 'facebook' WHERE id = 'ch1';`);
  const snapshot = async () => ({
    posts: (await db.query('SELECT * FROM posts ORDER BY id')).rows,
    variants: (await db.query(
      `SELECT id, post_id, workspace_id, channel_id, format, items, settings, status, scheduled_at, updated_at FROM post_variants ORDER BY id`
    )).rows,
    tokens: (await db.query('SELECT id, access_token_enc, status FROM social_channels ORDER BY id')).rows,
  });
  const before = await snapshot();
  assert.deepEqual(await runMigrations(db), listMigrations().map((m) => m.file).filter((f) => f >= '005'));
  assert.deepEqual(await snapshot(), before);
  const expiry = await db.query<{ id: string; at: string | null }>('SELECT id, token_expires_at AS at FROM social_channels ORDER BY id');
  assert.ok(expiry.rows[0]!.at);
  assert.equal(expiry.rows[1]!.at, null);
});

test('four workers share 48 posts and send each one exactly once', options, async (t) => {
  const { connect } = await database(t);
  const clients = await Promise.all([connect(), connect(), connect(), connect()]);
  await runMigrations(clients[0]!);
  await addPosts(clients[0]!, 8, 6);
  const sent: string[] = [];
  const busy = new Set<string>();
  const executor: PublishExecutor = async (_p, _m, req) => {
    assert.ok(!busy.has(req.externalAccountId), 'two posts at once on one account');
    busy.add(req.externalAccountId);
    await req.beforePublish!();
    await new Promise((r) => setTimeout(r, Math.random() * 20));
    sent.push(req.items[0]!.text);
    busy.delete(req.externalAccountId);
    return { externalPostId: '1', externalUrl: 'https://x.test/1' };
  };
  const work = async (db: DbClient) => {
    for (let i = 0; i < 60 && sent.length < 48; i++) {
      await processDueVariants(db, { executor, skipWebhooks: true, concurrency: 2, batchSize: 3 });
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  await Promise.all(clients.map(work));
  assert.equal(sent.length, 48);
  assert.equal(new Set(sent).size, 48);
  const left = await clients[0]!.query(`SELECT 1 FROM posts WHERE status <> 'PUBLISHED'`);
  assert.equal(left.rows.length, 0);
});

test('two processes renewing one login use the refresh token once', options, async (t) => {
  const { connect } = await database(t);
  const [a, b] = await Promise.all([connect(), connect()]);
  await runMigrations(a);
  await addPosts(a, 1, 0);
  await a.query(`UPDATE social_channels SET refresh_token_enc = $1, token_expires_at = NOW()`, [encryptSecret('r1')]);
  const used: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const token = new URLSearchParams(String(init.body)).get('refresh_token')!;
    if (used.includes(token)) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    used.push(token);
    await new Promise((r) => setTimeout(r, 100));
    return Response.json({ access_token: 'new', refresh_token: 'r2', expires_in: 7200 });
  });
  const ch = (await a.query<ChannelCredentials>('SELECT * FROM social_channels')).rows[0]!;
  assert.deepEqual(await Promise.all([getAccessToken(a, ch), getAccessToken(b, ch)]), ['new', 'new']);
  assert.deepEqual(used, ['r1']);
  const saved = (await a.query<ChannelCredentials>('SELECT * FROM social_channels')).rows[0]!;
  assert.equal(decryptSecret(saved.refresh_token_enc!), 'r2');
});

test('a database restart while a post is being sent neither stops the worker nor repeats the post', options, async (t) => {
  t.mock.method(console, 'error', () => {});
  const { connect } = await database(t);
  const [db, admin] = await Promise.all([connect(), connect()]);
  await runMigrations(db);
  await addPosts(db, 1, 1);
  const cut = () =>
    admin.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`);
  let sent = 0;
  await processDueVariants(db, {
    skipWebhooks: true,
    executor: async (_p, _m, req) => {
      await req.beforePublish!();
      sent++;
      await cut();
      return { externalPostId: '7', externalUrl: 'https://x.test/7' };
    },
  });
  await assert.rejects(db.transaction(async (tx) => {
    await tx.query('SELECT 1');
    await cut();
    await new Promise((r) => setTimeout(r, 50));
    await tx.query('SELECT 1');
  }));
  await processDueVariants(db, { skipWebhooks: true, executor: async () => (sent++, { externalPostId: '8', externalUrl: '' }) });
  assert.equal(sent, 1);
  const row = (await db.query<{ status: string; external_post_id: string }>('SELECT status, external_post_id FROM post_variants')).rows[0]!;
  assert.deepEqual({ ...row }, { status: 'PUBLISHED', external_post_id: '7' });
});

test('a worker killed right after sending does not cause a second post', options, async (t) => {
  const { connect, url } = await database(t);
  const db = await connect();
  await runMigrations(db);
  await addPosts(db, 1, 2);
  const log = path.join(workdir, 'killed.log');
  const first = startWorker(t, url, log, 60_000);
  await until('the first post', () => sentCount(log) === 1);
  first.child.kill('SIGKILL');
  await exited(first.child);
  // Instead of waiting five minutes for its claim to run out.
  await db.query(`UPDATE post_variants SET lease_until = NOW() - interval '1 second' WHERE status = 'PUBLISHING'`);

  const second = startWorker(t, url, log);
  const statuses = async () =>
    (await db.query<{ status: string; last_error: string | null }>('SELECT status, last_error FROM post_variants ORDER BY status')).rows;
  await until('both posts to settle', async () => (await statuses()).every((r) => ['FAILED', 'PUBLISHED'].includes(r.status)));
  assert.equal(sentCount(log), 2, second.output());
  const [failed, published] = await statuses();
  assert.match(failed!.last_error!, /may already be live\. Check X/);
  assert.equal(published!.status, 'PUBLISHED');
});

test('stopping a worker finishes the post being sent and leaves the rest', options, async (t) => {
  const { connect, url } = await database(t);
  const db = await connect();
  await runMigrations(db);
  await addPosts(db, 1, 3);
  const log = path.join(workdir, 'stopped.log');
  const { child, output } = startWorker(t, url, log, 1500);
  await until('the first post', () => sentCount(log) === 1);
  child.kill('SIGTERM');
  assert.equal(await exited(child), 0, output());
  assert.match(output(), /stopped cleanly/);
  assert.equal(sentCount(log), 1);
  const rows = await db.query<{ status: string }>('SELECT status FROM post_variants ORDER BY status');
  assert.deepEqual(rows.rows.map((r) => r.status), ['PUBLISHED', 'QUEUED', 'QUEUED']);
  assert.equal((await db.query('SELECT 1 FROM worker_heartbeats')).rows.length, 0);
});

test('uploads on several connections cannot pass a limit together, and only one person becomes the operator', options, async (t) => {
  const { connect } = await database(t);
  const db = await connect();
  await runMigrations(db);
  const people = await Promise.all(
    Array.from({ length: 6 }, (_, i) => createUserWithWorkspace(db, { email: `p${i}@b.test`, name: 'P', password: 'Password!2026' }))
  );
  assert.equal((await db.query('SELECT 1 FROM users WHERE is_operator')).rows.length, 1);

  const MB = 1024 * 1024;
  const { workspaceId } = people[0]!;
  await db.query('UPDATE workspaces SET storage_quota_bytes = $1 WHERE id = $2', [100 * MB, workspaceId]);
  const others = await Promise.all([connect(), connect(), connect()]);
  const results = await Promise.allSettled(
    Array.from({ length: 24 }, (_, i) => reserveUpload(others[i % 3]!, { workspaceId, uploadId: null, totalBytes: 30 * MB }))
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
  assert.deepEqual(await storageUsage(db, workspaceId), { usedBytes: 90 * MB, quotaBytes: 100 * MB });
});

test('a separate worker refuses the embedded database', async (t) => {
  const { child, output } = startWorker(t, 'pglite://memory', path.join(workdir, 'none.log'));
  assert.equal(await exited(child), 1);
  assert.match(output(), /needs a PostgreSQL DATABASE_URL/);
});

test('a backup restores everything into an empty database, holding back overdue posts', options, async (t) => {
  const source = await database(t);
  const target = await database(t);
  const db = await source.connect();
  await runMigrations(db);
  await addPosts(db, 1, 3);
  await db.exec(`UPDATE posts SET status = 'DRAFT' WHERE id = 'p0-0'; UPDATE post_variants SET status = 'DRAFT', scheduled_at = NULL WHERE id = 'v0-0';
    UPDATE post_variants SET scheduled_at = NOW() + interval '1 day' WHERE id = 'v0-1'`);
  const media = path.join(workdir, 'media');
  fs.mkdirSync(media);
  const bytes = crypto.randomBytes(300_000);
  fs.writeFileSync(path.join(media, 'med_1.mp4'), bytes);
  fs.writeFileSync(path.join(media, 'unfinished.part'), 'x');

  const backup = path.join(workdir, 'backup');
  const restored = path.join(workdir, 'restored');
  const run = (script: string, url: string, dir: string) =>
    execFileSync('sh', [path.join(root, 'scripts', script), backup], { env: { ...process.env, DATABASE_URL: url, MEDIA_DIR: dir }, encoding: 'utf8', stdio: 'pipe' });
  run('backup.sh', source.url, media);
  assert.throws(() => run('backup.sh', source.url, media), /already holds a backup/);
  assert.throws(() => run('restore.sh', source.url, restored), /not empty/);
  assert.match(run('restore.sh', target.url, restored), /1 overdue post/);

  const copy = await target.connect();
  assert.deepEqual(await runMigrations(copy), []);
  const variants = async (from: DbClient) => (await from.query<{ id: string; status: string }>('SELECT id, status FROM post_variants ORDER BY id')).rows;
  assert.deepEqual(await variants(copy), [
    { id: 'v0-0', status: 'DRAFT' }, { id: 'v0-1', status: 'QUEUED' }, { id: 'v0-2', status: 'FAILED' },
  ]);
  for (const table of ['users', 'workspaces', 'workspace_members', 'social_channels', 'posts']) {
    const rows = async (from: DbClient) => (await from.query(`SELECT * FROM ${table} ORDER BY 1, 2`)).rows;
    assert.deepEqual(await rows(copy), await rows(db), table);
  }
  const channel = (await copy.query<ChannelCredentials>('SELECT * FROM social_channels')).rows[0]!;
  assert.equal(decryptSecret(channel.access_token_enc), 't');
  assert.ok(bytes.equals(fs.readFileSync(path.join(restored, 'med_1.mp4'))));
  assert.deepEqual(fs.readdirSync(restored), ['med_1.mp4']);

  fs.appendFileSync(path.join(backup, 'database.dump'), 'x');
  assert.throws(() => run('restore.sh', target.url, restored), /damaged/);
});
