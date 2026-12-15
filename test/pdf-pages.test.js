import test from 'node:test';
import assert from 'node:assert/strict';
import { planFor, move, rotate, remove, only, parseRange } from '../public/unidesk/viewer/pages-rules.js';
import { buildPdf } from '../public/unidesk/viewer/pages-build.js';
import { PDFDocument } from '../public/unidesk/vendor/pdf-lib.min.js';

const ids = plan => plan.map(p => p.id).join(' ');
const plan = planFor(0, 4);
const file = async widths => { const d = await PDFDocument.create(); widths.forEach(w => d.addPage([w, 500])); return { name: 'x.pdf', bytes: await d.save() }; };

test('picked pages move together and stop at the ends', () => {
  assert.equal(ids(move(plan, new Set(['0:1', '0:2']), -1)), '0:1 0:2 0:0 0:3');
  assert.equal(ids(move(plan, new Set(['0:1', '0:2']), 1)), '0:0 0:3 0:1 0:2');
  assert.equal(ids(move(plan, new Set(['0:0']), -1)), ids(plan));
});
test('rotate, delete and extract touch only the picked pages', () => {
  const picked = new Set(['0:1']);
  assert.deepEqual(rotate(plan, picked, -90).map(p => p.turn), [0, 270, 0, 0]);
  assert.equal(ids(remove(plan, picked)), '0:0 0:2 0:3');
  assert.equal(ids(only(plan, picked)), '0:1');
});
test('page ranges ignore junk and pages that do not exist', () => {
  assert.deepEqual(parseRange('3-1, 7, x, 9-20', 10), [1, 2, 3, 7, 9, 10]);
  assert.deepEqual(parseRange('', 5), []);
});
test('merge keeps the planned order and turns', async () => {
  const sources = [await file([100, 200]), await file([300])];
  const merged = [...planFor(1, 1), ...rotate(planFor(0, 2), new Set(['0:1']))];
  const doc = await PDFDocument.load(await buildPdf(sources, merged));
  assert.deepEqual(doc.getPages().map(p => p.getWidth()), [300, 100, 200]);
  assert.deepEqual(doc.getPages().map(p => p.getRotation().angle), [0, 0, 90]);
});
test('an empty plan or a broken file is refused', async () => {
  await assert.rejects(buildPdf([], []), /at least one page/);
  await assert.rejects(buildPdf([{ name: 'bad.pdf', bytes: new Uint8Array([1]) }], planFor(0, 1)), /bad\.pdf/);
});
