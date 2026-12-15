import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCards, makeCard, addCard, removeCard, editCard, review, dueCards, stats, splitNote, cardsFromNotes, startSession, answer, toTsv, DAY, MAX_CARDS, MAX_SIDE } from '../public/unidesk/viewer/cards-rules.js';
import { collectPdfData, replacePdfData } from '../public/unidesk/viewer/study-backup.js';
import { createBackup, readBackup } from '../public/unidesk/backup.js';

const card = (over = {}) => ({ id: 'c1', page: 2, front: 'Q', back: 'A', box: 1, made: 100, due: 100, ...over });
const note = (over = {}) => ({ id: 'n1', page: 2, text: 'Answer', quote: 'Question', made: 50, ...over });
function fake(start = {}, limit = Infinity) {
  const map = new Map(Object.entries(start));
  return { map, get length() { return map.size; }, key: i => [...map.keys()][i], getItem: k => map.get(k) ?? null,
    setItem(k, v) { if (v.length > limit) throw new Error('full'); map.set(k, v); }, removeItem: k => map.delete(k) };
}

test('a card needs both sides and a real page, and starts due now in box 1', () => {
  assert.equal(makeCard({ page: 1, front: 'q', back: '  ' }), null);
  assert.equal(makeCard({ page: 1, front: '', back: 'a' }), null);
  assert.equal(makeCard({ page: 0, front: 'q', back: 'a' }), null);
  assert.deepEqual(makeCard({ page: '4', front: ' q ', back: ' a ' }, 7, 'id'), { id: 'id', page: 4, front: 'q', back: 'a', box: 1, made: 7, due: 7 });
  assert.equal(makeCard({ page: 1, front: 'x'.repeat(MAX_SIDE + 9), back: 'a' }).front.length, MAX_SIDE);
});
test('add, edit and remove leave the list alone when nothing changes', () => {
  const list = [card()];
  assert.equal(addCard(list, null), list);
  assert.equal(removeCard(list, 'x'), list);
  assert.equal(editCard(list, 'x', { front: 'z' }), list);
  assert.equal(editCard(list, 'c1', { front: 'Q' }), list);
  assert.equal(editCard(list, 'c1', { back: ' ' }), list);
  assert.equal(editCard(list, 'c1', { page: 0 }), list);
  assert.deepEqual(editCard(list, 'c1', { front: 'New', page: '6' })[0], card({ front: 'New', page: 6 }));
  assert.deepEqual(removeCard(list, 'c1'), []);
  const full = Array.from({ length: MAX_CARDS }, (_, i) => card({ id: 'i' + i }));
  assert.equal(addCard(full, card({ id: 'extra' })), full);
});
test('Got it climbs one box and waits longer; Again drops to box 1, due now', () => {
  const t = 1000;
  let list = [card({ box: 1 })];
  const waits = [];
  for (let i = 0; i < 5; i++) { list = review(list, 'c1', true, t); waits.push([list[0].box, (list[0].due - t) / DAY]); }
  assert.deepEqual(waits, [[2, 1], [3, 3], [4, 7], [5, 14], [5, 14]]);
  list = review(list, 'c1', false, t);
  assert.deepEqual([list[0].box, list[0].due], [1, t]);
  assert.equal(review(list, 'nope', true), list);
});
test('only due cards are asked, oldest first, and stats count them', () => {
  const list = [card({ id: 'a', due: 500 }), card({ id: 'b', due: 100 }), card({ id: 'c', due: 9e9, box: 5 })];
  assert.deepEqual(dueCards(list, 600).map(c => c.id), ['b', 'a']);
  assert.deepEqual(stats(list, 600), { total: 3, due: 2, mastered: 1 });
});
test('a wrong answer goes to the back of the queue until it is right', () => {
  let s = { queue: ['a', 'b'], total: 2, retried: 0 };
  s = answer(s, false); assert.deepEqual(s, { queue: ['b', 'a'], total: 2, retried: 1 });
  s = answer(s, true); s = answer(s, true);
  assert.deepEqual(s.queue, []);
  assert.equal(answer(s, true), s);
  assert.deepEqual(startSession([card({ id: 'x', due: 5 }), card({ id: 'y', due: 9e9 })], 10), { queue: ['x'], total: 1, retried: 0 });
});
test('notes become cards: quote asks, two lines split, a single line is skipped', () => {
  assert.deepEqual(splitNote(note()), { front: 'Question', back: 'Answer' });
  assert.deepEqual(splitNote(note({ quote: undefined, text: 'What is X?\n\nIt is Y.\nReally.' })), { front: 'What is X?', back: 'It is Y.\nReally.' });
  assert.equal(splitNote(note({ quote: undefined, text: 'just one line' })), null);
  let n = 0;
  const r = cardsFromNotes([], [note({ id: 'b', page: 3 }), note({ id: 'a' }), note({ id: 'c', quote: undefined, text: 'one line' })], 9, () => 'id' + n++);
  assert.deepEqual([r.added, r.skipped, r.cards.map(c => [c.id, c.src, c.page])], [2, 1, [['id0', 'a', 2], ['id1', 'b', 3]]]);
  const again = cardsFromNotes(r.cards, [note({ id: 'a' }), note({ id: 'b', page: 3 })], 9);
  assert.equal(again.added, 0); assert.equal(again.cards, r.cards, 'no duplicates');
});
test('damaged stored cards are dropped', () => {
  assert.deepEqual(parseCards(JSON.stringify([card(), { ...card({ id: 'b' }), box: 9 }, { ...card({ id: 'c' }), back: '' }, { id: 'd' }, null])), [card()]);
  assert.deepEqual(parseCards('nope'), []); assert.deepEqual(parseCards(null), []);
});
test('the export is tab-separated with line breaks kept as <br>', () => {
  assert.equal(toTsv([card({ id: 'b', page: 3, front: 'F\tx', back: 'l1\nl2' }), card()]), 'Q\tA\nF x\tl1<br>l2\n');
  assert.equal(toTsv([]), '');
});

test('cards travel in a backup with markup and notes, and old backups still restore', async () => {
  const pdfMarks = [{ key: 'a.pdf:10', items: [], notes: [], cards: [card()], quiz: [] }];
  const blob = await createBackup({ modules: [], assignments: [], pdfMarks }, []);
  const { state } = await readBackup(await blob.arrayBuffer());
  const s = fake({ 'pv:keep': '1', 'pv-deck:old:1': JSON.stringify([card()]) });
  replacePdfData(s, state.pdfMarks);
  assert.deepEqual(collectPdfData(s), pdfMarks);
  assert.equal(s.getItem('pv:keep'), '1');
  replacePdfData(s, [{ key: 'b:1', items: [] }]);
  assert.deepEqual(collectPdfData(s), [], 'an entry with nothing in it stores nothing');
});
test('a failed restore puts back the old cards', () => {
  const s = fake({ 'pv-deck:old:1': JSON.stringify([card()]) }, 80);
  const before = [...s.map.entries()];
  assert.throws(() => replacePdfData(s, [{ key: 'b:2', cards: [card(), card({ id: 'c2' }), card({ id: 'c3' })] }]));
  assert.deepEqual([...s.map.entries()], before);
});
