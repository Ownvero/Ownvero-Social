import type { PostFormat, RepeatInterval, SlideItem, VariantSettings } from '@/shared/contracts';
import { getPostForm } from '@/shared/post-form';
import type { PostRecord } from './types';

export interface ChannelDraftState {
  customized: boolean;
  format: PostFormat;
  items: SlideItem[];
  firstComment: string;
  settings: VariantSettings;
}

export interface ComposerDraft {
  title: string;
  slides: SlideItem[];
  firstComment: string;
  channelIds: string[];
  overrides: Record<string, ChannelDraftState>;
  repeatInterval: RepeatInterval;
  tagIds: string[];
}

const media = (items: SlideItem[]) => JSON.stringify(items.map((i) => i.mediaIds));
const text = (items: SlideItem[]) => items.map((i) => i.text).join('\n\n');

/**
 * Rebuilds the composer from a saved post. Only full per-channel content is stored, so this works out
 * which channels still share the main text; any that differ keep their own version.
 */
export function postToDraft(post: PostRecord): ComposerDraft {
  const forms = new Map(post.variants.map((v) => [v.id, getPostForm(v.provider, v.format)]));
  const captioned = post.variants.filter((v) => forms.get(v.id)!.captionLabel);
  const main = captioned.find((v) => text(v.items) === post.global_content) ?? captioned[0] ?? post.variants[0];
  const slides = main?.items.length ? main.items : [{ id: 'slide_1', text: '', mediaIds: [] }];
  const commented = post.variants.filter((v) => forms.get(v.id)!.firstComment);
  const firstComment = (commented.find((v) => v.id === main?.id) ?? commented[0])?.first_comment ?? '';

  const overrides: Record<string, ChannelDraftState> = {};
  for (const v of post.variants) {
    const form = forms.get(v.id)!;
    // Text and comments a platform cannot take are never saved, so they do not count as a difference.
    const same =
      media(v.items) === media(slides) &&
      (!form.captionLabel || text(v.items) === text(slides)) &&
      (!form.firstComment || (v.first_comment ?? '') === firstComment);
    overrides[v.channel_id] = {
      customized: !same,
      format: v.format,
      items: v.items,
      firstComment: v.first_comment ?? '',
      settings: v.settings ?? {},
    };
  }

  // A title made up from the text when saving should follow the text again, not be frozen.
  const youtubeTitle = post.variants.find((v) => v.provider === 'youtube')?.settings?.title;
  const automatic = post.title === 'Scheduled post' || post.title === text(slides).slice(0, 64).trim();
  return {
    title: youtubeTitle ?? (automatic ? '' : post.title),
    slides,
    firstComment,
    channelIds: post.variants.map((v) => v.channel_id),
    overrides,
    repeatInterval: post.repeat_interval,
    tagIds: post.tags.map((t) => t.id),
  };
}

export function canEditPost(post: PostRecord): boolean {
  return !post.variants.some((v) => v.status === 'PUBLISHED' || v.status === 'PUBLISHING');
}
