import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { uploadMedia } from '../src/components/uploadMedia';
import { isPublicAddress } from '../src/server/net-guard';

process.env.DATABASE_URL = 'pglite://memory';
process.env.DEMO_MODE = 'false';
process.env.APP_ORIGIN = 'https://app.test';
process.env.X_CLIENT_ID = process.env.X_CLIENT_SECRET = 'x';
const migrations = path.resolve('migrations');
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-sec-'));
fs.symlinkSync(migrations, path.join(workdir, 'migrations'));
process.chdir(workdir);
test.after(() => fs.rmSync(workdir, { recursive: true, force: true }));

const load = async () => ({
  db: await (await import('../src/server/db')).getDb(),
  auth: await import('../src/server/auth'),
  crypto: await import('../src/server/crypto'),
  session: await import('../src/app/api/v1/auth/session/route'),
  channels: await import('../src/app/api/v1/channels/route'),
  settings: await import('../src/app/api/v1/settings/route'),
  start: await import('../src/app/api/v1/oauth/[provider]/start/route'),
  callback: await import('../src/app/api/v1/oauth/[provider]/callback/route'),
  media: await import('../src/app/api/v1/media/route'),
});
let people = 0;
async function account() {
  const { db, auth } = await load();
  const user = await auth.createUserWithWorkspace(db, { email: `u${++people}@a.test`, name: 'Test', password: 'Password!2026' });
  const session = await auth.createSession(db, user.userId, user.workspaceId);
  return { ...user, cookie: `${auth.SESSION_COOKIE_NAME}=${session.token}` };
}
const request = (method: string, cookie = '', body?: unknown, query = '') =>
  new NextRequest(`https://app.test/x${query}`, {
    method,
    headers: { cookie, host: 'app.test' },
    ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  });

test('an oversized or broken request is refused without being read into memory', async () => {
  const { session } = await load();
  let pulled = 0;
  const flood = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(64 * 1024));
    },
  });
  const res = await session.POST(
    new NextRequest('https://app.test/x', { method: 'POST', body: flood, duplex: 'half' } as ConstructorParameters<typeof NextRequest>[1])
  );
  assert.equal(res.status, 413);
  assert.ok(pulled < 40, `read ${pulled} pieces`);
  assert.equal((await session.POST(request('POST', '', '{oops'))).status, 400);
});

test('only public internet addresses count as public', () => {
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense',
  ]) assert.equal(isPublicAddress(ip), false, ip);
});

test('a Bluesky server or webhook on a private network is never called', async (t) => {
  const { channels, settings, db } = await load();
  const { cookie } = await account();
  const fetched: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => (fetched.push(String(url)), Response.json({ secret: 'internal' }, { status: 400 })));
  for (const serviceUrl of ['http://127.0.0.1:5432', 'https://127.0.0.1', 'https://localhost', 'https://[::1]', 'https://2130706433', 'https://user:pw@8.8.8.8', 'file:///etc/passwd']) {
    const res = await channels.POST(request('POST', cookie, { kind: 'bluesky', handle: 'a.test', appPassword: 'abcd', serviceUrl }));
    assert.equal(res.status, 400, serviceUrl);
    assert.doesNotMatch(await res.text(), /internal/);
    const hook = await settings.POST(request('POST', cookie, { kind: 'webhook', name: 'Hook', url: serviceUrl, events: ['*'] }));
    assert.equal(hook.status, 400, serviceUrl);
  }
  // Saved by an earlier version, before the check existed.
  const { dispatchWorkspaceWebhooks } = await import('../src/server/webhooks');
  const { encryptSecret } = (await load()).crypto;
  const other = await account();
  await db.query(`INSERT INTO webhooks (id, workspace_id, name, url, secret_enc, events) VALUES ('wh', $1, 'h', 'http://127.0.0.1:9/', $2, '["*"]')`, [
    other.workspaceId, encryptSecret('s'),
  ]);
  await dispatchWorkspaceWebhooks(db, other.workspaceId, 'post.published', {});
  assert.deepEqual(fetched, []);

  // The usual server is still used, and a wrong password is explained without repeating the reply.
  const wrong = await channels.POST(request('POST', cookie, { kind: 'bluesky', handle: 'a.test', appPassword: 'abcd' }));
  assert.match((await wrong.json()).error, /app password/);
  assert.deepEqual(fetched, ['https://bsky.social/xrpc/com.atproto.server.createSession']);
});

