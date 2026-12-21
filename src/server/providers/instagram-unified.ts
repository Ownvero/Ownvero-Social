import { fetchJsonOrThrow, type AuthenticatedAccount, type OAuthCallbackParams, type OAuthStartParams, type PublishRequest, type PublishResult, type SocialProviderAdapter } from './types';

const META_SCOPES = [
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_comments',
  'instagram_manage_insights',
  'pages_show_list',
  'pages_read_engagement',
];

function getConfig() {
  return {
    appId: process.env.META_APP_ID?.trim() || '',
    appSecret: process.env.META_APP_SECRET?.trim() || '',
    configId: process.env.META_UNIFIED_CONFIG_ID?.trim() || '',
  };
}

/**
 * Instagram via Meta Unified Login / Facebook Login for Business:
 * Matches Ownvero/CONVERSATIONAL-AUTOMATION-PLATFORM's Meta Business setup.
 */
export const instagramUnifiedAdapter: SocialProviderAdapter = {
  id: 'instagram-unified',

  isConfigured() {
    const { appId, appSecret } = getConfig();
    return Boolean(appId && appSecret);
  },

  getMissingEnvVars() {
    const { appId, appSecret } = getConfig();
    const missing: string[] = [];
    if (!appId) missing.push('META_APP_ID');
    if (!appSecret) missing.push('META_APP_SECRET');
    return missing;
  },

  getRedirectUri(origin: string) {
    return `${origin}/api/v1/oauth/instagram-unified/callback`;
  },

  buildAuthUrl({ origin, state }: OAuthStartParams) {
    const { appId, configId } = getConfig();
    const url = new URL('https://www.facebook.com/v22.0/dialog/oauth');
    url.searchParams.set('client_id', appId);
    url.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('state', state);
    if (configId) {
      url.searchParams.set('config_id', configId);
      url.searchParams.set('override_default_response_type', 'true');
    } else {
      url.searchParams.set('scope', META_SCOPES.join(','));
    }
    return url.toString();
  },

  async exchangeCode({ origin, code }: OAuthCallbackParams): Promise<AuthenticatedAccount> {
    const { appId, appSecret } = getConfig();
    const tokenUrl = new URL('https://graph.facebook.com/v22.0/oauth/access_token');
    tokenUrl.searchParams.set('client_id', appId);
    tokenUrl.searchParams.set('client_secret', appSecret);
    tokenUrl.searchParams.set('redirect_uri', this.getRedirectUri(origin));
    tokenUrl.searchParams.set('code', code);

    const shortTok = await fetchJsonOrThrow<{ access_token: string; expires_in?: number }>(tokenUrl.toString());

    const longUrl = new URL('https://graph.facebook.com/v22.0/oauth/access_token');
    longUrl.searchParams.set('grant_type', 'fb_exchange_token');
    longUrl.searchParams.set('client_id', appId);
    longUrl.searchParams.set('client_secret', appSecret);
    longUrl.searchParams.set('fb_exchange_token', shortTok.access_token);
    const longTok = await fetchJsonOrThrow<{ access_token: string; expires_in?: number }>(longUrl.toString()).catch(
      () => shortTok
    );

    // Resolve Instagram Business/Creator account via assigned_instagram_accounts or linked pages
    let igAccount: { id: string; username: string; name?: string; profile_picture_url?: string } | undefined;

    const assigned = await fetchJsonOrThrow<{
      data?: Array<{ id: string; username: string; name?: string; profile_picture_url?: string }>;
    }>(
      `https://graph.facebook.com/v22.0/me/assigned_instagram_accounts?fields=id,username,name,profile_picture_url&access_token=${encodeURIComponent(longTok.access_token)}`
    ).catch(() => ({ data: [] }));

    igAccount = assigned.data?.[0];

    if (!igAccount) {
      const pages = await fetchJsonOrThrow<{
        data?: Array<{
          instagram_business_account?: { id: string; username: string; name?: string; profile_picture_url?: string };
        }>;
      }>(
        `https://graph.facebook.com/v22.0/me/accounts?fields=instagram_business_account{id,username,name,profile_picture_url}&access_token=${encodeURIComponent(longTok.access_token)}`
      );
      igAccount = pages.data?.find((p) => p.instagram_business_account)?.instagram_business_account;
    }

    if (!igAccount) {
      throw new Error(
        'No Professional Instagram account was assigned in this Meta login. Ensure the Instagram account is Business/Creator and selected in the Meta dialog.'
      );
    }

    return {
      externalAccountId: igAccount.id,
      username: igAccount.username,
      displayName: igAccount.name || `@${igAccount.username}`,
      avatarUrl: igAccount.profile_picture_url,
      profileUrl: `https://instagram.com/${igAccount.username}`,
      accessToken: longTok.access_token,
      refreshToken: longTok.access_token,
      expiresInSeconds: longTok.expires_in ?? 60 * 86400,
      scopes: META_SCOPES,
      metadata: { loginFlow: 'unified' },
    };
  },

  async publish(input: PublishRequest): Promise<PublishResult> {
    const base = 'https://graph.facebook.com/v22.0';
    const slide = input.items[0];
    if (!slide) throw new Error('Instagram post requires content.');
    const media = slide.mediaIds.map((id) => input.mediaById[id]).filter((m): m is NonNullable<typeof m> => Boolean(m));
    if (!media.length) throw new Error('Instagram requires at least one image or video asset.');

    const single = media[0]!;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(single.publicUrl)) {
      throw new Error(
        'Instagram requires a public HTTPS media URL (Meta servers cannot download from localhost). Configure S3 storage or deploy to an HTTPS domain to publish live media to Instagram.'
      );
    }
    const payload: Record<string, unknown> = {
      caption: slide.text,
      access_token: input.accessToken,
    };
    if (single.kind === 'video' || input.format === 'REEL') {
      payload.media_type = 'REELS';
      payload.video_url = single.publicUrl;
      payload.share_to_feed = true;
    } else if (input.format === 'STORY') {
      payload.media_type = 'STORIES';
      payload.image_url = single.publicUrl;
    } else {
      payload.image_url = single.publicUrl;
    }

    const container = await fetchJsonOrThrow<{ id: string }>(`${base}/${input.externalAccountId}/media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const published = await fetchJsonOrThrow<{ id: string }>(`${base}/${input.externalAccountId}/media_publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ creation_id: container.id, access_token: input.accessToken }),
    });

    let firstCommentExternalId: string | undefined;
    if (input.firstComment?.trim() && input.format !== 'STORY') {
      const comment = await fetchJsonOrThrow<{ id: string }>(`${base}/${published.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: input.firstComment.trim(), access_token: input.accessToken }),
      });
      firstCommentExternalId = comment.id;
    }

    return {
      externalPostId: published.id,
      externalUrl: `https://instagram.com/${input.username}`,
      firstCommentExternalId,
    };
  },
};
