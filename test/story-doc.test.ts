import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyFilter, coverZoom, createStoryDoc, photoRect, placePhoto, readableOn, storyReducer, wrapText,
  type StoryHistory,
} from '../src/components/story/storyDoc';

const measure = (s: string) => s.length * 10;

test('text wraps by word, keeps typed line breaks and splits words that cannot fit', () => {
  assert.deepEqual(wrapText('one two three', 80, measure), ['one two', 'three']);
  assert.deepEqual(wrapText('a\n\nb', 80, measure), ['a', '', 'b']);
  assert.deepEqual(wrapText('hi abcdefghijkl', 50, measure), ['hi', 'abcde', 'fghij', 'kl']);
});

test('photos are shown whole unless they nearly fill the Story, and cannot be lost off screen', () => {
  assert.equal(createStoryDoc(1000, 1000).photo.zoom, 1);
  assert.deepEqual(photoRect({ zoom: 1, x: 0, y: 0 }, 1000, 1000), { x: 0, y: 420, w: 1080, h: 1080 });
  const near = photoRect(createStoryDoc(1170, 2000).photo, 1170, 2000);
  assert.ok(near.w >= 1080 - 0.01 && near.h >= 1920 - 0.01);
  const covered = photoRect({ zoom: coverZoom(1600, 900), x: 0, y: 0 }, 1600, 900);
  assert.ok(Math.abs(covered.h - 1920) < 0.01 && covered.w > 1080);
  const lost = photoRect(placePhoto({ zoom: 1, x: 99999, y: -99999 }, 1000, 1000), 1000, 1000);
  assert.ok(lost.x <= 1080 - 100 && lost.y + lost.h >= 100);
});

test('one drag is one undo step, and separate edits are separate steps', () => {
  const start = createStoryDoc(1000, 1000);
  let state: StoryHistory = { doc: start, past: [], key: null };
  const zoom = (value: number, key?: string) => {
    state = storyReducer(state, { type: 'edit', key, change: (d) => ({ ...d, photo: { ...d.photo, zoom: value } }) });
  };
  zoom(1.1, 'drag'); zoom(1.2, 'drag'); zoom(1.3, 'drag'); zoom(2); zoom(3);
  assert.equal(state.past.length, 3);
  for (const expected of [2, 1.3, 1]) {
    state = storyReducer(state, { type: 'undo' });
    assert.equal(state.doc.photo.zoom, expected);
  }
  assert.equal(state.doc, start);
  assert.equal(storyReducer(state, { type: 'undo' }), state);
});

test('filters recolour pixels without touching transparency, and text stays readable', () => {
  const pixels = new Uint8ClampedArray([200, 100, 50, 128]);
  applyFilter(pixels, 'none');
  assert.deepEqual([...pixels], [200, 100, 50, 128]);
  applyFilter(pixels, 'mono');
  assert.equal(pixels[0], pixels[2]);
  assert.equal(pixels[3], 128);
  assert.equal(readableOn('#facc15'), '#141413');
  assert.equal(readableOn('#7c3aed'), '#ffffff');
});
