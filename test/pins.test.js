import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPins, savePins, isPinned, togglePin } from '../public/unidesk/viewer/pins.js';
import { closeTop } from '../public/unidesk/close-top.js';
import { showPinned } from '../public/unidesk/pinned-restore.js';

const store = (v) => ({ v, getItem() { return this.v ?? null; }, setItem(_k, x) { this.v = x; } });

test('pins are toggled, saved and loaded', () => {
  const s = store();
  assert.deepEqual(loadPins(s), []);
  let list = togglePin([], { id: 'a', name: 'A.pdf', extra: 1 });
  list = togglePin(list, { id: 'b', name: 'B.pdf' });
  savePins(s, list);
  assert.deepEqual(loadPins(s), [{ id: 'a', name: 'A.pdf' }, { id: 'b', name: 'B.pdf' }]);
  assert.equal(isPinned(list, 'a'), true);
  assert.deepEqual(togglePin(list, { id: 'a', name: 'A.pdf' }), [{ id: 'b', name: 'B.pdf' }]);
});
test('damaged pin data is ignored', () => {
  for (const bad of ['{', '"x"', '[1,{"id":1}]', null]) assert.deepEqual(loadPins(store(bad)), []);
});
test('the window close button closes the whole PDF viewer', () => {
  const log = [], whole = { click: () => log.push('all') }, tab = { click: () => log.push('tab') };
  const viewer = { querySelector: s => s === '[data-a="close"]' ? whole : s === '.pv-tabs button.on + button' ? tab : null };
  assert.equal(closeTop({ querySelectorAll: s => s === '.pv, .iv' ? [viewer] : [] }), true);
  assert.deepEqual(log, ['all']);
});

function fakeDoc(hasViewer = false) {
  const made = [];
  const node = () => ({ kids: [], handlers: {}, dataset: {}, attrs: {}, append(...k) { this.kids.push(...k); }, addEventListener(t, f) { this.handlers[t] = f; }, setAttribute() {}, remove() { this.removed = true; } });
  const doc = { made, body: node(), head: node(), createElement: () => { const n = node(); made.push(n); return n; },
    querySelector: s => s === '.pv' && hasViewer ? {} : null };
  return doc;
}
test('pinned PDFs are offered on start and restored as tabs', async () => {
  const s = store(JSON.stringify([{ id: 'a', name: 'A.pdf' }, { id: 'gone', name: 'X.pdf' }, { id: 'b', name: 'B.pdf' }]));
  const opened = [], doc = fakeDoc();
  const chip = showPinned(doc, { storage: s, files: () => [{ id: 'a', name: 'A.pdf' }, { id: 'b', name: 'B.pdf' }], getBlob: async id => 'blob-' + id, openPdf: async (...a) => opened.push(a) });
  const open = chip.kids[0];
  assert.equal(open.textContent, '📌 Open 2 pinned PDFs');
  await open.handlers.click();
  assert.deepEqual(opened, [['blob-a', 'A.pdf', 'a'], ['blob-b', 'B.pdf', 'b']]);
  assert.ok(chip.removed);
});
test('nothing is offered without pins or while the viewer is open', () => {
  const api = { storage: store(JSON.stringify([{ id: 'a', name: 'A.pdf' }])), files: () => [{ id: 'a', name: 'A.pdf' }], getBlob: async () => null, openPdf: async () => {} };
  assert.equal(showPinned(fakeDoc(true), api), null);
  assert.equal(showPinned(fakeDoc(), { ...api, storage: store() }), null);
});
test('dismissing the offer keeps the pins', () => {
  const s = store(JSON.stringify([{ id: 'a', name: 'A.pdf' }])), doc = fakeDoc();
  const chip = showPinned(doc, { storage: s, files: () => [{ id: 'a', name: 'A.pdf' }], getBlob: async () => null, openPdf: async () => {} });
  chip.kids[1].handlers.click();
  assert.ok(chip.removed); assert.equal(loadPins(s).length, 1);
});
