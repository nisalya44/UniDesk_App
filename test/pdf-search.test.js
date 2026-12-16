import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMatcher, countMatches, splitMatches, locate, startIndex, addHistory, batches, READ_AHEAD } from '../public/unidesk/viewer/search-rules.js';

test('empty queries give no matcher', () => { assert.equal(makeMatcher('  '), null); assert.equal(makeMatcher(undefined), null); assert.equal(countMatches('abc', null), 0); });
test('case matters only when asked', () => {
  assert.equal(countMatches('Data data DATA', makeMatcher('data')), 3);
  assert.equal(countMatches('Data data DATA', makeMatcher('data', { caseSensitive: true })), 1);
});
test('whole word skips parts of longer words', () => {
  assert.equal(countMatches('cat concatenate cat. cats', makeMatcher('cat')), 4);
  assert.equal(countMatches('cat concatenate cat. cats', makeMatcher('cat', { wholeWord: true })), 2);
  assert.equal(countMatches('naïve café', makeMatcher('caf', { wholeWord: true })), 0);
});
test('special characters are plain text and spaces are flexible', () => {
  assert.equal(countMatches('f(x) = x+1 and f(x)', makeMatcher('f(x)')), 2);
  assert.equal(countMatches('a.b axb', makeMatcher('a.b')), 1);
  assert.equal(countMatches('data   base', makeMatcher('data base')), 1);
  assert.equal(countMatches('[x', makeMatcher('[x')), 1);
});
test('text is split into plain and matching pieces', () => {
  assert.deepEqual(splitMatches('a Cat and cat', makeMatcher('cat')), [{ text: 'a ', hit: false }, { text: 'Cat', hit: true }, { text: ' and ', hit: false }, { text: 'cat', hit: true }]);
  assert.deepEqual(splitMatches('none', makeMatcher('x')), [{ text: 'none', hit: false }]);
});
test('the n-th match is found on the right page', () => {
  const rows = [{ page: 2, count: 3 }, { page: 5, count: 1 }, { page: 9, count: 2 }];
  assert.deepEqual([0, 2, 3, 4, 5].map(i => locate(rows, i)), [{ page: 2, nth: 0 }, { page: 2, nth: 2 }, { page: 5, nth: 0 }, { page: 9, nth: 0 }, { page: 9, nth: 1 }]);
  assert.equal(locate(rows, 6), null);
  assert.deepEqual([1, 2, 3, 5, 6, 10].map(p => startIndex(rows, p)), [0, 0, 3, 3, 4, 0]);
});
test('history keeps the newest first without repeats', () => {
  assert.deepEqual(addHistory(['b', 'a'], ' a '), ['a', 'b']);
  assert.deepEqual(addHistory(['b'], ''), ['b']);
  assert.equal(addHistory(Array.from({ length: 12 }, (_, i) => 'q' + i), 'new').length, 12);
});

test('batches keep the order and cover every page', () => {
  const pages = Array.from({ length: 14 }, (_, i) => i + 1);
  const groups = batches(pages, 6);
  assert.deepEqual(groups.map(g => g.length), [6, 6, 2]);
  assert.deepEqual(groups.flat(), pages);
  assert.deepEqual(batches([], 6), []);
  assert.deepEqual(batches([1, 2, 3], 0), [[1], [2], [3]]);
  assert.ok(READ_AHEAD >= 2 && READ_AHEAD <= 10);
});
