import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { instagramUnifiedAdapter } from '../src/server/providers/instagram-unified';
import type { PublishRequest } from '../src/server/providers/types';

function fakeInstagram(t: test.TestContext, opts: { commentFails?: boolean } = {}) {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  let polls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    assert.equal(u.hostname, 'graph.facebook.com');
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (init?.method === 'POST') calls.push({ path: u.pathname.replace(/^\/v[\d.]+/, ''), body });
    if (u.pathname.endsWith('/comments') && opts.commentFails) return Response.json({ error: 'no' }, { status: 400 });
    if (u.searchParams.get('fields')?.includes('status_code')) {
      return Response.json({ status_code: ++polls === 1 ? 'IN_PROGRESS' : 'FINISHED' });
    }
    if (u.pathname.endsWith('/media_publish')) {
      assert.ok(polls >= 2, 'published before Instagram finished processing');
      return Response.json({ id: 'post1' });
    }
    if (u.searchParams.get('fields') === 'permalink') return Response.json({ permalink: 'https://instagram.com/p/x' });
    return Response.json({ id: `c${calls.length}` });
  });
  return calls;
}

const request = (kinds: Array<'image' | 'video'>, format: PublishRequest['format'], firstComment?: string): PublishRequest => ({
  externalAccountId: 'ig1',
  username: 'demo',
  accessToken: 'fake',
  metadata: {},
  format,
  items: [{ text: 'hello', mediaIds: kinds.map((_, i) => `m${i}`) }] as PublishRequest['items'],
  mediaById: Object.fromEntries(
    kinds.map((kind, i) => [
      `m${i}`,
      { id: `m${i}`, kind, publicUrl: `https://example.test/${i}`, mimeType: kind === 'image' ? 'image/jpeg' : 'video/mp4', filename: 'f', altText: '' },
    ])
  ),
  settings: {},
  firstComment,
});

test('unified Instagram waits for a reel to finish processing before publishing', async (t) => {
  const calls = fakeInstagram(t);
  const res = await instagramUnifiedAdapter.publish(request(['video'], 'REEL'));
  assert.equal(calls[0]!.body.media_type, 'REELS');
  assert.equal(res.externalUrl, 'https://instagram.com/p/x');
});

test('unified Instagram posts every image of a carousel', async (t) => {
  const calls = fakeInstagram(t);
  await instagramUnifiedAdapter.publish(request(['image', 'image', 'image'], 'CAROUSEL'));
  const parent = calls.find((c) => c.body.media_type === 'CAROUSEL');
  assert.equal(String(parent!.body.children).split(',').length, 3);
});

test('a failed first comment does not fail a post that is already live', async (t) => {
  t.mock.method(console, 'error', () => {});
  fakeInstagram(t, { commentFails: true });
  const res = await instagramUnifiedAdapter.publish(request(['image'], 'POST' as PublishRequest['format'], 'link'));
  assert.equal(res.externalPostId, 'post1');
  assert.equal(res.firstCommentExternalId, undefined);
});

test('a PNG reaches Instagram as a JPEG that is removed afterwards, and a missing photo is not skipped', async (t) => {
  const home = process.cwd();
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-ig-'));
  process.chdir(workdir);
  t.after(() => {
    process.chdir(home);
    fs.rmSync(workdir, { recursive: true, force: true });
  });
  process.env.APP_ORIGIN = 'https://app.test';
  fs.mkdirSync('.data/media', { recursive: true });
  await sharp({ create: { width: 60, height: 40, channels: 4, background: '#c33' } }).png().toFile('.data/media/a.png');
  const req = request(['image'], 'POST');
  req.mediaById.m0 = { id: 'm0', kind: 'image', publicUrl: 'https://app.test/api/v1/media/file/a.png', mimeType: 'image/png', filename: 'a.png' };

  const calls = fakeInstagram(t);
  let format: string | undefined;
  await instagramUnifiedAdapter.publish({
    ...req,
    beforePublish: async () => {
      const key = String(calls.find((c) => c.body.image_url)!.body.image_url).split('/').pop()!.split('?')[0]!;
      format = (await sharp(path.join('.data/media', key)).metadata()).format;
    },
  });
  assert.equal(format, 'jpeg');
  assert.deepEqual(fs.readdirSync('.data/media'), ['a.png']);

  calls.length = 0;
  req.items[0]!.mediaIds.push('gone');
  await assert.rejects(instagramUnifiedAdapter.publish(req), /no longer/);
  assert.equal(calls.length, 0);
});
