import crypto from 'node:crypto';
import {
  FACEBOOK_GRAPH,
  FACEBOOK_LOGIN,
  PermanentPublishError,
  ProviderHttpError,
  fetchJsonOrThrow,
  fetchTokenOrThrow,
  type AuthenticatedAccount,
  type OAuthCallbackParams,
  type OAuthStartParams,
  type PublishRequest,
  type PublishResult,
  type ResolvedMediaItem,
  type SocialProviderAdapter,
} from './types';
import { openMediaForUpload, type UploadSource } from '../media';
import {
  BLUESKY_SERVER,
  assertBlueskyServer,
  publishToBluesky,
  publishToFacebook,
  publishToLinkedIn,
  publishToThreads,
  publishToX,
} from './publish-media';

function envPair(a: string, b: string) {
  return {
    id: process.env[a]?.trim() || '',
    secret: process.env[b]?.trim() || '',
    missing: [(!process.env[a]?.trim() ? a : null), (!process.env[b]?.trim() ? b : null)].filter(
      (v): v is string => Boolean(v)
    ),
  };
}

const YOUTUBE_CHUNK_BYTES = 4 * 1024 * 1024; // must be a multiple of 256 KB
const YOUTUBE_MAX_STALLS = 5;

async function describeYouTubeError(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const { error } = JSON.parse(text) as { error?: { message?: string; errors?: Array<{ reason?: string }> } };
    const reason = error?.errors?.[0]?.reason;
    const message = error?.message?.replace(/<[^>]+>/g, '');
    if (message) return reason ? `${message} [${reason}]` : message;
  } catch {
    // Not JSON; use the raw text below.
  }
  return text.slice(0, 300) || 'no details';
}

/** Google's resumable protocol: 308 means "send more", and an interrupted upload can be resumed. */
async function uploadToYouTubeSession(
  location: string,
  source: UploadSource,
  mimeType: string,
  beforeLastChunk: () => Promise<void>,
  retryDelayMs = 1000
): Promise<string> {
  let offset = 0;
  let stalls = 0;
  let resuming = false;

  for (;;) {
    let res: Response | null = null;
    let failure = '';
    // The video exists on YouTube once the last bytes arrive.
    if (!resuming && offset + YOUTUBE_CHUNK_BYTES >= source.size) await beforeLastChunk();
    try {
      if (resuming) {
        res = await fetch(location, { method: 'PUT', headers: { 'Content-Range': `bytes */${source.size}` } });
      } else {
        const end = Math.min(offset + YOUTUBE_CHUNK_BYTES, source.size);
        res = await fetch(location, {
          method: 'PUT',
          headers: {
            'Content-Type': mimeType,
            'Content-Range': `bytes ${offset}-${end - 1}/${source.size}`,
          },
          body: await source.read(offset, end),
        });
      }
    } catch (err) {
      failure = err instanceof Error ? err.message : 'network error';
    }

    if (res?.ok) {
      const video = (await res.json()) as { id?: string };
      if (!video.id) throw new PermanentPublishError('YouTube accepted the upload but returned no video id. Check YouTube Studio.');
      return video.id;
    }
    if (res?.status === 308) {
      await res.body?.cancel();
      const received = res.headers.get('range')?.match(/-(\d+)$/)?.[1];
      const next = received ? Number(received) + 1 : 0;
      resuming = false;
      if (next > offset) stalls = 0;
      else failure = 'no progress';
      offset = next;
      if (!failure) continue;
    } else if (res) {
      failure = `${res.status}: ${await describeYouTubeError(res)}`;
      if (res.status < 500 && res.status !== 429 && res.status !== 408) {
        throw new ProviderHttpError(`YouTube upload failed (${failure})`, res.status);
      }
    }

    if (++stalls > YOUTUBE_MAX_STALLS) throw new Error(`YouTube upload failed (${failure})`);
    await new Promise((r) => setTimeout(r, retryDelayMs * 2 ** (stalls - 1)));
    resuming = true;
  }
}

/** The video is already live here, so a thumbnail problem is reported and never thrown. */
async function setYouTubeThumbnail(
  videoId: string,
  image: ResolvedMediaItem | undefined,
  accessToken: string
): Promise<string | undefined> {
  try {
    if (!image) throw new Error('the image is no longer in your media library');
    const source = await openMediaForUpload(image.publicUrl);
    try {
      if (source.size > 2 * 1024 * 1024) throw new Error('the image is larger than 2 MB');
      const res = await fetch(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': image.mimeType },
          body: await source.read(0, source.size),
        }
      );
      if (!res.ok) throw new Error(await describeYouTubeError(res));
      return undefined;
    } finally {
      await source.close();
    }
  } catch (err) {
    return `The thumbnail was not applied (${err instanceof Error ? err.message : 'unknown error'}). Add it in YouTube Studio.`;
  }
}

