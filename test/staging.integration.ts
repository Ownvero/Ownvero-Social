import assert from 'node:assert/strict';
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { contentSecurityPolicy } from '../src/server/csp';
import { findConfigProblems } from '../src/server/preflight';

Object.assign(process.env, {
  NODE_ENV: 'production',
  DATABASE_URL: 'pglite://memory',
  DEMO_MODE: 'false',
  APP_ORIGIN: 'https://app.test',
  MASTER_KEY: 'aa'.repeat(32),
  X_CLIENT_ID: 'x',
  X_CLIENT_SECRET: 'x',
});
const root = process.cwd();
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-staging-'));
fs.symlinkSync(path.join(root, 'migrations'), path.join(workdir, 'migrations'));
process.chdir(workdir);
test.after(() => fs.rmSync(workdir, { recursive: true, force: true }));

/** Sets variables for one test and puts them back. */
function env(t: test.TestContext, values: Record<string, string | undefined>) {
  const before = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  const apply = (all: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(all)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  apply(values);
  t.after(() => apply(before));
}
const load = async () => ({
  db: await (await import('../src/server/db')).getDb(),
  auth: await import('../src/server/auth'),
  crypto: await import('../src/server/crypto'),
  session: await import('../src/app/api/v1/auth/session/route'),
  workspaces: await import('../src/app/api/v1/workspaces/route'),
  settings: await import('../src/app/api/v1/settings/route'),
  channels: await import('../src/app/api/v1/channels/route'),
  start: await import('../src/app/api/v1/oauth/[provider]/start/route'),
  media: await import('../src/app/api/v1/media/route'),
  file: await import('../src/app/api/v1/media/file/[key]/route'),
});
const request = (method: string, cookie = '', body?: unknown, query = '', headers: Record<string, string> = {}) =>
  new NextRequest(`https://app.test/x${query}`, {
    method,
    headers: { cookie, host: 'app.test', 'x-forwarded-for': `10.0.0.${++visitor % 250}`, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
let visitor = 0;
let people = 0;
async function account() {
  const { db, auth } = await load();
  const user = await auth.createUserWithWorkspace(db, { email: `u${++people}@a.test`, name: 'Test', password: 'Password!2026' });
  const session = await auth.createSession(db, user.userId, user.workspaceId);
  return { ...user, cookie: `${auth.SESSION_COOKIE_NAME}=${session.token}` };
}
const register = async (email: string, extra: object = {}) =>
  (await load()).session.POST(request('POST', '', { action: 'register', email, name: 'Some One', password: 'Password!2026', ...extra }));
const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

async function upload(cookie: string, size: number, extra = '', headers: Record<string, string> = {}, total = size) {
  const { media } = await load();
  const res = await media.POST(
    new NextRequest(`https://app.test/x?filename=a.jpg&type=image/jpeg&total=${total}&offset=0${extra}`, {
      method: 'POST',
      headers: { cookie, 'content-length': String(size), ...headers },
      body: new Uint8Array(size).fill(7),
    })
  );
  return { status: res.status, ...(await res.json()) };
}
async function open(address: string, cookie = '', headers: Record<string, string> = {}) {
  const url = new URL(address, 'https://app.test');
  return (await load()).file.GET(new NextRequest(url, { headers: { cookie, ...headers } }), {
    params: Promise.resolve({ key: url.pathname.split('/').pop()! }),
  });
}
const MB = 1024 * 1024;

// Runs first: it needs a server without any account.
test('the first account on a real server needs the setup code, and later ones cannot use it', async (t) => {
  const { db, session } = await load();
  const state = async () => (await (await session.GET(request('GET'))).json()).signup;
  env(t, { SETUP_CODE: undefined, SIGNUP_MODE: 'invite' });
  assert.equal(await state(), 'setup');
  const unset = await register('stranger@x.test', { setupCode: '' });
  assert.equal(unset.status, 403);
  assert.match((await unset.json()).error, /SETUP_CODE/);
  process.env.SETUP_CODE = 'short';
  assert.equal((await register('stranger@x.test', { setupCode: 'short' })).status, 403);

  process.env.SETUP_CODE = 'correct-horse-battery';
  for (const setupCode of [undefined, '', 'correct-horse-batterx']) {
    assert.equal((await register('stranger@x.test', { setupCode })).status, 403);
  }
  assert.equal((await db.query('SELECT 1 FROM users')).rows.length, 0);

  // Works without an email service, and also when one is set up but the address was mistyped.
  env(t, { RESEND_API_KEY: 'k', EMAIL_FROM: 'a@b.test' });
  const owner = await register('owner@x.test', { setupCode: 'correct-horse-battery' });
  assert.equal(owner.status, 200);
  const me = await (await session.GET(request('GET', cookieOf(owner)))).json();
  assert.equal(me.user.isOperator, true);
  assert.equal(await state(), 'invite');

  assert.equal((await register('second@x.test', { setupCode: 'correct-horse-battery' })).status, 403);
});

test('by invitation, only the invited address gets in, and only the owner of the server adds workspaces', async (t) => {
  const { db, settings, workspaces } = await load();
  env(t, { SIGNUP_MODE: 'invite' });
  const owner = await account();
  await db.query('UPDATE users SET is_operator = TRUE WHERE id = $1', [owner.userId]);
  assert.equal((await register('nobody@x.test')).status, 403);
  assert.equal((await register('nobody@x.test', { inviteToken: 'x'.repeat(27) })).status, 410);

  const invite = await (await settings.POST(request('POST', owner.cookie, { kind: 'invite', email: 'guest@x.test', role: 'ADMIN' }))).json();
  const inviteToken = new URL(invite.inviteUrl).searchParams.get('invite')!;
  assert.equal((await register('thief@x.test', { inviteToken })).status, 403);
  const guest = await register('guest@x.test', { inviteToken });
  assert.equal(guest.status, 200);
  const create = (cookie: string, headers = {}) => workspaces.POST(request('POST', cookie, { name: 'More' }, '', headers));
  assert.equal((await create(cookieOf(guest))).status, 403);
  assert.equal((await create(owner.cookie)).status, 201);

  // Taken out of the only team: signing in no longer gives them a new workspace of their own.
  await db.query(`DELETE FROM workspace_members WHERE user_id = (SELECT id FROM users WHERE email = 'guest@x.test')`);
  const { session } = await load();
  const back = await session.POST(request('POST', '', { action: 'login', email: 'guest@x.test', password: 'Password!2026' }));
  assert.equal(back.status, 403);

  // A misspelt setting closes sign-up. It must not open it.
  process.env.SIGNUP_MODE = 'invites';
  assert.equal((await register('nobody@x.test')).status, 403);
  process.env.SIGNUP_MODE = 'open';
  assert.equal((await register('nobody@x.test')).status, 200);
});

test('a team cannot store more than its limit, counting uploads that are still running', async (t) => {
  const { db, media, workspaces } = await load();
  env(t, { WORKSPACE_STORAGE_QUOTA_MB: '10' });
  const a = await account();
  const b = await account();
  const first = await upload(a.cookie, 4 * MB);
  assert.equal(first.status, 201);
  const storage = async (cookie: string) => (await (await media.GET(request('GET', cookie))).json()).storage;
  assert.deepEqual(await storage(a.cookie), { usedBytes: 4 * MB, quotaBytes: 10 * MB });

  // Five uploads of 4 MB begin at the same moment, and there is room for one.
  const started = await Promise.all(Array.from({ length: 5 }, () => upload(a.cookie, 1 * MB, '', {}, 4 * MB)));
  assert.deepEqual(started.map((r) => r.status).sort(), [202, 413, 413, 413, 413]);
  assert.match(started.find((r) => r.status === 413)!.error, /your team uses 8 MB of its 10 MB/);
  const running = started.find((r) => r.status === 202)!;

  // Announced as small and then sent as large.
  const grown = await upload(a.cookie, 1 * MB, `&uploadId=${running.uploadId}`, {}, 40 * MB);
  assert.equal(grown.status, 400);
  // Another team has its own allowance and cannot touch this upload.
  assert.equal((await upload(b.cookie, 1 * MB, `&uploadId=${running.uploadId}`, {}, 4 * MB)).status, 409);
  assert.equal((await upload(b.cookie, 4 * MB)).status, 201);

  // Given up, refused at the start, or deleted: the space comes back.
  await media.DELETE(request('DELETE', b.cookie, undefined, `?uploadId=${running.uploadId}`));
  assert.equal((await storage(a.cookie)).usedBytes, 8 * MB);
  await media.DELETE(request('DELETE', a.cookie, undefined, `?uploadId=${running.uploadId}`));
  // Too large for a photo, which is only noticed after its space was set aside.
  process.env.WORKSPACE_STORAGE_QUOTA_MB = '100';
  assert.equal((await upload(a.cookie, 1 * MB, '', {}, 60 * MB)).status, 413);
  process.env.WORKSPACE_STORAGE_QUOTA_MB = '10';
  assert.equal((await storage(a.cookie)).usedBytes, 4 * MB);
  await media.DELETE(request('DELETE', a.cookie, undefined, `?id=${first.asset.id}`));
  assert.equal((await storage(a.cookie)).usedBytes, 0);

  // One team can have its own limit.
  await db.query('UPDATE workspaces SET storage_quota_bytes = $1 WHERE id = $2', [1 * MB, a.workspaceId]);
  assert.equal((await upload(a.cookie, 2 * MB)).status, 413);
  // A typo refuses uploads instead of removing the limit.
  process.env.WORKSPACE_STORAGE_QUOTA_MB = '10GB';
  assert.equal((await upload(b.cookie, 1 * MB)).status, 500);
  assert.ok(findConfigProblems().some((p) => /WORKSPACE_STORAGE_QUOTA_MB/.test(p)));
  delete process.env.WORKSPACE_STORAGE_QUOTA_MB;
  assert.equal((await storage(b.cookie)).quotaBytes, null);

  // The limit is per workspace, so their number is limited too.
  env(t, { MAX_WORKSPACES_PER_USER: '3' });
  const made = await Promise.all(Array.from({ length: 6 }, () => workspaces.POST(request('POST', b.cookie, { name: 'More' }))));
  assert.equal(made.filter((r) => r.status === 201).length, 2);
});

test('an upload that began before the update can still be finished', async (t) => {
  const { db } = await load();
  env(t, { WORKSPACE_STORAGE_QUOTA_MB: '10' });
  const a = await account();
  const begun = await upload(a.cookie, 1 * MB, '', {}, 2 * MB);
  await db.query('DELETE FROM media_uploads');
  assert.equal((await upload(a.cookie, 1 * MB, `&uploadId=${begun.uploadId}`, {}, 2 * MB)).status, 202);
});

test('a file opens for its team or with a signed link, and for nobody else', async (t) => {
  const { db, settings } = await load();
  const mine = await account();
  const theirs = await account();
  const { asset } = await upload(mine.cookie, 1000);
  assert.match(asset.public_url, /^\/api\/v1\/media\/file\/med_\w+\.jpg$/);
  assert.equal(asset.storage_key, undefined);

  assert.equal((await open(asset.public_url)).status, 404);
  assert.equal((await open(asset.public_url, theirs.cookie)).status, 404);
  const own = await open(asset.public_url, mine.cookie, { range: 'bytes=0-9' });
  assert.equal(own.status, 206);
  assert.equal((await own.arrayBuffer()).byteLength, 10);
  assert.match(own.headers.get('cache-control')!, /private/);
  const etag = own.headers.get('etag')!;
  assert.equal((await open(asset.public_url, mine.cookie, { 'if-none-match': etag })).status, 304);
  assert.equal((await open(asset.public_url, '', { 'if-none-match': etag })).status, 404);

  // An API client gets a link that works anywhere, for an hour.
  const { key } = await (await settings.POST(request('POST', mine.cookie, { kind: 'api_key', name: 'Key' }))).json();
  const viaApi = (await upload('', 1000, '', { 'x-api-key': key })).asset;
  const left = Date.parse(viaApi.public_url_expires_at) - Date.now();
  assert.ok(left > 59 * 60_000 && left <= 60 * 60_000);
  assert.ok(viaApi.public_url.startsWith('https://app.test/'));
  assert.equal((await open(viaApi.public_url)).status, 200);

  const changed = (edit: (u: URL) => void) => {
    const u = new URL(viaApi.public_url);
    edit(u);
    return open(u.toString());
  };
  assert.equal((await changed((u) => u.searchParams.set('expires', String(Number(u.searchParams.get('expires')) + 1)))).status, 403);
  assert.equal((await changed((u) => (u.pathname = asset.public_url))).status, 403);
  assert.equal((await changed((u) => u.searchParams.set('signature', ''))).status, 403);
  assert.equal((await changed((u) => u.searchParams.delete('signature'))).status, 404);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 61 * 60_000 });
  assert.equal((await open(viaApi.public_url)).status, 403);
  t.mock.timers.reset();

  // Links made with the old key live on while MASTER_KEY is being changed, and end when it is dropped.
  env(t, { MASTER_KEY: 'bb'.repeat(32), MASTER_KEY_PREVIOUS: 'aa'.repeat(32) });
  assert.equal((await open(viaApi.public_url)).status, 200);
  delete process.env.MASTER_KEY_PREVIOUS;
  assert.equal((await open(viaApi.public_url)).status, 403);
  await db.query('DELETE FROM social_channels');
});

test('platforms get a fresh link for each attempt that they can really fetch', async (t) => {
  const { db, crypto } = await load();
  const { processDueVariants } = await import('../src/server/scheduler');
  const a = await account();
  const { asset } = await upload(a.cookie, 1000);
  await db.query(
    `INSERT INTO social_channels (id, workspace_id, provider, external_account_id, username, display_name, connection_mode, status, access_token_enc)
     VALUES ('ch', $1, 'facebook', 'page', 'u', 'U', 'live', 'CONNECTED', $2)`,
    [a.workspaceId, crypto.encryptSecret('t')]
  );
  await db.query(`INSERT INTO posts (id, workspace_id, title, global_content, status) VALUES ('p', $1, 't', 'c', 'QUEUED')`, [a.workspaceId]);
  await db.query(
    `INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, items, status, scheduled_at)
     VALUES ('v', 'p', $1, 'ch', 'facebook', 'POST', $2::jsonb, 'QUEUED', NOW())`,
    [a.workspaceId, JSON.stringify([{ id: 's', text: 'Hi', mediaIds: [asset.id] }])]
  );
  let given = '';
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    given = JSON.parse(String(init.body)).url;
    // What Facebook does: no cookie, only the link.
    assert.equal((await open(given)).status, 200);
    return Response.json({ id: '1', post_id: '2' });
  });
  await processDueVariants(db, { skipWebhooks: true });
  const row = (await db.query<{ status: string; last_error: string }>(`SELECT status, last_error FROM post_variants WHERE id = 'v'`)).rows[0]!;
  assert.equal(row.status, 'PUBLISHED', row.last_error);
  const seconds = Number(new URL(given).searchParams.get('expires')) - Date.now() / 1000;
  assert.ok(seconds > 7000 && seconds <= 7200);
  await db.query('DELETE FROM social_channels');
});

