import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { openMediaForUpload } from '../src/server/media';
import {
  blueskyFacets,
  polling,
  publishToBluesky,
  publishToFacebook,
  publishToLinkedIn,
  publishToThreads,
  publishToX,
  readVideoSize,
  toLinkedInText,
} from '../src/server/providers/publish-media';
import { PermanentPublishError, type PublishRequest } from '../src/server/providers/types';
import { validateVariantContent } from '../src/shared/contracts';

const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovp-pub-'));
process.chdir(workdir);
fs.mkdirSync('.data/media', { recursive: true });
test.after(() => fs.rmSync(workdir, { recursive: true, force: true }));
polling.scale = 0;

/** The smallest file with a real MP4 header: a 1920x1080 track that is turned 90 degrees. */
function portraitMp4(): Buffer {
  const box = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, body]);
  };
  const tkhd = Buffer.alloc(84);
  tkhd.writeInt32BE(0x10000, 44); // b
  tkhd.writeInt32BE(-0x10000, 52); // c
  tkhd.writeUInt32BE(1920 * 65536, 76);
  tkhd.writeUInt32BE(1080 * 65536, 80);
  return Buffer.concat([
    box('ftyp', Buffer.from('isom0000')),
    box('mdat', Buffer.alloc(5 * 1024 * 1024, 7)),
    box('moov', Buffer.concat([box('mvhd', Buffer.alloc(100)), box('trak', box('tkhd', tkhd))])),
  ]);
}

test.before(async () => {
  fs.writeFileSync('.data/media/v.mp4', portraitMp4());
  await sharp({ create: { width: 60, height: 40, channels: 3, background: '#c33' } }).png().toFile('.data/media/p.png');
  // Random noise barely compresses, so this is far above every limit.
  const noise = Buffer.from(Uint8Array.from({ length: 3000 * 2000 * 3 }, () => Math.random() * 256));
  await sharp(noise, { raw: { width: 3000, height: 2000, channels: 3 } })
    .jpeg({ quality: 95 })
    .withMetadata({ orientation: 6 })
    .toFile('.data/media/big.jpg');
});

const url = (key: string) => `https://app.test/api/v1/media/file/${key}`;
const mediaById: PublishRequest['mediaById'] = {
  v: { id: 'v', kind: 'video', publicUrl: url('v.mp4'), mimeType: 'video/mp4', filename: 'My clip.mp4' },
  p: { id: 'p', kind: 'image', publicUrl: url('p.png'), mimeType: 'image/png', filename: 'p.png', altText: 'A red card' },
  big: { id: 'big', kind: 'image', publicUrl: url('big.jpg'), mimeType: 'image/jpeg', filename: 'big.jpg' },
};
const request = (parts: Array<[text: string, media: string[]]>, over: Partial<PublishRequest> = {}): PublishRequest => ({
  externalAccountId: '77', username: 'me', accessToken: 'tok', metadata: {}, format: 'POST', settings: {}, mediaById,
  items: parts.map(([text, mediaIds], i) => ({ id: String(i), text, mediaIds })),
  ...over,
});

interface Call { url: string; method: string; headers: Headers; body: RequestInit['body']; json: Record<string, unknown> }
/** Records every request and answers from the first matching route. */
function mockApi(t: test.TestContext, routes: Array<[match: string, answer: (call: Call) => unknown]>) {
  const calls: Call[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit = {}) => {
    const call: Call = {
      url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body,
      json: typeof init.body === 'string' ? JSON.parse(init.body) : {},
    };
    calls.push(call);
    const route = routes.find(([match]) => call.url.includes(match));
    assert.ok(route, `unexpected request: ${call.method} ${call.url}`);
    const answer = route[1](call);
    return answer instanceof Response ? answer : Response.json(answer);
  });
  return calls;
}

test('X uploads a video in parts, waits for it, and attaches it', async (t) => {
  let checks = 0;
  const parts: Buffer[] = [];
  const calls = mockApi(t, [
    ['upload/initialize', () => ({ data: { id: '9' } })],
    ['/append', () => ({ data: {} })],
    ['/finalize', () => ({ data: { id: '9', processing_info: { state: 'pending', check_after_secs: 1 } } })],
    ['command=STATUS', () => ({ data: { id: '9', processing_info: { state: ++checks > 1 ? 'succeeded' : 'in_progress' } } })],
    ['/tweets', () => ({ data: { id: '500' } })],
  ]);
  const res = await publishToX(request([['Hello', ['v']]]));
  assert.equal(res.externalUrl, 'https://x.com/me/status/500');
  assert.equal(checks, 2);
  const size = fs.statSync('.data/media/v.mp4').size;
  assert.deepEqual(calls[0]!.json, { media_type: 'video/mp4', total_bytes: size, media_category: 'tweet_video' });
  for (const c of calls.filter((x) => x.url.endsWith('/append'))) {
    const form = c.body as FormData;
    assert.equal(form.get('segment_index'), String(parts.length));
    parts.push(Buffer.from(await (form.get('media') as Blob).arrayBuffer()));
  }
  assert.equal(parts.length, 2);
  assert.ok(Buffer.concat(parts).equals(fs.readFileSync('.data/media/v.mp4')));
  assert.deepEqual(calls.at(-1)!.json, { text: 'Hello', media: { media_ids: ['9'] } });
});

