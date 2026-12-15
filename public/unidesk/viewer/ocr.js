// Viewer OCR: reads scanned pages with the offline engine already shipped for result sheets (tesseract.js + English model).
// The recognised lines become an invisible text layer, so scanned pages can be selected, searched, highlighted and read aloud.
// Nothing leaves the computer: the engine files all come from vendor/ocr.
import { renderScale, linesFromData, parseRecord, hasNativeText, placeLine, pagesToRead, summary } from './ocr-rules.js';
import { createStore } from './ocr-store.js';

const BASE = new URL('../vendor/ocr/', import.meta.url).href;
let tesseract = null;
function loadTesseract() {
  if (globalThis.Tesseract) return Promise.resolve(globalThis.Tesseract);
  tesseract ||= new Promise((resolve, reject) => {
    const sc = document.createElement('script');
    sc.src = BASE + 'tesseract.min.js';
    sc.onload = () => resolve(globalThis.Tesseract);
    sc.onerror = () => { tesseract = null; reject(new Error('the offline reader files are missing (vendor/ocr). Reinstall the update')); };
    document.head.append(sc);
  });
  return tesseract;
}
const makeWorker = async () => (await loadTesseract()).createWorker('eng', 1, { workerPath: BASE + 'worker.min.js', corePath: BASE + 'tesseract-core-simd-lstm.wasm.js', langPath: BASE, gzip: true, cacheMethod: 'none', workerBlobURL: false });

let ruler = null;
const widthPer100 = text => { ruler ||= Object.assign(document.createElement('canvas').getContext('2d'), { font: '100px sans-serif' }); return ruler.measureText(text).width; };

/** Draws the lines of a page record into its text layer, replacing earlier ones. */
export function paintOcr(text, viewport, record) {
  for (const old of text.querySelectorAll('.ocr')) old.remove();
  const turn = (viewport.rotation - record.rot + 360) % 360, frag = document.createDocumentFragment();
  for (const line of record.lines) {
    const [ax, ay, bx, by] = viewport.convertToViewportRectangle(line.r);
    const at = placeLine([Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay)], turn, widthPer100(line.t));
    const span = Object.assign(document.createElement('span'), { className: 'ocr', textContent: line.t });
    span.style.cssText = `left:${at.left}px;top:${at.top}px;font-size:${at.font}px;transform:${at.transform}`;
    frag.append(span, Object.assign(document.createElement('br'), { className: 'ocr' }));
  }
  text.append(frag);
}

