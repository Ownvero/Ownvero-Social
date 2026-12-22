'use client';

import { useEffect, useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { ProviderId, SlideItem, VariantSettings } from '@/shared/contracts';
import { PROVIDER_CATALOG } from '@/shared/contracts';
import { ProviderPill } from './ProviderBadge';
import { PostThumb, coverAsset } from './PostThumb';
import type { MediaAsset } from './types';

interface PostStatsRow {
  id: string;
  provider: ProviderId;
  items: SlideItem[];
  settings: VariantSettings;
  external_url: string | null;
  published_at: string;
  title: string;
  username: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
}

const METRICS = ['views', 'likes', 'comments', 'shares'] as const;
type Metric = (typeof METRICS)[number];
const LABELS: Record<Metric, string> = { views: 'Views', likes: 'Likes', comments: 'Comments', shares: 'Shares' };

/** Why a post has no numbers at all. */
const NO_NUMBERS: Partial<Record<ProviderId, string>> = {
  x: 'X charges for reading these',
  linkedin: 'LinkedIn does not share these',
  tiktok: 'Appears once posted in TikTok',
};

export function PostPerformance({
  days,
  channelId,
  assets,
  version,
}: {
  days: number;
  channelId: string;
  assets: MediaAsset[];
  /** Changes after each sync, so the table loads the new numbers. */
  version: number;
}) {
  const [posts, setPosts] = useState<PostStatsRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [sortBy, setSortBy] = useState<Metric | 'date'>('date');
  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);

  useEffect(() => {
    let current = true;
    const params = new URLSearchParams({ days: String(days) });
    if (channelId) params.set('channelId', channelId);
    fetch(`/api/v1/analytics/posts?${params}`)
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const d = (await r.json()) as { posts: PostStatsRow[] };
        if (current) {
          setPosts(d.posts);
          setFailed(false);
        }
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [days, channelId, version]);

  const sorted = useMemo(
    () =>
      sortBy === 'date' ? (posts ?? []) : [...(posts ?? [])].sort((a, b) => (b[sortBy] ?? -1) - (a[sortBy] ?? -1)),
    [posts, sortBy]
  );

  return (
    <section aria-label="Post performance" className="overflow-hidden rounded-xl border border-[#e5e4de] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e5e4de] px-5 py-3">
        <h3 className="text-sm font-semibold text-[#141413]">Posts ({days}d)</h3>
        <label className="flex items-center gap-2 text-xs text-[#4a4a46]">
          Sort by
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as Metric | 'date')}
            className="rounded-lg border border-[#e5e4de] bg-white px-2 py-1 text-xs"
          >
            <option value="date">Newest</option>
            {METRICS.map((m) => (
              <option key={m} value={m}>
                Most {LABELS[m].toLowerCase()}
              </option>
            ))}
          </select>
        </label>
      </div>
      {failed ? (
        <p role="alert" className="px-5 py-6 text-center text-xs text-red-700">
          The posts could not be loaded. Please try again.
        </p>
      ) : sorted.length === 0 ? (
        <p className="px-5 py-8 text-center text-xs text-[#5c5b56]">
          {posts ? 'No posts went out in this period.' : 'Loading...'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#e5e4de] bg-[#f8f7f2] text-[#5c5b56]">
              <tr>
                <th className="px-5 py-2.5 font-medium">Post</th>
                {METRICS.map((m) => (
                  <th key={m} className="px-4 py-2.5 text-right font-medium">
                    {LABELS[m]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f1f0ea]">
              {sorted.map((p) => {
                const empty = METRICS.every((m) => p[m] === null);
                return (
                  <tr key={p.id} className="hover:bg-[#f8f7f2]">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <PostThumb asset={coverAsset([p], assetMap)} className="h-10 w-10 shrink-0 rounded-md" />
                        <div className="min-w-0">
                          <p className="line-clamp-1 max-w-sm font-medium text-[#141413]">{p.title}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#5c5b56]">
                            <ProviderPill
                              provider={p.provider}
                              size="xs"
                              label={`${PROVIDER_CATALOG[p.provider].shortName} · @${p.username}`}
                            />
                            {new Date(p.published_at).toLocaleDateString()}
                            {p.external_url && (
                              <a
                                href={p.external_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-[#0f766e] hover:underline"
                              >
                                Open <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                    {empty ? (
                      <td colSpan={4} className="px-4 py-3 text-right text-[#5c5b56]">
                        {NO_NUMBERS[p.provider] ?? 'No numbers yet'}
                      </td>
                    ) : (
                      METRICS.map((m) => (
                        <td key={m} className="px-4 py-3 text-right text-[#141413] tabular-nums">
                          {p[m] === null ? '—' : p[m].toLocaleString()}
                        </td>
                      ))
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
