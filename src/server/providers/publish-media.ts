import { hostTemporaryImage, openMediaForUpload, type UploadSource } from '../media';
import {
  FACEBOOK_GRAPH,
  PermanentPublishError,
  ProviderHttpError,
  fetchJsonOrThrow,
  type PublishRequest,
  type PublishResult,
  type ResolvedMediaItem,
} from './types';
import { assertPublicUrl } from '../net-guard';
import { UPLOAD_MAX_IMAGE_BYTES, type SlideItem } from '@/shared/contracts';

const MB = 1024 * 1024;
const THREADS = 'https://graph.threads.net/v1.0';
/** LinkedIn retires each version after about a year; see learn.microsoft.com/linkedin/marketing/versioning. */
const LINKEDIN_VERSION = '202611';

/** Tests set this to 0 so that waiting for a platform to process a video takes no time. */
export const polling = { scale: 1 };
const wait = (seconds: number) => new Promise((r) => setTimeout(r, seconds * 1000 * polling.scale));

const MAX_WAIT_SECONDS = 10 * 60;
/** 100 megapixels: more than phone cameras produce. */
const MAX_PIXELS = 100_000_000;

/** Calls `check` until it returns a value. */
async function waitFor<T>(what: string, everySeconds: number, check: () => Promise<T | null>): Promise<T> {
  for (let waited = 0; waited <= MAX_WAIT_SECONDS; waited += everySeconds) {
    const result = await check();
    if (result !== null) return result;
    await wait(everySeconds);
  }
  throw new Error(`${what} is taking too long to process the media.`);
}

export function attachedMedia(input: PublishRequest, item: SlideItem): ResolvedMediaItem[] {
  return item.mediaIds.map((id, position) => {
    const media = input.mediaById[id];
    // Never quietly publish a post without something the user attached.
    if (!media) {
      throw new PermanentPublishError('An attached file is no longer in your media library, so nothing was posted.');
    }
    // The composer's description belongs to the first photo of the post.
    const altText = item === input.items[0] && position === 0 ? input.settings.altText : undefined;
    return altText?.trim() ? { ...media, altText } : media;
  });
}

function requirePublicUrls(platform: string, media: ResolvedMediaItem[]): void {
  if (media.some((m) => !/^https:\/\//i.test(m.publicUrl))) {
    throw new PermanentPublishError(
      `${platform} downloads media from this app, so the app must be on a public HTTPS address to post photos or videos.`
    );
  }
}

/**
 * Posts the parts of a thread in order. Once the first part is live, a later failure must not be
 * thrown: the scheduler would retry and publish the first part twice.
 */
async function publishParts<T>(
  count: number,
  send: (index: number, posted: T[]) => Promise<T>
): Promise<{ posted: T[]; warning?: string }> {
  const posted: T[] = [];
  for (let i = 0; i < count; i++) {
    try {
      posted.push(await send(i, posted));
    } catch (err) {
      if (!posted.length) throw err;
      const reason = err instanceof Error ? err.message : 'unknown error';
      return { posted, warning: `Only ${i} of ${count} parts went out. Part ${i + 1} was refused: ${reason}` };
    }
  }
  return { posted };
}

interface PreparedImage {
  blob: Blob;
  width?: number;
  height?: number;
}

/** Shrinks a photo when it is too large for the platform, and removes its location data on request. */
export async function prepareImage(
  media: ResolvedMediaItem,
  options: { maxBytes: number; stripMetadata?: boolean; jpegOnly?: boolean }
): Promise<PreparedImage> {
  const source = await openMediaForUpload(media.publicUrl);
  try {
    if (source.size > UPLOAD_MAX_IMAGE_BYTES) {
      throw new PermanentPublishError(`${media.filename} is too large. Photos can be up to ${UPLOAD_MAX_IMAGE_BYTES / MB} MB.`);
    }
    const { default: sharp } = await import('sharp');
    // Decoded photos are far bigger than their files, so on a small server one at a time, never cached.
    sharp.cache(false);
    sharp.concurrency(1);
    const open = () => sharp(source.filePath, { limitInputPixels: MAX_PIXELS, sequentialRead: true });
    const info = await open()
      .metadata()
      .catch((err: Error) => {
        const reason = /pixel limit/i.test(err.message) ? 'has too many pixels to process' : 'could not be read as a photo';
        throw new PermanentPublishError(`${media.filename} ${reason}. Export it again as a JPEG and try once more.`);
      });
    // EXIF orientations 5 to 8 are stored on their side.
    const sideways = (info.orientation ?? 1) >= 5;
    const size = sideways ? { width: info.height, height: info.width } : { width: info.width, height: info.height };
    const convert = (options.stripMetadata && media.mimeType === 'image/jpeg') || (options.jpegOnly && media.mimeType !== 'image/jpeg');
    if (source.size <= options.maxBytes && !convert) {
      return { blob: new Blob([await source.read(0, source.size)], { type: media.mimeType }), ...size };
    }
    for (const [edge, quality] of [[4096, 90], [2560, 85], [2048, 80], [1600, 75], [1080, 70]] as const) {
      const { data, info: out } = await open()
        .rotate()
        .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality })
        .toBuffer({ resolveWithObject: true });
      if (data.byteLength <= options.maxBytes) {
        return { blob: new Blob([new Uint8Array(data)], { type: 'image/jpeg' }), width: out.width, height: out.height };
      }
    }
    throw new PermanentPublishError(`${media.filename} could not be made small enough for this platform.`);
  } finally {
    await source.close();
  }
}

