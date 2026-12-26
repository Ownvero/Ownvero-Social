import { PROVIDER_CATALOG, PROVIDER_IDS, type ProviderId } from '@/shared/contracts';
import { instagramStandaloneAdapter } from './instagram-standalone';
import { instagramUnifiedAdapter } from './instagram-unified';
import {
  blueskyAdapter,
  facebookAdapter,
  linkedinAdapter,
  threadsAdapter,
  tiktokAdapter,
  xAdapter,
  youtubeAdapter,
} from './social-adapters';
import type { PublishRequest, PublishResult, SocialProviderAdapter } from './types';
import { livePlatformsAllowed } from '../access';
import { randomId } from '../crypto';

export const PROVIDER_ADAPTERS: Record<ProviderId, SocialProviderAdapter> = {
  'instagram-standalone': instagramStandaloneAdapter,
  'instagram-unified': instagramUnifiedAdapter,
  tiktok: tiktokAdapter,
  youtube: youtubeAdapter,
  x: xAdapter,
  linkedin: linkedinAdapter,
  threads: threadsAdapter,
  facebook: facebookAdapter,
  bluesky: blueskyAdapter,
};

export function getProviderAdapter(providerId: string): SocialProviderAdapter {
  if (!(providerId in PROVIDER_ADAPTERS)) {
    throw new Error(`Unsupported social provider: ${providerId}`);
  }
  return PROVIDER_ADAPTERS[providerId as ProviderId];
}

export interface ProviderReadinessItem {
  id: ProviderId;
  name: string;
  shortName: string;
  tagline: string;
  authBadge: string;
  authKind: 'oauth2' | 'app-password';
  configured: boolean;
  missingEnvVars: string[];
  redirectUri: string;
  docsSetupSummary: string;
}

/** Key names and redirect addresses are only for the person who runs the app, not its customers. */
export function getProviderReadiness(origin: string, isOperator: boolean): ProviderReadinessItem[] {
  const live = livePlatformsAllowed();
  return PROVIDER_IDS.map((id) => {
    const cap = PROVIDER_CATALOG[id];
    const adapter = PROVIDER_ADAPTERS[id];
    return {
      id,
      name: cap.name,
      shortName: cap.shortName,
      tagline: cap.tagline,
      authBadge: cap.authBadge,
      // With real platforms off, every platform is offered as a practice channel only.
      authKind: live ? cap.authKind : 'oauth2',
      configured: live && adapter.isConfigured(),
      missingEnvVars: isOperator ? adapter.getMissingEnvVars() : [],
      redirectUri: isOperator ? adapter.getRedirectUri(origin) : '',
      docsSetupSummary: isOperator ? cap.docsSetupSummary : '',
    };
  });
}

/**
 * Deterministic sandbox publish for channels connected in `sandbox` mode
 * (local evaluation / demo / integration testing without touching external accounts).
 */
export function simulateSandboxPublish(providerId: ProviderId, input: PublishRequest): PublishResult {
  const id = randomId(`sim_${providerId.replace(/-/g, '_')}`);
  const urlMap: Record<ProviderId, string> = {
    'instagram-standalone': `https://instagram.com/${input.username}`,
    'instagram-unified': `https://instagram.com/${input.username}`,
    tiktok: `https://tiktok.com/@${input.username}`,
    youtube: `https://youtube.com/@${input.username}`,
    x: `https://x.com/${input.username}/status/${id}`,
    linkedin: `https://linkedin.com/feed/update/${id}`,
    threads: `https://threads.net/@${input.username}`,
    facebook: `https://facebook.com/${input.externalAccountId}`,
    bluesky: `https://bsky.app/profile/${input.username}`,
  };
  return {
    externalPostId: id,
    externalUrl: urlMap[providerId],
    firstCommentExternalId: input.firstComment?.trim() ? randomId('sim_cmt') : undefined,
    extraPostIds: input.items.length > 1 ? input.items.slice(1).map(() => randomId('sim_part')) : undefined,
  };
}
