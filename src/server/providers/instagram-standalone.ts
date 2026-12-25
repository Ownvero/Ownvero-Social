import { hostTemporaryImage } from '../media';
import { attachedMedia, prepareImage } from './publish-media';
import { INSTAGRAM_GRAPH, PermanentPublishError, fetchJsonOrThrow, fetchTokenOrThrow, type AuthenticatedAccount, type OAuthCallbackParams, type OAuthStartParams, type PublishRequest, type PublishResult, type ResolvedMediaItem, type SocialProviderAdapter } from './types';
import type { SlideItem } from '@/shared/contracts';

const IG_SCOPES = [
  'instagram_business_basic',
  'instagram_business_content_publish',
  'instagram_business_manage_comments',
  'instagram_business_manage_insights',
];

function getConfig() {
  return {
    appId: process.env.INSTAGRAM_STANDALONE_APP_ID?.trim() || '',
    appSecret: process.env.INSTAGRAM_STANDALONE_APP_SECRET?.trim() || '',
  };
}

async function pollInstagramContainer(
  containerId: string,
  accessToken: string,
  baseUrl = INSTAGRAM_GRAPH
): Promise<void> {
  for (let attempt = 0; attempt < 24; attempt++) {
    const status = await fetchJsonOrThrow<{ status_code?: string; status?: string }>(
      `${baseUrl}/${encodeURIComponent(containerId)}?fields=status_code,status&access_token=${encodeURIComponent(accessToken)}`
    );
    if (status.status_code === 'FINISHED' || status.status_code === 'PUBLISHED') return;
    if (status.status_code === 'ERROR' || status.status_code === 'EXPIRED') {
      throw new PermanentPublishError(`Instagram could not process the file (${status.status ?? status.status_code}).`);
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
  throw new Error('Timed out waiting for Instagram media container processing.');
}

/**
 * Instagram API with Instagram Login ("Standalone"):
 * End users log straight into Instagram with zero Facebook Page required.
 * Requires a Creator or Business (Professional) Instagram account.
 */
export const instagramStandaloneAdapter: SocialProviderAdapter = {
  id: 'instagram-standalone',

  isConfigured() {
    const { appId, appSecret } = getConfig();
    return Boolean(appId && appSecret);
  },

  getMissingEnvVars() {
    const { appId, appSecret } = getConfig();
    const missing: string[] = [];
    if (!appId) missing.push('INSTAGRAM_STANDALONE_APP_ID');
    if (!appSecret) missing.push('INSTAGRAM_STANDALONE_APP_SECRET');
    return missing;
  },

  getRedirectUri(origin: string) {
    return `${origin}/api/v1/oauth/instagram-standalone/callback`;
  },

  buildAuthUrl({ origin, state }: OAuthStartParams) {
    const { appId } = getConfig();
    const url = new URL('https://www.instagram.com/oauth/authorize');
    url.searchParams.set('enable_fb_login', '0');
    url.searchParams.set('force_authentication', '1');
    url.searchParams.set('client_id', appId);
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', IG_SCOPES.join(','));
    url.searchParams.set('state', state);
    return url.toString();
  },

  async exchangeCode({ origin, code }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { appId, appSecret } = getConfig();
    // 1. Exchange authorization code for short-lived token
    const form = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      grant_type: 'authorization_code',
      redirect_uri: this.getRedirectUri(origin),
      code,
    });
    const shortLived = await fetchJsonOrThrow<{
      access_token: string;
      user_id: string | number;
      permissions?: string[];
    }>('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    // 2. Upgrade to 60-day long-lived token
    const longUrl = new URL('https://graph.instagram.com/access_token');
    longUrl.searchParams.set('grant_type', 'ig_exchange_token');
    longUrl.searchParams.set('client_secret', appSecret);
    longUrl.searchParams.set('access_token', shortLived.access_token);
    const longLived = await fetchJsonOrThrow<{
      access_token: string;
      token_type?: string;
      expires_in?: number;
    }>(longUrl.toString());

    // 3. Fetch connected Instagram professional profile
    const me = await fetchJsonOrThrow<{
      id: string;
      user_id?: string;
      username: string;
      name?: string;
      profile_picture_url?: string;
      account_type?: string;
    }>(
      `${INSTAGRAM_GRAPH}/me?fields=id,user_id,username,name,profile_picture_url,account_type&access_token=${encodeURIComponent(longLived.access_token)}`
    );

    const accountId = String(me.user_id || me.id || shortLived.user_id);
    return {
      externalAccountId: accountId,
      username: me.username,
      displayName: me.name || `@${me.username}`,
      avatarUrl: me.profile_picture_url,
      profileUrl: `https://instagram.com/${me.username}`,
      accessToken: longLived.access_token,
      refreshToken: longLived.access_token,
      expiresInSeconds: longLived.expires_in ?? 60 * 86400,
      scopes: shortLived.permissions ?? IG_SCOPES,
      metadata: { accountType: me.account_type ?? 'BUSINESS', loginFlow: 'standalone' },
    };
  },

  async refreshToken(_refreshToken: string, currentAccessToken: string) {
    const url = new URL('https://graph.instagram.com/refresh_access_token');
    url.searchParams.set('grant_type', 'ig_refresh_token');
    url.searchParams.set('access_token', currentAccessToken);
    const refreshed = await fetchTokenOrThrow<{ access_token: string; expires_in?: number }>(url.toString());
    return {
      accessToken: refreshed.access_token,
      refreshToken: refreshed.access_token,
      expiresInSeconds: refreshed.expires_in ?? 60 * 86400,
    };
  },

  publish: (input: PublishRequest) => publishToInstagram(input, INSTAGRAM_GRAPH),
};

const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

/** Shared by both Instagram logins; only the Graph host differs. */
export async function publishToInstagram(input: PublishRequest, base: string): Promise<PublishResult> {
  const slide = input.items[0];
  if (!slide) throw new PermanentPublishError('Instagram post requires content.');
  const attached = attachedMedia(input, slide);
  if (!attached.length) {
    throw new PermanentPublishError('Instagram requires at least one image or video asset.');
  }
  if (attached.length > 10) throw new PermanentPublishError('Instagram takes up to 10 photos and videos in one post.');
  if (attached.some((m) => /^http:\/\//i.test(m.publicUrl))) {
    throw new PermanentPublishError(
      'Instagram downloads media from this app, so the app must be on a public HTTPS address to post photos or videos. The person who runs the app can set APP_ORIGIN or S3 storage.'
    );
  }

  // Instagram only documents JPEG, up to 8 MB. It is given a converted copy, which exists until the post is out.
  const temporary: Array<() => Promise<void>> = [];
  try {
    const media = [];
    for (const m of attached) {
      if (m.kind !== 'image' || (m.mimeType === 'image/jpeg' && (m.bytes ?? 0) <= IMAGE_MAX_BYTES)) {
        media.push(m);
        continue;
      }
      const { blob } = await prepareImage(m, { maxBytes: IMAGE_MAX_BYTES, jpegOnly: true });
      const hosted = await hostTemporaryImage(new Uint8Array(await blob.arrayBuffer()));
      temporary.push(hosted.remove);
      media.push({ ...m, publicUrl: hosted.publicUrl, mimeType: 'image/jpeg' });
    }
    return await sendToInstagram(input, media, slide, base);
  } finally {
    for (const remove of temporary) {
      await remove().catch((err: Error) => console.error('[instagram] converted photo was not removed:', err.message));
    }
  }
}

async function sendToInstagram(
  input: PublishRequest,
  media: ResolvedMediaItem[],
  slide: SlideItem,
  base: string
): Promise<PublishResult> {
  const { settings } = input;
  const collaborators = settings.collaborators?.length ? { collaborators: settings.collaborators } : {};
  let creationId: string;

  if (media.length > 1 || input.format === 'CAROUSEL') {
    const childIds: string[] = [];
    for (const m of media) {
      const body: Record<string, string> = {
        is_carousel_item: 'true',
        access_token: input.accessToken,
      };
      if (m.kind === 'video') {
        body.media_type = 'VIDEO';
        body.video_url = m.publicUrl;
      } else {
        body.image_url = m.publicUrl;
      }
      const child = await fetchJsonOrThrow<{ id: string }>(`${base}/${input.externalAccountId}/media`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (m.kind === 'video') await pollInstagramContainer(child.id, input.accessToken, base);
      childIds.push(child.id);
    }
    const parent = await fetchJsonOrThrow<{ id: string }>(`${base}/${input.externalAccountId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        caption: slide.text,
        ...collaborators,
        access_token: input.accessToken,
      }),
    });
    creationId = parent.id;
  } else {
    const single = media[0]!;
    const body: Record<string, unknown> = { access_token: input.accessToken };
    if (input.format !== 'STORY') Object.assign(body, { caption: slide.text }, collaborators);
    if (input.format === 'STORY') {
      body.media_type = 'STORIES';
      if (single.kind === 'video') body.video_url = single.publicUrl;
      else body.image_url = single.publicUrl;
    } else if (single.kind === 'video' || input.format === 'REEL') {
      body.media_type = 'REELS';
      body.video_url = single.publicUrl;
      if (settings.coverSeconds) body.thumb_offset = Math.round(settings.coverSeconds * 1000);
      if (settings.trialReel) body.trial_params = { graduation_strategy: 'MANUAL' };
      else body.share_to_feed = settings.shareToFeed !== false;
    } else {
      body.image_url = single.publicUrl;
      if (settings.altText?.trim()) body.alt_text = settings.altText.trim();
    }
    const created = await fetchJsonOrThrow<{ id: string }>(`${base}/${input.externalAccountId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    creationId = created.id;
  }

  // Images and carousels can also still be processing; publishing too early is rejected.
  await pollInstagramContainer(creationId, input.accessToken, base);

  await input.beforePublish?.();
  const published = await fetchJsonOrThrow<{ id: string }>(
    `${base}/${input.externalAccountId}/media_publish`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ creation_id: creationId, access_token: input.accessToken }),
    }
  );

  let firstCommentExternalId: string | undefined;
  let warning: string | undefined;
  if (input.firstComment?.trim() && input.format !== 'STORY') {
    // The post is already live here. Throwing would make the scheduler retry and publish it twice.
    const comment = await fetchJsonOrThrow<{ id: string }>(`${base}/${published.id}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: input.firstComment.trim(), access_token: input.accessToken }),
    }).catch((err: unknown) => {
      warning = `The post is live, but the first comment was refused: ${err instanceof Error ? err.message : 'unknown error'}`;
      return undefined;
    });
    firstCommentExternalId = comment?.id;
  }

  const permalinkRes = await fetchJsonOrThrow<{ permalink?: string }>(
    `${base}/${published.id}?fields=permalink&access_token=${encodeURIComponent(input.accessToken)}`
  ).catch(() => ({ permalink: undefined }));

  return {
    externalPostId: published.id,
    externalUrl: permalinkRes.permalink || `https://instagram.com/${input.username}`,
    firstCommentExternalId,
    warning,
  };
}
