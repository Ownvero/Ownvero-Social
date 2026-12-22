import crypto from 'node:crypto';
import {
  PermanentPublishError,
  fetchJsonOrThrow,
  type AuthenticatedAccount,
  type OAuthCallbackParams,
  type OAuthStartParams,
  type PublishRequest,
  type PublishResult,
  type ResolvedMediaItem,
  type SocialProviderAdapter,
} from './types';
import { openMediaForUpload, type UploadSource } from '../media';
import { PROVIDER_CATALOG } from '@/shared/contracts';

function envPair(a: string, b: string) {
  return {
    id: process.env[a]?.trim() || '',
    secret: process.env[b]?.trim() || '',
    missing: [(!process.env[a]?.trim() ? a : null), (!process.env[b]?.trim() ? b : null)].filter(
      (v): v is string => Boolean(v)
    ),
  };
}

/** Text-only adapters must never quietly publish a post without the media the user attached. */
function rejectMedia(provider: keyof typeof PROVIDER_CATALOG, input: PublishRequest): void {
  if (input.items.some((item) => item.mediaIds.length > 0)) {
    throw new PermanentPublishError(
      `Images and videos are not supported for ${PROVIDER_CATALOG[provider].shortName} yet, so nothing was posted.`
    );
  }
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
  retryDelayMs = 1000
): Promise<string> {
  let offset = 0;
  let stalls = 0;
  let resuming = false;

  for (;;) {
    let res: Response | null = null;
    let failure = '';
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
        throw new Error(`YouTube upload failed (${failure})`);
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
    const tok = await fetchJsonOrThrow<{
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
    const tok = await fetchJsonOrThrow<{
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
    if (!slide) throw new Error('TikTok post requires content.');
    const media = slide.mediaIds.map((id) => input.mediaById[id]).filter((m): m is NonNullable<typeof m> => Boolean(m));
    const video = media.find((m) => m.kind === 'video');
    if (!video) throw new Error('TikTok upload requires an attached video asset (.mp4/.mov/.webm).');

    // Check if the video is a local file (supports TikTok Sandbox FILE_UPLOAD to Creator Inbox!)
    if (/\/api\/v1\/media\/file\/[^/?#]+$/.test(video.publicUrl)) {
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
            throw new Error(`TikTok chunk ${i + 1}/${totalChunkCount} upload failed (${putRes.status}).`);
          }
        }

        return {
          externalPostId: publishId,
          externalUrl: `https://www.tiktok.com/@${input.username}`,
        };
      } finally {
        await source.close();
      }
    }

    const res = await fetchJsonOrThrow<{ data?: { publish_id?: string } }>(
      'https://open.tiktokapis.com/v2/post/publish/video/init/',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          post_info: {
            title: slide.text.slice(0, 2200),
            privacy_level: 'PUBLIC_TO_EVERYONE',
            disable_duet: false,
            disable_comment: false,
            disable_stitch: false,
          },
          source_info: {
            source: 'PULL_FROM_URL',
            video_url: video.publicUrl,
          },
        }),
      }
    );
    const publishId = res.data?.publish_id || `tt_${Date.now()}`;
    return {
      externalPostId: publishId,
      externalUrl: `https://www.tiktok.com/@${input.username}`,
    };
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
    const tok = await fetchJsonOrThrow<{ access_token: string; refresh_token?: string; expires_in?: number }>(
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
    const tok = await fetchJsonOrThrow<{ access_token: string; expires_in?: number }>(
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
    if (!slide) throw new Error('YouTube post requires title/description.');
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
        throw new Error(message);
      }
      const videoId = await uploadToYouTubeSession(uploadLocation, source, video.mimeType);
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
    url.searchParams.set('scope', 'tweet.read tweet.write users.read offline.access');
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return url.toString();
  },
  async exchangeCode({ origin, code, codeVerifier }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('X_CLIENT_ID', 'X_CLIENT_SECRET');
    const basic = Buffer.from(`${id}:${secret}`).toString('base64');
    const tok = await fetchJsonOrThrow<{ access_token: string; refresh_token?: string; expires_in?: number }>(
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
      scopes: ['tweet.read', 'tweet.write', 'users.read', 'offline.access'],
    };
  },
  async refreshToken(refreshToken: string) {
    const { id, secret } = envPair('X_CLIENT_ID', 'X_CLIENT_SECRET');
    const basic = Buffer.from(`${id}:${secret}`).toString('base64');
    const tok = await fetchJsonOrThrow<{ access_token: string; refresh_token?: string; expires_in?: number }>(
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
  async publish(input: PublishRequest): Promise<PublishResult> {
    rejectMedia('x', input);
    let previousId: string | undefined;
    const ids: string[] = [];

    for (const slide of input.items) {
      const body: Record<string, unknown> = { text: slide.text };
      if (previousId) {
        body.reply = { in_reply_to_tweet_id: previousId };
      }
      const created = await fetchJsonOrThrow<{ data: { id: string } }>('https://api.x.com/2/tweets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      previousId = created.data.id;
      ids.push(created.data.id);
    }

    let firstCommentExternalId: string | undefined;
    if (input.firstComment?.trim() && previousId) {
      const reply = await fetchJsonOrThrow<{ data: { id: string } }>('https://api.x.com/2/tweets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: input.firstComment.trim(),
          reply: { in_reply_to_tweet_id: previousId },
        }),
      });
      firstCommentExternalId = reply.data.id;
    }

    const rootId = ids[0]!;
    return {
      externalPostId: rootId,
      externalUrl: `https://x.com/${input.username}/status/${rootId}`,
      firstCommentExternalId,
      extraPostIds: ids.slice(1),
    };
  },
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
    const tok = await fetchJsonOrThrow<{ access_token: string; expires_in?: number }>(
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
  async publish(input: PublishRequest): Promise<PublishResult> {
    rejectMedia('linkedin', input);
    const slide = input.items[0];
    if (!slide) throw new Error('LinkedIn post requires text.');
    const res = await fetch('https://api.linkedin.com/rest/posts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json',
        'X-Restli-Protocol-Version': '2.0.0',
        'LinkedIn-Version': '202501',
      },
      body: JSON.stringify({
        author: `urn:li:person:${input.externalAccountId}`,
        commentary: slide.text,
        visibility: 'PUBLIC',
        distribution: {
          feedDistribution: 'MAIN_FEED',
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        lifecycleState: 'PUBLISHED',
      }),
    });
    if (!res.ok) {
      throw new Error(`LinkedIn publish failed (${res.status}): ${await res.text()}`);
    }
    const postUrn = res.headers.get('x-restli-id') || `urn:li:share:${Date.now()}`;
    return {
      externalPostId: postUrn,
      externalUrl: `https://www.linkedin.com/feed/update/${encodeURIComponent(postUrn)}`,
    };
  },
};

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
    url.searchParams.set('scope', 'threads_basic,threads_content_publish,threads_manage_insights');
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    return url.toString();
  },
  async exchangeCode({ origin, code }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('THREADS_APP_ID', 'THREADS_APP_SECRET');
    const tok = await fetchJsonOrThrow<{ access_token: string; user_id: string }>(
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
      expiresInSeconds: 60 * 86400,
      scopes: ['threads_basic', 'threads_content_publish'],
    };
  },
  async publish(input: PublishRequest): Promise<PublishResult> {
    rejectMedia('threads', input);
    let replyToId: string | undefined;
    const ids: string[] = [];
    for (const slide of input.items) {
      const container = await fetchJsonOrThrow<{ id: string }>(
        `https://graph.threads.net/v1.0/${input.externalAccountId}/threads`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            media_type: 'TEXT',
            text: slide.text,
            ...(replyToId ? { reply_to_id: replyToId } : {}),
            access_token: input.accessToken,
          }),
        }
      );
      const published = await fetchJsonOrThrow<{ id: string }>(
        `https://graph.threads.net/v1.0/${input.externalAccountId}/threads_publish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ creation_id: container.id, access_token: input.accessToken }),
        }
      );
      replyToId = published.id;
      ids.push(published.id);
    }
    return {
      externalPostId: ids[0]!,
      externalUrl: `https://www.threads.net/@${input.username}`,
      extraPostIds: ids.slice(1),
    };
  },
};

