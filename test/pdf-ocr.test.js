import test from 'node:test';
import assert from 'node:assert/strict';
import { renderScale, hasNativeText, linesFromData, parseRecord, placeLine, pagesToRead, summary, MAX_LINES } from '../public/unidesk/viewer/ocr-rules.js';
import { createStore } from '../public/unidesk/viewer/ocr-store.js';

// A page image 1000 x 2000 px drawn from a 500 x 1000 point page: x halves, y is flipped (PDF y goes up).
const toPdf = (x, y) => [x / 2, 1000 - y / 2];
const line = (text, conf, b = { x0: 100, y0: 200, x1: 500, y1: 240 }) => ({ text, confidence: conf, bbox: b });

test('pages are drawn sharp but never huge', () => {
  assert.equal(renderScale(612, 792), 2.5);
  assert.equal(renderScale(3000, 4000), 0.9);
  assert.ok(renderScale(0, 0) > 0);
});
test('a page with any readable word counts as having its own text', () => {
  assert.equal(hasNativeText([{ str: '  ' }, { str: '...' }]), false);
  assert.equal(hasNativeText([{ str: '' }, { str: 'Hi' }]), true);
  assert.equal(hasNativeText([]), false);
  assert.equal(hasNativeText([{ str: 'ශ්‍රී' }]), true, 'letters of any script count');
});
test('lines become PDF-unit rectangles, tidied, with doubtful and junk lines left out', () => {
  const out = linesFromData({ lines: [line('  Hello   world ', 91), line('blurry', 12), line('~~ ..', 90), line('', 99), line('Second', 80, { x0: 100, y0: 300, x1: 700, y1: 340 })] }, toPdf);
  assert.deepEqual(out, [{ t: 'Hello world', r: [50, 880, 250, 900] }, { t: 'Second', r: [50, 830, 350, 850] }]);
});
test('lines are also found inside blocks and paragraphs', () => {
  const data = { blocks: [{ paragraphs: [{ lines: [line('A', 90)] }, { lines: [line('B', 90)] }] }] };
  assert.deepEqual(linesFromData(data, toPdf).map(l => l.t), ['A', 'B']);
  assert.deepEqual(linesFromData(null, toPdf), []);
  assert.deepEqual(linesFromData({}, toPdf), []);
});
test('lines with bad or empty boxes are dropped, and the count is limited', () => {
  assert.deepEqual(linesFromData({ lines: [line('x', 90, { x0: 1, y0: 1, x1: 1, y1: 5 }), line('y', 90, { x0: NaN, y0: 1, x1: 4, y1: 5 }), { text: 'z', confidence: 90 }] }, toPdf), []);
  const many = Array.from({ length: MAX_LINES + 50 }, (_, i) => line('l' + i, 90));
  assert.equal(linesFromData({ lines: many }, toPdf).length, MAX_LINES);
});
test('stored records are checked; a page where nothing was found is still valid', () => {
  const good = { t: 'Hi', r: [0, 0, 10, 5] };
  assert.deepEqual(parseRecord({ rot: 90, lines: [good, { t: '', r: [0, 0, 1, 1] }, { t: 'x', r: [5, 5, 1, 1] }, { t: 'y', r: [0, 0, 1] }, null] }), { rot: 90, lines: [good] });
  assert.deepEqual(parseRecord({ rot: 0, lines: [] }), { rot: 0, lines: [] });
  for (const bad of [null, 5, {}, { rot: 45, lines: [] }, { rot: 0, lines: 'x' }]) assert.equal(parseRecord(bad), null);
});
test('a line is squeezed or stretched to cover the printed line', () => {
  // box 200 x 20; font = 17; text is 400 wide at size 100, so 68 at 17 -> stretch 200/68
  const a = placeLine([10, 50, 200, 20], 0, 400);
  assert.equal(a.font, 17); assert.equal(a.left, 10); assert.equal(a.top, 50); assert.equal(a.transform, 'scaleX(2.941)');
  assert.equal(placeLine([0, 0, 200, 20], 0, 0).transform, 'scaleX(1)');
  assert.equal(placeLine([0, 0, 2000, 20], 0, 100).transform, 'scaleX(5)', 'never stretched past 5x');
  assert.ok(placeLine([0, 0, 1, 1], 0, 100).font >= 4, 'tiny text stays readable to the browser');
});
test('turned pages put the text on the right edge of the box', () => {
  const box = [10, 20, 30, 200];
  assert.deepEqual(['left', 'top'].map(k => placeLine(box, 90, 100)[k]), [40, 20]);
  assert.deepEqual(['left', 'top'].map(k => placeLine(box, 180, 100)[k]), [40, 220]);
  assert.deepEqual(['left', 'top'].map(k => placeLine(box, 270, 100)[k]), [10, 220]);
  assert.match(placeLine(box, 90, 100).transform, /^rotate\(90deg\) scaleX/);
  assert.equal(placeLine(box, 90, 100).font, 25.5, 'the font follows the box width when the text runs downward');
});
test('which pages still need reading, and how it is shown', () => {
  assert.deepEqual(pagesToRead(5, new Set([2, 4])), [1, 3, 5]);
  assert.deepEqual(pagesToRead(0, new Set()), []);
  assert.equal(summary(0, 5), 'None'); assert.equal(summary(1, 1), '1 of 1 page'); assert.equal(summary(3, 10), '3 of 10 pages');
});

// A tiny stand-in for the part of IndexedDB the store uses.
function fakeIdb() {
  const data = new Map();
  const request = produce => { const r = { result: undefined, onsuccess: null }; queueMicrotask(() => { r.result = produce(); r.onsuccess?.(); }); return r; };
  const db = { createObjectStore() {}, transaction() {
    const tx = { oncomplete: null, onerror: null, onabort: null };
    let last = null;
    const store = {
      put: (v, k) => (last = request(() => (data.set(k, structuredClone(v)), k))),
      get: k => (last = request(() => structuredClone(data.get(k)))),
      getAllKeys: () => (last = request(() => [...data.keys()].sort())),
      delete: k => (last = request(() => data.delete(k))),
    };
    setTimeout(() => tx.oncomplete?.(), 5);
    return Object.assign(tx, { objectStore: () => store });
  } };
  return { data, open() { const req = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null }; queueMicrotask(() => { req.onupgradeneeded?.(); req.onsuccess?.(); }); return req; } };
}
test('records are kept per PDF and page, listed in order, and cleared one PDF at a time', async () => {
  const idb = fakeIdb(), store = createStore(idb), rec = n => ({ rot: 0, lines: [{ t: 'page ' + n, r: [0, 0, 5, 5] }] });
  await store.put('a.pdf:10', 10, rec(10)); await store.put('a.pdf:10', 2, rec(2)); await store.put('b.pdf:7', 1, rec(1)); await store.put('a.pdf:1', 3, rec(3));
  assert.deepEqual(await store.pages('a.pdf:10'), [2, 10], 'numeric order, and a similar key is not mixed in');
  assert.deepEqual(await store.get('a.pdf:10', 2), rec(2));
  assert.equal(await store.get('a.pdf:10', 99), null);
  await store.clear('a.pdf:10');
  assert.deepEqual(await store.pages('a.pdf:10'), []);
  assert.deepEqual(await store.pages('b.pdf:7'), [1]);
  assert.deepEqual(await store.pages('a.pdf:1'), [3]);
});
test('without browser storage the store says so instead of hanging', async () => {
  await assert.rejects(createStore(null).pages('x'), /not available/);
});
