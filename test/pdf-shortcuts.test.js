import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS, TOOLBAR_ACTIONS, comboOf, parse, problem, worksWhileTyping, overridesOf, bindings, assign, unassign, reset, show, label } from '../public/unidesk/viewer/shortcuts-rules.js';

const ev = (key, mods = {}) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, getModifierState: () => false, ...mods });

test('events become combos: letters, Shift, symbols, named keys', () => {
  assert.equal(comboOf(ev('o', { ctrlKey: true })), 'Ctrl+O');
  assert.equal(comboOf(ev('P', { ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+P');
  assert.equal(comboOf(ev('r')), 'R');
  assert.equal(comboOf(ev('+', { ctrlKey: true, shiftKey: true })), 'Ctrl++'); // Shift is already inside "+"
  assert.equal(comboOf(ev('=', { ctrlKey: true })), 'Ctrl+=');
  assert.equal(comboOf(ev('0', { ctrlKey: true })), 'Ctrl+0');
  assert.equal(comboOf(ev('Tab', { ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+Tab');
  assert.equal(comboOf(ev('PageDown')), 'PageDown');
  assert.equal(comboOf(ev('F11')), 'F11');
  assert.equal(comboOf(ev(' ')), 'Space');
  assert.equal(comboOf(ev('d', { altKey: true })), 'Alt+D');
});

test('lone modifiers, the Windows key and AltGr give nothing', () => {
  for (const k of ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead']) assert.equal(comboOf(ev(k)), '');
  assert.equal(comboOf(ev('s', { metaKey: true })), '');
  assert.equal(comboOf(ev('e', { ctrlKey: true, altKey: true, getModifierState: m => m === 'AltGraph' })), '');
  assert.equal(comboOf({ key: undefined }), '');
});

test('parse reads modifiers in order and keeps a "+" key', () => {
  assert.deepEqual(parse('Ctrl+Shift+P'), { ctrl: true, alt: false, shift: true, key: 'P' });
  assert.deepEqual(parse('Ctrl++'), { ctrl: true, alt: false, shift: false, key: '+' });
  assert.deepEqual(parse('R'), { ctrl: false, alt: false, shift: false, key: 'R' });
  assert.equal(parse('Ctrl+').key, 'Ctrl+');
});

test('which combos can be used', () => {
  for (const ok of ['Ctrl+K', 'Alt+1', 'R', 'Shift+H', 'F5', 'Home', 'PageUp', 'Ctrl+Shift+Tab', 'Ctrl+[', 'Ctrl++', 'Alt+F2']) assert.equal(problem(ok), '', ok);
  for (const bad of ['', 'Ctrl+', 'Shift+Ctrl+P', 'ctrl+p', 'Ctrl+Ctrl+P', 'Ctrl+é', 'Ctrl+Shift', 'Alt+Alt']) assert.notEqual(problem(bad), '', bad);
  assert.match(problem('5'), /Single keys must be/);       // digits alone are not allowed
  assert.match(problem('Space'), /Single keys must be/);
  assert.match(problem('Escape'), /Single keys must be/);
  assert.match(problem('ArrowDown'), /Single keys must be/); // would stop the page from scrolling
  for (const reserved of ['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+A', 'P', 'Shift+P', 'Alt+F4']) assert.match(problem(reserved), /reserved/);
  assert.notEqual(problem(null), '');
});

test('Ctrl, Alt and F-keys work while typing; single keys do not', () => {
  assert.equal(worksWhileTyping('Ctrl+F'), true);
  assert.equal(worksWhileTyping('Alt+R'), true);
  assert.equal(worksWhileTyping('F11'), true);
  for (const c of ['R', 'Shift+H', 'Home', 'PageDown']) assert.equal(worksWhileTyping(c), false);
});

test('the defaults are valid, unique and keep today’s keys', () => {
  const b = bindings(null), seen = new Set();
  for (const a of ACTIONS) for (const c of a.keys) { assert.equal(problem(c), '', c); assert.ok(!seen.has(c), `duplicate ${c}`); seen.add(c); }
  const expect = { 'Ctrl+O': 'open', 'Ctrl+F': 'find', 'Ctrl+P': 'print', 'Ctrl+Shift+P': 'present', 'Ctrl+S': 'copy', 'Ctrl+D': 'mark', 'Ctrl+G': 'num', 'Ctrl+W': 'shut', 'Ctrl+Tab': 'next', 'Ctrl+Shift+Tab': 'prevtab',
    'Ctrl++': 'in', 'Ctrl+=': 'in', 'Ctrl+-': 'out', 'Ctrl+0': 'page', 'Ctrl+1': 'actual', 'Ctrl+2': 'width', R: 'rot', F11: 'full', Home: 'first', End: 'last', PageUp: 'prevpage', PageDown: 'nextpage',
    H: 'highlight', U: 'underline', S: 'strike', 'Ctrl+Z': 'undo', 'Ctrl+Y': 'redo', 'Ctrl+Shift+Z': 'redo' };
  for (const [combo, id] of Object.entries(expect)) assert.equal(b.byCombo.get(combo), id, combo);
  assert.equal(b.byCombo.size, Object.keys(expect).length);
  assert.deepEqual(b.byId.in, ['Ctrl++', 'Ctrl+=']);
  for (const id of TOOLBAR_ACTIONS) assert.ok(ACTIONS.some(a => a.id === id), id);
});

test('changing a key frees the old one and takes the new one', () => {
  const r = assign(null, 'rot', 'Alt+R');
  assert.ok(r.raw);
  const b = bindings(r.raw);
  assert.equal(b.byCombo.get('Alt+R'), 'rot');
  assert.equal(b.byCombo.get('R'), undefined);
  assert.deepEqual(b.byId.rot, ['Alt+R']);
  assert.equal(b.byCombo.get('Ctrl+O'), 'open'); // everything else is untouched
});

test('a key already in use, a reserved key and an unknown action are refused', () => {
  assert.match(assign(null, 'rot', 'Ctrl+O').error, /already used by “Open a PDF”/);
  assert.match(assign(null, 'rot', 'Ctrl+C').error, /reserved/);
  assert.match(assign(null, 'nope', 'Ctrl+K').error, /Unknown/);
  assert.match(assign(null, 'rot', '7').error, /Single keys/);
  assert.ok(assign(null, 'open', 'Ctrl+O').raw); // choosing its own key again is fine
  const swapped = assign(unassign(null, 'open').raw, 'rot', 'Ctrl+O'); // free it first, then it can be taken
  assert.equal(bindings(swapped.raw).byCombo.get('Ctrl+O'), 'rot');
});

test('clear leaves an action without a key, reset brings the default back', () => {
  const cleared = unassign(null, 'rot').raw, b = bindings(cleared);
  assert.deepEqual(b.byId.rot, []); assert.equal(b.byCombo.get('R'), undefined);
  assert.equal(show(b.byId.rot), 'Not set');
  assert.equal(reset(cleared, 'rot'), ''); // nothing left to store
  const two = assign(unassign(null, 'rot').raw, 'full', 'F10').raw;
  assert.deepEqual(overridesOf(reset(two, 'rot')), { full: ['F10'] });
  assert.equal(show(['Ctrl++', 'Ctrl+=']), 'Ctrl++ or Ctrl+=');
  assert.equal(label('highlight'), 'Highlight the selection');
});

test('a changed key beats another action’s default, so nothing is bound twice', () => {
  const raw = JSON.stringify({ rot: ['Ctrl+O'] }); // hand-edited file: Ctrl+O is also Open's default
  const b = bindings(raw);
  assert.equal(b.byCombo.get('Ctrl+O'), 'rot');
  assert.deepEqual(b.byId.open, []);
  assert.equal([...b.byCombo.values()].filter(id => id === 'open').length, 0);
});

test('damaged settings never break the viewer', () => {
  for (const raw of [null, '', 'not json', '[]', '42', 'null', '{"rot":"R"}', '{"rot":[1,{}]}', '{"bogus":["Ctrl+K"]}']) {
    const b = bindings(raw);
    assert.equal(b.byCombo.get('R'), 'rot', String(raw));
    assert.equal(b.byCombo.size, 28);
  }
  assert.deepEqual(overridesOf('{"rot":["Ctrl+C","Alt+R","Alt+R","bad","F9","F8"]}'), { rot: ['Alt+R', 'F9'] });
  assert.deepEqual(overridesOf('{"rot":["Ctrl+C"]}'), {}); // only bad keys: the default stays
  assert.deepEqual(overridesOf('{"rot":[]}'), { rot: [] });  // empty on purpose: no shortcut
});
