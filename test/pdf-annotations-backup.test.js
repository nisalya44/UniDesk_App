import test from 'node:test';
import assert from 'node:assert/strict';
import { collectMarks, replaceMarks } from '../public/unidesk/viewer/annot-backup.js';
import { createBackup, readBackup } from '../public/unidesk/backup.js';

const mark = { id: 'a', kind: 'highlight', color: 'yellow', page: 1, rot: 0, rects: [[0, 0, 10, 5]] };
function fake(start = {}, limit = Infinity) {
  const map = new Map(Object.entries(start));
  return { map, get length() { return map.size; }, key: i => [...map.keys()][i], getItem: k => map.get(k) ?? null,
    setItem(k, v) { if (v.length > limit) throw new Error('full'); map.set(k, v); }, removeItem: k => map.delete(k) };
}

test('only markup is collected', () => {
  const s = fake({ 'pv:x': '{}', 'pv-annot:a.pdf:10': JSON.stringify([mark]), 'pv-annot:empty:1': '[]' });
  assert.deepEqual(collectMarks(s), [{ key: 'a.pdf:10', items: [mark] }]);
});
test('markup survives a backup file and replaces what was there', async () => {
  const pdfMarks = [{ key: 'a.pdf:10', items: [mark] }];
  const blob = await createBackup({ modules: [], assignments: [], pdfMarks }, []);
  const { state } = await readBackup(await blob.arrayBuffer());
  const s = fake({ 'pv:keep': '1', 'pv-annot:old:1': JSON.stringify([mark]) });
  replaceMarks(s, state.pdfMarks);
  assert.deepEqual(collectMarks(s), pdfMarks);
  assert.equal(s.getItem('pv:keep'), '1');
});
test('a failed write keeps the old markup', () => {
  const s = fake({ 'pv-annot:old:1': JSON.stringify([mark]) }, 150);
  assert.throws(() => replaceMarks(s, [{ key: 'b:2', items: [mark, { ...mark, id: 'b' }] }]));
  assert.deepEqual([...s.map.keys()], ['pv-annot:old:1']);
});
