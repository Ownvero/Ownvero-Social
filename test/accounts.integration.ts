import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL = 'pglite://memory';
process.env.DEMO_MODE = 'false';
process.env.APP_ORIGIN = 'https://app.test';

const sent: Array<{ to: string; subject: string; text: string }> = [];
let mailWorks = true;
globalThis.fetch = (async (url: string, init: RequestInit) => {
  assert.equal(url, 'https://api.resend.com/emails');
  const body = JSON.parse(init.body as string);
  if (mailWorks) sent.push({ to: body.to[0], subject: body.subject, text: body.text });
  return new Response('{}', { status: mailWorks ? 200 : 403 });
}) as typeof fetch;

const PASSWORD = 'Password!2026';
const load = async () => ({
  db: await (await import('../src/server/db')).getDb(),
  session: await import('../src/app/api/v1/auth/session/route'),
  password: await import('../src/app/api/v1/auth/password/route'),
  invite: await import('../src/app/api/v1/auth/invite/route'),
  settings: await import('../src/app/api/v1/settings/route'),
  post: await import('../src/app/api/v1/posts/[id]/route'),
});
type Body = Record<string, unknown>;
const request = (method: string, body?: Body, opts: { cookie?: string; ip?: string; query?: string; key?: string } = {}) =>
  new NextRequest(`http://localhost/x${opts.query ?? ''}`, {
    method,
    headers: { cookie: opts.cookie ?? '', 'x-forwarded-for': opts.ip ?? '10.0.0.1', 'x-api-key': opts.key ?? '' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const cookieOf = (res: Response) => res.headers.get('set-cookie')?.split(';')[0] ?? '';
const tokenIn = (text: string, kind: string) => new URL(text.match(/https:\S+/)![0]).searchParams.get(kind)!;
const waitForMail = async (count: number) => {
  for (let i = 0; i < 100 && sent.length < count; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, count);
};
const emailOn = (on: boolean) => {
  process.env.RESEND_API_KEY = on ? 'k' : '';
  process.env.EMAIL_FROM = on ? 'A <a@app.test>' : '';
};

beforeEach(async () => {
  const { db } = await load();
  await db.exec('DELETE FROM rate_limits; DELETE FROM workspaces; DELETE FROM users;');
  sent.length = 0;
  mailWorks = true;
  emailOn(false);
});

const register = async (email: string, extra: Body = {}) =>
  (await load()).session.POST(request('POST', { action: 'register', email, name: 'Some One', password: PASSWORD, ...extra }));
const login = async (email: string, password = PASSWORD, extra: Body = {}, ip?: string) =>
  (await load()).session.POST(request('POST', { action: 'login', email, password, ...extra }, { ip }));
const me = async (cookie: string) => (await (await load()).session.GET(request('GET', undefined, { cookie }))).json();

test('password guessing is stopped, without letting a stranger lock the owner out', async () => {
  await register('owner@a.test');
  // All at once, so a limit that checks before counting would be beaten.
  const guesses = await Promise.all(Array.from({ length: 14 }, () => login('owner@a.test', 'wrong-password', {}, '6.6.6.6')));
  assert.equal(guesses.filter((r) => r.status === 401).length, 10);
  assert.equal(guesses.filter((r) => r.status === 429).length, 4);
  assert.equal((await login('OWNER@a.test', PASSWORD, {}, '6.6.6.6')).status, 429);
  assert.equal((await login('owner@a.test', PASSWORD, {}, '7.7.7.7')).status, 200);
  // Signing in correctly many times is never counted as guessing.
  for (let i = 0; i < 12; i++) assert.equal((await login('owner@a.test', PASSWORD, {}, '7.7.7.7')).status, 200);
  // Guessing from many addresses hits the account's own limit.
  const { db } = await load();
  await db.query(`UPDATE rate_limits SET count = 100 WHERE key LIKE 'loginAccount:%'`);
  assert.equal((await login('owner@a.test', 'wrong-password', {}, '8.8.8.8')).status, 429);
  await db.query(`UPDATE rate_limits SET resets_at = NOW() - INTERVAL '1 second'`);
  assert.equal((await login('owner@a.test', PASSWORD, {}, '6.6.6.6')).status, 200);
});

test('with email on, an address must be confirmed by someone who knows the password', async () => {
  emailOn(true);
  const res = await register('new@a.test');
  assert.equal(res.status, 202);
  assert.equal(cookieOf(res), '');
  assert.equal(sent.length, 1);
  assert.ok(sent[0]!.text.includes('https://app.test/login?verify='));
  const verify = tokenIn(sent[0]!.text, 'verify');

  const blocked = await login('new@a.test');
  assert.equal(blocked.status, 403);
  assert.equal(cookieOf(blocked), '');
  assert.equal(sent.length, 2);
  assert.equal((await login('new@a.test', 'wrong-password', { verifyToken: verify })).status, 401);
  assert.equal((await login('new@a.test', PASSWORD, { verifyToken: 'made-up' })).status, 403);
  const done = await login('new@a.test', PASSWORD, { verifyToken: verify });
  assert.equal(done.status, 200);
  assert.equal((await me(cookieOf(done))).user.email, 'new@a.test');
  assert.equal((await login('new@a.test')).status, 200);

  // Signing up again looks the same from outside, changes nothing, and tells the inbox owner.
  sent.length = 0;
  const again = await register('new@a.test', { password: 'Attacker!2026' });
  assert.equal(again.status, 202);
  assert.deepEqual(await again.json(), { checkEmail: true });
  assert.match(sent[0]!.subject, /already have/);
  assert.equal((await login('new@a.test', 'Attacker!2026')).status, 401);

  mailWorks = false;
  assert.equal((await register('other@a.test')).status, 502);
});

test('a forgotten password can be reset once, which signs every device out', async () => {
  const { password } = await load();
  const forgot = (email: string) => password.POST(request('POST', { action: 'forgot', email }));
  const reset = (token: string) => password.POST(request('POST', { action: 'reset', token, password: 'Brand-new!2026' }));
  assert.equal((await forgot('x@a.test')).status, 503);

  const old = cookieOf(await register('x@a.test'));
  emailOn(true);
  const unknown = await forgot('nobody@a.test');
  const known = await forgot('X@a.test');
  assert.deepEqual([unknown.status, await unknown.json()], [known.status, await known.json()]);
  await waitForMail(1);
  assert.equal(sent[0]!.to, 'x@a.test');
  const token = tokenIn(sent[0]!.text, 'reset');

  // A reset link is not a confirmation link, or the other way round.
  assert.equal((await login('x@a.test', PASSWORD, { verifyToken: token })).status, 403);
  assert.equal((await reset(tokenIn(sent[1]!.text, 'verify'))).status, 400);

  for (let i = 0; i < 11; i++) await login('x@a.test', 'wrong-password');
  assert.equal((await me(old)).authenticated, true);
  const done = await reset(token);
  assert.equal(done.status, 200);
  assert.equal((await me(cookieOf(done))).user.email, 'x@a.test');
  assert.equal((await me(old)).authenticated, false);
  assert.equal((await reset(token)).status, 400);
  assert.equal((await login('x@a.test', PASSWORD)).status, 401);
  assert.equal((await login('x@a.test', 'Brand-new!2026')).status, 200);

  await forgot('x@a.test');
  await waitForMail(3);
  const { db } = await load();
  await db.query(`UPDATE auth_tokens SET expires_at = NOW() - INTERVAL '1 second'`);
  assert.equal((await reset(tokenIn(sent[2]!.text, 'reset'))).status, 400);
});

test('invites let the right person into the right team, and removal takes everything back', async () => {
  const { db, settings, invite, session, post } = await load();
  const owner = cookieOf(await register('owner@a.test', { workspaceName: 'Acme' }));
  const team = (await me(owner)).workspace.id as string;
  const create = async (email: string, role: string, cookie = owner) =>
    settings.POST(request('POST', { kind: 'invite', email, role }, { cookie }));
  const tokenFor = async (email: string, role: string, cookie = owner) => {
    const res = await create(email, role, cookie);
    assert.equal(res.status, 201);
    return tokenIn((await res.json()).inviteUrl, 'invite');
  };

  // Someone new.
  const first = await tokenFor('New@a.test', 'VIEWER');
  const token = await tokenFor('new@a.test', 'ADMIN');
  assert.equal((await invite.GET(request('GET', undefined, { query: `?token=${first}` }))).status, 410);
  const info = await (await invite.GET(request('GET', undefined, { query: `?token=${token}` }))).json();
  assert.deepEqual(info, { workspaceName: 'Acme', email: 'new@a.test', role: 'ADMIN', hasAccount: false });
  assert.equal((await register('thief@a.test', { inviteToken: token })).status, 403);
  assert.equal((await db.query(`SELECT 1 FROM users WHERE email = 'thief@a.test'`)).rows.length, 0);
  const admin = cookieOf(await register('new@a.test', { inviteToken: token }));
  const adminMe = await me(admin);
  assert.equal(adminMe.workspace.id, team);
  assert.equal(adminMe.workspace.role, 'ADMIN');
  assert.equal(adminMe.workspaces.length, 1);
  assert.equal((await register('new2@a.test', { inviteToken: token })).status, 410);
  assert.equal((await create('new@a.test', 'VIEWER')).status, 409);

  // Someone who already has an account and is signed in.
  const editor = cookieOf(await register('editor@a.test'));
  const stranger = cookieOf(await register('stranger@a.test'));
  const editorToken = await tokenFor('editor@a.test', 'EDITOR');
  assert.equal((await invite.POST(request('POST', { token: editorToken }))).status, 401);
  assert.equal((await invite.POST(request('POST', { token: editorToken }, { cookie: stranger }))).status, 403);
  assert.equal((await invite.POST(request('POST', { token: editorToken }, { cookie: editor }))).status, 200);
  const editorMe = await me(editor);
  assert.equal(editorMe.workspace.id, team);
  assert.equal(editorMe.workspaces.length, 2);
  assert.equal((await create('friend@a.test', 'VIEWER', editor)).status, 403);

  // An editor cannot go around the review step.
  await db.query('UPDATE workspaces SET require_approval = TRUE WHERE id = $1', [team]);
  await db.query(
    `INSERT INTO posts (id, workspace_id, created_by, title, global_content, status) VALUES ('p', $1, $2, 't', 'c', 'DRAFT')`,
    [team, editorMe.user.id]
  );
  const patch = (body: Body, cookie: string) => post.PATCH(request('PATCH', body, { cookie }), { params: Promise.resolve({ id: 'p' }) });
  const later = { action: 'reschedule', scheduledAt: '2099-01-01T10:00:00.000Z' };
  assert.equal((await patch({ action: 'publish_now' }, editor)).status, 403);
  assert.equal((await patch(later, editor)).status, 403);
  assert.equal((await patch(later, admin)).status, 200);

  // Removal.
  const remove = (id: string, cookie: string, key?: string) =>
    settings.DELETE(request('DELETE', undefined, { cookie, key, query: `?kind=member&id=${id}` }));
  const ownerId = (await me(owner)).user.id;
  const backdoor = await tokenFor('stranger@a.test', 'ADMIN', admin);
  const { key } = await (await settings.POST(request('POST', { kind: 'api_key', name: 'mine' }, { cookie: admin }))).json();
  assert.equal((await settings.GET(request('GET', undefined, { key }))).status, 200);
  assert.equal((await remove(editorMe.user.id, '', key)).status, 403);
  assert.equal((await remove(ownerId, admin)).status, 403);
  assert.equal((await remove(ownerId, owner)).status, 400);
  assert.equal((await remove(editorMe.user.id, editor)).status, 403);
  assert.equal((await remove(adminMe.user.id, stranger)).status, 404);
  assert.equal((await remove(adminMe.user.id, owner)).status, 200);
  assert.equal((await settings.GET(request('GET', undefined, { cookie: admin }))).status, 401);
  assert.equal((await settings.GET(request('GET', undefined, { key }))).status, 401);
  assert.equal((await invite.POST(request('POST', { token: backdoor }, { cookie: stranger }))).status, 410);
  // They can still sign in, to a workspace of their own.
  const back = await login('new@a.test');
  assert.equal(back.status, 200);
  const backMe = await me(cookieOf(back));
  assert.notEqual(backMe.workspace.id, team);
  assert.equal(backMe.workspace.role, 'OWNER');
  assert.ok(session);
});

test('an invite survives confirming the address, and invite emails cannot carry a stranger\'s link', async () => {
  const { settings } = await load();
  const owner = cookieOf(await register('owner@a.test', { workspaceName: 'Win at http://evil.test/now' }));
  emailOn(true);
  const res = await settings.POST(request('POST', { kind: 'invite', email: 'new@a.test', role: 'EDITOR' }, { cookie: owner }));
  assert.equal((await res.json()).emailed, true);
  assert.ok(!sent[0]!.text.includes('evil.test'));
  assert.equal((await register('new@a.test', { inviteToken: tokenIn(sent[0]!.text, 'invite') })).status, 202);
  const mail = sent[1]!.text;
  const done = await login('new@a.test', PASSWORD, { verifyToken: tokenIn(mail, 'verify'), inviteToken: tokenIn(mail, 'invite') });
  assert.equal(done.status, 200);
  assert.equal((await me(cookieOf(done))).workspace.role, 'EDITOR');
});
