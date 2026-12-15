import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNotes, makeNote, addNote, removeNote, editNote, sortNotes, filterNotes, toMarkdown, exportName, cleanQuote, MAX_TEXT, MAX_NOTES } from '../public/unidesk/viewer/study-rules.js';
import { collectPdfData, replacePdfData } from '../public/unidesk/viewer/study-backup.js';
import { collectMarks } from '../public/unidesk/viewer/annot-backup.js';
import { createBackup, readBackup } from '../public/unidesk/backup.js';

const note = (over = {}) => ({ id: 'n1', page: 2, text: 'Key idea', made: 100, ...over });
const mark = { id: 'a', kind: 'highlight', color: 'yellow', page: 1, rot: 0, rects: [[0, 0, 10, 5]] };
function fake(start = {}, limit = Infinity) {
  const map = new Map(Object.entries(start));
  return { map, get length() { return map.size; }, key: i => [...map.keys()][i], getItem: k => map.get(k) ?? null,
    setItem(k, v) { if (v.length > limit) throw new Error('full'); map.set(k, v); }, removeItem: k => map.delete(k) };
}

test('a note needs text and a real page', () => {
  assert.equal(makeNote({ page: 1, text: '   ' }), null);
  assert.equal(makeNote({ page: 0, text: 'x' }), null);
  assert.equal(makeNote({ page: 'abc', text: 'x' }), null);
  const n = makeNote({ page: '3', text: '  hello  ', quote: ' a  b\n c ' }, 5, 'id');
  assert.deepEqual(n, { id: 'id', page: 3, text: 'hello', quote: 'a b c', made: 5 });
  assert.equal('quote' in makeNote({ page: 1, text: 'x' }), false);
});
test('text and quote are limited', () => {
  assert.equal(makeNote({ page: 1, text: 'x'.repeat(MAX_TEXT + 50) }).text.length, MAX_TEXT);
  assert.equal(cleanQuote('y'.repeat(900)).length, 500);
});
test('add, edit and remove keep the list unchanged when nothing changes', () => {
  const list = [note()];
  assert.equal(addNote(list, null), list);
  assert.equal(removeNote(list, 'zzz'), list);
  assert.equal(editNote(list, 'zzz', { text: 'x' }), list);
  assert.equal(editNote(list, 'n1', { text: 'Key idea' }), list);
  assert.equal(editNote(list, 'n1', { text: '   ' }), list, 'empty text is refused');
  assert.equal(editNote(list, 'n1', { page: 0 }), list, 'bad page is refused');
  const next = editNote(list, 'n1', { text: ' New ', page: '5' }, 900);
  assert.deepEqual(next[0], { id: 'n1', page: 5, text: 'New', made: 100, edited: 900 });
  assert.deepEqual(removeNote(list, 'n1'), []);
});
test('the list never grows past the limit', () => {
  const full = Array.from({ length: MAX_NOTES }, (_, i) => note({ id: 'i' + i }));
  assert.equal(addNote(full, note({ id: 'extra' })), full);
});
test('notes are sorted by page, then by time, without changing the original', () => {
  const list = [note({ id: 'c', page: 3, made: 1 }), note({ id: 'b', page: 1, made: 9 }), note({ id: 'a', page: 1, made: 2 })];
  assert.deepEqual(sortNotes(list).map(n => n.id), ['a', 'b', 'c']);
  assert.deepEqual(list.map(n => n.id), ['c', 'b', 'a']);
});
test('search needs every word, in text or quote, any case', () => {
  const list = [note({ id: 'a', text: 'Bayes theorem' }), note({ id: 'b', text: 'other', quote: 'Prior and Posterior' })];
  assert.deepEqual(filterNotes(list, 'BAYES').map(n => n.id), ['a']);
  assert.deepEqual(filterNotes(list, 'prior posterior').map(n => n.id), ['b']);
  assert.deepEqual(filterNotes(list, 'bayes posterior'), []);
  assert.equal(filterNotes(list, '  '), list);
});
test('damaged stored notes are dropped, good ones kept', () => {
  const good = note();
  assert.deepEqual(parseNotes(JSON.stringify([good, { id: 'x' }, { ...good, id: 'y', page: 0 }, { ...good, id: 'z', text: '  ' }, null, 5])), [good]);
  assert.deepEqual(parseNotes('not json'), []);
  assert.deepEqual(parseNotes('{"a":1}'), []);
  assert.deepEqual(parseNotes(null), []);
});
test('markdown groups notes by page and quotes the page text', () => {
  const md = toMarkdown('Lecture 1.pdf', [note({ id: 'b', page: 4, text: 'Second\nline' }), note({ id: 'a', page: 2, text: 'First', quote: 'from the page' })], new Date('2026-12-15T10:00:00Z'));
  assert.equal(md, '# Study notes: Lecture 1.pdf\n\nExported 2026-12-15 · 2 notes\n\n## Page 2\n\n> from the page\n\nFirst\n\n## Page 4\n\nSecond\nline\n');
  assert.match(toMarkdown('x', [], new Date(0)), /0 notes/);
});
test('export name is a safe file name', () => {
  assert.equal(exportName('A/B: C?.pdf'), 'A_B_ C_');
  assert.equal(exportName(''), 'document');
});

test('backup collects markup and notes together, per PDF', () => {
  const s = fake({ 'pv:x': '{}', 'pv-annot:a.pdf:10': JSON.stringify([mark]), 'pv-study:a.pdf:10': JSON.stringify([note()]), 'pv-study:only-notes:5': JSON.stringify([note()]), 'pv-study:empty:1': '[]' });
  assert.deepEqual(collectPdfData(s), [{ key: 'a.pdf:10', items: [mark], notes: [note()], cards: [], quiz: [] }, { key: 'only-notes:5', items: [], notes: [note()], cards: [], quiz: [] }]);
});
test('notes survive a backup file and replace what was there', async () => {
  const pdfMarks = [{ key: 'a.pdf:10', items: [mark], notes: [note()], cards: [], quiz: [] }];
  const blob = await createBackup({ modules: [], assignments: [], pdfMarks }, []);
  const { state } = await readBackup(await blob.arrayBuffer());
  const s = fake({ 'pv:keep': '1', 'pv-study:old:1': JSON.stringify([note()]), 'pv-annot:old:1': JSON.stringify([mark]) });
  replacePdfData(s, state.pdfMarks);
  assert.deepEqual(collectPdfData(s), pdfMarks);
  assert.equal(s.getItem('pv:keep'), '1');
  assert.deepEqual(collectMarks(s), [{ key: 'a.pdf:10', items: [mark] }], 'the older markup reader still works');
});
test('an older backup without notes still restores its markup', () => {
  const s = fake({ 'pv-study:old:1': JSON.stringify([note()]) });
  replacePdfData(s, [{ key: 'a.pdf:10', items: [mark] }]);
  assert.deepEqual(collectPdfData(s), [{ key: 'a.pdf:10', items: [mark], notes: [], cards: [], quiz: [] }]);
});
test('a failed restore puts back both the old markup and the old notes', () => {
  const s = fake({ 'pv-annot:old:1': JSON.stringify([mark]), 'pv-study:old:1': JSON.stringify([note()]) }, 100);
  const before = [...s.map.entries()];
  assert.throws(() => replacePdfData(s, [{ key: 'b:2', items: [mark], notes: [note(), note({ id: 'n2' }), note({ id: 'n3' })] }]));
  assert.deepEqual([...s.map.entries()], before);
});
