import test from 'node:test';
import assert from 'node:assert/strict';
import { movePoints, bounds, bigEnough, parseMarks, nameOf } from '../public/unidesk/viewer/annot-rules.js';

const line = { id: 'l', kind: 'line', color: 'red', page: 2, rot: 0, width: 3, points: [[1, 2], [30, 40]] };
const note = { id: 'n', kind: 'note', color: 'yellow', page: 1, rot: 0, text: 'exam!', points: [[5, 5]] };

test('moving keeps the shape', () => assert.deepEqual(movePoints(line.points, 2, -1), [[3, 1], [32, 39]]));
test('bounds cover every point', () => assert.deepEqual(bounds([[5, 9], [1, 12], [3, 2]]), [1, 2, 5, 12]));
test('a stray click makes no shape, but a pen dot or note counts', () => {
  assert.equal(bigEnough('box', [[1, 1], [2, 2]]), false);
  assert.equal(bigEnough('box', [[1, 1], [20, 2]]), true);
  assert.equal(bigEnough('pen', [[1, 1], [1, 1]]), true);
  assert.equal(bigEnough('note', [[1, 1]]), true);
});
test('drawings and notes load, broken ones are dropped', () => {
  const broken = [{ ...line, width: 0 }, { ...line, points: [[1]] }, { ...line, points: [[1, 2]] }, { ...note, text: 5 }, { ...line, kind: 'blob' }];
  assert.deepEqual(parseMarks(JSON.stringify([line, note, ...broken])), [line, note]);
  assert.equal(nameOf(note), 'Note');
});
