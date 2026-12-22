import type { ProviderId } from '@/shared/contracts';

/** What each platform's account endpoint really reports. Anything else is shown as unavailable, not 0. */
export const ANALYTICS_METRICS: Partial<Record<ProviderId, { views: boolean; likes: boolean }>> = {
  youtube: { views: true, likes: false },
  tiktok: { views: false, likes: true },
  'instagram-unified': { views: false, likes: false },
  'instagram-standalone': { views: false, likes: false },
};

/** One day's reading. Views and likes are the account's all-time totals on that day. */
export interface Snapshot {
  channelId: string;
  date: string;
  followers: number;
  views: number;
  likes: number;
}

export interface ChannelGrowth {
  followers: number | null;
  followerDelta: number;
  views: number;
  likes: number;
}

/**
 * Turns all-time totals into growth since `cutoff` (YYYY-MM-DD). The totals must never be added
 * together: a channel read every day would count its whole history once per day.
 */
export function summarizeSnapshots(snapshots: Snapshot[], cutoff: string) {
  const byChannel = new Map<string, Snapshot[]>();
  for (const s of [...snapshots].sort((a, b) => a.date.localeCompare(b.date))) {
    byChannel.set(s.channelId, [...(byChannel.get(s.channelId) ?? []), s]);
  }

  const channels: Record<string, ChannelGrowth> = {};
  const daily = new Map<string, { views: number; likes: number }>();
  for (const [channelId, rows] of byChannel) {
    const growth: ChannelGrowth = { followers: null, followerDelta: 0, views: 0, likes: 0 };
    let firstFollowers: number | null = null;
    // 0 means nothing was read yet: failed syncs used to be stored as 0. The highest total seen is the
    // baseline, so neither those rows nor a temporary dip is later counted as new growth.
    const highest = { views: 0, likes: 0 };
    for (const row of rows) {
      const inRange = row.date >= cutoff;
      if (row.followers > 0) {
        // The last reading before the period is where the period starts.
        if (!inRange || firstFollowers === null) firstFollowers = row.followers;
        growth.followers = row.followers;
      }
      const day = { views: 0, likes: 0 };
      for (const metric of ['views', 'likes'] as const) {
        if (inRange && highest[metric] > 0) day[metric] = Math.max(0, row[metric] - highest[metric]);
        highest[metric] = Math.max(highest[metric], row[metric]);
        growth[metric] += day[metric];
      }
      if (inRange) {
        const total = daily.get(row.date) ?? { views: 0, likes: 0 };
        daily.set(row.date, { views: total.views + day.views, likes: total.likes + day.likes });
      }
    }
    if (growth.followers !== null && firstFollowers !== null) {
      growth.followerDelta = growth.followers - firstFollowers;
    }
    channels[channelId] = growth;
  }

  return {
    channels,
    series: [...daily].sort(([a], [b]) => a.localeCompare(b)).map(([date, d]) => ({ date, ...d })),
  };
}