test('X shrinks a photo that is too large, and asks for a reconnect when access is missing', async (t) => {
  let photo: Blob | undefined;
  mockApi(t, [
    ['media/upload', (c) => {
      photo = (c.body as FormData).get('media') as Blob;
      assert.equal((c.body as FormData).get('media_category'), 'tweet_image');
      return { data: { id: '4' } };
    }],
    ['media/metadata', () => ({ data: { id: '4' } })],
    ['/tweets', () => ({ data: { id: '1' } })],
  ]);
  assert.ok(fs.statSync('.data/media/big.jpg').size > 5 * 1024 * 1024);
  await publishToX(request([['', ['big']]]));
  assert.ok(photo!.size <= 5 * 1024 * 1024);
  // Stored sideways, so the result must be upright and no longer depend on the orientation flag.
  const info = await sharp(await photo!.arrayBuffer()).metadata();
  assert.ok(info.height! > info.width!);
  assert.equal(info.orientation, undefined);

  t.mock.restoreAll();
  const calls = mockApi(t, [['media/upload', () => new Response('missing scope', { status: 403 })]]);
  await assert.rejects(publishToX(request([['Hi', ['p']]])), (e: Error) => e instanceof PermanentPublishError && /reconnect/i.test(e.message));
  assert.equal(calls.length, 1); // Nothing was posted without its photo.
});

test('a thread that breaks halfway is reported, not retried from the start', async (t) => {
  let posts = 0;
  mockApi(t, [['/tweets', () => (++posts === 2 ? new Response('no', { status: 403 }) : { data: { id: String(posts) } })]]);
  const res = await publishToX(request([['One', []], ['Two', []], ['Three', []]], { firstComment: 'Plug' }));
  assert.equal(posts, 2);
  assert.equal(res.externalPostId, '1');
  assert.match(res.warning!, /Only 1 of 3 parts/);
  // When nothing went out it is a normal failure, which is safe to retry.
  posts = 1;
  await assert.rejects(publishToX(request([['One', []]])));
});

test('LinkedIn text is escaped and hashtags stay clickable', () => {
  assert.equal(toLinkedInText('Sale (50%) #New_deal a#b @me'), 'Sale \\(50%\\) {hashtag|\\#|New\\_deal} a\\#b \\@me');
  assert.equal(toLinkedInText('#1 plan\n#café'), '\\#1 plan\n{hashtag|\\#|café}');
});

