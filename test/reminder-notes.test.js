import test from 'node:test';
import assert from 'node:assert/strict';
import { getNote, setNote, MAX_NOTE } from '../public/unidesk/reminder-notes.js';

const state = () => ({ alarms: [
  { id: '1', title: 'Study', time: '07:00', date: '', repeat: [1], enabled: true, note: '' },
  { id: '2', title: 'Lab', time: '09:00', date: '2026-12-20', repeat: [], enabled: false, note: 'keep' },
] });

test('a note goes to the right item and changes nothing else', () => {
  const s = state(), before = structuredClone(s);
  setNote(s, 'al:1', 'bring the book');
  assert.equal(getNote(s, 'al:1'), 'bring the book');
  assert.deepEqual({ ...s.alarms[0], note: '' }, before.alarms[0]);
  assert.deepEqual(s.alarms[1], before.alarms[1]);
});

test('add, edit and clear a note on an exam reminder', () => {
  const s = state();
  setNote(s, 'ex:e1:h1', 'calculator');
  setNote(s, 'ex:e1:d1', 'ID card');
  setNote(s, 'ex:e1:h1', 'calculator and pens');
  assert.equal(getNote(s, 'ex:e1:h1'), 'calculator and pens');
  setNote(s, 'ex:e1:h1', '   ');
  assert.equal(getNote(s, 'ex:e1:h1'), '');
  assert.equal(getNote(s, 'ex:e1:d1'), 'ID card');
  assert.deepEqual(s.alarms, state().alarms);
});

test('line breaks are kept and very long notes are capped', () => {
  const s = state();
  setNote(s, 'c:9', 'a\r\nb');
  assert.equal(getNote(s, 'c:9'), 'a\nb');
  setNote(s, 'c:9', 'x'.repeat(MAX_NOTE + 50));
  assert.equal(getNote(s, 'c:9').length, MAX_NOTE);
});
