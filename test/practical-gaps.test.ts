import assert from 'node:assert/strict';
import test from 'node:test';
import { localDayKey, monthGrid, moveToDay } from '../src/components/calendarDates';
import { canEditPost, postToDraft } from '../src/components/postToDraft';
import type { PostRecord, PostVariantRecord } from '../src/components/types';
import { summarizeSnapshots, type Snapshot } from '../src/server/domain/analytics';

process.env.TZ = 'Europe/London';

test('the calendar shows every day of every month, on the right local date', () => {
  for (let i = 0; i < 48; i++) {
    const [year, month] = [2026 + Math.floor(i / 12), i % 12];
    const grid = monthGrid(year, month);
    assert.equal(grid.filter((d) => d.inMonth).length, new Date(year, month + 1, 0).getDate());
    assert.equal(grid.length % 7, 0);
    assert.equal(grid[0]!.date.getDay(), 0);
  }
  // British Summer Time: just after midnight on the 15th is still the 14th in UTC.
  assert.equal(localDayKey('2027-07-14T23:30:00.000Z'), '2027-07-15');
  assert.ok(monthGrid(2027, 6).some((d) => d.key === '2027-07-15' && d.date.getDate() === 15));
  // Moving from winter to summer keeps 9:00 on the clock.
  assert.equal(moveToDay(new Date('2027-01-10T09:00:00Z'), '2027-07-15').toISOString(), '2027-07-15T08:00:00.000Z');
});

test('growth is the difference between all-time totals, and failed readings are ignored', () => {
  const row = (channelId: string, date: string, views: number, followers = 0, likes = 0): Snapshot => ({
    channelId, date, views, followers, likes,
  });
  const result = summarizeSnapshots(
    [
      row('a', '2027-01-01', 1000, 50), // before the period: the starting point
      row('a', '2027-01-10', 1010, 55),
      row('a', '2027-01-11', 0, 0), // an old failed sync
      row('a', '2027-01-12', 1020, 52),
      row('b', '2027-01-12', 5000, 10), // first ever reading is not growth
    ],
    '2027-01-05'
  );
  assert.deepEqual(result.channels.a, { followers: 52, followerDelta: 2, views: 20, likes: 0 });
  assert.deepEqual(result.channels.b, { followers: 10, followerDelta: 0, views: 0, likes: 0 });
  assert.deepEqual(result.series.map((d) => d.views), [10, 0, 10]);
});

const variant = (over: Partial<PostVariantRecord>): PostVariantRecord => ({
  id: over.channel_id!, post_id: 'p', channel_id: 'x', provider: 'youtube', format: 'POST',
  items: [{ id: '1', text: 'Hello', mediaIds: ['m'] }], settings: {}, first_comment: null,
  first_comment_delay_minutes: 0, status: 'DRAFT', scheduled_at: null, published_at: null, external_post_id: null,
  external_url: null, last_error: null, channel_username: 'u', channel_display_name: 'U', ...over,
});
const post = (variants: PostVariantRecord[], over: Partial<PostRecord> = {}): PostRecord => ({
  id: 'p', title: 'Hello', global_content: 'Hello', status: 'DRAFT', scheduled_at: null, published_at: null,
  repeat_interval: 'WEEKLY', short_link_enabled: false, approval_note: null, created_at: '', variants,
  tags: [{ id: 't', name: 'T', color: '#000' }], ...over,
});

test('a saved post reopens with shared text shared and custom text kept', () => {
  const draft = postToDraft(
    post([
      variant({ channel_id: 'story', provider: 'instagram-unified', format: 'STORY', items: [{ id: '1', text: '', mediaIds: ['m'] }] }),
      variant({ channel_id: 'yt', settings: { title: 'My film', tags: ['a'] } }),
      variant({ channel_id: 'x', provider: 'x', items: [{ id: '1', text: 'Different', mediaIds: ['m'] }], first_comment: 'hi' }),
    ])
  );
  assert.equal(draft.title, 'My film');
  assert.equal(draft.slides[0]!.text, 'Hello');
  assert.deepEqual(draft.channelIds, ['story', 'yt', 'x']);
  assert.equal(draft.overrides.story!.customized, false);
  assert.equal(draft.overrides.yt!.customized, false);
  assert.deepEqual(draft.overrides.yt!.settings.tags, ['a']);
  assert.equal(draft.overrides.x!.customized, true);
  assert.equal(draft.overrides.x!.items[0]!.text, 'Different');
  assert.equal(draft.repeatInterval, 'WEEKLY');
  assert.deepEqual(draft.tagIds, ['t']);
  // An automatic title is not frozen, a chosen one is kept.
  assert.equal(postToDraft(post([variant({ channel_id: 'yt' })])).title, '');
  assert.equal(postToDraft(post([variant({ channel_id: 'yt' })], { title: 'Chosen' })).title, 'Chosen');
});

test('a post that went out anywhere cannot be edited', () => {
  assert.equal(canEditPost(post([variant({ channel_id: 'a', status: 'FAILED' })])), true);
  assert.equal(canEditPost(post([variant({ channel_id: 'a', status: 'FAILED' }), variant({ channel_id: 'b', status: 'PUBLISHED' })])), false);
  assert.equal(canEditPost(post([variant({ channel_id: 'a', status: 'PUBLISHING' })])), false);
});