/** Reads the displayed size of an MP4/MOV from its header. Returns null when it cannot tell. */
export async function readVideoSize(source: UploadSource): Promise<{ width: number; height: number } | null> {
  const view = async (start: number, end: number) => {
    const bytes = await source.read(start, Math.min(end, source.size));
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  };
  const box = (v: DataView, at: number) => {
    let size = v.getUint32(at);
    let header = 8;
    if (size === 1 && at + 16 <= v.byteLength) {
      size = Number(v.getBigUint64(at + 8));
      header = 16;
    }
    const type = String.fromCharCode(...[4, 5, 6, 7].map((i) => v.getUint8(at + i)));
    return { size, header, type };
  };

  for (let at = 0; at + 8 <= source.size; ) {
    const { size, header, type } = box(await view(at, at + 16), 0);
    if (type === 'moov') {
      if (size > 32 * MB) return null;
      const moov = await view(at, at + size);
      for (let t = header; t + 8 <= moov.byteLength; ) {
        const trak = box(moov, t);
        if (trak.size < 8) return null;
        for (let k = t + trak.header; trak.type === 'trak' && k + 8 <= Math.min(t + trak.size, moov.byteLength); ) {
          const inner = box(moov, k);
          if (inner.size < 8) return null;
          if (inner.type === 'tkhd') {
            const matrix = k + inner.header + (moov.getUint8(k + inner.header) === 1 ? 52 : 40);
            if (matrix + 44 > moov.byteLength) return null;
            const width = Math.round(moov.getUint32(matrix + 36) / 65536);
            const height = Math.round(moov.getUint32(matrix + 40) / 65536);
            const rotated = moov.getInt32(matrix) === 0; // Phones store portrait video on its side.
            if (width && height) return rotated ? { width: height, height: width } : { width, height };
          }
          k += inner.size;
        }
        t += trak.size;
      }
      return null;
    }
    if (size < 8) return null;
    at += size;
  }
  return null;
}

const problem = async (res: Response) => `${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`;

// ---------------------------------------------------------------------------------------------- X

const X_API = 'https://api.x.com/2';

interface XMedia {
  data: { id: string; processing_info?: { state?: string; check_after_secs?: number } };
}