test('with object storage the bucket stays private: members are sent to a short link, platforms get a longer one', async (t) => {
  const objects = new Map<string, Buffer>();
  const asked: URL[] = [];
  const bucket = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://s3.test');
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'PUT') objects.set(url.pathname, Buffer.concat(chunks));
      else asked.push(url);
      // A private bucket refuses anything without a signature.
      const allowed = req.method === 'PUT' ? req.headers.authorization : url.searchParams.get('X-Amz-Signature');
      res.writeHead(allowed && objects.has(url.pathname) ? 200 : 403).end(allowed ? objects.get(url.pathname) : 'AccessDenied');
    });
  });
  await new Promise<void>((r) => bucket.listen(0, '127.0.0.1', r));
  t.after(() => bucket.close());
  env(t, {
    S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'id', S3_SECRET_ACCESS_KEY: 'secret', S3_REGION: 'us-east-1',
    // An address, so the bucket goes into the path rather than in front of the host name.
    S3_ENDPOINT: `http://127.0.0.1:${(bucket.address() as AddressInfo).port}`,
  });
  const { signedMediaUrl, openMediaForUpload, PLATFORM_LINK_SECONDS } = await import('../src/server/media');
  const a = await account();
  const b = await account();
  const { asset, status } = await upload(a.cookie, 1000);
  assert.equal(status, 201);
  assert.match(asset.public_url, /^\/api\/v1\/media\/file\/med_/);
  assert.equal((await open(asset.public_url, b.cookie)).status, 404);
  assert.equal((await open(asset.public_url)).status, 404);
  const sent = await open(asset.public_url, a.cookie);
  assert.equal(sent.status, 302);
  const target = new URL(sent.headers.get('location')!);
  assert.equal(target.searchParams.get('X-Amz-Expires'), '300');
  assert.equal((await fetch(target)).status, 200);
  assert.equal((await fetch(`${target.origin}${target.pathname}`)).status, 403);

  const { db } = await load();
  const { storage_key } = (await db.query<{ storage_key: string }>('SELECT storage_key FROM media_assets WHERE id = $1', [asset.id])).rows[0]!;
  const forPlatform = await signedMediaUrl({ storageDriver: 's3', storageKey: storage_key }, PLATFORM_LINK_SECONDS);
  assert.equal(new URL(forPlatform).searchParams.get('X-Amz-Expires'), '7200');
  const source = await openMediaForUpload(forPlatform);
  assert.equal(source.size, 1000);
  await source.close();
});

