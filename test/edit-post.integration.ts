import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';

process.env.DATABASE_URL = 'pglite://memory';
process.env.DEMO_MODE = 'false';

test('saved posts can be edited until they go out, and a new time clears used-up retries', async () => {
  const { getDb } = await import('../src/server/db');
  const { SESSION_COOKIE_NAME, createSession, createUserWithWorkspace } = await import('../src/server/auth');
  const { encryptSecret } = await import('../src/server/crypto');
  const { processDueVariants } = await import('../src/server/scheduler');
  const { POST } = await import('../src/app/api/v1/posts/route');
  const { PATCH, PUT } = await import('../src/app/api/v1/posts/[id]/route');
  const db = await getDb();

  const account = async (email: string) => {
    const user = await createUserWithWorkspace(db, { email, name: 'Test', password: 'Password!2026' });
    const session = await createSession(db, user.userId, user.workspaceId);
    return { ...user, cookie: `${SESSION_COOKIE_NAME}=${session.token}` };
  };
  const owner = await account('owner@a.test');
  const stranger = await account('stranger@b.test');
  await db.query(
    `INSERT INTO social_channels (id, workspace_id, provider, external_account_id, username, display_name,
       connection_mode, status, access_token_enc)
     VALUES ('ch', $1, 'x', 'e', 'u', 'U', 'live', 'CONNECTED', $2)`,
    [owner.workspaceId, encryptSecret('token')]
  );
  const request = (method: string, body: unknown, cookie = owner.cookie) =>
    new NextRequest('http://localhost/api/v1/posts', { method, headers: { cookie }, body: JSON.stringify(body) });
  const content = (text: string, mode: string) => ({
    globalContent: text, mode, scheduledAt: '2099-01-01T10:00:00.000Z', repeatInterval: 'NONE',
    variants: [{ channelId: 'ch', format: 'POST', items: [{ id: '1', text, mediaIds: [] }] }],
  });

  const { id } = await (await POST(request('POST', content('First', 'DRAFT')))).json();
  const context = { params: Promise.resolve({ id }) };
  const variants = async () =>
    (await db.query<{ status: string; items: Array<{ text: string }>; last_error: string | null }>(
      'SELECT status, items, last_error FROM post_variants WHERE post_id = $1', [id])).rows;

  assert.equal((await PUT(request('PUT', content('Stolen', 'DRAFT'), stranger.cookie), context)).status, 400);
  assert.equal((await variants())[0]!.items[0]!.text, 'First');

  assert.equal((await PUT(request('PUT', content('Second', 'SCHEDULE')), context)).status, 200);
  let rows = await variants();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.items[0]!.text, 'Second');
  assert.equal(rows[0]!.status, 'QUEUED');
  assert.equal((await db.query('SELECT id FROM posts')).rows.length, 1);

  // Out of retries, then given a new time: it must really be attempted again.
  await db.query(`UPDATE post_variants SET status = 'FAILED', attempt_count = 5, last_error = 'x' WHERE post_id = $1`, [id]);
  await db.query(`UPDATE posts SET status = 'FAILED' WHERE id = $1`, [id]);
  const time = new Date(Date.now() + 3600_000);
  assert.equal((await PATCH(request('PATCH', { action: 'reschedule', scheduledAt: time.toISOString() }), context)).status, 200);
  assert.equal((await db.query<{ status: string }>('SELECT status FROM posts WHERE id = $1', [id])).rows[0]!.status, 'QUEUED');
  let attempts = 0;
  const result = await processDueVariants(db, {
    now: new Date(time.getTime() + 1000),
    skipWebhooks: true,
    executor: async () => {
      attempts++;
      // While it is going out, an edit must be refused or it could be posted twice.
      assert.equal((await PUT(request('PUT', content('Too late', 'SCHEDULE')), context)).status, 409);
      return { externalPostId: '1', externalUrl: 'https://x.test/1' };
    },
  });
  assert.equal(attempts, 1);
  assert.equal(result.published, 1);

  assert.equal((await PUT(request('PUT', content('Too late', 'SCHEDULE')), context)).status, 409);
  rows = await variants();
  assert.equal(rows[0]!.status, 'PUBLISHED');
  assert.equal(rows[0]!.items[0]!.text, 'Second');
});