async function xMediaCall(token: string, path: string, init: RequestInit = {}): Promise<XMedia> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${X_API}/media/${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
    });
    if (res.ok) return (await res.json().catch(() => ({ data: { id: '' } }))) as XMedia;
    const detail = await problem(res);
    if (res.status === 401 || res.status === 403) {
      throw new PermanentPublishError(
        `X did not accept the media. If you connected X before photos and videos were supported, reconnect it on the Channels page. (${detail})`
      );
    }
    if (attempt === 3 || (res.status < 500 && res.status !== 429)) throw new Error(`X media upload failed (${detail})`);
    await wait(attempt * 2);
  }
}

async function uploadToX(media: ResolvedMediaItem, token: string): Promise<string> {
  let id: string;
  if (media.kind === 'image' && media.mimeType !== 'image/gif') {
    const image = await prepareImage(media, { maxBytes: 5 * MB });
    const form = new FormData();
    form.set('media_category', 'tweet_image');
    form.set('media', image.blob, 'photo');
    id = (await xMediaCall(token, 'upload', { method: 'POST', body: form })).data.id;
  } else {
    const source = await openMediaForUpload(media.publicUrl);
    try {
      const json = { 'Content-Type': 'application/json' };
      const started = await xMediaCall(token, 'upload/initialize', {
        method: 'POST',
        headers: json,
        body: JSON.stringify({
          media_type: media.mimeType,
          total_bytes: source.size,
          media_category: media.kind === 'video' ? 'tweet_video' : 'tweet_gif',
        }),
      });
      id = started.data.id;
      const chunk = 4 * MB;
      for (let start = 0, index = 0; start < source.size; start += chunk, index++) {
        const form = new FormData();
        form.set('segment_index', String(index));
        form.set('media', new Blob([await source.read(start, Math.min(start + chunk, source.size))]), 'part');
        await xMediaCall(token, `upload/${id}/append`, { method: 'POST', body: form });
      }
      let info = (await xMediaCall(token, `upload/${id}/finalize`, { method: 'POST' })).data.processing_info;
      await waitFor('X', 5, async () => {
        if (!info?.state || info.state === 'succeeded') return true;
        if (info.state === 'failed') {
          throw new PermanentPublishError('X could not process this file. Try an MP4 (H.264) video under 20 minutes.');
        }
        await wait(Math.max(0, (info.check_after_secs ?? 5) - 5));
        info = (await xMediaCall(token, `upload?command=STATUS&media_id=${id}`)).data.processing_info;
        return !info?.state || info.state === 'succeeded' ? true : null;
      });
    } finally {
      await source.close();
    }
  }
  if (media.altText?.trim() && media.kind === 'image') {
    // The description is optional, so a failure here should not stop the post.
    await xMediaCall(token, 'metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, metadata: { alt_text: { text: media.altText.trim().slice(0, 1000) } } }),
    }).catch((err: unknown) => console.error('[x] alt text failed:', err instanceof Error ? err.message : err));
  }
  return id;
}

export async function publishToX(input: PublishRequest): Promise<PublishResult> {
  // Everything is uploaded before anything is posted, so a bad file cannot leave half a thread online.
  const mediaIds: string[][] = [];
  for (const item of input.items) {
    const ids: string[] = [];
    for (const media of attachedMedia(input, item)) ids.push(await uploadToX(media, input.accessToken));
    mediaIds.push(ids);
  }

  const send = async (text: string, media: string[], replyTo?: string) => {
    const created = await fetchJsonOrThrow<{ data: { id: string } }>(`${X_API}/tweets`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        ...(media.length ? { media: { media_ids: media } } : {}),
        ...(replyTo ? { reply: { in_reply_to_tweet_id: replyTo } } : {}),
      }),
    });
    return created.data.id;
  };

  await input.beforePublish?.();
  const { posted, warning } = await publishParts<string>(input.items.length, (i, ids) =>
    send(input.items[i]!.text, mediaIds[i]!, ids.at(-1))
  );
  let firstCommentExternalId: string | undefined;
  let commentWarning: string | undefined;
  if (input.firstComment?.trim() && !warning) {
    try {
      firstCommentExternalId = await send(input.firstComment.trim(), [], posted.at(-1));
    } catch (err) {
      commentWarning = `The post is live, but the first comment was refused: ${err instanceof Error ? err.message : 'unknown error'}`;
    }
  }
  return {
    externalPostId: posted[0]!,
    externalUrl: `https://x.com/${input.username}/status/${posted[0]}`,
    firstCommentExternalId,
    extraPostIds: posted.slice(1),
    warning: warning ?? commentWarning,
  };
}

