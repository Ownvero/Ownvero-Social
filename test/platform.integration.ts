import assert from 'node:assert/strict';
import test from 'node:test';
import { createDbClient, runMigrations } from '../src/server/db';
import { authenticatePassword, createUserWithWorkspace } from '../src/server/auth';
import { encryptSecret, randomId } from '../src/server/crypto';
import { processDueVariants } from '../src/server/scheduler';

test('PostgreSQL migrations, multi-tenant auth, SKIP LOCKED publish, retries, and recurring posts', async () => {
  const db = await createDbClient('pglite://memory');
  try {
    const applied = await runMigrations(db);
    assert.ok(applied.includes('001_initial.sql'));

    // Re-running migrations must be idempotent
    const secondRun = await runMigrations(db);
    assert.equal(secondRun.length, 0);

    // 1. Register two separate tenants to verify isolation
    const tenantA = await createUserWithWorkspace(db, {
      email: 'alice@brand-a.test',
      name: 'Alice',
      password: 'AlicePassword!2026',
      workspaceName: 'Brand A',
    });
    const tenantB = await createUserWithWorkspace(db, {
      email: 'bob@brand-b.test',
      name: 'Bob',
      password: 'BobPassword!2026',
      workspaceName: 'Brand B',
    });

    const loginA = await authenticatePassword(db, 'alice@brand-a.test', 'AlicePassword!2026');
    assert.equal(loginA?.userId, tenantA.userId);
    assert.equal(await authenticatePassword(db, 'alice@brand-a.test', 'wrong'), null);

    // 2. Connect an Instagram Standalone channel in Brand A
    const chId = randomId('ch');
    await db.query(
      `INSERT INTO social_channels (
         id, workspace_id, provider, external_account_id, username, display_name,
         connection_mode, status, access_token_enc
       ) VALUES ($1, $2, 'instagram-standalone', 'ig_1001', 'branda', 'Brand A IG', 'live', 'CONNECTED', $3)`,
      [chId, tenantA.workspaceId, encryptSecret('live_ig_token_secret')]
    );

    // Verify Brand B sees 0 channels
    const bChannels = await db.query('SELECT id FROM social_channels WHERE workspace_id = $1', [
      tenantB.workspaceId,
    ]);
    assert.equal(bChannels.rows.length, 0);

    // 3. Create a due recurring post with an AFTER_PUBLISH auto-plug
    const postId = randomId('pst');
    const variantId = randomId('var');
    const pastIso = new Date(Date.now() - 60_000).toISOString();

    await db.query(
      `INSERT INTO auto_plugs (id, workspace_id, channel_id, name, trigger_type, content, enabled)
       VALUES ('plg_1', $1, $2, 'IG First Comment', 'AFTER_PUBLISH', '#branda #launch', TRUE)`,
      [tenantA.workspaceId, chId]
    );

    await db.query(
      `INSERT INTO posts (id, workspace_id, created_by, title, global_content, status, scheduled_at, repeat_interval)
       VALUES ($1, $2, $3, 'Weekly Tip', 'Ship consistently.', 'QUEUED', $4::timestamptz, 'WEEKLY')`,
      [postId, tenantA.workspaceId, tenantA.userId, pastIso]
    );

    await db.query(
      `INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, items, status, scheduled_at, next_attempt_at)
       VALUES ($1, $2, $3, $4, 'instagram-standalone', 'REEL', $5::jsonb, 'QUEUED', $6::timestamptz, $6::timestamptz)`,
      [
        variantId,
        postId,
        tenantA.workspaceId,
        chId,
        JSON.stringify([{ id: 's1', text: 'Ship consistently.', mediaIds: [] }]),
        pastIso,
      ]
    );

    // 4. First tick fails transiently -> variant must be scheduled for retry, NOT marked terminal FAILED
    let calls = 0;
    const failRun = await processDueVariants(db, {
      skipWebhooks: true,
      executor: async () => {
        calls++;
        throw new Error('Upstream 503 temporary outage');
      },
    });
    assert.equal(failRun.claimed, 1);
    assert.equal(failRun.retried, 1);
    assert.equal(failRun.failed, 0);
    assert.equal(calls, 1);

    // 5. Fast-forward clock by 2 minutes -> retry succeeds, auto-plug applied, and next weekly occurrence spawned
    let receivedFirstComment: string | null | undefined;
    const okRun = await processDueVariants(db, {
      now: new Date(Date.now() + 2 * 60_000),
      skipWebhooks: true,
      executor: async (_provider, _mode, req) => {
        receivedFirstComment = req.firstComment;
        assert.equal(req.accessToken, 'live_ig_token_secret');
        return {
          externalPostId: 'ig_live_999',
          externalUrl: 'https://instagram.com/p/ig_live_999',
          firstCommentExternalId: 'ig_cmt_555',
        };
      },
    });

    assert.equal(okRun.published, 1);
    assert.equal(receivedFirstComment, '#branda #launch');

    const postAfter = await db.query<{ status: string }>('SELECT status FROM posts WHERE id = $1', [
      postId,
    ]);
    assert.equal(postAfter.rows[0]?.status, 'PUBLISHED');

    // Verify recurring post spawned exactly one future child occurrence
    const spawned = await db.query<{ id: string; status: string }>(
      'SELECT id, status FROM posts WHERE parent_post_id = $1',
      [postId]
    );
    assert.equal(spawned.rows.length, 1);
    assert.equal(spawned.rows[0]?.status, 'QUEUED');

    // Re-running worker immediately must claim 0 due variants (idempotency)
    const noopRun = await processDueVariants(db, { skipWebhooks: true });
    assert.equal(noopRun.claimed, 0);
  } finally {
    await db.close();
  }
});
