import assert from 'node:assert/strict';
import test from 'node:test';
import { suggestTimes, type PostReading } from '../src/shared/best-times';
import type { PostFormat, ProviderId } from '../src/shared/contracts';

const now = new Date(2027, 0, 4, 8, 20); // A Monday.
const channel = (provider: ProviderId, format: PostFormat = 'POST', id: string = provider) => ({ id, provider, format });
const reading = (channelId: string, at: Date, views: number | null, likes: number | null = null): PostReading => ({
  channelId, publishedAt: at.toISOString(), views, likes, comments: null, shares: null,
});
const slots = (times: Date[]) => times.map((t) => `${t.getDay()}@${t.getHours()}`);
/** Eight weeks of posts on Tuesdays at 07:00 and Thursdays at 20:00. */
const history = (id: string, early: number, late: number) =>
  Array.from({ length: 8 }, (_, w) => [
    reading(id, new Date(2026, 10, 3 + w * 7, 7), early + w),
    reading(id, new Date(2026, 10, 5 + w * 7, 20), late + w),
  ]).flat();

test('new accounts get general advice for the chosen platforms, soonest first', () => {
  const x = suggestTimes({ channels: [channel('x')], readings: [], taken: [], now });
  assert.equal(x.source, 'general');
  assert.deepEqual(slots(x.times), ['2@9', '3@10', '4@9']);
  assert.notDeepEqual(
    slots(suggestTimes({ channels: [channel('youtube', 'SHORT')], readings: [], taken: [], now }).times),
    slots(suggestTimes({ channels: [channel('youtube')], readings: [], taken: [], now }).times)
  );
  for (const t of x.times) assert.ok(t > now && t.getTime() <= now.getTime() + 7 * 86_400_000);
});

test('enough results of its own replace general advice', () => {
  const best = suggestTimes({ channels: [channel('x')], readings: history('x', 50, 900), taken: [], now });
  assert.equal(best.source, 'posts');
  assert.equal(best.basedOn, 16);
  assert.ok(slots(best.times).includes('4@20'), slots(best.times).join());
  // Hours that did badly, or were never tried, are not suggested.
  assert.ok(best.times.every((t) => Math.abs(t.getHours() - 20) <= 2), slots(best.times).join());
});

test('other channels, too few posts and one viral post do not decide', () => {
  const only = suggestTimes({ channels: [channel('x')], readings: history('other', 50, 900), taken: [], now });
  assert.equal(only.source, 'general');
  const few = suggestTimes({ channels: [channel('x')], readings: history('x', 50, 900).slice(0, 6), taken: [], now });
  assert.equal(few.source, 'general');
  const viral = [...history('x', 50, 900), reading('x', new Date(2026, 11, 28, 3), 5_000_000)];
  assert.ok(suggestTimes({ channels: [channel('x')], readings: viral, taken: [], now }).times.every((t) => t.getHours() !== 3));
});

test('a large channel does not drown a small one', () => {
  const big = history('big', 1_000_000, 1_000_000);
  const small = history('small', 10, 200);
  const best = suggestTimes({
    channels: [channel('youtube', 'POST', 'big'), channel('youtube', 'POST', 'small')], readings: [...big, ...small], taken: [], now,
  });
  assert.equal(best.source, 'posts');
  assert.ok(slots(best.times).includes('4@20'));
});

test('times that already have a post are skipped', () => {
  const taken = [new Date(2027, 0, 5, 9, 15)];
  const { times } = suggestTimes({ channels: [channel('x')], readings: [], taken, now });
  assert.ok(times.every((t) => Math.abs(t.getTime() - taken[0]!.getTime()) >= 3_600_000));
  assert.equal(times.length, 3);
});
