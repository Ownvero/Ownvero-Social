import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { publishToInstagram } from '../src/server/providers/instagram-standalone';
import { youtubeAdapter } from '../src/server/providers/social-adapters';
import type { PublishRequest } from '../src/server/providers/types';
import { PROVIDER_CATALOG, PROVIDER_IDS, VariantSettingsSchema, countPostLength, validateVariantContent } from '../src/shared/contracts';
import { getPostForm, splitList, youtubeTagsLength } from '../src/shared/post-form';

const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-form-'));
process.chdir(workdir);
fs.mkdirSync('.data/media', { recursive: true });
fs.writeFileSync('.data/media/vid.mp4', 'video');
fs.writeFileSync('.data/media/thumb.png', 'thumb');
test.after(() => fs.rmSync(workdir, { recursive: true, force: true }));

const MB = 1024 * 1024;
const item = (mediaIds: string[], text = 'hi') => [{ id: '1', text, mediaIds }];
const errors = (...args: Parameters<typeof validateVariantContent>) =>
  validateVariantContent(...args).filter((i) => i.severity === 'error').map((i) => i.message);

const base = (over: Partial<PublishRequest>): PublishRequest => ({
  externalAccountId: 'a', username: 'u', accessToken: 't', metadata: {}, format: 'POST', items: item(['v'], 'Text'),
  mediaById: {
    v: { id: 'v', kind: 'video', publicUrl: 'https://app.test/api/v1/media/file/vid.mp4', mimeType: 'video/mp4', filename: 'v' },
    p: { id: 'p', kind: 'image', publicUrl: 'https://app.test/api/v1/media/file/thumb.png', mimeType: 'image/png', filename: 'p' },
  },
  settings: {},
  ...over,
});

test('every provider format has a form, and media rules match it', () => {
  for (const id of PROVIDER_IDS) for (const f of PROVIDER_CATALOG[id].formats) assert.ok(getPostForm(id, f).formatLabel);
  const media = { v: { kind: 'video' as const, bytes: 150 * MB }, p: { kind: 'image' as const, bytes: 1 } };
  assert.match(errors('youtube', 'POST', item(['p']), media)[0]!, /needs a video/);
  assert.match(errors('youtube', 'SHORT', item([]), media)[0]!, /Add a video/);
  assert.match(errors('instagram-unified', 'STORY', item(['v'], ''), media)[0]!, /150 MB.*up to 100 MB/);
  assert.match(errors('instagram-unified', 'STORY', item(['p', 'v']), media)[0]!, /takes 1 file/);
  assert.match(errors('instagram-unified', 'CAROUSEL', item(['p']), media)[0]!, /at least 2/);
  assert.match(errors('instagram-unified', 'REEL', item(['gone']), media)[0]!, /no longer exists/);
  assert.deepEqual(errors('instagram-unified', 'REEL', item(['v']), media), []);
});

test('lists and tag length follow the platform rules', () => {
  assert.deepEqual(splitList(' #one, two words ,,@one\nthree'), ['one', 'two words', 'three']);
  assert.equal(youtubeTagsLength(['one', 'two words']), 3 + 11 + 1);
  assert.equal(VariantSettingsSchema.safeParse({ collaborators: ['a', 'b', 'c', 'd'] }).success, false);
});