export const tiktokAdapter: SocialProviderAdapter = {
  id: 'tiktok',
  isConfigured: () => envPair('TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET').missing.length === 0,
  getMissingEnvVars: () => envPair('TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET').missing,
  getRedirectUri: (origin) => `${origin}/api/v1/oauth/tiktok/callback`,
  buildAuthUrl({ origin, state, codeVerifier }: OAuthStartParams) {
    const { id } = envPair('TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET');
    // TikTok Desktop Login Kit v2 expects lowercase hex SHA-256 PKCE code_challenge
    const hexChallenge = crypto.createHash('sha256').update(codeVerifier).digest('hex');
    const scopes =
      process.env.TIKTOK_SCOPES?.trim() ||
      'user.info.basic,user.info.stats,video.list,video.upload';
    const url = new URL('https://www.tiktok.com/v2/auth/authorize/');
    url.searchParams.set('client_key', id);
    url.searchParams.set('scope', scopes);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', hexChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  },
  async exchangeCode({ origin, code, codeVerifier }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET');
    const tok = await fetchTokenOrThrow<{
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      open_id: string;
      scope?: string;
    }>('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: id,
        client_secret: secret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: this.getRedirectUri(origin),
        code_verifier: codeVerifier,
      }).toString(),
    });
    const info = await fetchJsonOrThrow<{
      data?: { user?: { open_id: string; display_name?: string; avatar_url?: string } };
    }>('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url', {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    }).catch(() => ({
      data: {
        user: {
          open_id: tok.open_id,
          display_name: 'TikTok Creator',
          avatar_url: undefined as string | undefined,
        },
      },
    }));
    const user = info.data?.user;
    const handle = (user?.display_name || tok.open_id.slice(0, 14))
      .toLowerCase()
      .replace(/[^a-z0-9._]/g, '');
    return {
      externalAccountId: tok.open_id,
      username: handle || tok.open_id.slice(0, 14),
      displayName: user?.display_name || `@${handle}`,
      avatarUrl: user?.avatar_url,
      profileUrl: `https://www.tiktok.com/@${handle}`,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token,
      expiresInSeconds: tok.expires_in ?? 86400,
      scopes: (tok.scope || 'video.upload').split(','),
    };
  },
  async refreshToken(refreshToken: string) {
    const { id, secret } = envPair('TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET');
    const tok = await fetchTokenOrThrow<{
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    }>('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: id,
        client_secret: secret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }).toString(),
    });
    return {
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token ?? refreshToken,
      expiresInSeconds: tok.expires_in ?? 86400,
    };
  },
  async publish(input: PublishRequest): Promise<PublishResult> {
    const slide = input.items[0];
    if (!slide) throw new PermanentPublishError('TikTok post requires content.');
    const media = slide.mediaIds.map((id) => input.mediaById[id]).filter((m): m is NonNullable<typeof m> => Boolean(m));
    const video = media.find((m) => m.kind === 'video');
    if (!video) throw new PermanentPublishError('TikTok needs a video. Attach an MP4, MOV or WebM file and post again.');

    // Always the inbox, wherever the file is stored: the app tells people they finish and post it in TikTok.
    const source = await openMediaForUpload(video.publicUrl);
    try {
      const totalSize = source.size;
      // TikTok folds the remainder into the last chunk, so chunks stay under 20 MB.
      const chunkSize = totalSize < 20 * 1024 * 1024 ? totalSize : 10 * 1024 * 1024;
      const totalChunkCount = Math.max(1, Math.floor(totalSize / chunkSize));

      const initRes = await fetchJsonOrThrow<{
        data?: { publish_id?: string; upload_url?: string };
      }>('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          source_info: {
            source: 'FILE_UPLOAD',
            video_size: totalSize,
            chunk_size: chunkSize,
            total_chunk_count: totalChunkCount,
          },
        }),
      });

      const uploadUrl = initRes.data?.upload_url;
      const publishId = initRes.data?.publish_id;
      if (!uploadUrl || !publishId) {
        throw new Error('TikTok inbox upload init did not return upload_url.');
      }

      for (let i = 0; i < totalChunkCount; i++) {
        const start = i * chunkSize;
        const end = i === totalChunkCount - 1 ? totalSize : start + chunkSize;
        const chunk = await source.read(start, end);
        if (i === totalChunkCount - 1) await input.beforePublish?.();
        const putRes = await fetch(uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Type': video.mimeType || 'video/mp4',
            'Content-Length': String(chunk.byteLength),
            'Content-Range': `bytes ${start}-${end - 1}/${totalSize}`,
          },
          body: chunk,
        });
        if (![200, 201, 206].includes(putRes.status)) {
          throw new ProviderHttpError(`TikTok chunk ${i + 1}/${totalChunkCount} upload failed (${putRes.status}).`, putRes.status);
        }
      }

      return {
        externalPostId: publishId,
        externalUrl: `https://www.tiktok.com/@${input.username}`,
      };
    } finally {
      await source.close();
    }
  },
};

