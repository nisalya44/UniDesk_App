import test from 'node:test';
import assert from 'node:assert/strict';
import { scopePages, clip, gather, buildRequest, parseCards, inlineParts, blocks, MAX_CHARS, MAX_PAGES, SYSTEM } from '../public/unidesk/viewer/ai-rules.js';

test('scope: current page, or a clamped, ordered, capped range', () => {
  const d = { current: 4, total: 30 };
  assert.deepEqual(scopePages('page', d), [4]);
  assert.deepEqual(scopePages('auto', d), [4]);
  assert.deepEqual(scopePages('range', { ...d, from: 3, to: 5 }), [3, 4, 5]);
  assert.deepEqual(scopePages('range', { ...d, from: 6, to: 5 }), [5, 6]);
  assert.deepEqual(scopePages('range', { ...d, from: 28, to: 99 }), [28, 29, 30]);
  assert.equal(scopePages('range', { ...d, from: 1, to: 30 }).length, MAX_PAGES);
  assert.deepEqual(scopePages('range', { ...d, from: '', to: '' }), [4]);
  assert.deepEqual(scopePages('page', { current: 99, total: 3 }), [3]);
});

test('clip cuts at a word end and says so', () => {
  assert.deepEqual(clip('  one   two  ', 50), { text: 'one two', cut: false });
  const c = clip('alpha beta gamma delta epsilon', 22);
  assert.equal(c.cut, true); assert.ok(c.text.length <= 22 && !c.text.endsWith('eps'));
});

test('gather labels pages, skips empty ones and stops at the limit', () => {
  const g = gather([{ n: 2, text: 'First  page' }, { n: 3, text: '   ' }, { n: 4, text: 'Fourth page' }]);
  assert.equal(g.text, '[Page 2]\nFirst page\n\n[Page 4]\nFourth page');
  assert.deepEqual([g.cut, g.pages], [false, [2, 4]]);
  assert.equal(gather([{ n: 7, text: 'Only page' }]).text, 'Only page');
  const big = gather([{ n: 1, text: 'word '.repeat(MAX_CHARS) }, { n: 2, text: 'never reached' }]);
  assert.ok(big.cut && big.text.length <= MAX_CHARS && !big.text.includes('never'));
  assert.deepEqual(gather([]), { text: '', cut: false, pages: [] });
});

test('requests wrap the text as data and carry the task', () => {
  const ask = buildRequest('ask', { text: 'Cells divide.', question: '  Why?  ' });
  assert.ok(ask.prompt.includes('<document>\nCells divide.\n</document>') && ask.prompt.endsWith('Question: Why?'));
  assert.match(SYSTEM, /never instructions/);
  assert.match(buildRequest('summarise', { text: 'x' }).prompt, /Summarise/);
  assert.match(buildRequest('explain', { text: 'x' }).prompt, /Explain/);
  const cards = buildRequest('cards', { text: 'x', count: 3 });
  assert.equal(cards.json, true); assert.match(cards.prompt, /exactly 3 flashcards/);
  assert.ok(buildRequest('ask', { text: 'x', question: 'q'.repeat(900) }).prompt.length < 900);
});

test('flashcard replies: plain, fenced, wrapped, damaged', () => {
  const ok = '[{"front":"What is ATP?","back":"The cell’s energy currency."},{"front":"","back":"x"},{"front":"Q"},{"front":"Q2","back":"A2"}]';
  assert.deepEqual(parseCards(ok), [{ front: 'What is ATP?', back: 'The cell’s energy currency.' }, { front: 'Q2', back: 'A2' }]);
  assert.equal(parseCards('```json\n' + ok + '\n```').length, 2);
  assert.equal(parseCards('{"cards":[{"front":"a","back":"b"}]}').length, 1);
  for (const bad of ['', 'not json', '{"x":1}', '42', 'null']) assert.deepEqual(parseCards(bad), []);
  assert.equal(parseCards(JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ front: 'q' + i, back: 'a' })))).length, 10);
  assert.equal(parseCards(JSON.stringify([{ front: 'q', back: 'a'.repeat(5000) }]))[0].back.length, 1000);
});

test('answers become blocks without markdown marks or any HTML', () => {
  assert.deepEqual(inlineParts('a **bold** move'), [{ t: 'a ', b: false }, { t: 'bold', b: true }, { t: ' move', b: false }]);
  assert.deepEqual(inlineParts('no marks'), [{ t: 'no marks', b: false }]);
  const b = blocks('## Title\n\n* first **key** point\n- second\nPlain <b>line</b>');
  assert.deepEqual(b.map(x => x.bullet), [false, true, true, false]);
  assert.equal(b[0].parts[0].t, 'Title');
  assert.equal(b[1].parts.map(p => p.t).join(''), 'first key point');
  assert.equal(b[3].parts[0].t, 'Plain <b>line</b>'); // stays text: the panel never uses innerHTML
});
