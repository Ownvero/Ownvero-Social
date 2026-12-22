'use client';

import type { SlideItem, VariantSettings } from '@/shared/contracts';
import type { PostForm } from '@/shared/post-form';
import type { MediaAsset, SocialChannel } from './types';

interface PlatformPreviewProps {
  channel: SocialChannel;
  form: PostForm;
  items: SlideItem[];
  firstComment: string;
  title: string;
  settings: VariantSettings;
  assetMap: Record<string, MediaAsset>;
}

function Media({ asset, className }: { asset?: MediaAsset; className: string }) {
  if (!asset) {
    return (
      <div className={`flex items-center justify-center text-[11px] text-white/80 ${className}`}>
        Your media appears here
      </div>
    );
  }
  return asset.kind === 'video' ? (
    <video src={asset.public_url} controls className={className} />
  ) : (
    <img src={asset.public_url} alt="Post preview media" className={className} />
  );
}

function Avatar({ channel }: { channel: SocialChannel }) {
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#141413] text-xs font-semibold text-white">
      {channel.username.slice(0, 2).toUpperCase()}
    </div>
  );
}

export function PlatformPreview({ channel, form, items, firstComment, title, settings, assetMap }: PlatformPreviewProps) {
  const first = items[0];
  const media = (first?.mediaIds ?? []).map((id) => assetMap[id]).filter((a): a is MediaAsset => Boolean(a));
  const text = form.captionLabel ? (first?.text ?? '') : '';

  if (form.preview === 'vertical') {
    return (
      <div className="mx-auto w-full max-w-[220px] overflow-hidden rounded-2xl bg-[#141413]">
        <p className="truncate px-3 py-2 text-xs font-semibold text-white">@{channel.username}</p>
        <Media asset={media[0]} className="aspect-[9/16] w-full object-contain" />
        {(form.title || form.captionLabel) && (
          <div className="space-y-1 px-3 py-2 text-[11px] text-white">
            {form.title && <p className="font-semibold">{title || 'Your title'}</p>}
            {!form.title && <p className="line-clamp-3 whitespace-pre-wrap">{text || 'Your caption'}</p>}
          </div>
        )}
      </div>
    );
  }

  if (form.preview === 'youtube') {
    const thumbnail = settings.thumbnailMediaId ? assetMap[settings.thumbnailMediaId] : undefined;
    return (
      <div className="overflow-hidden rounded-xl border border-[#e5e4de] bg-white">
        <div className="bg-[#141413]">
          <Media asset={thumbnail ?? media[0]} className="aspect-video w-full object-contain" />
        </div>
        <div className="space-y-2 p-3.5">
          <p className="text-sm font-semibold text-[#141413]">{title || 'Your title'}</p>
          <div className="flex items-center gap-2 text-xs font-medium text-[#141413]">
            <Avatar channel={channel} />
            {channel.display_name}
          </div>
          <p className="line-clamp-4 rounded-lg bg-[#f1f0ea] p-2 text-[11px] whitespace-pre-wrap text-[#4a4a46]">
            {text || 'Your description'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((slide, idx) => (
        <div key={slide.id} className="overflow-hidden rounded-xl border border-[#e5e4de] bg-white">
          <div className="flex items-center gap-2.5 px-3.5 py-2.5">
            <Avatar channel={channel} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[#141413]">{channel.display_name}</p>
              <p className="truncate text-[11px] text-[#5c5b56]">@{channel.username}</p>
            </div>
            {items.length > 1 && (
              <span className="text-[11px] text-[#4a4a46] tabular-nums">
                {idx + 1}/{items.length}
              </span>
            )}
          </div>
          {form.preview === 'feed' && idx === 0 && (
            <div className="flex snap-x snap-mandatory overflow-x-auto bg-[#141413]">
              {(media.length ? media : [undefined]).map((asset, i) => (
                <Media key={asset?.id ?? i} asset={asset} className="aspect-square w-full shrink-0 snap-center object-contain" />
              ))}
            </div>
          )}
          {form.preview === 'text' && slide.mediaIds.some((id) => assetMap[id]) && (
            <div className={`grid gap-0.5 bg-[#e5e4de] ${slide.mediaIds.length > 1 ? 'grid-cols-2' : ''}`}>
              {slide.mediaIds.slice(0, 4).map((id, i) => (
                <div key={id} className="relative">
                  <Media asset={assetMap[id]} className="aspect-square w-full bg-[#141413] object-cover" />
                  {i === 3 && slide.mediaIds.length > 4 && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-lg font-semibold text-white">
                      +{slide.mediaIds.length - 4}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="px-3.5 py-3">
            {form.preview === 'feed' && media.length > 1 && (
              <p className="mb-1 text-[11px] text-[#5c5b56]">{media.length} items, scroll sideways to see them</p>
            )}
            <p className="text-xs leading-relaxed whitespace-pre-wrap text-[#141413]">
              {slide.text || <span className="text-[#5c5b56]">Your text</span>}
            </p>
            {form.firstComment && idx === items.length - 1 && firstComment.trim() && (
              <p className="mt-3 rounded-lg bg-[#f8f7f2] px-2.5 py-2 text-[11px] text-[#4a4a46]">
                <span className="font-semibold text-[#141413]">First comment: </span>
                {firstComment}
              </p>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