export const youtubeAdapter: SocialProviderAdapter = {
  id: 'youtube',
  isConfigured: () => envPair('YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET').missing.length === 0,
  getMissingEnvVars: () => envPair('YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET').missing,
  getRedirectUri: (origin) => `${origin}/api/v1/oauth/youtube/callback`,
  buildAuthUrl({ origin, state }: OAuthStartParams) {
    const { id } = envPair('YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET');
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', id);
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set(
      'scope',
      'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly'
    );
    url.searchParams.set('state', state);
    return url.toString();
  },
  async exchangeCode({ origin, code }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET');
    const tok = await fetchTokenOrThrow<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: id,
          client_secret: secret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: this.getRedirectUri(origin),
        }).toString(),
      }
    );
    const ch = await fetchJsonOrThrow<{
      items?: Array<{
        id: string;
        snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } };
      }>;
    }>('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    const item = ch.items?.[0];
    if (!item) throw new Error('No YouTube channel found on this Google account.');
    const handle = (item.snippet?.customUrl || item.id).replace(/^@/, '');
    return {
      externalAccountId: item.id,
      username: handle,
      displayName: item.snippet?.title || handle,
      avatarUrl: item.snippet?.thumbnails?.default?.url,
      profileUrl: `https://youtube.com/@${handle}`,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token,
      expiresInSeconds: tok.expires_in ?? 3600,
      scopes: ['youtube.upload', 'youtube.readonly'],
    };
  },
  async refreshToken(refreshToken: string) {
    const { id, secret } = envPair('YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET');
    const tok = await fetchTokenOrThrow<{ access_token: string; expires_in?: number }>(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: id,
          client_secret: secret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
      }
    );
    return { accessToken: tok.access_token, refreshToken, expiresInSeconds: tok.expires_in ?? 3600 };
  },
  async publish(input: PublishRequest): Promise<PublishResult> {
    const slide = input.items[0];
    if (!slide) throw new PermanentPublishError('YouTube post requires title/description.');
    const media = slide.mediaIds.map((id) => input.mediaById[id]).filter((m): m is NonNullable<typeof m> => Boolean(m));
    const video = media.find((m) => m.kind === 'video');
    if (!video) {
      throw new PermanentPublishError('YouTube needs a video. Attach an MP4, MOV or WebM file and post again.');
    }

    // YouTube rejects angle brackets in both fields.
    const clean = (value: string) => value.replace(/[<>]/g, '');
    const title =
      clean(input.settings.title || slide.text.split('\n')[0] || '').trim().slice(0, 100) ||
      'Untitled Video';

    const source = await openMediaForUpload(video.publicUrl);
    try {
      const { settings } = input;
      const initUrl = new URL('https://www.googleapis.com/upload/youtube/v3/videos');
      initUrl.searchParams.set('uploadType', 'resumable');
      initUrl.searchParams.set(
        'part',
        settings.paidPromotion ? 'snippet,status,paidProductPlacementDetails' : 'snippet,status'
      );
      initUrl.searchParams.set('notifySubscribers', String(settings.notifySubscribers !== false));
      const tags = (settings.tags ?? []).map((t) => clean(t).trim()).filter(Boolean);
      const initRes = await fetch(
        initUrl.toString(),
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${input.accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Length': String(source.size),
            'X-Upload-Content-Type': video.mimeType,
          },
          body: JSON.stringify({
            snippet: {
              title,
              description: clean(slide.text),
              categoryId: settings.categoryId || '22',
              ...(tags.length ? { tags } : {}),
            },
            status: {
              privacyStatus: settings.privacyStatus || 'public',
              selfDeclaredMadeForKids: settings.madeForKids === true,
              ...(settings.containsSyntheticMedia ? { containsSyntheticMedia: true } : {}),
            },
            ...(settings.paidPromotion
              ? { paidProductPlacementDetails: { hasPaidProductPlacement: true } }
              : {}),
          }),
        }
      );
      const uploadLocation = initRes.headers.get('location');
      if (!initRes.ok || !uploadLocation) {
        const message = `YouTube refused the upload (${initRes.status}): ${await describeYouTubeError(initRes)}`;
        // Bad metadata, missing channel, disabled API and exhausted daily quota will not fix themselves.
        if (initRes.status === 400 || initRes.status === 403) throw new PermanentPublishError(message);
        throw new ProviderHttpError(message, initRes.status);
      }
      const videoId = await uploadToYouTubeSession(uploadLocation, source, video.mimeType, async () => input.beforePublish?.());
      const warning =
        settings.thumbnailMediaId && input.format !== 'SHORT'
          ? await setYouTubeThumbnail(videoId, input.mediaById[settings.thumbnailMediaId], input.accessToken)
          : undefined;
      return { externalPostId: videoId, externalUrl: `https://youtube.com/watch?v=${videoId}`, warning };
    } finally {
      await source.close();
    }
  },
};