// --------------------------------------------------------------------------------------- LinkedIn

/**
 * LinkedIn reads post text as a small markup language. Unescaped brackets and similar characters cut
 * the post short, and a hashtag is only clickable when written as a template.
 */
export function toLinkedInText(text: string): string {
  const escape = (value: string) => value.replace(/[\\|{}@[\]()<>#*_~]/g, '\\$&');
  let out = '';
  let last = 0;
  for (const match of text.matchAll(/(?<=^|\s)#([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu)) {
    out += `${escape(text.slice(last, match.index))}{hashtag|\\#|${escape(match[1]!)}}`;
    last = match.index + match[0].length;
  }
  return out + escape(text.slice(last));
}

export async function publishToLinkedIn(input: PublishRequest): Promise<PublishResult> {
  const slide = input.items[0];
  if (!slide) throw new PermanentPublishError('LinkedIn post requires text.');
  const owner = `urn:li:person:${input.externalAccountId}`;
  const headers = {
    Authorization: `Bearer ${input.accessToken}`,
    'Content-Type': 'application/json',
    'X-Restli-Protocol-Version': '2.0.0',
    'LinkedIn-Version': LINKEDIN_VERSION,
  };
  const call = <T,>(path: string, body: unknown) =>
    fetchJsonOrThrow<T>(`https://api.linkedin.com/rest/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });

  const uploadImage = async (media: ResolvedMediaItem) => {
    const image = await prepareImage(media, { maxBytes: 10 * MB });
    const { value } = await call<{ value: { uploadUrl: string; image: string } }>('images?action=initializeUpload', {
      initializeUploadRequest: { owner },
    });
    const res = await fetch(value.uploadUrl, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${input.accessToken}`, 'Content-Type': image.blob.type },
      body: image.blob,
    });
    if (!res.ok) throw new Error(`LinkedIn image upload failed (${await problem(res)})`);
    return { id: value.image, altText: (media.altText ?? '').slice(0, 4086) };
  };

  const uploadVideo = async (media: ResolvedMediaItem) => {
    const source = await openMediaForUpload(media.publicUrl);
    try {
      const { value } = await call<{
        value: {
          video: string;
          uploadToken?: string;
          uploadInstructions: Array<{ uploadUrl: string; firstByte: number; lastByte: number }>;
        };
      }>('videos?action=initializeUpload', {
        initializeUploadRequest: { owner, fileSizeBytes: source.size, uploadCaptions: false, uploadThumbnail: false },
      });
      const uploadedPartIds: string[] = [];
      for (const part of value.uploadInstructions) {
        // LinkedIn says not to send the login token with these.
        const res = await fetch(part.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: await source.read(part.firstByte, Math.min(part.lastByte + 1, source.size)),
        });
        const etag = res.headers.get('etag');
        if (!res.ok || !etag) throw new Error(`LinkedIn video upload failed (${await problem(res)})`);
        uploadedPartIds.push(etag);
      }
      await call('videos?action=finalizeUpload', {
        finalizeUploadRequest: { video: value.video, uploadToken: value.uploadToken ?? '', uploadedPartIds },
      });
      await waitFor('LinkedIn', 5, async () => {
        const res = await fetch(`https://api.linkedin.com/rest/videos/${encodeURIComponent(value.video)}`, { headers });
        // Some apps may post videos but not read their status. LinkedIn then finishes processing by itself.
        if (res.status === 401 || res.status === 403) return true;
        if (!res.ok) return null;
        const { status } = (await res.json()) as { status?: string };
        if (status === 'PROCESSING_FAILED') throw new PermanentPublishError('LinkedIn could not process this video.');
        return status === 'AVAILABLE' ? true : null;
      });
      return { id: value.video, title: media.filename.replace(/\.[^.]+$/, '') };
    } finally {
      await source.close();
    }
  };

  const media = attachedMedia(input, slide);
  let content: Record<string, unknown> | undefined;
  if (media[0]?.kind === 'video') {
    content = { media: await uploadVideo(media[0]) };
  } else if (media.length) {
    const images = [];
    for (const m of media) images.push(await uploadImage(m));
    content = images.length === 1 ? { media: images[0] } : { multiImage: { images } };
  }

  await input.beforePublish?.();
  const res = await fetch('https://api.linkedin.com/rest/posts', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      author: owner,
      commentary: toLinkedInText(slide.text),
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      ...(content ? { content } : {}),
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    }),
  });
  if (!res.ok) throw new ProviderHttpError(`LinkedIn publish failed (${await problem(res)})`, res.status);
  const postUrn = res.headers.get('x-restli-id');
  return {
    externalPostId: postUrn ?? '',
    externalUrl: postUrn
      ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postUrn)}`
      : 'https://www.linkedin.com/feed/',
  };
}

// ---------------------------------------------------------------------------------------- Threads

export async function publishToThreads(input: PublishRequest): Promise<PublishResult> {
  const post = (path: string, body: Record<string, unknown>) =>
    fetchJsonOrThrow<{ id: string }>(`${THREADS}/${input.externalAccountId}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, access_token: input.accessToken }),
    });
  const token = `access_token=${encodeURIComponent(input.accessToken)}`;

  /** Threads downloads and converts media after the container exists; publishing before that fails. */
  const container = async (body: Record<string, unknown>) => {
    const { id } = await post('threads', body);
    await waitFor('Threads', 5, async () => {
      const state = await fetchJsonOrThrow<{ status?: string; error_message?: string }>(
        `${THREADS}/${encodeURIComponent(id)}?fields=status,error_message&${token}`
      );
      if (state.status === 'ERROR' || state.status === 'EXPIRED') {
        throw new PermanentPublishError(`Threads could not process the post (${state.error_message || state.status}).`);
      }
      return state.status === 'FINISHED' || state.status === 'PUBLISHED' ? true : null;
    });
    return id;
  };
  const describe = (m: ResolvedMediaItem) => ({
    media_type: m.kind === 'video' ? 'VIDEO' : 'IMAGE',
    [m.kind === 'video' ? 'video_url' : 'image_url']: m.publicUrl,
    ...(m.altText?.trim() ? { alt_text: m.altText.trim().slice(0, 1000) } : {}),
  });

  const media = input.items.map((item) => attachedMedia(input, item));
  requirePublicUrls('Threads', media.flat());

  const { posted, warning } = await publishParts<string>(input.items.length, async (i, ids) => {
    const shared = { text: input.items[i]!.text, ...(ids.length ? { reply_to_id: ids.at(-1) } : {}) };
    const files = media[i]!;
    let creationId: string;
    if (files.length > 1) {
      const children: string[] = [];
      for (const m of files) children.push(await container({ ...describe(m), is_carousel_item: true }));
      creationId = await container({ media_type: 'CAROUSEL', children: children.join(','), ...shared });
    } else {
      creationId = await container({ ...(files[0] ? describe(files[0]) : { media_type: 'TEXT' }), ...shared });
    }
    if (!ids.length) await input.beforePublish?.();
    return (await post('threads_publish', { creation_id: creationId })).id;
  });

  const link = await fetchJsonOrThrow<{ permalink?: string }>(
    `${THREADS}/${encodeURIComponent(posted[0]!)}?fields=permalink&${token}`
  ).catch(() => ({ permalink: undefined }));
  return {
    externalPostId: posted[0]!,
    externalUrl: link.permalink || `https://www.threads.net/@${input.username}`,
    extraPostIds: posted.slice(1),
    warning,
  };
}