export const facebookAdapter: SocialProviderAdapter = {
  id: 'facebook',
  isConfigured: () => envPair('META_APP_ID', 'META_APP_SECRET').missing.length === 0,
  getMissingEnvVars: () => envPair('META_APP_ID', 'META_APP_SECRET').missing,
  getRedirectUri: (origin) => `${origin}/api/v1/oauth/facebook/callback`,
  buildAuthUrl({ origin, state }: OAuthStartParams) {
    const { id } = envPair('META_APP_ID', 'META_APP_SECRET');
    const url = new URL('https://www.facebook.com/v22.0/dialog/oauth');
    url.searchParams.set('client_id', id);
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('scope', 'pages_show_list,pages_read_engagement,pages_manage_posts');
    url.searchParams.set('state', state);
    return url.toString();
  },
  async exchangeCode({ origin, code }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { id, secret } = envPair('META_APP_ID', 'META_APP_SECRET');
    const tokUrl = new URL('https://graph.facebook.com/v22.0/oauth/access_token');
    tokUrl.searchParams.set('client_id', id);
    tokUrl.searchParams.set('client_secret', secret);
    tokUrl.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    tokUrl.searchParams.set('code', code);
    const tok = await fetchJsonOrThrow<{ access_token: string }>(tokUrl.toString());
    const pages = await fetchJsonOrThrow<{
      data?: Array<{ id: string; name: string; access_token: string }>;
    }>(`https://graph.facebook.com/v22.0/me/accounts?access_token=${encodeURIComponent(tok.access_token)}`);
    const page = pages.data?.[0];
    if (!page) throw new Error('No Facebook Page found for this account.');
    return {
      externalAccountId: page.id,
      username: page.id,
      displayName: page.name,
      profileUrl: `https://facebook.com/${page.id}`,
      accessToken: page.access_token,
      expiresInSeconds: 60 * 86400,
      scopes: ['pages_manage_posts', 'pages_read_engagement'],
    };
  },
  async publish(input: PublishRequest): Promise<PublishResult> {
    rejectMedia('facebook', input);
    const slide = input.items[0];
    if (!slide) throw new Error('Facebook post requires text.');
    const created = await fetchJsonOrThrow<{ id: string }>(
      `https://graph.facebook.com/v22.0/${input.externalAccountId}/feed`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: slide.text, access_token: input.accessToken }),
      }
    );
    return {
      externalPostId: created.id,
      externalUrl: `https://facebook.com/${created.id}`,
    };
  },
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
  async publish(input: PublishRequest): Promise<PublishResult> {
    rejectMedia('bluesky', input);
    const pds = (input.metadata.serviceUrl as string) || 'https://bsky.social';
    const session = await fetchJsonOrThrow<{ accessJwt: string; did: string }>(
      `${pds}/xrpc/com.atproto.server.createSession`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: input.username,
          password: input.accessToken,
        }),
      }
    );
    let rootRef: { uri: string; cid: string } | undefined;
    let parentRef: { uri: string; cid: string } | undefined;
    const uris: string[] = [];
    for (const slide of input.items) {
      const record: Record<string, unknown> = {
        $type: 'app.bsky.feed.post',
        text: slide.text.slice(0, 300),
        createdAt: new Date().toISOString(),
      };
      if (rootRef && parentRef) {
        record.reply = { root: rootRef, parent: parentRef };
      }
      const created = await fetchJsonOrThrow<{ uri: string; cid: string }>(
        `${pds}/xrpc/com.atproto.repo.createRecord`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.accessJwt}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            repo: session.did,
            collection: 'app.bsky.feed.post',
            record,
          }),
        }
      );
      if (!rootRef) rootRef = created;
      parentRef = created;
      uris.push(created.uri);
    }
    const rkey = uris[0]!.split('/').pop() || '';
    return {
      externalPostId: uris[0]!,
      externalUrl: `https://bsky.app/profile/${input.username}/post/${rkey}`,
      extraPostIds: uris.slice(1),
    };
  },
};

export async function authenticateBlueskyCredentials(input: {
  handle: string;
  appPassword: string;
  serviceUrl?: string;
}): Promise<AuthenticatedAccount> {
  const pds = (input.serviceUrl || 'https://bsky.social').replace(/\/+$/, '');
  const session = await fetchJsonOrThrow<{ did: string; handle: string; accessJwt: string }>(
    `${pds}/xrpc/com.atproto.server.createSession`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: input.handle.trim().replace(/^@/, ''),
        password: input.appPassword.trim(),
      }),
    }
  );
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
