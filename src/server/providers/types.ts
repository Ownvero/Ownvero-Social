import type { PostFormat, ProviderId, SlideItem, VariantSettings } from '@/shared/contracts';

/**
 * Meta retires each version about two years after release. v22.0 works until 20 May 2027
 * (developers.facebook.com/docs/graph-api/changelog). META_GRAPH_VERSION moves to a newer one without a new build.
 */
const GRAPH_VERSION = /^v\d+\.\d+$/.test(process.env.META_GRAPH_VERSION?.trim() ?? '')
  ? process.env.META_GRAPH_VERSION!.trim()
  : 'v22.0';
export const FACEBOOK_GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
export const INSTAGRAM_GRAPH = `https://graph.instagram.com/${GRAPH_VERSION}`;
export const FACEBOOK_LOGIN = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`;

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
  bytes?: number;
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
  /**
   * Adapters must await this right before the first request that can make the post public. It records
   * that the post may be live, and throws when this worker no longer owns the post.
   */
  beforePublish?: () => Promise<void>;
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

/** The platform answered and said no. Anything else (timeout, dropped connection) leaves the outcome unknown. */
export class ProviderHttpError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }

  /** A refusal means nothing was created. A 5xx or 408 can arrive after the platform did the work. */
  get refused(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 408;
  }

  /** The login itself was refused, as opposed to this one post. */
  get loginRefused(): boolean {
    return this.status === 401 || /"code":\s*190\b|ExpiredToken|access_token_invalid/.test(this.message);
  }
}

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

const MAX_REPLY_BYTES = 10 * 1024 * 1024;

/** The Bluesky server can be anyone's, so a reply must not be able to fill the memory. */
async function readReply(res: Response): Promise<string> {
  if (!res.body) return res.text();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_REPLY_BYTES) throw new Error('The platform sent an unexpectedly large reply.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function fetchJsonOrThrow<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: init?.signal ?? AbortSignal.timeout(5 * 60_000) });
  const text = await readReply(res);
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
    throw new ProviderHttpError(`Provider HTTP ${res.status} (${new URL(url).hostname}): ${detail}`, res.status);
  }
  return parsed as T;
}

/** The stored refresh token no longer works, so only the person who owns the account can fix it. */
export class ReconnectRequiredError extends Error {}

/**
 * Calls a token endpoint. Some platforms (TikTok) answer 200 with an error in the body, which would
 * otherwise be stored as an empty login.
 */
export async function fetchTokenOrThrow<T extends { access_token: string }>(url: string, init?: RequestInit): Promise<T> {
  let body: T & { error?: unknown; error_description?: string };
  try {
    body = await fetchJsonOrThrow(url, { signal: AbortSignal.timeout(30_000), ...init });
  } catch (err) {
    if (err instanceof ProviderHttpError && err.refused && isDeadToken(err.message)) throw new ReconnectRequiredError(err.message);
    throw err;
  }
  if (typeof body.access_token === 'string' && body.access_token) return body;
  const detail = [body.error, body.error_description].filter((v) => typeof v === 'string').join(': ') || 'no access token in the reply';
  const message = `Login could not be renewed (${new URL(url).hostname}): ${detail}`;
  throw isDeadToken(detail) ? new ReconnectRequiredError(message) : new Error(message);
}

// Deliberately not "any 400 or 401": a wrong app secret must not ask every customer to reconnect.
const isDeadToken = (text: string) =>
  !/invalid_client|unauthorized_client/.test(text) &&
  /invalid_grant|"code":\s*190\b|token (was |is |has )?(invalid|expired|revoked)|invalid (refresh|access)[ _]token/i.test(text);
