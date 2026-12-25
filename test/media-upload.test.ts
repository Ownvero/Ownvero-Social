import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createUserWithWorkspace } from '../src/server/auth';
import { encryptSecret } from '../src/server/crypto';
import { createDbClient, runMigrations } from '../src/server/db';
import { appendUploadChunk, getUploadedBytes, resolveLocalMediaFile, resolveUploadMimeType } from '../src/server/media';
import { youtubeAdapter } from '../src/server/providers/social-adapters';
import { PermanentPublishError, type PublishRequest } from '../src/server/providers/types';
import { processDueVariants } from '../src/server/scheduler';

const MB = 1024 * 1024;
const migrations = path.resolve('migrations');
const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-media-'));
fs.symlinkSync(migrations, path.join(workdir, 'migrations'));
process.chdir(workdir);
test.after(() => fs.rmSync(workdir, { recursive: true, force: true }));

function pattern(size: number): Uint8Array {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i++) out[i] = (i * 31 + (i >> 12)) & 255;
  return out;
}

async function upload(bytes: Uint8Array, name = 'clip.mp4', type = 'video/mp4') {
  let uploadId: string | null = null;
  for (let offset = 0; ; offset += 4 * MB) {
    const res = await appendUploadChunk({
      workspaceId: 'ws_a', uploadId, filename: name, mimeType: type, offset,
      totalBytes: bytes.byteLength, chunk: bytes.subarray(offset, offset + 4 * MB),
    });
    uploadId = res.uploadId;
    if (res.stored) return res.stored;
  }
}

const request = (publicUrl: string): PublishRequest => ({
  externalAccountId: 'yt1', username: 'demo', accessToken: 'fake', metadata: {}, format: 'SHORT',
  items: [{ id: 's', text: 'My <b>video</b>', mediaIds: ['m'] }],
  mediaById: { m: { id: 'm', kind: 'video', publicUrl, mimeType: 'video/mp4', filename: 'f' } },
  settings: { privacyStatus: 'private' },
});

test('chunks assemble into the exact file, and a re-sent chunk does not corrupt it', async () => {
  const bytes = pattern(9 * MB + 123);
  const base = { workspaceId: 'ws_a', filename: 'a.mp4', mimeType: 'video/mp4', totalBytes: bytes.byteLength };
  const first = await appendUploadChunk({ ...base, uploadId: null, offset: 0, chunk: bytes.subarray(0, 4 * MB) });
  const next = { ...base, uploadId: first.uploadId };
  await appendUploadChunk({ ...next, offset: 4 * MB, chunk: bytes.subarray(4 * MB, 8 * MB) });
  await appendUploadChunk({ ...next, offset: 4 * MB, chunk: bytes.subarray(4 * MB, 8 * MB) });
  await assert.rejects(
    appendUploadChunk({ ...next, workspaceId: 'ws_b', offset: 8 * MB, chunk: bytes.subarray(8 * MB) }),
    /interrupted/
  );
  await assert.rejects(appendUploadChunk({ ...next, uploadId: '../../x', offset: 0, chunk: bytes.subarray(0, 1) }), /Invalid/);
  const last = await appendUploadChunk({ ...next, offset: 8 * MB, chunk: bytes.subarray(8 * MB) });
  assert.ok(last.stored);
  const file = resolveLocalMediaFile(last.stored.storageKey)!;
  assert.ok(Buffer.from(bytes).equals(fs.readFileSync(file.filePath)));
});

test('a late copy of an earlier chunk does not cut off what came after it', async () => {
  const bytes = pattern(12 * MB);
  const base = { workspaceId: 'ws_a', filename: 'a.mp4', mimeType: 'video/mp4', totalBytes: bytes.byteLength };
  const { uploadId } = await appendUploadChunk({ ...base, uploadId: null, offset: 0, chunk: bytes.subarray(0, 4 * MB) });
  await appendUploadChunk({ ...base, uploadId, offset: 4 * MB, chunk: bytes.subarray(4 * MB, 8 * MB) });
  const late = await appendUploadChunk({ ...base, uploadId, offset: 0, chunk: bytes.subarray(0, 4 * MB) });
  assert.equal(late.receivedBytes, 8 * MB);
  assert.equal(getUploadedBytes('ws_a', uploadId), 8 * MB);
  assert.equal(getUploadedBytes('ws_b', uploadId), null);
  const last = { ...base, uploadId, offset: 8 * MB, chunk: bytes.subarray(8 * MB) };
  const { stored } = await appendUploadChunk(last);
  // The reply was lost, so the browser sends the final piece again.
  assert.deepEqual((await appendUploadChunk(last)).stored, stored);
  assert.ok(Buffer.from(bytes).equals(fs.readFileSync(resolveLocalMediaFile(stored!.storageKey)!.filePath)));
});