test('a webhook cannot reach the private network by changing its address after the check', async (t) => {
  const { db, crypto } = await load();
  const { dispatchWorkspaceWebhooks } = await import('../src/server/webhooks');
  const a = await account();
  let reached = 0;
  const inside = http.createServer((_req, res) => {
    reached++;
    res.end('internal secret');
  });
  await new Promise<void>((r) => inside.listen(0, '127.0.0.1', r));
  t.after(() => inside.close());
  const { port } = inside.address() as AddressInfo;
  // Public when it is checked, private when the connection is made.
  t.mock.method(dnsPromises, 'lookup', async () => [{ address: '93.184.215.14', family: 4 }]);
  t.mock.method(dns, 'lookup', (_h: string, o: { all?: boolean }, done: (...a: unknown[]) => void) =>
    o.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)
  );
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await db.query(`INSERT INTO webhooks (id, workspace_id, name, url, secret_enc, events) VALUES ('wh1', $1, 'h', $2, $3, '["*"]')`, [
    a.workspaceId, `http://rebind.test:${port}/`, crypto.encryptSecret('s'),
  ]);
  await dispatchWorkspaceWebhooks(db, a.workspaceId, 'post.published', {});
  assert.equal(reached, 0);
  const delivery = await db.query<{ response_status: number; response_body: string }>('SELECT response_status, response_body FROM webhook_deliveries');
  assert.equal(delivery.rows[0]!.response_status, 0);
  assert.match(delivery.rows[0]!.response_body, /private network/);

  // The same call goes through once the operator allows it, so the refusal above is the check at work.
  env(t, { ALLOW_PRIVATE_NETWORK_URLS: 'true' });
  await dispatchWorkspaceWebhooks(db, a.workspaceId, 'post.published', {});
  assert.equal(reached, 1);
});