const X_SCOPES = 'tweet.read tweet.write users.read media offline.access';

export const xAdapter: SocialProviderAdapter = {
  id: 'x',
  isConfigured: () => envPair('X_CLIENT_ID', 'X_CLIENT_SECRET').missing.length === 0,
  getMissingEnvVars: () => envPair('X_CLIENT_ID', 'X_CLIENT_SECRET').missing,
  getRedirectUri: (origin) => `${origin}/api/v1/oauth/x/callback`,
  buildAuthUrl({ origin, state, codeChallenge }: OAuthStartParams) {
    const { id } = envPair('X_CLIENT_ID', 'X_CLIENT_SECRET');
    const url = new URL('https://x.com/i/oauth2/authorize');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', id);
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('scope', X_SCOPES);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  },
  async exchangeCode({ origin, code, codeVerifier }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('X_CLIENT_ID', 'X_CLIENT_SECRET');
    const basic = Buffer.from(`${id}:${secret}`).toString('base64');
    const tok = await fetchTokenOrThrow<{ access_token: string; refresh_token?: string; expires_in?: number; scope?: string }>(
      'https://api.x.com/2/oauth2/token',
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          code,
          grant_type: 'authorization_code',
          redirect_uri: this.getRedirectUri(origin),
          code_verifier: codeVerifier,
        }).toString(),
      }
    );
    const me = await fetchJsonOrThrow<{
      data: { id: string; username: string; name: string; profile_image_url?: string };
    }>('https://api.x.com/2/users/me?user.fields=profile_image_url', {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    return {
      externalAccountId: me.data.id,
      username: me.data.username,
      displayName: me.data.name,
      avatarUrl: me.data.profile_image_url,
      profileUrl: `https://x.com/${me.data.username}`,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token,
      expiresInSeconds: tok.expires_in ?? 7200,
      scopes: (tok.scope || X_SCOPES).split(' '),
    };
  },
  async refreshToken(refreshToken: string) {
    const { id, secret } = envPair('X_CLIENT_ID', 'X_CLIENT_SECRET');
    const basic = Buffer.from(`${id}:${secret}`).toString('base64');
    const tok = await fetchTokenOrThrow<{ access_token: string; refresh_token?: string; expires_in?: number }>(
      'https://api.x.com/2/oauth2/token',
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
      }
    );
    return {
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token ?? refreshToken,
      expiresInSeconds: tok.expires_in ?? 7200,
    };
  },
  publish: publishToX,
};

