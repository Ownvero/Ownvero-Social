'use client';

import { useEffect, useMemo, useState } from 'react';
import { suggestTimes, type PostReading } from '@/shared/best-times';
import type { PostFormat, ProviderId } from '@/shared/contracts';

interface Evidence {
  readings: PostReading[];
  taken: Array<{ postId: string; channelId: string; at: string }>;
}

export function BestTimes({
  channels,
  postId,
  value,
  onPick,
}: {
  channels: Array<{ id: string; provider: ProviderId; format: PostFormat }>;
  /** The post being edited, whose own time does not count as taken. */
  postId?: string;
  /** The chosen time, as the date field holds it. */
  value: string;
  onPick: (time: Date) => void;
}) {
  const [evidence, setEvidence] = useState<Evidence | null>(null);

  useEffect(() => {
    let current = true;
    fetch('/api/v1/analytics/best-times')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d: Evidence) => current && setEvidence(d))
      // Suggestions are a bonus: without them the date field still works.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  const key = channels.map((c) => `${c.id}:${c.format}`).join();
  const best = useMemo(() => {
    if (!evidence || !channels.length) return null;
    const ids = new Set(channels.map((c) => c.id));
    return suggestTimes({
      channels,
      readings: evidence.readings,
      taken: evidence.taken.filter((t) => ids.has(t.channelId) && t.postId !== postId).map((t) => new Date(t.at)),
    });
    // `key` stands for the channels, which are a new array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evidence, key, postId]);

  if (!best?.times.length) return null;
  const chosen = new Date(value).getTime();

  return (
    <div role="group" aria-label="Best times" className="mt-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-0.5 text-xs font-medium text-[#4a4a46]">Best times</span>
        {best.times.map((t) => {
          const picked = t.getTime() === chosen;
          return (
            <button
              key={t.getTime()}
              type="button"
              aria-pressed={picked}
              onClick={() => onPick(t)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums ${
                picked
                  ? 'border-[#0f766e] bg-[#eef9f7] text-[#0d5e58]'
                  : 'border-[#d4d3cb] bg-white text-[#141413] hover:bg-[#f8f7f2]'
              }`}
            >
              {t.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-[11px] text-[#5c5b56]">
        {best.source === 'posts'
          ? `From how your last ${best.basedOn} posts did.`
          : 'General advice for these platforms. It switches to your own results after about 10 posts with numbers.'}
      </p>
    </div>
  );
}