export function createOcr({ tab, notify, changed }) {
  const store = createStore();
  let side = null, job = null, last = '', armed = false;

  const state = t => t.ocr ??= { done: new Set(), cache: new Map(), native: new Map(), loaded: null };
  const load = t => state(t).loaded ??= store.pages(t.key).then(list => list.forEach(n => state(t).done.add(n))).catch(() => {});

  /** The stored record of a page, or null when it has not been read. */
  async function page(t, n) {
    const st = state(t); await load(t);
    if (!st.done.has(n)) return null;
    if (!st.cache.has(n)) st.cache.set(n, await store.get(t.key, n).then(parseRecord, () => null));
    return st.cache.get(n);
  }
  async function native(t, n) {
    const st = state(t);
    if (!st.native.has(n)) st.native.set(n, hasNativeText((await (await t.doc.getPage(n)).getTextContent()).items));
    return st.native.get(n);
  }

  async function recognize(t, n, worker) {
    const p = await t.doc.getPage(n), base = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: renderScale(base.width, base.height) });
    const canvas = document.createElement('canvas'); canvas.width = Math.ceil(v.width); canvas.height = Math.ceil(v.height);
    try {
      await p.render({ canvasContext: canvas.getContext('2d'), viewport: v }).promise;
      const { data } = await worker.recognize(canvas, {}, { blocks: true });
      return { rot: v.rotation, lines: linesFromData(data, (x, y) => v.convertToPdfPoint(x, y)) };
    } finally { canvas.width = canvas.height = 0; p.cleanup?.(); }
  }

  async function read(t, pages) {
    if (job) return;
    const mine = job = { t, stop: false, text: 'Starting the offline reader…' };
    let worker = null, did = 0, had = 0, failed = null;
    last = ''; armed = false; render();
    try {
      for (const [i, n] of pages.entries()) {
        if (mine.stop) break;
        mine.text = `Reading page ${n} (${i + 1} of ${pages.length})…`; render();
        if (await native(t, n)) { had++; continue; }
        worker ||= await makeWorker();
        if (mine.stop) break;
        const rec = await recognize(t, n, worker);
        if (mine.stop) break;
        await store.put(t.key, n, rec);
        const st = state(t); st.done.add(n); st.cache.set(n, rec); did++;
        changed(n);
      }
    } catch (error) { failed = error; }
    finally { job = null; try { await worker?.terminate(); } catch {} }
    last = failed ? `Could not read the pages: ${failed.message || failed}` : mine.stop ? `Stopped. ${did} page${did === 1 ? '' : 's'} saved.`
      : did ? `Done: text found on ${did} page${did === 1 ? '' : 's'}.${had ? ` ${had} already had selectable text.` : ''}`
      : had ? (pages.length === 1 ? 'This page already has selectable text.' : 'Nothing to read: those pages already have selectable text.') : 'Nothing to read.';
    notify(last); render();
  }

  async function remove(t) {
    await store.clear(t.key).catch(() => {});
    const st = state(t); st.done.clear(); st.cache.clear();
    last = 'OCR text removed.'; armed = false; changed(null); notify(last); render();
  }

  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (label, title, run, props = {}) => {
    const b = el('button', { type: 'button', textContent: label, title, ...props });
    b.setAttribute('aria-label', title); b.onclick = e => { e.stopPropagation(); run(); };
    return b;
  };

  function render() {
    if (!side || !tab()) return;
    const t = tab(), st = state(t);
    load(t).then(() => { if (side && tab() === t && !side.dataset.drawn) { side.dataset.drawn = '1'; render(); } });
    const busy = !!job, kids = [el('p', { textContent: `OCR text on ${summary(st.done.size, t.doc.numPages)}` })];
    if (busy) kids.push(el('p', { className: 'pv-study-empty', textContent: job.text }), el('div', { className: 'pv-study-row' }, button('Cancel', 'Stop reading pages (Esc). Finished pages are kept', () => { job.stop = true; })));
    else {
      kids.push(el('div', { className: 'pv-study-row' },
        button('Read this page', 'Find the text on the page you are looking at', () => read(t, [t.page])),
        button('Read all pages', 'Find the text on every page that has none', () => { const todo = pagesToRead(t.doc.numPages, st.done); if (todo.length) read(t, todo); else { last = 'Every page has been read already.'; render(); } })));
      if (st.done.size) kids.push(el('div', { className: 'pv-study-row' }, button(armed ? 'Click again to remove' : 'Remove OCR text', 'Delete the OCR text kept for this PDF', () => { if (armed) remove(t); else { armed = true; render(); } })));
    }
    if (last && !busy) kids.push(el('p', { className: 'pv-study-empty', textContent: last }));
    kids.push(el('p', { className: 'pv-ocr-note', textContent: 'Works offline and reads English. Scanned pages take a few seconds each. Pages that already have selectable text are skipped.' }));
    side.replaceChildren(...kids);
  }

  return {
    /** Fills the given side panel. */
    show(target) { side = target; delete side.dataset.drawn; render(); },
    /** A different PDF is shown: stop reading; finished pages stay saved. */
    reset() { if (job) job.stop = true; last = ''; armed = false; },
    page,
    /** Adds the OCR lines of a page to its text layer, but only when the page has no text of its own. */
    async paint(el, text, t) {
      const rec = await page(t, +el.dataset.n);
      if (!rec || !rec.lines.length || !el.viewport || !text.isConnected) return;
      if ([...text.querySelectorAll('span:not(.ocr)')].some(s => /[\p{L}\p{N}]/u.test(s.textContent))) return;
      paintOcr(text, el.viewport, rec);
    },
    /** For the properties window. */
    async summary(t) { await load(t); return summary(state(t).done.size, t.doc.numPages); },
    running: () => !!job,
    /** Escape stops a running read. Returns false when nothing is running. */
    escape() { if (!job) return false; job.stop = true; return true; },
  };
}
