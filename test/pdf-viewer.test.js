import test from 'node:test';
import assert from 'node:assert/strict';
import { clampZoom, clampPage, fitZoom, outputScale } from '../public/unidesk/viewer/rules.js';
test('pdf viewer rules', () => {
  assert.equal(clampZoom(99), 64); assert.equal(clampZoom(0.01), 0.1);
  assert.equal(clampPage('9', 5), 5); assert.equal(clampPage('x', 5), 1);
  assert.equal(fitZoom('width', { width: 100, height: 200 }, { width: 232, height: 500 }), 2);
  assert.ok(outputScale(8000, 8000, 2) < 1);
});