export const linkedinAdapter: SocialProviderAdapter = {
  id: 'linkedin',
  isConfigured: () => envPair('LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET').missing.length === 0,
  getMissingEnvVars: () => envPair('LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET').missing,
  getRedirectUri: (origin) => `${origin}/api/v1/oauth/linkedin/callback`,
  buildAuthUrl({ origin, state }: OAuthStartParams) {
    const { id } = envPair('LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET');
    const url = new URL('https://www.linkedin.com/oauth/v2/authorization');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', id);
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('scope', 'openid profile email w_member_social');
    url.searchParams.set('state', state);
    return url.toString();
  },
  async exchangeCode({ origin, code }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET');
    const tok = await fetchTokenOrThrow<{ access_token: string; expires_in?: number }>(
      'https://www.linkedin.com/oauth/v2/accessToken',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: this.getRedirectUri(origin),
          client_id: id,
          client_secret: secret,
        }).toString(),
      }
    );
    const info = await fetchJsonOrThrow<{ sub: string; name?: string; picture?: string }>(
      'https://api.linkedin.com/v2/userinfo',
      { headers: { Authorization: `Bearer ${tok.access_token}` } }
    );
    return {
      externalAccountId: info.sub,
      username: info.sub,
      displayName: info.name || 'LinkedIn Profile',
      avatarUrl: info.picture,
      profileUrl: 'https://www.linkedin.com/feed/',
      accessToken: tok.access_token,
      expiresInSeconds: tok.expires_in ?? 60 * 86400,
      scopes: ['openid', 'profile', 'w_member_social'],
    };
  },
  publish: publishToLinkedIn,
};

/** manage_replies is what lets a post with several parts continue as replies to its first part. */
const THREADS_SCOPES = [
  'threads_basic',
  'threads_content_publish',
  'threads_manage_replies',
  'threads_manage_insights',
];

export const threadsAdapter: SocialProviderAdapter = {
  id: 'threads',
  isConfigured: () => envPair('THREADS_APP_ID', 'THREADS_APP_SECRET').missing.length === 0,
  getMissingEnvVars: () => envPair('THREADS_APP_ID', 'THREADS_APP_SECRET').missing,
  getRedirectUri: (origin) => `${origin}/api/v1/oauth/threads/callback`,
  buildAuthUrl({ origin, state }: OAuthStartParams) {
    const { id } = envPair('THREADS_APP_ID', 'THREADS_APP_SECRET');
    const url = new URL('https://threads.net/oauth/authorize');
    url.searchParams.set('client_id', id);
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('scope', THREADS_SCOPES.join(','));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    return url.toString();
  },
  async exchangeCode({ origin, code }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('THREADS_APP_ID', 'THREADS_APP_SECRET');
    const short = await fetchJsonOrThrow<{ access_token: string }>(
      'https://graph.threads.net/oauth/access_token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: id,
          client_secret: secret,
          grant_type: 'authorization_code',
          redirect_uri: this.getRedirectUri(origin),
          code,
        }).toString(),
      }
    );
    // The first token only lasts an hour, which would break anything scheduled for later.
    const longUrl = new URL('https://graph.threads.net/access_token');
    longUrl.searchParams.set('grant_type', 'th_exchange_token');
    longUrl.searchParams.set('client_secret', secret);
    longUrl.searchParams.set('access_token', short.access_token);
    const tok = await fetchTokenOrThrow<{ access_token: string; expires_in?: number }>(longUrl.toString());
    const me = await fetchJsonOrThrow<{ id: string; username: string; name?: string; threads_profile_picture_url?: string }>(
      `https://graph.threads.net/v1.0/me?fields=id,username,name,threads_profile_picture_url&access_token=${encodeURIComponent(tok.access_token)}`
    );
    return {
      externalAccountId: me.id,
      username: me.username,
      displayName: me.name || `@${me.username}`,
      avatarUrl: me.threads_profile_picture_url,
      profileUrl: `https://www.threads.net/@${me.username}`,
      accessToken: tok.access_token,
      refreshToken: tok.access_token,
      expiresInSeconds: tok.expires_in ?? 60 * 86400,
      scopes: THREADS_SCOPES,
    };
  },
  async refreshToken(_refreshToken: string, currentAccessToken: string) {
    const url = new URL('https://graph.threads.net/refresh_access_token');
    url.searchParams.set('grant_type', 'th_refresh_token');
    url.searchParams.set('access_token', currentAccessToken);
    const tok = await fetchTokenOrThrow<{ access_token: string; expires_in?: number }>(url.toString());
    return {
      accessToken: tok.access_token,
      refreshToken: tok.access_token,
      expiresInSeconds: tok.expires_in ?? 60 * 86400,
    };
  },
  publish: publishToThreads,
};

