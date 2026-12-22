'use client';

import { useState } from 'react';
import { Play } from 'lucide-react';
import type { SlideItem, VariantSettings } from '@/shared/contracts';
import type { MediaAsset } from './types';

/** The picture that stands for a post: a chosen thumbnail, else the first attached file. */
export function coverAsset(
  variants: Array<{ items: SlideItem[]; settings: VariantSettings }>,
  assetMap: ReadonlyMap<string, MediaAsset>
): MediaAsset | undefined {
  for (const v of variants) {
    const ids = [v.settings?.thumbnailMediaId, ...v.items.flatMap((i) => i.mediaIds)];
    for (const id of ids) {
      const asset = id ? assetMap.get(id) : undefined;
      if (asset) return asset;
    }
  }
  return undefined;
}

/** Shows nothing when the file is gone, instead of a broken picture. */
export function PostThumb({ asset, className }: { asset?: MediaAsset; className: string }) {
  const [failed, setFailed] = useState(false);
  if (!asset || failed) return null;
  if (asset.kind === 'image') {
    return (
      <img
        src={asset.public_url}
        alt=""
        loading="lazy"
        draggable={false}
        onError={() => setFailed(true)}
        className={`object-cover ${className}`}
      />
    );
  }
  return (
    <span className={`relative block overflow-hidden bg-[#141413] ${className}`}>
      <video
        src={`${asset.public_url}#t=0.1`}
        muted
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover"
      />
      <span className="absolute inset-0 flex items-center justify-center">
        <Play className="h-4 w-4 fill-white text-white drop-shadow" />
      </span>
    </span>
  );
}
