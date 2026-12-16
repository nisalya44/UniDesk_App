import test from 'node:test';
import assert from 'node:assert/strict';
import { COLORS, MAX_NAME, MAX_MARKS, cleanName, hexOf, label, parseMarks, toStored, markAt, toggleMark, editMark, removeMark, restoreMark, filterMarks, colorsUsed } from '../public/unidesk/viewer/marks-rules.js';

const m = (page, name = '', color = '') => ({ page, name, color });

test('old files (plain page numbers) still load, in page order', () => {
  assert.deepEqual(parseMarks([9, 2, 5]), [m(2), m(5), m(9)]);
  assert.deepEqual(parseMarks([3, { page: 1, name: 'Intro', color: 'blue' }]), [m(1, 'Intro', 'blue'), m(3)]);
});

test('bad, repeated and out-of-range entries are dropped', () => {
  assert.deepEqual(parseMarks([0, -1, 1.5, '4', null, {}, { page: '2' }, [], true, NaN, 3, 3, { page: 3, name: 'copy' }]), [m(3)]);
  assert.deepEqual(parseMarks([1, 5, 12], 10), [m(1), m(5)]);
  for (const bad of [null, undefined, '', 'x', 7, {}, { page: 1 }]) assert.deepEqual(parseMarks(bad), []);
  assert.equal(parseMarks(Array.from({ length: MAX_MARKS + 50 }, (_, i) => i + 1)).length, MAX_MARKS);
});

test('names are tidied and colours must be known', () => {
  assert.equal(cleanName('  Chapter   3 \n intro '), 'Chapter 3 intro');
  assert.equal(cleanName('x'.repeat(200)).length, MAX_NAME);
  assert.equal(cleanName(null), '');
  assert.deepEqual(parseMarks([{ page: 2, name: '  Key  ', color: 'neon' }]), [m(2, 'Key', '')]);
  assert.ok(COLORS.every(c => /^#[0-9a-f]{6}$/.test(c.hex)) && new Set(COLORS.map(c => c.id)).size === COLORS.length);
  assert.equal(hexOf('red'), COLORS[0].hex); assert.equal(hexOf('nope'), '');
});

test('saving keeps plain numbers for plain bookmarks and round-trips the rest', () => {
  const list = [m(2), m(4, 'Proof', 'green'), m(6, '', 'red'), m(8, 'Only a name')];
  const stored = toStored(list);
  assert.deepEqual(stored, [2, { page: 4, name: 'Proof', color: 'green' }, { page: 6, color: 'red' }, { page: 8, name: 'Only a name' }]);
  assert.deepEqual(parseMarks(JSON.parse(JSON.stringify(stored))), list);
  assert.deepEqual(toStored([]), []);
});

test('toggle adds a bookmark, or removes it and returns what was removed', () => {
  const a = toggleMark([m(5)], 2);
  assert.deepEqual([a.added, a.list.map(x => x.page)], [true, [2, 5]]);
  const b = toggleMark([m(2, 'Keep me', 'red'), m(5)], 2);
  assert.deepEqual([b.added, b.list, b.removed], [false, [m(5)], m(2, 'Keep me', 'red')]);
  const full = toggleMark(Array.from({ length: MAX_MARKS }, (_, i) => m(i + 1)), 999);
  assert.equal(full.full, true); assert.equal(full.list.length, MAX_MARKS);
});

test('edit changes only that page and only what was given', () => {
  const list = [m(1, 'A', 'red'), m(2, 'B', 'blue')];
  assert.deepEqual(editMark(list, 2, { name: '  New  name ' })[1], m(2, 'New name', 'blue'));
  assert.deepEqual(editMark(list, 2, { color: '' })[1], m(2, 'B', ''));
  assert.deepEqual(editMark(list, 2, { color: 'neon' })[1], m(2, 'B', ''));
  assert.deepEqual(editMark(list, 1, {})[0], m(1, 'A', 'red'));
  assert.deepEqual(editMark(list, 9, { name: 'x' }), list);
  assert.deepEqual(list[1], m(2, 'B', 'blue')); // the original is untouched
});

test('remove and undo', () => {
  const list = [m(1), m(3, 'Three', 'gray')];
  const gone = removeMark(list, 3), back = restoreMark(gone, markAt(list, 3));
  assert.deepEqual(gone, [m(1)]); assert.deepEqual(back, list);
  assert.deepEqual(restoreMark([m(1), m(3)], m(3, 'Old', 'red')), [m(1), m(3)]); // a new bookmark on that page wins
  assert.deepEqual(restoreMark(list, null), list);
  assert.equal(markAt(list, 7), null);
});

test('find by name, page number or colour', () => {
  const list = [m(1, 'Intro', 'blue'), m(12, 'Exam hint', 'red'), m(30), m(41, 'intro recap', 'blue')];
  assert.deepEqual(filterMarks(list, { query: 'intro' }).map(x => x.page), [1, 41]);
  assert.deepEqual(filterMarks(list, { query: '12' }).map(x => x.page), [12]);
  assert.deepEqual(filterMarks(list, { query: 'p.30' }).map(x => x.page), [30]);
  assert.deepEqual(filterMarks(list, { query: 'page' }).map(x => x.page), [30]); // unnamed ones are shown as "Page 30"
  assert.deepEqual(filterMarks(list, { color: 'blue' }).map(x => x.page), [1, 41]);
  assert.deepEqual(filterMarks(list, { query: 'intro', color: 'red' }), []);
  assert.deepEqual(filterMarks(list), list);
  assert.deepEqual(colorsUsed(list).map(c => c.id), ['red', 'blue']);
  assert.equal(label(m(7)), 'Page 7'); assert.equal(label(m(7, 'Mine')), 'Mine');
});