test('a photo too large to decode safely is refused before it is uploaded', async () => {
  await assert.rejects(
    appendUploadChunk({ workspaceId: 'ws_a', uploadId: null, filename: 'a.png', mimeType: 'image/png', offset: 0, totalBytes: 60 * MB, chunk: new Uint8Array(1) }),
    /Photos can be up to 50 MB/
  );
});

test('file type falls back to the extension when the browser reports none', () => {
  assert.equal(resolveUploadMimeType('IMG_1.MOV', ''), 'video/quicktime');
  assert.equal(resolveUploadMimeType('a.m4v', 'video/x-m4v'), 'video/mp4');
  assert.throws(() => resolveUploadMimeType('notes.txt', 'text/plain'), /Unsupported/);
});

test('YouTube upload sends every byte in order and resumes after a dropped connection', async (t) => {
  const bytes = pattern(20 * MB + 77);
  const stored = await upload(bytes);
  const received = Buffer.alloc(bytes.byteLength);
  let have = 0;
  let dropped = false;
  let metadata: { snippet: { title: string }; status: { privacyStatus: string } } | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.includes('uploadType=resumable')) {
      metadata = JSON.parse(String(init.body));
      return new Response(null, { headers: { location: 'https://upload.test/session' } });
    }
    const range = (init.headers as Record<string, string>)['Content-Range']!;
    const progress = () => new Response(null, { status: 308, headers: have ? { range: `bytes=0-${have - 1}` } : {} });
    if (range.startsWith('bytes */')) return progress();
    const start = Number(range.match(/bytes (\d+)-/)![1]);
    assert.equal(start, have);
    const body = init.body as Uint8Array;
    if (start > 0 && !dropped) {
      dropped = true;
      received.set(body.subarray(0, MB), start);
      have += MB;
      throw new TypeError('fetch failed');
    }
    received.set(body, start);
    have += body.byteLength;
    return have === bytes.byteLength ? Response.json({ id: 'vid1' }) : progress();
  });
  const res = await youtubeAdapter.publish(request(stored.publicUrl));
  assert.equal(res.externalUrl, 'https://youtube.com/watch?v=vid1');
  assert.ok(dropped);
  assert.ok(received.equals(Buffer.from(bytes)));
  assert.equal(metadata?.snippet.title, 'My bvideo/b');
  assert.equal(metadata?.status.privacyStatus, 'private');
});

test('YouTube shows why it refused, and a missing file is not retried', async (t) => {
  const stored = await upload(pattern(1000));
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { message: 'Quota gone', errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 })
  );
  await assert.rejects(youtubeAdapter.publish(request(stored.publicUrl)), (e: Error) =>
    e instanceof PermanentPublishError && /Quota gone \[quotaExceeded\]/.test(e.message)
  );
  await assert.rejects(
    youtubeAdapter.publish(request('http://localhost:3000/api/v1/media/file/med_gone.mp4')),
    (e: Error) => e instanceof PermanentPublishError && /no longer on the server/.test(e.message)
  );
});

test('lease is renewed during a long publish, and permanent errors fail without retrying', async (t) => {
  const db = await createDbClient('pglite://memory');
  try {
    await runMigrations(db);
    const { workspaceId } = await createUserWithWorkspace(db, { email: 'a@b.test', name: 'Al', password: 'x'.repeat(12) });
    await db.query(
      `INSERT INTO social_channels (id, workspace_id, provider, external_account_id, username, display_name, connection_mode, status, access_token_enc)
       VALUES ('ch', $1, 'youtube', 'yt', 'u', 'U', 'live', 'CONNECTED', $2)`,
      [workspaceId, encryptSecret('t')]
    );
    await db.query(`INSERT INTO posts (id, workspace_id, title, global_content, status) VALUES ('p', $1, 't', 'c', 'QUEUED')`, [workspaceId]);
    await db.query(
      `INSERT INTO post_variants (id, post_id, workspace_id, channel_id, provider, format, items, settings, status, scheduled_at)
       VALUES ('v', 'p', $1, 'ch', 'youtube', 'SHORT', '[]', '{}', 'QUEUED', NOW() - interval '1 minute')`,
      [workspaceId]
    );
    t.mock.timers.enable({ apis: ['setInterval'] });
    const lease = async () =>
      new Date((await db.query<{ lease_until: string }>(`SELECT lease_until FROM post_variants WHERE id = 'v'`)).rows[0]!.lease_until).getTime();
    const stats = await processDueVariants(db, {
      skipWebhooks: true,
      executor: async () => {
        const before = await lease();
        await new Promise((r) => setTimeout(r, 20));
        t.mock.timers.tick(60_000);
        assert.ok((await lease()) > before);
        throw new PermanentPublishError('nope');
      },
    });
    assert.deepEqual(stats, { claimed: 1, published: 0, retried: 0, failed: 1 });
    const row = await db.query<{ last_error: string }>(`SELECT last_error FROM post_variants WHERE id = 'v'`);
    assert.equal(row.rows[0]!.last_error, 'nope');
  } finally {
    await db.close();
  }
});