// --------------------------------------------------------------------------------------- Facebook

/**
 * For platforms that download photos from this app. Ones they do not take are replaced by a converted copy,
 * which exists until the post is out. An animation that is too large stays as it is, so the platform can say so.
 */
export async function withHostedPhotos<T>(
  media: ResolvedMediaItem[],
  accepted: { types: readonly string[]; maxBytes: number },
  send: (media: ResolvedMediaItem[]) => Promise<T>
): Promise<T> {
  const temporary: Array<() => Promise<void>> = [];
  try {
    const ready: ResolvedMediaItem[] = [];
    for (const m of media) {
      const known = accepted.types.includes(m.mimeType);
      if (m.kind !== 'image' || (known && ((m.bytes ?? 0) <= accepted.maxBytes || m.mimeType === 'image/gif'))) {
        ready.push(m);
        continue;
      }
      const { blob } = await prepareImage(m, { maxBytes: accepted.maxBytes, jpegOnly: true });
      const hosted = await hostTemporaryImage(new Uint8Array(await blob.arrayBuffer()));
      temporary.push(hosted.remove);
      ready.push({ ...m, publicUrl: hosted.publicUrl, mimeType: 'image/jpeg' });
    }
    return await send(ready);
  } finally {
    for (const remove of temporary) {
      await remove().catch((err: Error) => console.error('[publish] converted photo was not removed:', err.message));
    }
  }
}

