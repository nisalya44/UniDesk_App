import test from 'node:test';
import assert from 'node:assert/strict';
import { clampZoom, fitZoom, zoomAt, step } from '../public/unidesk/viewer/image-rules.js';
test('image viewer rules', () => {
  assert.equal(clampZoom(100), 64);
  assert.equal(fitZoom('fit', 200, 100, 100, 100), 0.5);
  assert.equal(fitZoom('width', 200, 100, 100, 100, 90), 1);
  assert.deepEqual(zoomAt({ zoom: 1, x: 0, y: 0 }, 2, 10, 0), { zoom: 2, x: -10, y: 0 });
  assert.equal(step(0, -1, 3), 2);
});