test('receivers that never finish cost one short wait and no memory', async (t) => {
  const { db, crypto, settings } = await load();
  const { dispatchWorkspaceWebhooks } = await import('../src/server/webhooks');
  env(t, { ALLOW_PRIVATE_NETWORK_URLS: 'true' });
  const a = await account();
  let sentBytes = 0;
  const bad = http.createServer((req, res) => {
    if (req.url === '/silent') return;
    res.writeHead(200);
    if (req.url === '/drip') {
      drip = setInterval(() => res.write('x'), 50);
      return;
    }
    const pump = () => {
      while (!res.destroyed && res.write(Buffer.alloc(65536, 65))) sentBytes += 65536;
      if (!res.destroyed) res.once('drain', pump);
    };
    pump();
  });
  let drip: NodeJS.Timeout | undefined;
  await new Promise<void>((r) => bad.listen(0, '127.0.0.1', r));
  t.after(() => (clearInterval(drip), bad.closeAllConnections(), bad.close()));
  const origin = `http://127.0.0.1:${(bad.address() as AddressInfo).port}`;
  for (const [i, p] of ['endless', 'silent', 'drip', 'silent'].entries()) {
    await db.query(`INSERT INTO webhooks (id, workspace_id, name, url, secret_enc, events) VALUES ($4, $1, 'h', $2, $3, '["*"]')`, [
      a.workspaceId, `${origin}/${p}`, crypto.encryptSecret('s'), `slow${i}`,
    ]);
  }
  const began = Date.now();
  assert.equal(await dispatchWorkspaceWebhooks(db, a.workspaceId, 'post.published', {}), 4);
  assert.ok(Date.now() - began < 8000, `${Date.now() - began} ms`);
  assert.ok(sentBytes < 8 * MB, `${sentBytes} bytes`);
  const rows = await db.query<{ webhook_id: string; response_status: number; response_body: string }>(
    `SELECT webhook_id, response_status, response_body FROM webhook_deliveries WHERE workspace_id = $1 ORDER BY webhook_id`, [a.workspaceId]
  );
  assert.deepEqual(rows.rows.map((r) => r.response_status), [200, 0, 0, 0]);
  assert.equal(rows.rows[0]!.response_body.length, 500);
  assert.match(rows.rows[1]!.response_body, /did not answer in time/);

  const add = () => settings.POST(request('POST', a.cookie, { kind: 'webhook', name: 'More', url: 'https://hooks.test/', events: ['*'] }));
  for (let i = 4; i < 20; i++) assert.equal((await add()).status, 201);
  assert.equal((await add()).status, 409);
});