export async function publishToFacebook(input: PublishRequest): Promise<PublishResult> {
  const slide = input.items[0];
  if (!slide) throw new PermanentPublishError('Facebook post requires text.');
  const page = input.externalAccountId;
  const post = <T,>(edge: string, body: Record<string, unknown>) =>
    fetchJsonOrThrow<T>(`${FACEBOOK_GRAPH}/${page}/${edge}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, access_token: input.accessToken }),
    });
  const result = (id: string, url = `https://www.facebook.com/${id}`, warning?: string) => ({
    externalPostId: id,
    externalUrl: url,
    warning,
  });

  const media = attachedMedia(input, slide);
  requirePublicUrls('Facebook', media);
  const first = media[0];
  if (!first) {
    await input.beforePublish?.();
    return result((await post<{ id: string }>('feed', { message: slide.text })).id);
  }

  if (input.format === 'REEL') {
    const { video_id: videoId, upload_url: uploadUrl } = await post<{ video_id: string; upload_url: string }>(
      'video_reels',
      { upload_phase: 'start' }
    );
    const sent = await fetch(uploadUrl, {
      method: 'POST',
      headers: { Authorization: `OAuth ${input.accessToken}`, file_url: first.publicUrl },
    });
    if (!sent.ok) throw new Error(`Facebook could not fetch the video (${await problem(sent)})`);
    await input.beforePublish?.();
    await post('video_reels', {
      video_id: videoId,
      upload_phase: 'finish',
      video_state: 'PUBLISHED',
      description: slide.text,
    });
    const url = `https://www.facebook.com/reel/${videoId}`;
    // Facebook has accepted the Reel, so from here a problem is reported and never retried blindly.
    let status: string | undefined;
    for (let i = 0; i < 24 && status !== 'ready'; i++) {
      await wait(5);
      const state = await fetchJsonOrThrow<{ status?: { video_status?: string } }>(
        `${FACEBOOK_GRAPH}/${videoId}?fields=status&access_token=${encodeURIComponent(input.accessToken)}`
      ).catch(() => null);
      status = state?.status?.video_status;
      if (status === 'error' || status === 'upload_failed' || status === 'expired') {
        throw new PermanentPublishError('Facebook could not process this Reel. It must be vertical and 3 to 90 seconds long.');
      }
    }
    return result(videoId, url, status === 'ready' ? undefined : 'Facebook is still processing this Reel. It appears on the Page once that is done.');
  }

  if (first.kind === 'video') {
    await input.beforePublish?.();
    const { id } = await post<{ id: string }>('videos', { file_url: first.publicUrl, description: slide.text });
    return result(id, `https://www.facebook.com/${page}/videos/${id}`);
  }
  const photos = { types: ['image/jpeg', 'image/png', 'image/gif'], maxBytes: 10 * MB };
  return withHostedPhotos(media, photos, async (media) => {
    if (media.length === 1) {
      await input.beforePublish?.();
      const photo = await post<{ id: string; post_id?: string }>('photos', { url: media[0]!.publicUrl, caption: slide.text });
      return result(photo.post_id ?? photo.id);
    }
    const attached: Array<{ media_fbid: string }> = [];
    for (const m of media) {
      attached.push({ media_fbid: (await post<{ id: string }>('photos', { url: m.publicUrl, published: false })).id });
    }
    await input.beforePublish?.();
    return result((await post<{ id: string }>('feed', { message: slide.text, attached_media: attached })).id);
  });
}

