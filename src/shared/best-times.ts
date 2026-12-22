import type { PostFormat, ProviderId } from './contracts';

/** How one published post did. NULL means the platform does not report that number. */
export interface PostReading {
  channelId: string;
  publishedAt: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
}

export interface BestTimes {
  /** 'posts' when learned from this workspace's own results, 'general' when from published research. */
  source: 'posts' | 'general';
  /** How many of the workspace's posts were compared. */
  basedOn: number;
  times: Date[];
}

type Slot = readonly [day: number, hour: number];
const [SUN, MON, TUE, WED, THU, FRI, SAT] = [0, 1, 2, 3, 4, 5, 6];

/**
 * Best slot first, in the audience's local time. From Buffer's 2026 studies (checked 2026-12-22):
 * buffer.com/resources/best-time-to-post-social-media and its YouTube, Threads and Bluesky pages.
 * Buffer names one exact slot for Instagram and Facebook; the others follow its stated daily pattern.
 */
const INSTAGRAM: Slot[] = [[THU, 9], [WED, 18], [WED, 9]];
const GENERAL: Record<ProviderId, Slot[]> = {
  'instagram-standalone': INSTAGRAM,
  'instagram-unified': INSTAGRAM,
  tiktok: [[SUN, 9], [MON, 13], [SUN, 13], [SAT, 19]],
  youtube: [[SUN, 10], [FRI, 12], [TUE, 9]],
  x: [[TUE, 9], [WED, 10], [WED, 9], [THU, 9]],
  linkedin: [[WED, 16], [FRI, 16], [FRI, 15], [THU, 16]],
  threads: [[THU, 9], [WED, 12], [WED, 9], [TUE, 10]],
  facebook: [[THU, 9], [WED, 12], [WED, 9]],
  bluesky: [[SAT, 17], [SAT, 18], [SUN, 9], [MON, 18]],
};
const YOUTUBE_SHORTS: Slot[] = [[FRI, 16], [FRI, 18], [SAT, 19], [THU, 19]];

const HOUR = 3_600_000;
const HOW_MANY = 3;
/** Fewer than this and one lucky post would decide everything. */
const MIN_POSTS = 10;
const MIN_POSTS_PER_CHANNEL = 5;

const hoursApart = (a: number, b: number) => Math.min(Math.abs(a - b), 24 - Math.abs(a - b));
const isWeekend = (day: number) => day === SUN || day === SAT;
/** A post says most about its own hour and day, and a little about the ones around it. */
const nearHour = (a: number, b: number) => [1, 0.6, 0.25][hoursApart(a, b)] ?? 0;
const nearDay = (a: number, b: number) => (a === b ? 1 : isWeekend(a) === isWeekend(b) ? 0.5 : 0.2);

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Each post against the usual result of its own channel, so a large channel does not drown a small one. */
function compareWithUsual(readings: PostReading[]) {
  const byChannel = new Map<string, PostReading[]>();
  for (const r of readings) byChannel.set(r.channelId, [...(byChannel.get(r.channelId) ?? []), r]);

  const compared: Array<{ day: number; hour: number; lift: number }> = [];
  for (const posts of byChannel.values()) {
    const useViews = posts.every((p) => p.views !== null);
    const scored = posts.flatMap((p) => {
      const reactions = [p.likes, p.comments, p.shares].filter((n) => n !== null);
      const score = useViews ? p.views! : reactions.length ? reactions.reduce((a, b) => a + b, 0) : null;
      return score === null ? [] : [{ at: new Date(p.publishedAt), score }];
    });
    if (scored.length < MIN_POSTS_PER_CHANNEL) continue;
    const usual = median(scored.map((s) => s.score));
    for (const { at, score } of scored) {
      // The limit stops one viral post from deciding the answer.
      const lift = Math.max(-1.5, Math.min(1.5, Math.log((score + 1) / (usual + 1))));
      compared.push({ day: at.getDay(), hour: at.getHours(), lift });
    }
  }
  return compared;
}

/** The best free times in the next seven days, in the time zone of whoever is looking. */
export function suggestTimes(input: {
  channels: Array<{ id: string; provider: ProviderId; format: PostFormat }>;
  readings: PostReading[];
  /** Times that already have a post on one of these channels. */
  taken: Date[];
  now?: Date;
}): BestTimes {
  const now = input.now ?? new Date();
  const ids = new Set(input.channels.map((c) => c.id));
  const free = Array.from({ length: 8 * 24 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), i)).filter(
    (t) =>
      t.getTime() > now.getTime() + HOUR / 2 &&
      t.getTime() <= now.getTime() + 7 * 24 * HOUR &&
      !input.taken.some((x) => Math.abs(x.getTime() - t.getTime()) < HOUR)
  );

  const pick = (score: (day: number, hour: number) => number): Date[] => {
    const ranked = free
      .map((at) => ({ at, score: score(at.getDay(), at.getHours()) }))
      .filter((c) => c.score > 0.02)
      .sort((a, b) => b.score - a.score || a.at.getTime() - b.at.getTime());
    const chosen: Date[] = [];
    for (const { at } of ranked) {
      if (chosen.length === HOW_MANY) break;
      if (chosen.every((c) => Math.abs(c.getTime() - at.getTime()) >= 3 * HOUR)) chosen.push(at);
    }
    return chosen.sort((a, b) => a.getTime() - b.getTime());
  };

  const compared = compareWithUsual(input.readings.filter((r) => ids.has(r.channelId)));
  if (compared.length >= MIN_POSTS) {
    const times = pick((day, hour) => {
      let total = 0;
      let weight = 0;
      let tried = 0;
      for (const p of compared) {
        const near = nearHour(p.hour, hour);
        const w = near * nearDay(p.day, day);
        tried += near;
        weight += w;
        total += w * p.lift;
      }
      // Never recommend an hour that has hardly been tried; the +2 pulls thin evidence towards average.
      return tried < 2 ? 0 : total / (weight + 2);
    });
    if (times.length >= 2) return { source: 'posts', basedOn: compared.length, times };
  }

  const times = pick((day, hour) =>
    input.channels.reduce((sum, c) => {
      const slots = c.provider === 'youtube' && c.format === 'SHORT' ? YOUTUBE_SHORTS : GENERAL[c.provider];
      return sum + Math.max(0, ...slots.map(([d, h], rank) => (d === day ? (1 - rank * 0.1) * nearHour(h, hour) : 0)));
    }, 0)
  );
  return { source: 'general', basedOn: 0, times };
}
