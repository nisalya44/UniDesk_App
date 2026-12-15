import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretKey, pageFor, clampPage, clickAction, blankAfter, MAX_TYPED } from '../public/unidesk/viewer/present-rules.js';
import { parseRanges, choosePages, printScale, orientation, MAX_PRINT_PAGES } from '../public/unidesk/viewer/print-rules.js';

test('keys move through the slides the way people expect', () => {
  for (const k of ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N']) assert.equal(interpretKey(k).action, 'next', k);
  for (const k of ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p']) assert.equal(interpretKey(k).action, 'prev', k);
  assert.equal(interpretKey('Home').action, 'first'); assert.equal(interpretKey('End').action, 'last');
  assert.equal(interpretKey('Escape').action, 'exit');
  assert.equal(interpretKey('x').action, null); assert.equal(interpretKey('F5').action, null);
});
test('B and W blank the screen, and so do . and ,', () => {
  assert.equal(interpretKey('b').action, 'black'); assert.equal(interpretKey('.').action, 'black');
  assert.equal(interpretKey('W').action, 'white'); assert.equal(interpretKey(',').action, 'white');
});
test('typing a number then Enter jumps there; Backspace and Esc edit it instead of moving', () => {
  let r = interpretKey('1'); assert.deepEqual(r, { action: null, typed: '1' });
  r = interpretKey('2', r.typed); assert.equal(r.typed, '12');
  assert.deepEqual(interpretKey('Enter', '12'), { action: 'jump', typed: '', page: 12 });
  assert.deepEqual(interpretKey('Backspace', '12'), { action: null, typed: '1' });
  assert.deepEqual(interpretKey('Escape', '12'), { action: null, typed: '' }, 'Esc clears the number first, it does not leave');
  assert.equal(interpretKey('ArrowRight', '12').action, 'next'); assert.equal(interpretKey('ArrowRight', '12').typed, '');
  assert.equal(interpretKey('9', '1'.repeat(MAX_TYPED)).typed.length, MAX_TYPED);
  assert.equal(interpretKey('Enter', '').action, 'next');
});
test('actions lead to the right page and never leave the document', () => {
  assert.equal(pageFor('next', 3, 10), 4); assert.equal(pageFor('next', 10, 10), 10);
  assert.equal(pageFor('prev', 1, 10), 1); assert.equal(pageFor('prev', 5, 10), 4);
  assert.equal(pageFor('first', 7, 10), 1); assert.equal(pageFor('last', 7, 10), 10);
  assert.equal(pageFor('jump', 7, 10, 99), 10); assert.equal(pageFor('jump', 7, 10, 0), 1);
  assert.equal(pageFor('black', 7, 10), 7); assert.equal(pageFor('exit', 7, 10), 7);
  assert.equal(clampPage(NaN, 5), 1); assert.equal(pageFor('last', 1, 0), 1);
});
test('a click on the left third goes back, anywhere else goes forward', () => {
  assert.equal(clickAction(10, 1000), 'prev'); assert.equal(clickAction(299, 1000), 'prev');
  assert.equal(clickAction(300, 1000), 'next'); assert.equal(clickAction(900, 1000), 'next'); assert.equal(clickAction(5, 0), 'next');
});
test('the blank screen toggles, and moving or leaving clears it', () => {
  assert.equal(blankAfter(null, 'black'), 'black'); assert.equal(blankAfter('black', 'black'), null);
  assert.equal(blankAfter('black', 'white'), 'white'); assert.equal(blankAfter('white', 'next'), null);
  assert.equal(blankAfter('black', null), 'black', 'an unused key leaves the blank screen alone');
  assert.equal(blankAfter(null, null), null);
});

test('page ranges: single pages, ranges, open ends, in any order, without repeats', () => {
  assert.deepEqual(parseRanges('1-3, 5, 8-', 10), { pages: [1, 2, 3, 5, 8, 9, 10], error: '' });
  assert.deepEqual(parseRanges('-3', 10).pages, [1, 2, 3]);
  assert.deepEqual(parseRanges('5,1-2;2-3', 10).pages, [1, 2, 3, 5]);
  assert.deepEqual(parseRanges(' 4 ', 10).pages, [4]);
});
test('bad ranges give a plain reason and no pages', () => {
  for (const [text, why] of [['', /Type the pages/], ['abc', /not a page/], ['3-1', /backwards/], ['0', /between 1 and 10/], ['11', /between 1 and 10/], ['1-11', /between 1 and 10/], ['1--2', /not a page/], ['2-x', /not a page/]]) {
    const r = parseRanges(text, 10); assert.deepEqual(r.pages, [], text); assert.match(r.error, why, text);
  }
});
test('too many pages at once is refused', () => {
  assert.match(parseRanges(`1-${MAX_PRINT_PAGES + 1}`, 1000).error, /at most/);
  assert.equal(parseRanges(`1-${MAX_PRINT_PAGES}`, 1000).pages.length, MAX_PRINT_PAGES);
});
test('the dialog choice: all, this page or a range', () => {
  assert.deepEqual(choosePages('all', '', 3, 2).pages, [1, 2, 3]);
  assert.deepEqual(choosePages('page', '', 30, 7).pages, [7]);
  assert.deepEqual(choosePages('range', '2-3', 30, 7).pages, [2, 3]);
  assert.match(choosePages('all', '', MAX_PRINT_PAGES + 1, 1).error, /using a range/);
});
test('pictures are about 150 dpi but capped for huge pages; orientation follows the page', () => {
  assert.ok(Math.abs(printScale(612, 792) - 150 / 72) < 1e-9);
  assert.ok(printScale(5000, 7000) * 7000 <= 4200 + 1e-6);
  assert.ok(printScale(0, 0) > 0);
  assert.equal(orientation(792, 612), 'landscape'); assert.equal(orientation(612, 792), 'portrait'); assert.equal(orientation(500, 500), 'portrait');
});