// ---------------------------------------------------------------------------------------- Bluesky

/** Bluesky does not detect links or hashtags itself. Positions are counted in UTF-8 bytes. */
export function blueskyFacets(text: string) {
  const bytes = (value: string) => Buffer.byteLength(value, 'utf8');
  const facets: Array<{ index: { byteStart: number; byteEnd: number }; features: Array<Record<string, string>> }> = [];
  const add = (start: number, value: string, feature: Record<string, string>) => {
    const byteStart = bytes(text.slice(0, start));
    facets.push({ index: { byteStart, byteEnd: byteStart + bytes(value) }, features: [feature] });
  };
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const uri = m[0].replace(/[.,;:!?'")\]]+$/, '');
    add(m.index, uri, { $type: 'app.bsky.richtext.facet#link', uri });
  }
  for (const m of text.matchAll(/(?<=^|\s)#([\p{L}\p{N}_]*\p{L}[\p{L}\p{N}_]*)/gu)) {
    if (m[1]!.length <= 64) add(m.index, m[0], { $type: 'app.bsky.richtext.facet#tag', tag: m[1]! });
  }
  return facets;
}

interface BlueskySession {
  accessJwt: string;
  did: string;
  didDoc?: { service?: Array<{ id?: string; serviceEndpoint?: string }> };
}

export const BLUESKY_SERVER = 'https://bsky.social';

/** People can name their own Bluesky server, so it is checked before this app calls it. */
export async function assertBlueskyServer(url: string): Promise<void> {
  if (url !== BLUESKY_SERVER) await assertPublicUrl(url, { httpsOnly: true });
}

export async function publishToBluesky(input: PublishRequest): Promise<PublishResult> {
  const service = (input.metadata.serviceUrl as string) || BLUESKY_SERVER;
  await assertBlueskyServer(service);
  const session = await fetchJsonOrThrow<BlueskySession>(`${service}/xrpc/com.atproto.server.createSession`, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: input.username, password: input.accessToken }),
  });
  const auth = { Authorization: `Bearer ${session.accessJwt}` };

  const uploadVideo = async (media: ResolvedMediaItem) => {
    const source = await openMediaForUpload(media.publicUrl);
    try {
      // bsky.social is only a front door. The permission must name the server that holds the account.
      const home = session.didDoc?.service?.find((s) => s.id?.endsWith('#atproto_pds'))?.serviceEndpoint ?? service;
      const params = new URLSearchParams({
        aud: `did:web:${new URL(home).host}`,
        lxm: 'com.atproto.repo.uploadBlob',
        exp: String(Math.floor(Date.now() / 1000) + 30 * 60),
      });
      const { token } = await fetchJsonOrThrow<{ token: string }>(
        `${service}/xrpc/com.atproto.server.getServiceAuth?${params}`,
        { headers: auth, redirect: 'error' }
      );
      type Job = { jobId?: string; state?: string; blob?: unknown; error?: string; message?: string };
      const name = `${media.id}.mp4`;
      const res = await fetch(
        `https://video.bsky.app/xrpc/app.bsky.video.uploadVideo?${new URLSearchParams({ did: session.did, name })}`,
        { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'video/mp4' }, body: await source.blob() }
      );
      // A video sent before comes back as an error that still carries the finished file.
      const reply = (await res.json().catch(() => ({}))) as Job & { jobStatus?: Job };
      const started = reply.jobStatus ?? reply;
      if (!started.blob && !started.jobId) {
        const reason = started.message || started.error || String(res.status);
        if (res.status >= 400 && res.status < 500) throw new PermanentPublishError(`Bluesky refused the video: ${reason}`);
        throw new Error(`Bluesky video upload failed: ${reason}`);
      }
      const video =
        started.blob ??
        (await waitFor('Bluesky', 3, async () => {
          const { jobStatus } = await fetchJsonOrThrow<{ jobStatus: Job }>(
            `https://video.bsky.app/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(started.jobId!)}`
          );
          if (jobStatus.blob) return jobStatus.blob;
          if (jobStatus.state === 'JOB_STATE_FAILED') {
            throw new PermanentPublishError(`Bluesky could not process the video: ${jobStatus.message || jobStatus.error || 'no reason given'}`);
          }
          return null;
        }));
      const aspectRatio = await readVideoSize(source).catch(() => null);
      return {
        $type: 'app.bsky.embed.video',
        video,
        ...(media.altText?.trim() ? { alt: media.altText.trim() } : {}),
        ...(aspectRatio ? { aspectRatio } : {}),
      };
    } finally {
      await source.close();
    }
  };

  const embeds: Array<Record<string, unknown> | undefined> = [];
  for (const item of input.items) {
    const media = attachedMedia(input, item);
    if (media[0]?.kind === 'video') {
      embeds.push(await uploadVideo(media[0]));
      continue;
    }
    const images = [];
    for (const m of media) {
      const { blob, width, height } = await prepareImage(m, { maxBytes: 2_000_000, stripMetadata: true });
      const uploaded = await fetchJsonOrThrow<{ blob: unknown }>(`${service}/xrpc/com.atproto.repo.uploadBlob`, {
        method: 'POST',
        redirect: 'error',
        headers: { ...auth, 'Content-Type': blob.type },
        body: blob,
      });
      images.push({
        image: uploaded.blob,
        alt: m.altText?.trim() ?? '',
        ...(width && height ? { aspectRatio: { width, height } } : {}),
      });
    }
    embeds.push(images.length ? { $type: 'app.bsky.embed.images', images } : undefined);
  }

  await input.beforePublish?.();
  const { posted, warning } = await publishParts<{ uri: string; cid: string }>(input.items.length, (i, refs) => {
    const text = input.items[i]!.text;
    const facets = blueskyFacets(text);
    return fetchJsonOrThrow<{ uri: string; cid: string }>(`${service}/xrpc/com.atproto.repo.createRecord`, {
      method: 'POST',
      redirect: 'error',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo: session.did,
        collection: 'app.bsky.feed.post',
        record: {
          $type: 'app.bsky.feed.post',
          text,
          createdAt: new Date().toISOString(),
          ...(facets.length ? { facets } : {}),
          ...(embeds[i] ? { embed: embeds[i] } : {}),
          ...(refs.length ? { reply: { root: refs[0], parent: refs.at(-1) } } : {}),
        },
      }),
    });
  });

  const rkey = posted[0]!.uri.split('/').pop() || '';
  return {
    externalPostId: posted[0]!.uri,
    externalUrl: `https://bsky.app/profile/${input.username}/post/${rkey}`,
    extraPostIds: posted.slice(1).map((p) => p.uri),
    warning,
  };
}
