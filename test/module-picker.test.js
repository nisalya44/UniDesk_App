import test from 'node:test';
import assert from 'node:assert/strict';
import { moduleOptions, inScope, validScope } from '../public/unidesk/module-picker.js';

const mods = [{ id: 'a', name: 'Maths', year: 1, semester: 1 }, { id: 'b', name: 'OOP <2>', year: 1, semester: 2 }, { id: 'c', name: 'AI', year: 2, semester: 1 }];

test('a module, a semester, a year and all modules can be chosen', () => {
  const pick = v => mods.filter(m => inScope(v, m.id, mods)).map(m => m.id);
  assert.deepEqual(pick(''), ['a', 'b', 'c']);
  assert.deepEqual(pick('b'), ['b']);
  assert.deepEqual(pick('sem:1:2'), ['b']);
  assert.deepEqual(pick('year:1'), ['a', 'b']);
  assert.equal(inScope('year:1', null, mods), false);
  assert.equal(validScope('year:4', mods), '');
  assert.equal(validScope('gone', mods), '');
});
test('options are grouped by year and semester, and escaped', () => {
  const html = moduleOptions(mods, 'sem:1:2', { first: [['', 'All modules']], scopes: true });
  assert.match(html, /label="First Year".*All of First Year.*All of Semester 1.*Maths.*All of Semester 2.*label="Second Year"/);
  assert.match(html, /value="sem:1:2" selected/);
  assert.ok(html.includes('OOP &lt;2&gt;'));
  const plain = moduleOptions(mods, 'c');
  assert.ok(plain.includes('label="First Year · Semester 2"') && !plain.includes('year:'));
});
