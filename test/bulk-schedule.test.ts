import assert from 'node:assert/strict';
import test from 'node:test';
import { BULK_TEMPLATE, parseCsv, parseWhen, readBulkRows } from '../src/components/bulkSchedule';
import type { MediaAsset, SocialChannel } from '../src/components/types';

const channel = (id: string, provider: string) => ({ id, provider, username: id }) as unknown as SocialChannel;
const asset = (id: string, filename: string, kind: 'image' | 'video', mime_type: string) =>
  ({ id, filename, kind, mime_type, bytes: 10 }) as unknown as MediaAsset;
const assets = [
  asset('a', 'photo-1.jpg', 'image', 'image/jpeg'),
  asset('b', 'photo-2.jpg', 'image', 'image/jpeg'),
  asset('c', 'my-video.mp4', 'video', 'video/mp4'),
  asset('d', 'twin.jpg', 'image', 'image/jpeg'),
  asset('e', 'twin.jpg', 'image', 'image/jpeg'),
];

test('CSV: quotes, line breaks, Excel separators and blank lines', () => {
  assert.deepEqual(parseCsv('\uFEFFa;b\r\n"one; ""two""\nthree";4\r\n;\r\n'), [['a', 'b'], ['one; "two"\nthree', '4']]);
  assert.deepEqual(parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(parseCsv(''), []);
});

test('dates in ISO and local styles, and impossible ones', () => {
  const is = (d: Date | null, ...p: [number, number, number, number, number]) => assert.equal(d?.getTime(), new Date(...p).getTime());
  is(parseWhen('2027-01-05', '09:30', true), 2027, 0, 5, 9, 30);
  is(parseWhen('5/1/2027', '9:30', true), 2027, 0, 5, 9, 30);
  is(parseWhen('5/1/27', '9:30:00 PM', false), 2027, 4, 1, 21, 30);
  is(parseWhen('05.01.2027', '12:05 am', true), 2027, 0, 5, 0, 5);
  for (const [d, t] of [['2027-02-30', '09:00'], ['2027-01-05', '25:00'], ['31/12/2027', 'noon'], ['', ''], ['13/13/2027', '09:00'], ['2027-01-05', '13:00 pm']] as const) {
    assert.equal(parseWhen(d, t, true), null, `${d} ${t}`);
  }
});

test('the example file works, and picks a format each platform accepts', () => {
  const { rows, error } = readBulkRows(BULK_TEMPLATE.replaceAll('2027-', '2999-'), {
    channels: [channel('x', 'x'), channel('fb', 'facebook')], assets, dayFirst: true,
  });
  assert.equal(error, null);
  assert.deepEqual(rows.map((r) => r.problems), [[], [], []]);
  assert.deepEqual(rows[1]!.mediaIds, ['a', 'b']);
  assert.equal(rows[2]!.line, 4);

  const video = readBulkRows('date,time,text,media,title\n2999-01-01,10:00,Desc,My Video.mp4,Name', {
    channels: [channel('yt', 'youtube'), channel('ig', 'instagram-unified'), channel('tt', 'tiktok')], assets, dayFirst: true,
  }).rows[0]!;
  assert.deepEqual(video.problems, []);
  assert.deepEqual(video.variants.map((v) => v.format), ['SHORT', 'POST', 'REEL']);
  assert.deepEqual(video.variants.map((v) => v.settings), [{ title: 'Name' }, {}, {}]);
  assert.equal(video.variants[2]!.items[0]!.text, ''); // TikTok takes no text from apps.
});

test('every problem in a row is explained', () => {
  const read = (csv: string) => readBulkRows(csv, { channels: [channel('ig', 'instagram-unified'), channel('x', 'x')], assets, dayFirst: true });
  assert.match(read('date,text\n1,2').error!, /Missing: time/);
  assert.match(read('date,time,text').error!, /no posts/);
  const problems = read(`date,time,text,media\n2001-01-01,10:00,${'a'.repeat(281)},nope.jpg;twin.jpg`).rows[0]!.problems.join(' | ');
  for (const expected of [/already passed/, /"nope.jpg" is not in your Media/, /2 files named "twin.jpg"/, /Instagram|IG Meta/, /X: .*281\/280/]) assert.match(problems, expected);
});
