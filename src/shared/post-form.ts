import { TEXT_ONLY_PROVIDERS, type PostFormat, type ProviderId } from './contracts';

const MB = 1024 * 1024;

/**
 * What a post on one platform and format can really contain. The composer shows only these fields
 * and validation enforces them, so nobody fills in something the platform would silently ignore.
 */
export interface PostForm {
  formatLabel: string;
  title: boolean;
  /** Null when the platform takes no text for this format. */
  captionLabel: string | null;
  firstComment: boolean;
  media: 'video' | 'any' | 'none';
  minFiles: number;
  maxFiles: number;
  maxVideoBytes: number | null;
  preview: 'vertical' | 'youtube' | 'feed' | 'text';
  note: string | null;
}

export function getPostForm(provider: ProviderId, format: PostFormat): PostForm {
  if (provider === 'youtube') {
    const isShort = format === 'SHORT';
    return {
      formatLabel: isShort ? 'Short' : 'Video',
      title: true,
      captionLabel: 'Description',
      firstComment: false,
      media: 'video',
      minFiles: 1,
      maxFiles: 1,
      maxVideoBytes: null,
      preview: isShort ? 'vertical' : 'youtube',
      note: isShort
        ? 'YouTube makes it a Short when the video is vertical or square and up to 3 minutes long.'
        : 'Title and thumbnail A/B tests can only be set up in YouTube Studio, after publishing.',
    };
  }

  if (provider === 'tiktok') {
    return {
      formatLabel: 'Video',
      title: false,
      captionLabel: null,
      firstComment: false,
      media: 'video',
      minFiles: 1,
      maxFiles: 1,
      maxVideoBytes: null,
      preview: 'vertical',
      note: 'The video goes to your TikTok inbox. Open TikTok to add the caption, sound and privacy, then post it.',
    };
  }

  if (provider === 'instagram-unified' || provider === 'instagram-standalone') {
    const base = { title: false, captionLabel: 'Caption', firstComment: true, minFiles: 1 } as const;
    switch (format) {
      case 'STORY':
        return {
          ...base,
          formatLabel: 'Story',
          captionLabel: null,
          firstComment: false,
          media: 'any',
          maxFiles: 1,
          maxVideoBytes: 100 * MB,
          preview: 'vertical',
          note: 'Stories disappear after 24 hours and cannot have a caption. Videos can be 3 to 60 seconds, up to 100 MB.',
        };
      case 'REEL':
        return {
          ...base,
          formatLabel: 'Reel',
          media: 'video',
          maxFiles: 1,
          maxVideoBytes: 300 * MB,
          preview: 'vertical',
          note: 'Reels can be 3 seconds to 15 minutes, up to 300 MB.',
        };
      case 'CAROUSEL':
        return {
          ...base,
          formatLabel: 'Carousel',
          media: 'any',
          minFiles: 2,
          maxFiles: 10,
          maxVideoBytes: 300 * MB,
          preview: 'feed',
          note: 'Add 2 to 10 photos or videos. They appear in the order you add them.',
        };
      default:
        return {
          ...base,
          formatLabel: 'Post',
          media: 'any',
          maxFiles: 10,
          maxVideoBytes: 300 * MB,
          preview: 'feed',
          note: 'Instagram publishes a single video as a Reel.',
        };
    }
  }

  return {
    formatLabel: format.charAt(0) + format.slice(1).toLowerCase(),
    title: false,
    captionLabel: 'Post text',
    firstComment: provider === 'x',
    media: TEXT_ONLY_PROVIDERS.has(provider) ? 'none' : 'any',
    minFiles: 0,
    maxFiles: 0,
    maxVideoBytes: null,
    preview: 'text',
    note: 'Text only for now. Photos and videos are not supported here yet.',
  };
}

export const YOUTUBE_TITLE_MAX = 100;
export const YOUTUBE_TAGS_MAX = 500;

/** YouTube counts separators, and adds two characters for every tag that contains a space. */
export function youtubeTagsLength(tags: string[]): number {
  return tags.reduce((sum, t) => sum + t.length + (/\s/.test(t) ? 2 : 0), Math.max(0, tags.length - 1));
}

export function splitList(raw: string): string[] {
  return [...new Set(raw.split(/[,\n]/).map((t) => t.trim().replace(/^[#@]/, '')).filter(Boolean))];
}

export const YOUTUBE_CATEGORIES: ReadonlyArray<readonly [id: string, name: string]> = [
  ['22', 'People & Blogs'],
  ['24', 'Entertainment'],
  ['1', 'Film & Animation'],
  ['23', 'Comedy'],
  ['10', 'Music'],
  ['20', 'Gaming'],
  ['27', 'Education'],
  ['26', 'Howto & Style'],
  ['28', 'Science & Technology'],
  ['17', 'Sports'],
  ['19', 'Travel & Events'],
  ['2', 'Autos & Vehicles'],
  ['15', 'Pets & Animals'],
  ['25', 'News & Politics'],
  ['29', 'Nonprofits & Activism'],
];