export const facebookAdapter: SocialProviderAdapter = {
  id: 'facebook',
  isConfigured: () => envPair('META_APP_ID', 'META_APP_SECRET').missing.length === 0,
  getMissingEnvVars: () => envPair('META_APP_ID', 'META_APP_SECRET').missing,
  getRedirectUri: (origin) => `${origin}/api/v1/oauth/facebook/callback`,
  buildAuthUrl({ origin, state }: OAuthStartParams) {
    const { id } = envPair('META_APP_ID', 'META_APP_SECRET');
    const url = new URL(FACEBOOK_LOGIN);
    url.searchParams.set('client_id', id);
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('scope', 'pages_show_list,pages_read_engagement,pages_manage_posts');
    url.searchParams.set('state', state);
    return url.toString();
  },
  async exchangeCode({ origin, code }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('META_APP_ID', 'META_APP_SECRET');
    const tokUrl = new URL(`${FACEBOOK_GRAPH}/oauth/access_token`);
    tokUrl.searchParams.set('client_id', id);
    tokUrl.searchParams.set('client_secret', secret);
    tokUrl.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    tokUrl.searchParams.set('code', code);
    const short = await fetchJsonOrThrow<{ access_token: string }>(tokUrl.toString());
    // Page tokens last as long as the login they came from, and the first login only lasts an hour or two.
    const longUrl = new URL(`${FACEBOOK_GRAPH}/oauth/access_token`);
    longUrl.searchParams.set('grant_type', 'fb_exchange_token');
    longUrl.searchParams.set('client_id', id);
    longUrl.searchParams.set('client_secret', secret);
    longUrl.searchParams.set('fb_exchange_token', short.access_token);
    const tok = await fetchTokenOrThrow<{ access_token: string }>(longUrl.toString());
    const pages = await fetchJsonOrThrow<{
      data?: Array<{ id: string; name: string; access_token: string }>;
    }>(`${FACEBOOK_GRAPH}/me/accounts?access_token=${encodeURIComponent(tok.access_token)}`);
    const page = pages.data?.[0];
    if (!page) throw new Error('No Facebook Page was shared with this app. Click Connect again and choose a Page you manage in the Facebook window.');
    return {
      externalAccountId: page.id,
      username: page.id,
      displayName: page.name,
      profileUrl: `https://facebook.com/${page.id}`,
      accessToken: page.access_token,
      // No expiry: Page tokens from a long-lived login keep working until access is taken away.
      scopes: ['pages_manage_posts', 'pages_read_engagement'],
    };
  },
  publish: publishToFacebook,
};

export const blueskyAdapter: SocialProviderAdapter = {
  id: 'bluesky',
  isConfigured: () => true,
  getMissingEnvVars: () => [],
  getRedirectUri: (origin) => `${origin}/api/v1/oauth/bluesky/callback`,
  buildAuthUrl: ({ origin }) => `${origin}/channels?connect=bluesky`,
  async exchangeCode(): Promise<AuthenticatedAccount> {
    throw new Error('Bluesky uses direct handle + App Password sign-in via /api/v1/channels/bluesky.');
  },
  publish: publishToBluesky,
};

export async function authenticateBlueskyCredentials(input: {
  handle: string;
  appPassword: string;
  serviceUrl?: string;
}): Promise<AuthenticatedAccount> {
  const pds = (input.serviceUrl || BLUESKY_SERVER).replace(/\/+$/, '');
  await assertBlueskyServer(pds);
  const session = await fetchJsonOrThrow<{ did: string; handle: string; accessJwt: string }>(
    `${pds}/xrpc/com.atproto.server.createSession`,
    {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: input.handle.trim().replace(/^@/, ''),
        password: input.appPassword.trim(),
      }),
    }
  ).catch((err: Error) => {
    if (!(err instanceof ProviderHttpError)) throw new PermanentPublishError(`Could not reach ${pds}. Check the address and try again.`);
    // The reply is not repeated, because the address may be a server this person does not run.
    throw new PermanentPublishError(
      err.refused && err.status !== 429
        ? 'Bluesky did not accept this handle and app password. Create an app password in Bluesky under Settings, Privacy and security, App passwords. Your normal password does not work here.'
        : `Bluesky could not sign you in just now (${err.status}). Try again in a few minutes.`
    );
  });
  return {
    externalAccountId: session.did,
    username: session.handle,
    displayName: `@${session.handle}`,
    profileUrl: `https://bsky.app/profile/${session.handle}`,
    accessToken: input.appPassword.trim(), // Encrypted at rest via AES-256-GCM; used to open fresh ATProto session
    scopes: ['atproto.write'],
    metadata: { serviceUrl: pds },
  };
}
