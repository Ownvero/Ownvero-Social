import type { PostFormat, ProviderId, SlideItem, VariantSettings } from '@/shared/contracts';

export interface OAuthStartParams {
  origin: string;
  state: string;
  codeChallenge: string;
  codeVerifier: string;
}

export interface OAuthCallbackParams {
  origin: string;
  code: string;
  codeVerifier: string;
}

export interface AuthenticatedAccount {
  externalAccountId: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
  profileUrl?: string;
  accessToken: string;
  refreshToken?: string;
  expiresInSeconds?: number;
  scopes: string[];
  metadata?: Record<string, unknown>;
}

export interface ResolvedMediaItem {
  id: string;
  publicUrl: string;
  mimeType: string;
  kind: 'image' | 'video';
  filename: string;
  altText?: string;
}

export interface PublishRequest {
  externalAccountId: string;
  username: string;
  accessToken: string;
  metadata: Record<string, unknown>;
  format: PostFormat;
  items: SlideItem[];
  mediaById: Record<string, ResolvedMediaItem>;
  settings: VariantSettings;
  firstComment?: string | null;
}

export interface PublishResult {
  externalPostId: string;
  externalUrl: string;
  firstCommentExternalId?: string;
  extraPostIds?: string[];
  /** The post is live, but something optional (such as the thumbnail) did not apply. */
  warning?: string;
}

/** Retrying cannot help (missing file, rejected content, revoked access), so fail right away. */
export class PermanentPublishError extends Error {}

export interface SocialProviderAdapter {
  readonly id: ProviderId;
  isConfigured(): boolean;
  getMissingEnvVars(): string[];
  getRedirectUri(origin: string): string;
  buildAuthUrl(params: OAuthStartParams): string;
  exchangeCode(params: OAuthCallbackParams): Promise<AuthenticatedAccount>;
  refreshToken?(refreshToken: string, currentAccessToken: string): Promise<{
    accessToken: string;
    refreshToken?: string;
    expiresInSeconds?: number;
  }>;
  publish(input: PublishRequest): Promise<PublishResult>;
}

export async function fetchJsonOrThrow<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok) {
    const detail =
      typeof parsed === 'object' && parsed !== null
        ? JSON.stringify(parsed).slice(0, 400)
        : String(text).slice(0, 400);
    throw new Error(`Provider HTTP ${res.status} (${new URL(url).hostname}): ${detail}`);
  }
  return parsed as T;
}