test('only the person who started a connection can finish it, once', async (t) => {
  const { start, callback, db } = await load();
  const attacker = await account();
  const victim = await account();
  let exchanges = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (String(url).includes('/oauth2/token')) exchanges++;
    return Response.json({ access_token: 't', refresh_token: 'r', expires_in: 7200, data: { id: '9', username: 'victim', name: 'V' } });
  });
  const params = { params: Promise.resolve({ provider: 'x' }) };
  const begin = async (cookie: string) => {
    const { url } = await (await start.GET(request('GET', cookie, undefined, '?format=json'), params)).json();
    return new URL(url).searchParams.get('state')!;
  };
  const finish = async (cookie: string, state: string) => {
    const res = await callback.GET(request('GET', cookie, undefined, `?code=c&state=${state}`), params);
    return new URL(res.headers.get('location')!).searchParams;
  };
  const state = await begin(attacker.cookie);
  assert.match((await finish(victim.cookie, state)).get('oauthError')!, /started by someone else/);
  assert.match((await finish('', state)).get('oauthError')!, /Sign in at https:\/\/app\.test/);
  assert.equal(exchanges, 0);

  // Refused attempts do not use up the real one. Sent twice at the same moment, it still counts once.
  const both = await Promise.all([finish(attacker.cookie, state), finish(attacker.cookie, state)]);
  assert.equal(both.filter((p) => p.get('connected') === 'x').length, 1);
  assert.equal(exchanges, 1);
  const owners = await db.query<{ workspace_id: string }>(`SELECT workspace_id FROM social_channels WHERE provider = 'x'`);
  assert.deepEqual(owners.rows, [{ workspace_id: attacker.workspaceId }]);

  // Removed from the team while the platform's window was open.
  const late = await begin(victim.cookie);
  await db.query(`UPDATE workspace_members SET role = 'VIEWER' WHERE user_id = $1`, [victim.userId]);
  assert.ok((await finish(victim.cookie, late)).get('oauthError'));
});

test('practice channels cannot be created in production by importing a token', async () => {
  const { channels } = await load();
  const { cookie } = await account();
  const body = { kind: 'direct-token', provider: 'x', externalAccountId: '1', username: 'u', displayName: 'U', accessToken: 't' };
  assert.equal((await channels.POST(request('POST', cookie, { ...body, connectionMode: 'sandbox' }))).status, 403);
  assert.equal((await channels.POST(request('POST', cookie, body))).status, 201);
});

test('an upload survives lost replies and a closed tab, and stays inside its team', async (t) => {
  const { media, db } = await load();
  const mine = await account();
  const theirs = await account();
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
  });
  t.after(() => Reflect.deleteProperty(globalThis, 'localStorage'));

  let cookie = mine.cookie;
  let post = 0;
  let sentBytes = 0;
  /** What goes wrong on each POST, in order. "lost": the server got it but the reply never arrived. */
  let script: Array<'lost' | 'down' | undefined> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit = {}) => {
    const what = init.method === 'POST' ? script[post++] : undefined;
    if (what === 'down') throw new TypeError('network');
    const body = init.body ? new Uint8Array(await (init.body as Blob).arrayBuffer()) : undefined;
    sentBytes += body?.byteLength ?? 0;
    const req = new NextRequest(`https://app.test${url}`, {
      method: init.method ?? 'GET',
      headers: { cookie, ...(body ? { 'content-length': String(body.byteLength), 'content-type': 'application/octet-stream' } : {}) },
      ...(body ? { body } : {}),
    });
    const res = await (init.method === 'POST' ? media.POST(req) : media.GET(req));
    if (what === 'lost') throw new TypeError('network');
    return res;
  });
  const bytes = new Uint8Array(10 * 1024 * 1024 + 5).map((_, i) => (i * 7 + (i >> 9)) & 255);
  const file = new File([bytes], 'clip.mp4', { type: 'video/mp4', lastModified: 1 });
  const stored = async (id: string) => {
    const row = (await db.query<{ storage_key: string; workspace_id: string }>('SELECT storage_key, workspace_id FROM media_assets WHERE id = $1', [id])).rows[0]!;
    assert.ok(Buffer.from(bytes).equals(fs.readFileSync(path.join('.data/media', row.storage_key))));
    return row;
  };
  const count = async () => Number((await db.query<{ n: string }>('SELECT COUNT(*)::text AS n FROM media_assets')).rows[0]!.n);

  // The middle and the last reply are lost: still one intact file.
  script = [undefined, 'lost', undefined, 'lost'];
  const first = await uploadMedia(file, 'Uploads', undefined, [0, 0]);
  await stored(first.id);
  assert.equal(await count(), 1);
  assert.deepEqual(fs.readdirSync('.data/media').filter((n) => n.endsWith('.part')), []);

  // The connection stays down until the page gives up.
  post = 0;
  script = [undefined, undefined, 'down', 'down', 'down'];
  await assert.rejects(uploadMedia(file, 'Uploads', undefined, [0, 0]), /Choose the same file again to carry on from 80%/);
  const saved = [...store.values()][0]!;
  // Another team cannot see or add to it.
  assert.equal((await media.GET(request('GET', theirs.cookie, undefined, `?uploadId=${saved}`))).status, 404);
  post = 0;
  script = [];
  sentBytes = 0;
  const progress: number[] = [];
  const second = await uploadMedia(file, 'Uploads', (p) => progress.push(p), [0]);
  assert.equal(progress[0], 80);
  assert.equal(sentBytes, bytes.byteLength - 8 * 1024 * 1024);
  await stored(second.id);
  assert.equal(store.size, 0);
  assert.equal(await count(), 2);

  // A remembered upload that is gone, or belongs to another team, starts from the beginning.
  store.set(`ovp-upload:clip.mp4:${bytes.byteLength}:1`, second.id);
  cookie = theirs.cookie;
  const third = await uploadMedia(file, 'Uploads', undefined, [0]);
  assert.equal((await stored(third.id)).workspace_id, theirs.workspaceId);
});
