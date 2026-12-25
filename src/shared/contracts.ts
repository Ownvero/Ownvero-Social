import { z } from 'zod';
import { getPostForm } from './post-form';

/**
 * Platforms anyone can connect. The rest only accept accounts added as testers
 * until the platform approves the app for the public; add them here once it does.
 */
export const OPEN_TO_EVERYONE: ReadonlySet<ProviderId> = new Set<ProviderId>(['bluesky']);

export const PROVIDER_IDS = [
  'instagram-standalone',
  'instagram-unified',
  'tiktok',
  'youtube',
  'x',
  'linkedin',
  'threads',
  'facebook',
  'bluesky',
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

/** media_assets.bytes is a 32-bit integer, so this must stay below 2^31. */
export const UPLOAD_MAX_BYTES = 2000 * 1024 * 1024;
/** Photos are decoded in memory to resize them. Larger than any platform accepts, but safe on a small server. */
export const UPLOAD_MAX_IMAGE_BYTES = 50 * 1024 * 1024;
export const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;

export const POST_FORMATS = ['POST', 'REEL', 'STORY', 'SHORT', 'CAROUSEL', 'THREAD'] as const;
export type PostFormat = (typeof POST_FORMATS)[number];

export const POST_STATUSES = [
  'DRAFT',
  'IN_REVIEW',
  'APPROVED',
  'QUEUED',
  'PUBLISHING',
  'PUBLISHED',
  'PARTIAL',
  'FAILED',
] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const REPEAT_INTERVALS = ['NONE', 'WEEKLY', 'BIWEEKLY', 'MONTHLY'] as const;
export type RepeatInterval = (typeof REPEAT_INTERVALS)[number];

export const WORKSPACE_ROLES = ['OWNER', 'ADMIN', 'EDITOR', 'VIEWER'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const PostingSlotSchema = z.object({
  day: z.number().int().min(0).max(6), // 0 = Sun ... 6 = Sat
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});
export type PostingSlot = z.infer<typeof PostingSlotSchema>;

export const SlideItemSchema = z.object({
  id: z.string().min(1),
  text: z.string().max(10000),
  mediaIds: z.array(z.string()).default([]),
});
export type SlideItem = z.infer<typeof SlideItemSchema>;

/** Options that only exist on some platforms. Unknown keys are dropped. */
export const VariantSettingsSchema = z.object({
  title: z.string().max(200).optional(),
  privacyStatus: z.enum(['public', 'unlisted', 'private']).optional(),
  tags: z.array(z.string().max(100)).max(100).optional(),
  categoryId: z.string().regex(/^\d{1,3}$/).optional(),
  thumbnailMediaId: z.string().optional(),
  madeForKids: z.boolean().optional(),
  notifySubscribers: z.boolean().optional(),
  paidPromotion: z.boolean().optional(),
  containsSyntheticMedia: z.boolean().optional(),
  collaborators: z.array(z.string().max(60)).max(3, 'Instagram allows up to 3 collaborators.').optional(),
  altText: z.string().max(1000).optional(),
  coverSeconds: z.number().min(0).max(900).optional(),
  shareToFeed: z.boolean().optional(),
  trialReel: z.boolean().optional(),
});
export type VariantSettings = z.infer<typeof VariantSettingsSchema>;

export const PostVariantInputSchema = z.object({
  channelId: z.string().min(1),
  format: z.enum(POST_FORMATS).default('POST'),
  items: z.array(SlideItemSchema).min(1).max(25),
  settings: VariantSettingsSchema.default({}),
  firstComment: z.string().max(2200).optional().nullable(),
  firstCommentDelayMinutes: z.number().int().min(0).max(1440).default(0),
});
export type PostVariantInput = z.infer<typeof PostVariantInputSchema>;

export const CreatePostSchema = z.object({
  title: z.string().max(200).default(''),
  globalContent: z.string().max(10000).default(''),
  mode: z.enum(['DRAFT', 'IN_REVIEW', 'QUEUE', 'SCHEDULE', 'PUBLISH_NOW']).default('SCHEDULE'),
  scheduledAt: z.string().datetime().optional().nullable(),
  repeatInterval: z.enum(REPEAT_INTERVALS).default('NONE'),
  repeatUntil: z.string().datetime().optional().nullable(),
  shortLinkEnabled: z.boolean().default(false),
  tagIds: z.array(z.string()).default([]),
  variants: z.array(PostVariantInputSchema).min(1),
});
export type CreatePostInput = z.infer<typeof CreatePostSchema>;

export const UpdatePostSchema = z.object({
  title: z.string().max(200).optional(),
  globalContent: z.string().max(10000).optional(),
  mode: z.enum(['DRAFT', 'IN_REVIEW', 'QUEUE', 'SCHEDULE', 'PUBLISH_NOW']).optional(),
  scheduledAt: z.string().datetime().optional().nullable(),
  repeatInterval: z.enum(REPEAT_INTERVALS).optional(),
  tagIds: z.array(z.string()).optional(),
  variants: z.array(PostVariantInputSchema).min(1).optional(),
});

export interface ProviderCapabilities {
  id: ProviderId;
  name: string;
  shortName: string;
  tagline: string;
  authBadge: string;
  accentColor: string;
  maxChars: number;
  maxMediaPerItem: number;
  maxThreadItems: number;
  supportsVideo: boolean;
  supportsImage: boolean;
  supportsCarousel: boolean;
  supportsThread: boolean;
  supportsFirstComment: boolean;
  supportsAnalytics: boolean;
  formats: PostFormat[];
  requiresFacebookPage: boolean;
  authKind: 'oauth2' | 'app-password';
  requiredEnvVars: string[];
  docsSetupSummary: string;
}

export const PROVIDER_CATALOG: Record<ProviderId, ProviderCapabilities> = {
  'instagram-standalone': {
    id: 'instagram-standalone',
    name: 'Instagram (Direct Login)',
    shortName: 'Instagram',
    tagline: '1-click Instagram Login for Creator & Business accounts — no Facebook Page needed.',
    authBadge: 'No Facebook Page',
    accentColor: '#E1306C',
    maxChars: 2200,
    maxMediaPerItem: 10,
    maxThreadItems: 1,
    supportsVideo: true,
    supportsImage: true,
    supportsCarousel: true,
    supportsThread: false,
    supportsFirstComment: true,
    supportsAnalytics: true,
    formats: ['POST', 'CAROUSEL', 'REEL', 'STORY'],
    requiresFacebookPage: false,
    authKind: 'oauth2',
    requiredEnvVars: ['INSTAGRAM_STANDALONE_APP_ID', 'INSTAGRAM_STANDALONE_APP_SECRET'],
    docsSetupSummary: 'Meta App -> Instagram API with Instagram Login (instagram_business_basic, instagram_business_content_publish).',
  },
  'instagram-unified': {
    id: 'instagram-unified',
    name: 'Instagram (Meta Unified)',
    shortName: 'IG Meta',
    tagline: 'Meta Business Portfolio login for agencies needing full Graph API & Facebook Page links.',
    authBadge: 'Meta Business',
    accentColor: '#C13584',
    maxChars: 2200,
    maxMediaPerItem: 10,
    maxThreadItems: 1,
    supportsVideo: true,
    supportsImage: true,
    supportsCarousel: true,
    supportsThread: false,
    supportsFirstComment: true,
    supportsAnalytics: true,
    formats: ['POST', 'CAROUSEL', 'REEL', 'STORY'],
    requiresFacebookPage: false,
    authKind: 'oauth2',
    requiredEnvVars: ['META_APP_ID', 'META_APP_SECRET'],
    docsSetupSummary: 'Meta App -> Facebook Login for Business / Unified Login (instagram_basic, instagram_content_publish).',
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    shortName: 'TikTok',
    tagline: 'Send vertical videos to your TikTok inbox, ready to finish and post.',
    authBadge: 'Content Posting API',
    accentColor: '#111827',
    maxChars: 2200,
    maxMediaPerItem: 1,
    maxThreadItems: 1,
    supportsVideo: true,
    supportsImage: false,
    supportsCarousel: false,
    supportsThread: false,
    supportsFirstComment: false,
    supportsAnalytics: true,
    formats: ['REEL'],
    requiresFacebookPage: false,
    authKind: 'oauth2',
    requiredEnvVars: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
    docsSetupSummary: 'TikTok for Developers -> Login Kit + Content Posting API (user.info.basic, user.info.stats, video.list, video.upload).',
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    shortName: 'YouTube',
    tagline: 'Schedule Shorts and full-length videos with custom titles, descriptions, and tags.',
    authBadge: 'Google OAuth',
    accentColor: '#DC2626',
    maxChars: 5000,
    maxMediaPerItem: 1,
    maxThreadItems: 1,
    supportsVideo: true,
    supportsImage: false,
    supportsCarousel: false,
    supportsThread: false,
    supportsFirstComment: false,
    supportsAnalytics: true,
    formats: ['SHORT', 'POST'],
    requiresFacebookPage: false,
    authKind: 'oauth2',
    requiredEnvVars: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
    docsSetupSummary: 'Google Cloud Console -> YouTube Data API v3 (youtube.upload, youtube.readonly).',
  },
  x: {
    id: 'x',
    name: 'X (Twitter)',
    shortName: 'X',
    tagline: 'Publish single posts, multi-tweet threads, images, videos, and auto-plug replies.',
    authBadge: 'OAuth 2.0 PKCE',
    accentColor: '#0F172A',
    maxChars: 280,
    maxMediaPerItem: 4,
    maxThreadItems: 25,
    supportsVideo: true,
    supportsImage: true,
    supportsCarousel: false,
    supportsThread: true,
    supportsFirstComment: true,
    supportsAnalytics: true,
    formats: ['POST', 'THREAD'],
    requiresFacebookPage: false,
    authKind: 'oauth2',
    requiredEnvVars: ['X_CLIENT_ID', 'X_CLIENT_SECRET'],
    docsSetupSummary: 'X Developer Portal -> OAuth 2.0 PKCE (tweet.read, tweet.write, users.read, media, offline.access).',
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn',
    shortName: 'LinkedIn',
    tagline: 'Post text, up to 20 photos, or a video to your personal profile.',
    authBadge: 'Personal profile',
    accentColor: '#0A66C2',
    maxChars: 3000,
    maxMediaPerItem: 20,
    maxThreadItems: 1,
    supportsVideo: true,
    supportsImage: true,
    supportsCarousel: true,
    supportsThread: false,
    supportsFirstComment: false,
    supportsAnalytics: true,
    formats: ['POST', 'CAROUSEL'],
    requiresFacebookPage: false,
    authKind: 'oauth2',
    requiredEnvVars: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
    docsSetupSummary: 'LinkedIn Developers -> Share on LinkedIn + OpenID Connect (w_member_social, openid, profile).',
  },
  threads: {
    id: 'threads',
    name: 'Threads',
    shortName: 'Threads',
    tagline: 'Publish text, carousels, videos, and multi-part Threads conversations via Meta Threads API.',
    authBadge: 'Threads API',
    accentColor: '#18181B',
    maxChars: 500,
    maxMediaPerItem: 20,
    maxThreadItems: 15,
    supportsVideo: true,
    supportsImage: true,
    supportsCarousel: true,
    supportsThread: true,
    supportsFirstComment: false,
    supportsAnalytics: true,
    formats: ['POST', 'THREAD', 'CAROUSEL'],
    requiresFacebookPage: false,
    authKind: 'oauth2',
    requiredEnvVars: ['THREADS_APP_ID', 'THREADS_APP_SECRET'],
    docsSetupSummary: 'Meta App -> Threads API (threads_basic, threads_content_publish, threads_manage_replies, threads_manage_insights).',
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook Pages',
    shortName: 'Facebook',
    tagline: 'Cross-post photos, Reels, and updates directly to managed Facebook Pages.',
    authBadge: 'Meta Pages',
    accentColor: '#1877F2',
    maxChars: 63206,
    maxMediaPerItem: 10,
    maxThreadItems: 1,
    supportsVideo: true,
    supportsImage: true,
    supportsCarousel: true,
    supportsThread: false,
    supportsFirstComment: false,
    supportsAnalytics: true,
    formats: ['POST', 'REEL', 'CAROUSEL'],
    requiresFacebookPage: true,
    authKind: 'oauth2',
    requiredEnvVars: ['META_APP_ID', 'META_APP_SECRET'],
    docsSetupSummary: 'Meta App -> Facebook Pages API (pages_manage_posts, pages_read_engagement, pages_show_list).',
  },
  bluesky: {
    id: 'bluesky',
    name: 'Bluesky',
    shortName: 'Bluesky',
    tagline: 'Connect instantly with a Bluesky handle + App Password — works live with zero app review.',
    authBadge: 'Instant Live',
    accentColor: '#0284C7',
    maxChars: 300,
    maxMediaPerItem: 4,
    maxThreadItems: 25,
    supportsVideo: true,
    supportsImage: true,
    supportsCarousel: false,
    supportsThread: true,
    supportsFirstComment: false,
    supportsAnalytics: false,
    formats: ['POST', 'THREAD'],
    requiresFacebookPage: false,
    authKind: 'app-password',
    requiredEnvVars: [],
    docsSetupSummary: 'AT Protocol direct login — no operator keys required; users supply handle & App Password.',
  },
};

export interface ValidationIssue {
  field: string;
  severity: 'error' | 'warning';
  message: string;
}

const fileTypeName = (mime: string) =>
  ({ 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'video/mp4': 'MP4', 'video/quicktime': 'MOV' })[mime] ?? mime;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;

/** Text length the way the platform itself counts it, so valid posts pass and too-long ones are caught before sending. */
export function countPostLength(providerId: ProviderId, text: string): number {
  if (providerId === 'x') {
    // Every link counts as 23. Emoji and most non-Latin characters count double.
    let links = 0;
    const rest = text.normalize('NFC').replace(/https?:\/\/[^\s]+/gi, () => (links++, ''));
    let count = links * 23;
    for (const { segment } of graphemes.segment(rest)) {
      if (EMOJI.test(segment)) count += 2;
      else for (const ch of segment) count += isSingleWeight(ch.codePointAt(0)!) ? 1 : 2;
    }
    return count;
  }
  if (providerId === 'bluesky') return [...graphemes.segment(text)].length;
  if (providerId === 'threads') {
    let count = 0;
    for (const { segment } of graphemes.segment(text)) {
      count += EMOJI.test(segment) ? new TextEncoder().encode(segment).length : segment.length;
    }
    return count;
  }
  return text.length;
}

const isSingleWeight = (code: number) =>
  code <= 4351 || (code >= 8192 && code <= 8205) || (code >= 8208 && code <= 8223) || (code >= 8242 && code <= 8247);


export function validateVariantContent(
  providerId: ProviderId,
  format: PostFormat,
  items: SlideItem[],
  mediaById?: Record<string, { kind: 'image' | 'video'; bytes: number; mime_type?: string }>
): ValidationIssue[] {
  const cap = PROVIDER_CATALOG[providerId];
  const issues: ValidationIssue[] = [];

  if (!items.length) {
    issues.push({ field: 'items', severity: 'error', message: 'At least one post item is required.' });
    return issues;
  }

  if (items.length > cap.maxThreadItems) {
    issues.push({
      field: 'items',
      severity: 'error',
      message: `${cap.shortName} supports at most ${cap.maxThreadItems} item(s); found ${items.length}.`,
    });
  }

  if (!cap.formats.includes(format)) {
    issues.push({
      field: 'format',
      severity: 'error',
      message: `${cap.shortName} does not support format ${format}.`,
    });
  }

  const form = getPostForm(providerId, format);

  items.forEach((item, idx) => {
    const trimmed = item.text.trim();
    if (!trimmed && item.mediaIds.length === 0) {
      issues.push({
        field: `items[${idx}]`,
        severity: 'error',
        message: `Slide ${idx + 1} must include caption text or attached media.`,
      });
    }
    const length = countPostLength(providerId, item.text);
    if (form.captionLabel && length > cap.maxChars) {
      issues.push({
        field: `items[${idx}].text`,
        severity: 'error',
        message: `Slide ${idx + 1} exceeds ${cap.shortName} limit (${length}/${cap.maxChars} chars).`,
      });
    }
    if (providerId === 'threads' && new Set(item.text.match(/https?:\/\/[^\s]+/gi) ?? []).size > 5) {
      issues.push({ field: `items[${idx}].text`, severity: 'error', message: 'Threads allows up to 5 different links in one post.' });
    }
    const field = `items[${idx}].mediaIds`;
    const count = item.mediaIds.length;
    if (count > form.maxFiles) {
      issues.push({
        field,
        severity: 'error',
        message: `This format takes ${form.maxFiles} file${form.maxFiles === 1 ? '' : 's'}; you attached ${count}.`,
      });
    }
    if (count < form.minFiles) {
      issues.push({
        field,
        // Callers that did not load the media get advice rather than a block.
        severity: mediaById ? 'error' : 'warning',
        message:
          form.minFiles > 1
            ? `This format needs at least ${form.minFiles} files.`
            : `Add a ${form.media === 'video' ? 'video' : 'photo or video'}.`,
      });
    }
    if (!mediaById) return;
    const attached = item.mediaIds.flatMap((id) => mediaById[id] ?? []);
    const standsAlone = attached.find(
      (m) => (form.videoAlone && m.kind === 'video') || (form.gifAlone && m.mime_type === 'image/gif')
    );
    if (standsAlone && count > 1) {
      issues.push({
        field,
        severity: 'error',
        message: `${cap.shortName} takes ${standsAlone.kind === 'video' ? 'one video' : 'one GIF'} by itself, or photos, but not both together.`,
      });
    }
    for (const id of item.mediaIds) {
      const media = mediaById[id];
      if (!media) {
        issues.push({ field, severity: 'error', message: 'An attached file no longer exists. Remove it and upload it again.' });
      } else if (form.media === 'video' && media.kind !== 'video') {
        issues.push({ field, severity: 'error', message: 'This format needs a video, not a photo.' });
      } else if (media.kind === 'video' && form.maxVideoBytes && media.bytes > form.maxVideoBytes) {
        issues.push({
          field,
          severity: 'error',
          message: `This video is ${Math.ceil(media.bytes / 1048576)} MB. This format allows up to ${Math.floor(form.maxVideoBytes / 1048576)} MB.`,
        });
      } else if (media.kind === 'image' && form.maxPhotoBytes && media.bytes > form.maxPhotoBytes) {
        issues.push({
          field,
          severity: 'error',
          message: `This photo is ${Math.ceil(media.bytes / 1048576)} MB. ${cap.shortName} allows up to ${Math.floor(form.maxPhotoBytes / 1048576)} MB.`,
        });
      }
      const allowed = media?.kind === 'video' ? form.videoTypes : form.photoTypes;
      if (media?.mime_type && allowed && !allowed.includes(media.mime_type)) {
        issues.push({
          field,
          severity: 'error',
          message: `${cap.shortName} only takes ${allowed.map(fileTypeName).join(' or ')} ${media.kind === 'video' ? 'videos' : 'photos'}. Convert this file, or choose another.`,
        });
      }
    }
  });

  return issues;
}