test('LinkedIn sends several photos, or one video in the parts it asks for', async (t) => {
  let n = 0;
  const calls = mockApi(t, [
    ['images?action=initializeUpload', () => ({ value: { uploadUrl: 'https://up.test/i', image: `urn:li:image:${++n}` } })],
    ['videos?action=initializeUpload', (c) => {
      const size = (c.json.initializeUploadRequest as { fileSizeBytes: number }).fileSizeBytes;
      return { value: { video: 'urn:li:video:V', uploadToken: '', uploadInstructions: [
        { uploadUrl: 'https://up.test/a', firstByte: 0, lastByte: 4194303 },
        { uploadUrl: 'https://up.test/b', firstByte: 4194304, lastByte: size - 1 },
      ] } };
    }],
    ['up.test', (c) => new Response(null, { headers: { etag: `tag-${c.url.at(-1)}` } })],
    ['finalizeUpload', () => new Response('')],
    ['rest/videos/', () => new Response('denied', { status: 403 })],
    ['rest/posts', () => new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:5' } })],
  ]);
  await publishToLinkedIn(request([['Two', ['p', 'p']]]));
  assert.deepEqual((calls.at(-1)!.json.content as Record<string, unknown>).multiImage, {
    images: [{ id: 'urn:li:image:1', altText: 'A red card' }, { id: 'urn:li:image:2', altText: 'A red card' }],
  });
  assert.equal(calls.find((c) => c.url === 'https://up.test/i')!.headers.get('authorization'), 'Bearer tok');
  assert.equal(calls.at(-1)!.headers.get('linkedin-version'), '202611');

  calls.length = 0;
  const res = await publishToLinkedIn(request([['Clip', ['v']]]));
  assert.equal(res.externalPostId, 'urn:li:share:5');
  const puts = calls.filter((c) => c.method === 'PUT');
  assert.ok(puts.every((c) => !c.headers.has('authorization')));
  assert.equal(puts.reduce((s, c) => s + (c.body as Uint8Array).byteLength, 0), fs.statSync('.data/media/v.mp4').size);
  assert.deepEqual(calls.find((c) => c.url.includes('finalizeUpload'))!.json.finalizeUploadRequest, {
    video: 'urn:li:video:V', uploadToken: '', uploadedPartIds: ['tag-a', 'tag-b'],
  });
  assert.deepEqual(calls.at(-1)!.json.content, { media: { id: 'urn:li:video:V', title: 'My clip' } });
});

test('Threads builds a carousel, waits for each file, and links to the post', async (t) => {
  let n = 0;
  const calls = mockApi(t, [
    ['fields=status', () => ({ status: ++n % 2 ? 'IN_PROGRESS' : 'FINISHED' })],
    ['fields=permalink', () => ({ permalink: 'https://www.threads.net/@me/post/abc' })],
    ['threads_publish', () => ({ id: 'post' })],
    ['/threads', (c) => ({ id: `c-${c.json.media_type}` })],
  ]);
  const res = await publishToThreads(request([['Both', ['p', 'v']]]));
  assert.equal(res.externalUrl, 'https://www.threads.net/@me/post/abc');
  const made = calls.filter((c) => c.url.endsWith('/threads')).map((c) => c.json);
  assert.deepEqual(made[0], { media_type: 'IMAGE', image_url: url('p.png'), alt_text: 'A red card', is_carousel_item: true, access_token: 'tok' });
  assert.deepEqual(made[2], { media_type: 'CAROUSEL', children: 'c-IMAGE,c-VIDEO', text: 'Both', access_token: 'tok' });

  t.mock.restoreAll();
  mockApi(t, [['fields=status', () => ({ status: 'ERROR', error_message: 'INVALID_DURATION' })], ['/threads', () => ({ id: 'c' })]]);
  await assert.rejects(publishToThreads(request([['x', ['v']]])), /INVALID_DURATION/);
});

test('Facebook posts photos, a video or a Reel in the way each one needs', async (t) => {
  let n = 0;
  const calls = mockApi(t, [
    ['/photos', () => ({ id: `f${++n}`, post_id: '77_1' })],
    ['/feed', () => ({ id: '77_2' })],
    ['/videos', () => ({ id: '88' })],
    ['/video_reels', (c) => (c.json.upload_phase === 'start' ? { video_id: '99', upload_url: 'https://rupload.test/99' } : { success: true })],
    ['rupload.test', () => ({ success: true })],
    ['fields=status', () => ({ status: { video_status: 'ready' } })],
  ]);
  assert.equal((await publishToFacebook(request([['One', ['p']]]))).externalPostId, '77_1');
  assert.deepEqual(calls[0]!.json, { url: url('p.png'), caption: 'One', access_token: 'tok' });
  assert.equal((await publishToFacebook(request([['Two', ['p', 'big']]]))).externalPostId, '77_2');
  assert.deepEqual(calls.at(-1)!.json, { message: 'Two', attached_media: [{ media_fbid: 'f2' }, { media_fbid: 'f3' }], access_token: 'tok' });
  assert.equal((await publishToFacebook(request([['Clip', ['v']]]))).externalUrl, 'https://www.facebook.com/77/videos/88');
  assert.deepEqual(calls.at(-1)!.json, { file_url: url('v.mp4'), description: 'Clip', access_token: 'tok' });
  const reel = await publishToFacebook(request([['Reel', ['v']]], { format: 'REEL' }));
  assert.equal(reel.externalUrl, 'https://www.facebook.com/reel/99');
  assert.equal(calls.find((c) => c.url.includes('rupload'))!.headers.get('file_url'), url('v.mp4'));

  const local = { p: { ...mediaById.p!, publicUrl: 'http://localhost:3000/api/v1/media/file/p.png' } };
  await assert.rejects(publishToFacebook(request([['x', ['p']]], { mediaById: local })), /public HTTPS/);
  await assert.rejects(publishToFacebook(request([['x', ['gone']]])), /no longer in your media library/);
});

test('Facebook gets a JPEG copy of a photo type it does not list', async (t) => {
  await sharp({ create: { width: 60, height: 40, channels: 3, background: '#c33' } }).webp().toFile('.data/media/w.webp');
  const calls = mockApi(t, [['/photos', () => ({ id: '1' })]]);
  const w = { id: 'w', kind: 'image' as const, publicUrl: url('w.webp'), mimeType: 'image/webp', filename: 'w.webp', bytes: 100 };
  await publishToFacebook(request([['Hi', ['w']]], { mediaById: { w } }));
  assert.match(String(calls[0]!.json.url), /\/tmp_\w+\.jpg\?expires=\d+&signature=[\w-]+$/);
  assert.deepEqual(fs.readdirSync('.data/media').filter((n) => n.startsWith('tmp_')), []);
});

test('Bluesky links, photos and videos', async (t) => {
  const text = 'é see https://a.test/x. #tag';
  const at = (v: string) => Buffer.from(text).indexOf(v);
  assert.deepEqual(blueskyFacets(text), [
    { index: { byteStart: at('https'), byteEnd: at('. #') }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://a.test/x' }] },
    { index: { byteStart: at('#tag'), byteEnd: at('#tag') + 4 }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'tag' }] },
  ]);

  const calls = mockApi(t, [
    ['createSession', () => ({ accessJwt: 'jwt', did: 'did:plc:me', didDoc: { service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.test' }] } })],
    ['uploadBlob', (c) => (c.url.includes('getServiceAuth') ? { token: 'svc' } : { blob: { ref: 'img', size: (c.body as Blob).size } })],
    ['uploadVideo', () => ({ jobId: 'j', state: 'JOB_STATE_CREATED' })],
    ['getJobStatus', () => ({ jobStatus: { jobId: 'j', state: 'JOB_STATE_COMPLETED', blob: { ref: 'vid' } } })],
    ['createRecord', () => ({ uri: 'at://did:plc:me/app.bsky.feed.post/k1', cid: 'c' })],
  ]);
  const res = await publishToBluesky(request([['Photo', ['big']], ['Clip', ['v']]]));
  assert.equal(res.externalUrl, 'https://bsky.app/profile/me/post/k1');
  const [photo, clip] = calls.filter((c) => c.url.includes('createRecord')).map((c) => c.json.record as Record<string, any>);
  assert.ok(photo!.embed.images[0].image.size <= 2_000_000);
  assert.ok(photo!.embed.images[0].aspectRatio.height > photo!.embed.images[0].aspectRatio.width);
  assert.deepEqual(clip!.embed, { $type: 'app.bsky.embed.video', video: { ref: 'vid' }, aspectRatio: { width: 1080, height: 1920 } });
  assert.equal(clip!.reply.root.uri, res.externalPostId);
  assert.ok(calls.find((c) => c.url.includes('getServiceAuth'))!.url.includes('aud=did%3Aweb%3Apds.test'));
  const sent = calls.find((c) => c.url.includes('uploadVideo'))!;
  assert.equal(sent.headers.get('authorization'), 'Bearer svc');
  assert.equal((sent.body as Blob).size, fs.statSync('.data/media/v.mp4').size);
});

test('video size: broken files give no answer instead of an error or an endless loop', async () => {
  for (const bytes of [Buffer.alloc(64), Buffer.from('not a video'), portraitMp4().subarray(0, -60)]) {
    fs.writeFileSync('.data/media/odd.mp4', bytes);
    const source = await openMediaForUpload(url('odd.mp4'));
    assert.equal(await readVideoSize(source).catch(() => null), null);
    await source.close();
  }
});

test('each platform refuses the combinations it cannot publish', () => {
  const MB = 1024 * 1024;
  const media = {
    p: { kind: 'image' as const, bytes: 9 * MB, mime_type: 'image/jpeg' },
    w: { kind: 'image' as const, bytes: 1, mime_type: 'image/webp' },
    g: { kind: 'image' as const, bytes: 1, mime_type: 'image/gif' },
    v: { kind: 'video' as const, bytes: MB, mime_type: 'video/mp4' },
    m: { kind: 'video' as const, bytes: MB, mime_type: 'video/quicktime' },
  };
  const errors = (provider: Parameters<typeof validateVariantContent>[0], ids: string[], format: Parameters<typeof validateVariantContent>[1] = 'POST') =>
    validateVariantContent(provider, format, [{ id: '1', text: 'hi', mediaIds: ids }], media)
      .filter((i) => i.severity === 'error').map((i) => i.message).join(' ');
  for (const provider of ['x', 'linkedin', 'facebook', 'bluesky'] as const) {
    assert.equal(errors(provider, []), '');
    assert.equal(errors(provider, ['p', 'w']), '');
    assert.equal(errors(provider, ['v']), '');
    assert.match(errors(provider, ['p', 'v']), /one video by itself/);
  }
  assert.match(errors('x', ['g', 'p']), /one GIF by itself/);
  assert.match(errors('x', ['p', 'p', 'p', 'p', 'p']), /takes 4 files/);
  assert.match(errors('linkedin', ['m']), /only takes MP4 videos/);
  assert.match(errors('threads', ['w']), /only takes JPEG or PNG/);
  assert.match(errors('threads', ['p']), /9 MB\. Threads allows up to 8 MB/);
  assert.equal(errors('threads', ['v', 'm']), '');
  assert.match(errors('facebook', ['p'], 'REEL'), /needs a video/);
  assert.match(errors('linkedin', ['p'], 'CAROUSEL'), /at least 2/);
});
