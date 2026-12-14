import test from 'node:test';
import assert from 'node:assert/strict';
import { minimize, restoreDown, windowAction, reveal } from '../public/unidesk/window-actions.js';

class El {
  constructor(className = '', q = {}) { this.className = className; this.q = q; this.kids = []; this.handlers = {}; this.clicks = 0; this.isConnected = true; this.attrs = {}; }
  get classList() {
    const set = () => new Set(this.className.split(/\s+/).filter(Boolean)), write = s => { this.className = [...s].join(' '); };
    return { contains: c => set().has(c), add: c => write(set().add(c)), remove: c => { const s = set(); s.delete(c); write(s); }, toggle: c => { const s = set(); s.has(c) ? s.delete(c) : s.add(c); write(s); } };
  }
  querySelector(sel) { return this.q[sel] ?? null; }
  append(...kids) { for (const k of kids) { this.kids.push(k); this.q['.' + k.className.split(' ')[0]] = k; for (const [s, v] of Object.entries(k.q)) this.q[s] ??= v; } }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  setAttribute(k, v) { this.attrs[k] = v; }
  click() { this.clicks++; this.handlers.click?.(); }
}
const doc = (...layers) => ({ fullscreenElement: null, defaultView: { dispatchEvent: () => { doc.refit++; } }, createElement: () => new El(), querySelectorAll: () => layers });
doc.refit = 0;

const pdf = () => new El('pv', { '.pv-tabs button.on': Object.assign(new El(), { textContent: 'L9.pdf' }), '[data-a="close"]': new El() });
const video = (cls = 'xp') => new El(cls, { '[data-act="mini"]': new El(), '[data-act="theater"]': new El(), '[data-act="fullscreen"]': new El() });

test('minimise turns an open PDF into a small bar and restore brings it back', () => {
  const el = pdf(), d = doc(el);
  assert.equal(minimize(d), true);
  assert.ok(el.classList.contains('is-min'));
  assert.equal(el.querySelector('.win-chip-open').textContent, '❐  L9.pdf');
  assert.equal(minimize(d), false); // already minimised: the app itself may now minimise
  assert.equal(restoreDown(d), true);
  assert.ok(!el.classList.contains('is-min'));
});
test('restore down floats the PDF, and again returns it to full size', () => {
  const el = pdf(), d = doc(el);
  assert.equal(restoreDown(d), true); assert.ok(el.classList.contains('is-float'));
  assert.equal(restoreDown(d), true); assert.ok(!el.classList.contains('is-float'));
});
test('a video uses its own mini player and theater mode', () => {
  let el = video(); assert.equal(minimize(doc(el)), true); assert.equal(el.q['[data-act="mini"]'].clicks, 1);
  el = video('xp mini'); assert.equal(minimize(doc(el)), false); assert.equal(restoreDown(doc(el)), true); assert.equal(el.q['[data-act="mini"]'].clicks, 1);
  el = video(); assert.equal(restoreDown(doc(el)), true); assert.equal(el.q['[data-act="theater"]'].clicks, 1);
  el = video('xp full'); assert.equal(restoreDown(doc(el)), true); assert.equal(el.q['[data-act="fullscreen"]'].clicks, 1);
});
test('with nothing open the app handles the buttons itself', () => {
  assert.equal(minimize(doc()), false); assert.equal(restoreDown(doc()), false); assert.equal(windowAction(doc(), 'nope'), false);
});
test('closing from the bar closes the file', () => {
  const el = pdf(), d = doc(el);
  minimize(d); el.querySelector('.win-chip').kids[1].click();
  assert.equal(el.q['[data-a="close"]'].clicks, 1);
});
test('a second minimised file stacks above the first, and reveal brings a file back', () => {
  const a = pdf(), b = pdf(); a.style = {}; b.style = {};
  const d = doc(a, b);
  minimize(d); minimize(d);
  assert.equal(b.style.bottom, undefined); assert.equal(a.style.bottom, '68px');
  reveal(a); assert.ok(!a.classList.contains('is-min')); assert.equal(a.style.bottom, '');
});
