import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountHeroFx, dotCount } from '../public/unidesk/hero-fx.js';

function fakeWindow() {
  const frames = new Map(), listeners = [];
  let id = 0, layoutReads = 0, focused = true;
  const target = () => ({
    addEventListener(type, fn) { listeners.push({ owner: this, type, fn }); },
    removeEventListener(type, fn) { const i = listeners.findIndex(l => l.owner === this && l.type === type && l.fn === fn); if (i >= 0) listeners.splice(i, 1); },
  });
  const ctx = new Proxy({}, { get: (t, k) => t[k] ?? (() => {}), set: (t, k, v) => (t[k] = v, true) });
  const host = Object.assign(target(), { clientWidth: 1000, clientHeight: 400, getBoundingClientRect: () => (layoutReads++, { left: 0, top: 0, width: 1000, height: 400 }) });
  const still = Object.assign(target(), { matches: false });
  const doc = Object.assign(target(), { hidden: false, body: {}, documentElement: {}, hasFocus: () => focused });
  class Observer { observe() {} disconnect() {} }
  const win = Object.assign(target(), {
    document: doc, devicePixelRatio: 1, matchMedia: () => still, getComputedStyle: () => ({ color: '#fff' }),
    requestAnimationFrame: fn => (frames.set(++id, fn), id), cancelAnimationFrame: n => frames.delete(n),
    setTimeout: fn => (fn(), 1), clearTimeout: () => {},
    ResizeObserver: Observer, IntersectionObserver: Observer, MutationObserver: Observer,
  });
  win.top = win;
  const emit = (owner, type, event) => listeners.filter(l => l.owner === owner && l.type === type).forEach(l => l.fn(event));
  return { win, doc, host, still, frames, listeners, emit, canvas: { parentElement: host, getContext: () => ctx }, reads: () => layoutReads, focus: v => { focused = v; } };
}

test('dot count stays within its limits', () => {
  assert.equal(dotCount(100, 100), 14);
  assert.equal(dotCount(4000, 2000), 36);
});

test('loop stops when hidden, unfocused or reduced motion, and resumes', () => {
  const f = fakeWindow(), stop = mountHeroFx(f.canvas, f.win);
  assert.equal(f.frames.size, 1);
  f.doc.hidden = true; f.emit(f.doc, 'visibilitychange'); assert.equal(f.frames.size, 0);
  f.doc.hidden = false; f.emit(f.doc, 'visibilitychange'); assert.equal(f.frames.size, 1);
  f.focus(false); f.emit(f.win, 'blur'); assert.equal(f.frames.size, 0);
  f.focus(true); f.emit(f.win, 'focus'); assert.equal(f.frames.size, 1);
  f.still.matches = true; f.emit(f.still, 'change'); assert.equal(f.frames.size, 0);
  stop();
});

test('pointer events do not read layout, and cleanup removes everything', () => {
  const f = fakeWindow(), stop = mountHeroFx(f.canvas, f.win);
  for (let i = 0; i < 50; i++) f.emit(f.host, 'pointermove', { clientX: i, clientY: i });
  assert.equal(f.reads(), 0);
  for (let t = 100; t < 600; t += 100) { const [k, fn] = [...f.frames][0]; f.frames.delete(k); fn(t); }
  assert.equal(f.reads(), 1);
  stop();
  assert.equal(f.frames.size, 0);
  assert.equal(f.listeners.length, 0);
});
