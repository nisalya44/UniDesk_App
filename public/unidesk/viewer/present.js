// Presentation mode: full screen, one page at a time, keys and clicks to move, a blank screen on demand.
// The viewer's own settings (view, two pages, fit) are put back when it ends.
import { interpretKey, pageFor, clickAction, blankAfter } from './present-rules.js';

const MODIFIERS = new Set(['shift', 'control', 'alt', 'meta', 'altgraph', 'capslock']);

export function createPresent({ root, main, tab, go, relayout, syncView }) {
  let on = false, saved = null, typed = '', blank = null, enteredFull = false, wheelAt = 0, idleTimer = 0, flashTimer = 0, tag = null, cover = null;
  const stateOf = t => ({ view: t.view, two: t.two, mode: t.mode });

  function flash(text) {
    tag ||= root.appendChild(Object.assign(document.createElement('div'), { className: 'pv-flash-page', role: 'status' }));
    const t = tab();
    tag.textContent = text ?? `${t.page} / ${t.doc.numPages}`;
    tag.classList.remove('gone'); clearTimeout(flashTimer);
    flashTimer = setTimeout(() => tag?.classList.add('gone'), typed ? 4000 : 1500);
  }
  function setBlank(color) {
    blank = color;
    if (!color) { cover?.remove(); cover = null; return; }
    cover ||= root.appendChild(Object.assign(document.createElement('div'), { className: 'pv-blank' }));
    cover.dataset.c = color;
  }
  function wake() { root.classList.remove('is-idle'); clearTimeout(idleTimer); idleTimer = setTimeout(() => root.classList.add('is-idle'), 2500); }

  function perform(action, jump) {
    if (action === 'exit') return stop();
    const t = tab();
    setBlank(blankAfter(blank, action));
    if (action === 'black' || action === 'white') return;
    const before = t.page, n = pageFor(action, before, t.doc.numPages, jump);
    if (n !== before) go(n);
    flash(n === before && (action === 'next' || action === 'last') ? 'Last page' : n === before && (action === 'prev' || action === 'first') ? 'First page' : undefined);
  }

  const onClick = e => {
    if (!on || e.target.closest('a') || String(getSelection())) return;
    const box = main.getBoundingClientRect();
    perform(clickAction(e.clientX - box.left, box.width));
  };
  const onContext = e => { if (on) { e.preventDefault(); perform('prev'); } };
  const onWheel = e => {
    if (!on) return;
    e.preventDefault();
    if (Date.now() - wheelAt < 350 || !e.deltaY) return;
    wheelAt = Date.now(); perform(e.deltaY > 0 ? 'next' : 'prev');
  };
  const onFullscreen = () => { if (on && !document.fullscreenElement && enteredFull) stop(); };

  async function start() {
    if (on || !tab()) return;
    const t = tab();
    saved = stateOf(t); on = true; typed = ''; blank = null;
    t.view = 'single'; t.two = false; t.mode = 'page';
    root.classList.add('is-presenting');
    main.addEventListener('click', onClick); main.addEventListener('contextmenu', onContext); main.addEventListener('wheel', onWheel, { passive: false });
    main.addEventListener('mousemove', wake); document.addEventListener('fullscreenchange', onFullscreen);
    enteredFull = false;
    if (!document.fullscreenElement) { try { await root.requestFullscreen?.(); enteredFull = !!document.fullscreenElement; } catch {} }
    if (!on) return;
    syncView(); await relayout(); wake(); flash();
  }

  /** Ends the presentation. With restore false only the screen is released (the viewer is closing). */
  async function stop(restore = true) {
    if (!on) return;
    on = false; clearTimeout(idleTimer); clearTimeout(flashTimer);
    main.removeEventListener('click', onClick); main.removeEventListener('contextmenu', onContext); main.removeEventListener('wheel', onWheel);
    main.removeEventListener('mousemove', wake); document.removeEventListener('fullscreenchange', onFullscreen);
    setBlank(null); tag?.remove(); tag = null;
    root.classList.remove('is-presenting', 'is-idle');
    if (enteredFull && document.fullscreenElement) { try { await document.exitFullscreen(); } catch {} }
    enteredFull = false;
    if (restore && tab() && saved) { Object.assign(tab(), saved); syncView(); await relayout(); }
    saved = null;
  }

  return {
    start, stop: () => stop(true), abort: () => stop(false),
    active: () => on,
    /** Takes every key while presenting. Returns true when the key was used. */
    handle(e) {
      if (!on) return false;
      e.preventDefault(); e.stopPropagation();
      if (MODIFIERS.has(e.key.toLowerCase())) return true;
      const r = interpretKey(e.key, typed), hadTyped = !!typed;
      typed = r.typed;
      if (r.action) perform(r.action, r.page);
      else if (typed) flash(`Go to page ${typed}…`);
      else if (hadTyped) flash();
      return true;
    },
  };
}
