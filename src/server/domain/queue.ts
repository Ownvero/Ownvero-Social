import type { PostingSlot, RepeatInterval } from '@/shared/contracts';

/**
 * Pure domain logic for computing the next available posting queue slot
 * for a channel, avoiding collisions with already scheduled posts.
 */
export function computeNextQueueSlot(
  slots: PostingSlot[],
  existingScheduledTimestamps: Date[],
  now: Date = new Date()
): Date {
  const normalizedSlots =
    slots.length > 0
      ? slots
      : [
          { day: 1, time: '09:00' },
          { day: 3, time: '12:00' },
          { day: 5, time: '15:00' },
        ];

  const occupiedBuckets = new Set(
    existingScheduledTimestamps.map((d) => {
      // Bucket to 5-minute granularity in UTC to avoid duplicate slot booking
      return Math.floor(d.getTime() / (5 * 60_000));
    })
  );

  // Search forward up to 90 days
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  for (let dayOffset = 0; dayOffset < 90; dayOffset++) {
    const candidateDay = new Date(startOfToday.getTime() + dayOffset * 86_400_000);
    const weekday = candidateDay.getUTCDay();

    const daySlots = normalizedSlots
      .filter((s) => s.day === weekday)
      .sort((a, b) => a.time.localeCompare(b.time));

    for (const slot of daySlots) {
      const [hhStr, mmStr] = slot.time.split(':');
      const hh = Number(hhStr);
      const mm = Number(mmStr);
      const candidate = new Date(
        Date.UTC(
          candidateDay.getUTCFullYear(),
          candidateDay.getUTCMonth(),
          candidateDay.getUTCDate(),
          hh,
          mm,
          0,
          0
        )
      );

      // Must be at least 5 minutes in the future
      if (candidate.getTime() < now.getTime() + 5 * 60_000) continue;

      const bucket = Math.floor(candidate.getTime() / (5 * 60_000));
      if (!occupiedBuckets.has(bucket)) {
        return candidate;
      }
    }
  }

  // Fallback: 24h from now
  return new Date(now.getTime() + 86_400_000);
}

/**
 * Pure domain logic for computing the next occurrence of a recurring/evergreen post.
 */
export function computeNextRepeatDate(from: Date, interval: RepeatInterval): Date | null {
  switch (interval) {
    case 'NONE':
      return null;
    case 'WEEKLY':
      return new Date(from.getTime() + 7 * 86_400_000);
    case 'BIWEEKLY':
      return new Date(from.getTime() + 14 * 86_400_000);
    case 'MONTHLY': {
      const next = new Date(from.getTime());
      next.setUTCDate(1);
      next.setUTCMonth(next.getUTCMonth() + 1);
      // The 31st becomes the last day of a shorter month instead of spilling into the one after.
      const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
      next.setUTCDate(Math.min(from.getUTCDate(), lastDay));
      return next;
    }
  }
}

/** The next occurrence that is still ahead. Ones missed while the app was offline are skipped, not sent in a burst. */
export function nextFutureRepeat(from: Date, interval: RepeatInterval, now: Date): Date | null {
  let next = computeNextRepeatDate(from, interval);
  while (next && next.getTime() <= now.getTime()) next = computeNextRepeatDate(next, interval);
  return next;
}

/**
 * Bounded exponential retry delay (in milliseconds) for failed publish attempts.
 * Attempt 1 -> 1 min, 2 -> 4 min, 3 -> 15 min, 4 -> 45 min, 5+ -> terminal failure.
 */
export const MAX_PUBLISH_ATTEMPTS = 5;

export function computeRetryDelayMs(attemptCount: number): number | null {
  if (attemptCount >= MAX_PUBLISH_ATTEMPTS) return null;
  const minutes = [1, 4, 15, 45][Math.max(0, attemptCount - 1)] ?? 45;
  return minutes * 60_000;
}
