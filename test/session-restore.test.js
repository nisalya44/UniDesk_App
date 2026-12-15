import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSession, saveSession, clearSession, planRestore } from '../public/unidesk/viewer/session-rules.js';
import { savePins } from '../public/unidesk/viewer/pins.js';
import { showPinned } from '../public/unidesk/pinned-restore.js';

const mem = (start = {}) => { const m = new Map(Object.entries(start)); return { m, getItem: k => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: k => void m.delete(k) }; };
const tabs = (...ids) => ids.map(id => ({ id, name: id.toUpperCase() + '.pdf' }));
const all = () => true;

test('the open tabs are remembered with the one in front', () => {
  const s = mem(); saveSession(s, tabs('a', 'b', 'c'), 'b');
  assert.deepEqual(loadSession(s), { tabs: tabs('a', 'b', 'c'), active: 'b' });
});
test('an unknown front tab is forgotten, extra fields are not kept', () => {
  const s = mem(); saveSession(s, [{ id: 'a', name: 'A.pdf', blob: 'big' }], 'zzz');
  assert.deepEqual(loadSession(s), { tabs: tabs('a'), active: null });
  assert.ok(!s.getItem('pv-session').includes('big'));
});
test('saving no tabs forgets the session, and clear removes it', () => {
  const s = mem(); saveSession(s, tabs('a'), 'a'); saveSession(s, [], null);
  assert.equal(s.getItem('pv-session'), null);
  saveSession(s, tabs('a')); clearSession(s); assert.deepEqual(loadSession(s), { tabs: [], active: null });
});
test('damaged or foreign session data is ignored', () => {
  for (const bad of ['{', 'null', '"x"', '[1]', '{"tabs":5}', '[{"id":"a","name":"A"}]', JSON.stringify({ tabs: [{ id: 1 }, null, { id: 'a', name: 'A.pdf' }] })])
    assert.ok(Array.isArray(loadSession(mem({ 'pv-session': bad })).tabs), bad);
  assert.deepEqual(loadSession(mem({ 'pv-session': JSON.stringify({ tabs: [{ id: 1 }, null, { id: 'a', name: 'A.pdf' }], active: 'a' }) })), { tabs: tabs('a'), active: 'a' });
  assert.deepEqual(loadSession(mem({ 'pv-session': '[{"id":"a","name":"A"}]' })), { tabs: [], active: null });
});
test('the session is limited to 20 tabs', () => {
  const s = mem(); saveSession(s, tabs(...Array.from({ length: 30 }, (_, i) => 't' + i)), null);
  assert.equal(loadSession(s).tabs.length, 20);
});
test('a blocked or full storage never throws', () => {
  const bad = { getItem() { throw new Error('no'); }, setItem() { throw new Error('full'); }, removeItem() { throw new Error('no'); } };
  assert.deepEqual(loadSession(bad), { tabs: [], active: null }); saveSession(bad, tabs('a')); clearSession(bad);
});

test('restore plan: last session first, then pins not in it, no repeats, front tab last', () => {
  const plan = planRestore(tabs('p', 'b'), { tabs: tabs('a', 'b', 'c'), active: 'a' }, all);
  assert.deepEqual(plan.list.map(t => t.id), ['b', 'c', 'p', 'a']);
  assert.equal(plan.fromSession, true);
});
test('restore plan skips files that are gone and says when it is only pins', () => {
  const only = planRestore(tabs('p', 'gone'), { tabs: [], active: null }, id => id !== 'gone');
  assert.deepEqual(only, { list: tabs('p'), fromSession: false });
  const stale = planRestore([], { tabs: tabs('gone'), active: 'gone' }, () => false);
  assert.deepEqual(stale, { list: [], fromSession: false });
});

function fakeDoc(hasViewer = false) {
  const node = () => ({ kids: [], handlers: {}, dataset: {}, removed: false, append(...k) { this.kids.push(...k); }, addEventListener(t, f) { this.handlers[t] = f; }, setAttribute() {}, remove() { this.removed = true; } });
  return { body: node(), head: node(), createElement: node, querySelector: s => s === '.pv' && hasViewer ? {} : null };
}
const workspace = ['a', 'b', 'c', 'p'].map(id => ({ id, name: id.toUpperCase() + '.pdf' }));
const setup = (extra = {}) => {
  const s = mem(), opened = [];
  saveSession(s, tabs('a', 'b', 'c'), 'a'); savePins(s, tabs('p'));
  return { s, opened, api: { storage: s, files: () => workspace, getBlob: async id => 'blob-' + id, openPdf: async (...a) => void opened.push(a[2]), ...extra } };
};
const settle = () => new Promise(r => setTimeout(r, 0));

test('last session is offered as one button and reopened with the front tab last', async () => {
  const { opened, api } = setup(), chip = showPinned(fakeDoc(), api);
  assert.equal(chip.kids[0].textContent, '↩️ Reopen 4 PDFs from last time');
  await chip.kids[0].handlers.click();
  assert.deepEqual(opened, ['b', 'c', 'p', 'a']); assert.ok(chip.removed);
});
test('with only pinned PDFs the old wording is kept', () => {
  const s = mem(); savePins(s, tabs('p'));
  assert.equal(showPinned(fakeDoc(), { storage: s, files: () => workspace, getBlob: async () => null, openPdf: async () => {} }).kids[0].textContent, '📌 Open 1 pinned PDF');
});
test('automatic mode reopens at once and shows no button', async () => {
  const { opened, api } = setup(), doc = fakeDoc();
  assert.equal(showPinned(doc, { ...api, auto: true }), null);
  await settle(); assert.deepEqual(opened, ['b', 'c', 'p', 'a']);
  assert.equal(doc.body.kids.length, 0);
});
test('automatic mode does nothing while the viewer is open or when there is nothing to reopen', async () => {
  const { opened, api } = setup();
  showPinned(fakeDoc(true), { ...api, auto: true }); showPinned(fakeDoc(), { ...api, storage: mem(), auto: true });
  await settle(); assert.deepEqual(opened, []);
});
test('a file that cannot be read is skipped and the rest still open', async () => {
  const { opened, api } = setup({ getBlob: async id => id === 'b' ? null : 'blob-' + id });
  await showPinned(fakeDoc(), api).kids[0].handlers.click();
  assert.deepEqual(opened, ['c', 'p', 'a']);
});
test('automatic mode swallows an opening error instead of crashing startup', async () => {
  const { api } = setup({ openPdf: async () => { throw new Error('bad pdf'); } });
  showPinned(fakeDoc(), { ...api, auto: true }); await settle();
});
test('dismissing keeps the session for next time', () => {
  const { s, api } = setup(), chip = showPinned(fakeDoc(), api);
  chip.kids[1].handlers.click(); assert.ok(chip.removed); assert.equal(loadSession(s).tabs.length, 3);
});