test('YouTube receives every option, and a refused thumbnail does not fail the post', async (t) => {
  let init: URL | undefined;
  let body: Record<string, Record<string, unknown>> = {};
  let thumb: { url: string; bytes: string } | undefined;
  t.mock.method(globalThis, 'fetch', async (url: string, req: RequestInit) => {
    if (url.includes('/videos?')) {
      init = new URL(url);
      body = JSON.parse(String(req.body));
      return new Response(null, { headers: { location: 'https://upload.test/s' } });
    }
    if (url.includes('thumbnails/set')) {
      thumb = { url, bytes: Buffer.from(req.body as Uint8Array).toString() };
      return Response.json({ error: { message: 'Not verified', errors: [{ reason: 'forbidden' }] } }, { status: 403 });
    }
    return Response.json({ id: 'vid' });
  });
  const res = await youtubeAdapter.publish(
    base({
      settings: {
        title: 'T', privacyStatus: 'unlisted', tags: ['a', 'b c'], categoryId: '27', madeForKids: true,
        notifySubscribers: false, paidPromotion: true, containsSyntheticMedia: true, thumbnailMediaId: 'p',
      },
    })
  );
  assert.equal(init?.searchParams.get('notifySubscribers'), 'false');
  assert.equal(init?.searchParams.get('part'), 'snippet,status,paidProductPlacementDetails');
  assert.deepEqual(body.snippet, { title: 'T', description: 'Text', categoryId: '27', tags: ['a', 'b c'] });
  assert.deepEqual(body.status, { privacyStatus: 'unlisted', selfDeclaredMadeForKids: true, containsSyntheticMedia: true });
  assert.deepEqual(body.paidProductPlacementDetails, { hasPaidProductPlacement: true });
  assert.ok(thumb?.url.endsWith('videoId=vid'));
  assert.equal(thumb?.bytes, 'thumb');
  assert.equal(res.externalPostId, 'vid');
  assert.match(res.warning ?? '', /thumbnail was not applied \(Not verified/);
});

test('Instagram sends only the options each format supports', async (t) => {
  let sent: Record<string, unknown> = {};
  t.mock.method(globalThis, 'fetch', async (url: string, req?: RequestInit) => {
    if (url.endsWith('/media')) sent = JSON.parse(String(req!.body));
    return Response.json({ id: 'x', status_code: 'FINISHED', permalink: 'https://instagram.com/p/x' });
  });
  const settings = { collaborators: ['friend'], coverSeconds: 1.5, trialReel: true, altText: 'A cat' };
  const publish = async (over: Partial<PublishRequest>) => {
    await publishToInstagram(base({ settings, ...over }), 'https://graph.test');
    const { access_token: _token, ...rest } = sent;
    return rest;
  };
  const mediaById = {
    ...base({}).mediaById,
    j: { id: 'j', kind: 'image' as const, publicUrl: 'https://app.test/api/v1/media/file/photo.jpg', mimeType: 'image/jpeg', filename: 'j' },
  };
  const video_url = 'https://app.test/api/v1/media/file/vid.mp4';
  const image_url = 'https://app.test/api/v1/media/file/photo.jpg';
  assert.deepEqual(await publish({ format: 'STORY' }), { media_type: 'STORIES', video_url });
  assert.deepEqual(await publish({ format: 'REEL' }), {
    media_type: 'REELS', video_url, caption: 'Text', collaborators: ['friend'], thumb_offset: 1500,
    trial_params: { graduation_strategy: 'MANUAL' },
  });
  assert.deepEqual(await publish({ format: 'POST', mediaById, items: item(['j'], 'Text') }), {
    image_url, caption: 'Text', collaborators: ['friend'], alt_text: 'A cat',
  });
});

test('text is counted the way each platform counts it', () => {
  const long = `Read this: https://example.com/${'a'.repeat(300)}`;
  assert.equal(countPostLength('x', long), 11 + 23);
  assert.equal(countPostLength('x', '日本語'), 6);
  assert.equal(countPostLength('x', '👩‍👩‍👧‍👦 ok'), 5);
  assert.equal(countPostLength('bluesky', '👩‍👩‍👧‍👦'), 1);
  assert.equal(countPostLength('threads', 'a🎉'), 5);
  assert.deepEqual(errors('x', 'POST', item([], long)), []);
  assert.match(errors('x', 'POST', item([], '日'.repeat(141)))[0]!, /282\/280/);
  const links = Array.from({ length: 6 }, (_, i) => `https://a.test/${i}`).join(' ');
  assert.match(errors('threads', 'POST', item([], links))[0]!, /up to 5 different links/);
});
