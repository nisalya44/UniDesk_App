import test from 'node:test';
import assert from 'node:assert/strict';
import { toRect, mergeRects, markBox, emptyHistory, addMarks, removeMark, editMark, undo, redo, parseMarks } from '../public/unidesk/viewer/annot-rules.js';

const mark = { id: 'a', kind: 'highlight', color: 'yellow', page: 1, rot: 0, rects: [[0, 0, 10, 5]] };

test('corners in any order give the same rectangle', () => assert.deepEqual(toRect([10, 2], [1, 8]), [1, 2, 10, 8]));
test('pieces of one line are joined, separate lines are not', () => {
  assert.deepEqual(mergeRects([[0, 0, 10, 10], [10, 0, 30, 10], [0, 14, 20, 24], [5, 5, 5, 9]]), [[0, 0, 30, 10], [0, 14, 20, 24]]);
});
test('two columns on the same line stay apart', () => assert.equal(mergeRects([[0, 0, 10, 10], [200, 0, 210, 10]]).length, 2));
test('underline follows the text when the page is rotated', () => {
  const r = [0, 0, 100, 100];
  assert.deepEqual(markBox(r, 'underline', 0), [0, 92, 100, 8]);
  assert.deepEqual(markBox(r, 'underline', 90), [0, 0, 8, 100]);
  assert.deepEqual(markBox(r, 'underline', 180), [0, 0, 100, 8]);
  assert.deepEqual(markBox(r, 'underline', 270), [92, 0, 8, 100]);
  assert.deepEqual(markBox(r, 'strike', 0), [0, 46, 100, 8]);
  assert.deepEqual(markBox(r, 'highlight', 90), [0, 0, 100, 100]);
});
test('add, recolour and delete can all be undone and redone', () => {
  let h = addMarks(emptyHistory(), [mark]);
  h = editMark(h, 'a', { color: 'blue' });
  h = removeMark(h, 'a');
  assert.equal(h.items.length, 0);
  h = undo(h); assert.equal(h.items[0].color, 'blue');
  h = undo(h); assert.equal(h.items[0].color, 'yellow');
  h = undo(h); assert.equal(h.items.length, 0);
  assert.equal(undo(h), h);
  h = redo(h); assert.equal(h.items.length, 1);
});
test('a new change clears redo, and a no-op changes nothing', () => {
  const h = undo(addMarks(emptyHistory(), [mark]));
  assert.equal(addMarks(h, [mark]).future.length, 0);
  assert.equal(removeMark(h, 'zzz'), h);
  assert.equal(addMarks(h, []), h);
});
test('damaged storage is ignored', () => {
  assert.deepEqual(parseMarks('{bad'), []);
  assert.deepEqual(parseMarks(null), []);
  assert.deepEqual(parseMarks(JSON.stringify([mark, { ...mark, kind: 'x' }, { ...mark, rects: [[1, 2]] }, null])), [mark]);
});