test('a platform reply that never ends is cut off', async (t) => {
  const { fetchJsonOrThrow } = await import('../src/server/providers/types');
  let pulled = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ pull: (c) => (pulled++, c.enqueue(new Uint8Array(1 * MB))) })));
  await assert.rejects(fetchJsonOrThrow('https://pds.test/x'), /unexpectedly large/);
  assert.ok(pulled < 15);
});

test('MASTER_KEY can be changed without losing a login', async (t) => {
  const { db, crypto } = await load();
  const { rotateStoredSecrets } = await import('../src/server/rotate-key');
  await db.exec('DELETE FROM webhooks; DELETE FROM social_channels');
  const a = await account();
  await db.query(
    `INSERT INTO social_channels (id, workspace_id, provider, external_account_id, username, display_name, connection_mode, status, access_token_enc, refresh_token_enc)
     VALUES ('k', $1, 'x', 'k', 'u', 'U', 'live', 'CONNECTED', $2, $3)`,
    [a.workspaceId, crypto.encryptSecret('access'), crypto.encryptSecret('refresh')]
  );
  await db.query(`INSERT INTO webhooks (id, workspace_id, name, url, secret_enc) VALUES ('k', $1, 'h', 'https://a.test', $2)`, [a.workspaceId, crypto.encryptSecret('hook')]);
  const read = async () => {
    const c = (await db.query<{ a: string; r: string }>(`SELECT access_token_enc AS a, refresh_token_enc AS r FROM social_channels WHERE id = 'k'`)).rows[0]!;
    const w = (await db.query<{ s: string }>(`SELECT secret_enc AS s FROM webhooks WHERE id = 'k'`)).rows[0]!;
    return [c.a, c.r, w.s].map((v) => crypto.decryptSecret(v));
  };

  // Both keys work while it is under way.
  env(t, { MASTER_KEY: 'cc'.repeat(32), MASTER_KEY_PREVIOUS: 'aa'.repeat(32) });
  assert.deepEqual(await read(), ['access', 'refresh', 'hook']);
  assert.deepEqual(await rotateStoredSecrets(db, { dryRun: true }), { total: 3, changed: 3 });
  // One value that neither key opens stops everything, so the old key is not thrown away too early.
  const saved = (await db.query<{ s: string }>(`SELECT secret_enc AS s FROM webhooks WHERE id = 'k'`)).rows[0]!.s;
  await db.query(`UPDATE webhooks SET secret_enc = 'v1:AAAA:AAAA:AAAA' WHERE id = 'k'`);
  await assert.rejects(rotateStoredSecrets(db, { dryRun: false }), /webhooks k cannot be read/);
  await db.query(`UPDATE webhooks SET secret_enc = $1 WHERE id = 'k'`, [saved]);
  assert.deepEqual(await rotateStoredSecrets(db, { dryRun: false }), { total: 3, changed: 3 });
  assert.deepEqual(await rotateStoredSecrets(db, { dryRun: false }), { total: 3, changed: 0 });

  delete process.env.MASTER_KEY_PREVIOUS;
  assert.deepEqual(await read(), ['access', 'refresh', 'hook']);
  process.env.MASTER_KEY = 'aa'.repeat(32);
  await assert.rejects(read());
});

test('with real platforms switched off, nothing connects, renews or posts', async (t) => {
  const { db, channels, start, crypto } = await load();
  const { processDueVariants } = await import('../src/server/scheduler');
  const { renewExpiringLogins } = await import('../src/server/channel-token');
  env(t, { LIVE_PLATFORMS: 'off', ALLOW_SANDBOX_CHANNELS: 'true' });
  let called = 0;
  t.mock.method(globalThis, 'fetch', async () => (called++, Response.json({})));
  const a = await account();
  const connect = (body: object) => channels.POST(request('POST', a.cookie, body));
  const token = { kind: 'direct-token', provider: 'x', externalAccountId: '1', username: 'u', displayName: 'U', accessToken: 't' };
  assert.equal((await connect({ kind: 'bluesky', handle: 'a.test', appPassword: 'abcd' })).status, 400);
  assert.equal((await connect(token)).status, 400);
  assert.equal((await start.GET(request('GET', a.cookie), { params: Promise.resolve({ provider: 'x' }) })).status, 400);
  assert.equal((await connect({ kind: 'sandbox', provider: 'x', username: 'practice' })).status, 201);
  const list = await (await channels.GET(request('GET', a.cookie))).json();
  assert.equal(list.practiceChannels, true);
  assert.ok(list.readiness.every((p: { configured: boolean; authKind: string }) => !p.configured && p.authKind === 'oauth2'));

  // A live channel that arrived some other way, for example in a copied database.
  await db.query(
    `INSERT INTO social_channels (id, workspace_id, provider, external_account_id, username, display_name, connection_mode, status, access_token_enc, refresh_token_enc, token_expires_at)
     VALUES ('live', $1, 'threads', 'l', 'u', 'U', 'live', 'CONNECTED', $2, $2, NOW() + INTERVAL '2 days')`,
    [a.workspaceId, crypto.encryptSecret('t')]
  );
  const practice = (await db.query<{ id: string }>(`SELECT id FROM social_channels WHERE workspace_id = $1 AND connection_mode = 'sandbox'`, [a.workspaceId])).rows[0]!.id;
  for (const [id, channel, provider] of [['off1', 'live', 'threads'], ['off2', practice, 'x']] as const) {
    await db.query(`INSERT INTO posts (id, workspace_id, title, global_content, status) VALUES ($2, $1, 't', 'c', 'QUEUED')`, [a.workspaceId, id]);
    await db.query(
      `INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, items, status, scheduled_at)
       VALUES ($2, $2, $1, $3, $4, 'POST', '[{"id":"s","text":"Hi","mediaIds":[]}]', 'QUEUED', NOW())`,
      [a.workspaceId, id, channel, provider]
    );
  }
  assert.equal(await renewExpiringLogins(db), 0);
  await processDueVariants(db, { skipWebhooks: true });
  const rows = await db.query<{ id: string; status: string; last_error: string | null }>(`SELECT id, status, last_error FROM post_variants WHERE id LIKE 'off%' ORDER BY id`);
  assert.deepEqual(rows.rows.map((r) => r.status), ['FAILED', 'PUBLISHED']);
  assert.match(rows.rows[0]!.last_error!, /LIVE_PLATFORMS=off/);
  assert.equal(called, 0);
});

test('the page policy lets only the server\'s own scripts run', (t) => {
  const policy = contentSecurityPolicy('abc', false);
  assert.match(policy, /script-src 'self' 'nonce-abc' 'strict-dynamic';/);
  assert.doesNotMatch(policy.match(/script-src[^;]*/)![0], /unsafe/);
  for (const rule of ["object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'"]) assert.ok(policy.includes(rule));
  env(t, { S3_BUCKET: 'b', S3_ENDPOINT: 'https://acc.r2.example.test' });
  assert.match(contentSecurityPolicy('abc', false), /media-src 'self' blob: https:\/\/acc\.r2\.example\.test/);
});

test('staging shares nothing with production, and nothing goes out by itself', () => {
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8').replace(/^\s*#.*$/gm, '');
  const names = (yaml: string) => [...yaml.matchAll(/^\s*(?:- )?(?:name|databaseName|user): (\S+)$/gm)].map((m) => m[1]!);
  const staging = read('render.staging.yaml');
  const production = names(read('render.yaml'));
  assert.ok(production.length >= 5);
  for (const name of names(staging)) {
    assert.match(name, /staging/);
    assert.ok(!production.includes(name), name);
  }
  const value = (key: string) => staging.match(new RegExp(`- key: ${key}\\n\\s+(.+)`))?.[1];
  for (const key of ['MASTER_KEY', 'SETUP_CODE']) assert.equal(value(key), 'generateValue: true');
  assert.equal(value('SIGNUP_MODE'), 'value: invite');
  assert.equal(value('LIVE_PLATFORMS'), 'value: "off"');
  assert.equal(value('DEMO_MODE'), 'value: "false"');
  assert.equal(value('APP_ENVIRONMENT'), 'value: staging');
  // Without a region Render picks Oregon, and the service could not reach its database.
  assert.deepEqual(staging.match(/region: \S+/g), ['region: frankfurt', 'region: frankfurt']);
  assert.match(staging, /autoDeployTrigger: "off"/);
  assert.match(staging, /ipAllowList: \[\]/);
  assert.doesNotMatch(staging, /CLIENT_|APP_SECRET|TOKEN|RESEND/);
});
