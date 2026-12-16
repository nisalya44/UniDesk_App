import { clampZoom, clampPage, fitZoom, outputScale, VIEWS, viewOf, spreadStart } from './rules.js';
import { propRows } from './props.js';
import { makeMatcher, countMatches, splitMatches, locate, startIndex, addHistory, batches, READ_AHEAD } from './search-rules.js';
import { windowAction, reveal } from '../window-actions.js';
import { createAnnotator, isDark } from './annot.js';
import { createDrawer } from './draw.js';
import { createStudy } from './study.js';
import { createCards } from './cards.js';
import { createAi } from './ai.js';
import { createBookmarks } from './bookmarks.js';
import { parseMarks, toStored, markAt } from './marks-rules.js';
import { KEYS_KEY, TOOLBAR_ACTIONS, bindings, comboOf, worksWhileTyping } from './shortcuts-rules.js';
import { createQuiz } from './quiz.js';
import { createReader } from './read.js';
import { createOcr } from './ocr.js';
import { createPresent } from './present.js';
import { createPrint } from './print.js';
import { saveSession, clearSession } from './session-rules.js';
import { openPageManager } from './pages.js';
import { loadPins, savePins, isPinned, togglePin } from './pins.js';

let root, lib, tabs = [], cur, observer, marker, drawer, study, cards, ai, bookmarks, quiz, reader, ocr, present, printer, manager;
const blank = () => ({ key: '', tab: null, matcher: null, rows: [], total: 0, idx: -1, at: null, done: false, ticket: null, scrollOnDraw: null });
let S = blank(); // the current search
const $ = s => root.querySelector(s);
const memory = key => { try { return JSON.parse(localStorage.getItem('pv:' + key)) || {}; } catch { return {}; } };
const save = () => { if (!cur) return; try { localStorage.setItem('pv:' + cur.key, JSON.stringify({ page: cur.page, zoom: cur.zoom, mode: cur.mode, rot: cur.rot, marks: toStored(cur.marks), view: cur.view })); } catch {} };

function shell() {
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./viewer.css', import.meta.url).href });
  css.dataset.pv = '';
  if (!document.querySelector('link[data-pv]')) document.head.append(css);
  root = Object.assign(document.createElement('div'), { className: 'pv' });
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'PDF viewer');
  const b = (a, label, title) => `<button data-a="${a}" title="${title}" aria-label="${title}">${label}</button>`;
  root.innerHTML = `<div class="pv-bar pv-tabs"></div><div class="pv-bar">${b('open', 'Open', 'Open (Ctrl+O)')}${b('side', '☰', 'Thumbnails')}${b('toc', 'Contents', 'Outline and bookmarks')}${b('prev', '‹', 'Previous page (PageUp)')}
  <input type="number" class="pv-num" aria-label="Page" min="1"><span class="pv-total"></span>${b('next', '›', 'Next page (PageDown)')}${b('out', '−', 'Zoom out (Ctrl -)')}<input type="number" class="pv-zoom" aria-label="Zoom percent">${b('in', '+', 'Zoom in (Ctrl +)')}
  ${b('page', 'Fit page', 'Ctrl+0')}${b('width', 'Fit width', 'Ctrl+2')}<select class="pv-view" aria-label="View mode">${Object.entries(VIEWS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>${b('two', '2-up', 'Two pages')}${b('rot', '⟳', 'Rotate (R)')}${b('mark', '🔖', 'Bookmark (Ctrl+D)')}
  ${b('draw', '✏️ Draw', 'Pen, shapes and notes')}${b('notes', 'Annotations', 'Annotation list')}${b('study', '📚 Notes', 'Study notes for this PDF')}${b('cards', '🃏 Cards', 'Flashcards for this PDF')}${b('quiz', '❓ Quiz', 'Multiple-choice quiz from your flashcards')}${b('ai', '✨ AI', 'Ask AI: explain, summarise, make flashcards')}${b('ocr', '👁️ OCR', 'Read scanned pages so they can be selected and searched')}${b('undo', '↶', 'Undo markup (Ctrl+Z)')}${b('redo', '↷', 'Redo markup (Ctrl+Y)')}${b('find', '🔍', 'Find (Ctrl+F)')}<span class="pv-hits" aria-live="polite"></span>
  <select class="pv-theme" aria-label="Reading theme"><option>light</option><option>dark</option><option>sepia</option></select>${b('speak', '🔊', 'Read aloud: voice, speed, pause')}${b('pages', 'Pages', 'Reorder, rotate, delete, extract and merge pages')}${b('present', '🖥️ Present', 'Presentation mode: full screen, one page at a time (Ctrl+Shift+P)')}${b('print', '🖨️', 'Print (Ctrl+P)')}${b('info', 'ⓘ', 'Document properties')}${b('copy', 'Save copy', 'Ctrl+S')}${b('export', 'Export with marks', 'Save a copy that includes your highlights, drawings and notes')}${b('min', '–', 'Minimize')}${b('restore', '❐', 'Restore down')}${b('full', '⛶', 'Fullscreen (F11)')}${b('close', '✕', 'Close viewer')}</div>
  <div class="pv-bar pv-search" role="search" hidden><input type="search" class="pv-find" list="pv-history" placeholder="Find in document" aria-label="Find in document"><datalist id="pv-history"></datalist>${b('sprev', '↑', 'Previous match (Shift+Enter)')}${b('snext', '↓', 'Next match (Enter)')}<span class="pv-count" aria-live="polite"></span>${b('scase', 'Aa', 'Match case')}${b('sword', 'W', 'Whole word only')}<select class="pv-scope" aria-label="Search scope"><option value="all">All pages</option><option value="page">This page</option></select>${b('sclear', 'Clear', 'Clear search')}${b('sclose', '✕', 'Close search (Esc)')}</div>
  <div class="pv-body"><nav class="pv-side" hidden></nav><main class="pv-main" tabindex="0"></main></div><footer class="pv-status" aria-label="Status"><span class="pv-st-page"></span><span class="pv-st-zoom"></span><span class="pv-st-view"></span><span class="pv-st-read"></span></footer><input type="file" accept="application/pdf" multiple hidden>`;
  document.body.append(root);
  marker = createAnnotator({ root, main: $('.pv-main'), tab: () => cur, notify: text => { $('.pv-hits').textContent = text; }, changed: () => { drawer?.refresh(); const s = $('.pv-side'); if (!s.hidden && s.dataset.kind === 'notes') drawer.list(s); } });
  study = createStudy({ root, main: $('.pv-main'), tab: () => cur, go: n => go(n), notify: text => { $('.pv-hits').textContent = text; }, download: (blob, name) => download(blob, name) });
  cards = createCards({ root, main: $('.pv-main'), tab: () => cur, go: n => go(n), notify: text => { $('.pv-hits').textContent = text; }, download: (blob, name) => download(blob, name) });
  bookmarks = createBookmarks({ tab: () => cur, go: n => go(n), notify: text => { $('.pv-hits').textContent = text; }, changed: () => { save(); status(); const s = $('.pv-side'); if (!s.hidden && s.dataset.kind === 'toc') contents(); } });
  ai = createAi({ root, main: $('.pv-main'), tab: () => cur, go: n => go(n), notify: text => { $('.pv-hits').textContent = text; }, pageText: (t, n) => pageText(t, n), addCards: items => cards.addMany(items) });
  quiz = createQuiz({ tab: () => cur, go: n => go(n), notify: text => { $('.pv-hits').textContent = text; } });
  reader = createReader({ root, main: $('.pv-main'), tab: () => cur, go: n => go(n), notify: text => { $('.pv-hits').textContent = text; } });
  ocr = createOcr({ tab: () => cur, notify: text => { $('.pv-hits').textContent = text; }, changed: ocrChanged });
  present = createPresent({ root, main: $('.pv-main'), tab: () => cur, go: n => go(n), relayout: () => layout(), syncView: () => { $('.pv-view').value = cur.view; status(); } });
  printer = createPrint({ root, tab: () => cur, hasMarks: () => marker.items().length > 0, source: printSource, say: text => { $('.pv-hits').textContent = text; } });
  drawer = createDrawer({ root, main: $('.pv-main'), marker, tab: () => cur, go: n => go(n) });
  root.onclick = e => { const t = e.target.closest('button'); if (!t) return; const d = t.dataset;
    if (d.tab) show(tabs[d.tab]); else if (d.shut) shut(tabs[d.shut]); else if (d.pin) pin(tabs[d.pin]); else if (d.go) go(+d.go); else act(d.a); };
  $('.pv-num').onchange = e => go(e.target.value);
  $('.pv-zoom').onchange = e => zoom(e.target.value / 100);
  $('.pv-view').onchange = e => { cur.view = viewOf(e.target.value); save(); layout(); };
  $('.pv-theme').onchange = e => { root.dataset.theme = e.target.value; try { localStorage.setItem('pv-theme', e.target.value); } catch {} };
  try { root.dataset.theme = $('.pv-theme').value = localStorage.getItem('pv-theme') || 'light'; } catch {}
  $('.pv-scope').onchange = () => { savePrefs(); if ($('.pv-find').value.trim()) runSearch(1); };
  loadPrefs();
  $('input[type=file]').onchange = e => { [...e.target.files].forEach(f => openPdf(f, f.name)); e.target.value = ''; };
  root.ondragover = e => e.preventDefault();
  root.ondrop = e => { e.preventDefault(); e.stopPropagation(); [...e.dataTransfer.files].filter(f => /\.pdf$/i.test(f.name)).forEach(f => openPdf(f, f.name)); };
  $('.pv-main').onscroll = () => { if (!cur || cur.view === 'single') return;
    const main = $('.pv-main'), side = cur.view === 'horizontal', at = (side ? main.scrollLeft : main.scrollTop) + 40;
    const el = [...main.children].find(p => side ? p.offsetLeft + p.offsetWidth - main.offsetLeft > at : p.offsetTop + p.offsetHeight - main.offsetTop > at);
    if (el) { cur.page = +el.dataset.n; $('.pv-num').value = cur.page; status(); save(); } };
  $('.pv-main').addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); zoom(cur.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); } }, { passive: false });
  window.addEventListener('keydown', keys, true); window.addEventListener('resize', resized);
}

export async function openPdf(blob, name, ref) {
  if (!root) shell(); else reveal(root); // opening another file brings a minimised viewer back, in a new tab
  const key = `${name}:${blob.size}`, have = tabs.find(t => t.key === key);
  if (have) return show(have);
  try {
    if (!lib) { lib = await import('../vendor/pdf.min.js'); lib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href; }
    const task = lib.getDocument({ data: await blob.arrayBuffer(), isEvalSupported: false });
    let locked = false;
    task.onPassword = (retry, reason) => { locked = true; askPassword(task, retry, reason); };
    const doc = await task.promise, m = memory(key);
    const tab = { key, name, blob, doc, task, page: clampPage(m.page, doc.numPages), zoom: m.zoom || 1, mode: m.mode || 'width', rot: m.rot || 0, marks: parseMarks(m.marks, doc.numPages), two: false, ref, locked, view: viewOf(m.view) };
    tabs.push(tab); await show(tab);
  } catch (err) { alert(`Could not open ${name}: ${err.message}`); if (!tabs.length) close(); }
}

function askPassword(task, retry, reason) {
  const f = document.createElement('form'); f.className = 'pv-bar';
  f.innerHTML = `<span>${reason === 2 ? 'Wrong password. ' : ''}PDF password:</span><input type="password" required><button>Unlock</button><button type="button">Cancel</button>`;
  root.prepend(f); f.firstElementChild.nextElementSibling.focus();
  f.onsubmit = e => { e.preventDefault(); const v = f.querySelector('input').value; f.remove(); retry(v); };
  f.lastElementChild.onclick = () => { f.remove(); task.destroy(); };
}

/** Tab name, its own ×, and a pin for files that come from the workspace. */
/** Remembers which workspace PDFs are open, for "reopen from last time". Closing the whole viewer forgets them. */
function remember() { if (root) saveSession(localStorage, tabs.filter(t => t.ref != null).map(t => ({ id: t.ref, name: t.name })), cur?.ref ?? null); }
function paintTabs() {
  const pins = loadPins(localStorage);
  $('.pv-tabs').replaceChildren(...tabs.flatMap((t, i) => [['tab', t.name], ['shut', '×'], ...(t.ref != null ? [['pin', '📌']] : [])].map(([k, label]) => {
    const el = document.createElement('button'); el.dataset[k] = i; el.textContent = label;
    if (k === 'tab' && t === cur) el.className = 'on';
    if (k === 'pin') { const on = isPinned(pins, t.ref); el.title = on ? 'Pinned: reopens after a restart. Click to unpin' : 'Pin: reopen this PDF after a restart'; el.setAttribute('aria-pressed', on); el.style.opacity = on ? '1' : '.4'; }
    return el; })));
}
function pin(tab) { savePins(localStorage, togglePin(loadPins(localStorage), { id: tab.ref, name: tab.name })); paintTabs(); }

async function show(tab) {
  cur = tab; marker.hide(); drawer.clear(); study.reset(); cards.reset(); ai.reset(); bookmarks.reset(); quiz.reset(); reader.stop(); ocr.reset(); manager?.close(); S = blank(); $('.pv-hits').textContent = ''; $('.pv-count').textContent = '';
  paintTabs(); remember(); retitle();
  $('.pv-total').textContent = '/ ' + tab.doc.numPages; $('.pv-view').value = tab.view;
  await layout(); const side = $('.pv-side'); if (!side.hidden) side.dataset.kind === 'notes' ? drawer.list(side) : side.dataset.kind === 'study' ? study.show(side) : side.dataset.kind === 'cards' ? cards.show(side) : side.dataset.kind === 'quiz' ? quiz.show(side) : side.dataset.kind === 'ai' ? ai.show(side) : side.dataset.kind === 'ocr' ? ocr.show(side) : side.dataset.kind === 'toc' ? contents() : thumbs();
}

/** Placeholders for every page; only pages near the screen get a canvas. */
async function layout() {
  const tab = cur, main = $('.pv-main'), ticket = tab.ticket = Symbol();
  const first = await tab.doc.getPage(tab.page), rotation = (first.rotate + tab.rot) % 360;
  const size = first.getViewport({ scale: 1, rotation });
  if (ticket !== tab.ticket || tab !== cur) return;
  const view = tab.view, columns = tab.two && view !== 'horizontal' ? 2 : 1, total = tab.doc.numPages;
  // Side by side pages always fit by height; "fit width" would make them taller than the window.
  const fit = view === 'horizontal' && tab.mode === 'width' ? 'page' : tab.mode;
  tab.scale = tab.mode === 'custom' ? tab.zoom : fitZoom(fit, size, { width: main.clientWidth, height: main.clientHeight }, columns);
  $('.pv-zoom').value = Math.round(tab.scale * 100); $('.pv-num').value = tab.page;
  observer?.disconnect();
  observer = new IntersectionObserver(list => list.forEach(e => e.isIntersecting ? draw(e.target) : drop(e.target)), { root: main, rootMargin: '600px' });
  main.dataset.view = view;
  main.style.gridTemplateColumns = view === 'horizontal' ? '' : columns === 2 ? 'auto auto' : 'auto';
  const page = tab.page, start = view === 'single' ? spreadStart(page, columns === 2) : 1, end = view === 'single' ? Math.min(total, start + columns - 1) : total;
  main.replaceChildren(...Array.from({ length: end - start + 1 }, (_, i) => {
    const el = document.createElement('div'); el.className = 'pv-page'; el.dataset.n = start + i;
    el.style.cssText = `width:${size.width * tab.scale}px;height:${size.height * tab.scale}px`; return el; }));
  [...main.children].forEach(el => observer.observe(el)); go(page);
}

function drop(el) { el.job?.cancel(); el.job = null; el.busy = null; el.viewport = null; el.replaceChildren(); }

async function draw(el) {
  if (el.busy) return; const id = el.busy = Symbol(), tab = cur;
  try {
    const page = await tab.doc.getPage(+el.dataset.n), viewport = page.getViewport({ scale: tab.scale, rotation: (page.rotate + tab.rot) % 360 });
    if (el.busy !== id) return;
    const canvas = document.createElement('canvas'), r = outputScale(viewport.width, viewport.height, devicePixelRatio);
    canvas.width = viewport.width * r; canvas.height = viewport.height * r;
    el.style.width = viewport.width + 'px'; el.style.height = viewport.height + 'px'; el.style.setProperty('--scale-factor', tab.scale);
    const text = Object.assign(document.createElement('div'), { className: 'pv-text' });
    const marks = Object.assign(document.createElement('div'), { className: 'pv-marks' });
    el.replaceChildren(canvas, marks, text, drawer.layer()); el.viewport = viewport; marker.paint(el); drawer.paint(el);
    el.job = page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: [r, 0, 0, r, 0, 0] });
    await el.job.promise;
    marker.paint(el); // now the page colours are known
    const source = await page.getTextContent();
    if (lib.TextLayer) await new lib.TextLayer({ textContentSource: source, container: text, viewport }).render();
    else await lib.renderTextLayer({ textContentSource: source, container: text, viewport }).promise;
    if (el.busy === id) await ocr.paint(el, text, tab); // scanned pages: the text found by OCR
    text.dataset.ready = '1'; // read aloud waits for this
    paintHits(text, +el.dataset.n);
    if (S.scrollOnDraw === +el.dataset.n) { S.scrollOnDraw = null; text.querySelector('mark.now')?.scrollIntoView({ block: 'center', inline: 'nearest' }); }
  } catch (err) { if (el.busy === id && err.name !== 'RenderingCancelledException') el.textContent = 'This page could not be rendered.'; }
}

function go(n) {
  cur.page = clampPage(n, cur.doc.numPages); $('.pv-num').value = cur.page;
  const main = $('.pv-main'), el = main.querySelector(`[data-n="${cur.page}"]`);
  if (cur.view === 'single') { if (!el) { save(); return layout(); } main.scrollTo(0, 0); } // single page: show another page or spread
  else el?.scrollIntoView(cur.view === 'horizontal' ? { inline: 'center', block: 'nearest' } : undefined);
  status(); save();
}
const stepSize = () => cur.view === 'single' && cur.two ? 2 : 1;
function status() {
  if (!root || !cur) return;
  const set = (selector, text) => { const el = $(selector); if (el) el.textContent = text; };
  const bm = markAt(cur.marks, cur.page); set('.pv-st-page', `Page ${cur.page} of ${cur.doc.numPages}${bm ? ` · 🔖 ${bm.name || 'bookmarked'}` : ''}`); set('.pv-st-zoom', Math.round((cur.scale || cur.zoom) * 100) + '%');
  set('.pv-st-view', VIEWS[cur.view] + (cur.two && cur.view !== 'horizontal' ? ' · 2-up' : '') + (cur.rot ? ` · ${cur.rot}°` : ''));
  set('.pv-st-read', `At ${Math.round(cur.page / cur.doc.numPages * 100)}%`);
}

/** Document properties: only what the PDF itself reports. */
/** OCR text changed on page n (or everywhere when n is null): redraw it and forget what search knew. */
function ocrChanged(n) {
  if (!cur) return;
  if (n === null) { cur.texts = new Map(); for (const old of $('.pv-main').querySelectorAll('.pv-text .ocr')) old.remove(); }
  else cur.texts?.delete(n);
  S.key = '';
  for (const el of $('.pv-main').children) {
    const text = el.querySelector('.pv-text');
    if (text && el.viewport && (n === null || +el.dataset.n === n)) ocr.paint(el, text, cur).then(() => paintHits(text, +el.dataset.n));
  }
}

async function showProps() {
  const open = $('.pv-props'); if (open) return open.remove();
  const tab = cur, [meta, perms, atts, first] = await Promise.all([tab.doc.getMetadata().catch(() => ({})), tab.doc.getPermissions().catch(() => null), tab.doc.getAttachments().catch(() => null), tab.doc.getPage(1)]);
  if (cur !== tab || !root || $('.pv-props')) return;
  const v = first.getViewport({ scale: 1, rotation: first.rotate });
  const rows = propRows({ info: meta.info || {}, pages: tab.doc.numPages, size: [v.width, v.height], bytes: tab.blob.size, perms, attachments: atts ? Object.keys(atts).length : 0, locked: tab.locked, ocr: await ocr.summary(tab) });
  const box = document.createElement('div'), card = document.createElement('div'), title = document.createElement('h2'), list = document.createElement('dl'), shutBtn = document.createElement('button');
  box.className = 'pv-props'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Document properties');
  title.textContent = tab.name; list.className = 'pv-props-list';
  for (const [k, val] of rows) { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = val; list.append(dt, dd); }
  shutBtn.type = 'button'; shutBtn.dataset.a = 'info'; shutBtn.textContent = 'Close';
  card.append(title, list, shutBtn); box.append(card);
  box.onclick = e => { if (e.target === box) box.remove(); };
  root.append(box); shutBtn.focus();
}
const download = (blob, name) => { const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name }); link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); };

/** Which highlights sit on a dark background: each page that needs it is rendered once, small. */
async function darkTest(tab, marks) {
  const pages = new Map();
  for (const n of new Set(marks.filter(m => m.kind === 'highlight').map(m => m.page))) {
    const page = await tab.doc.getPage(n), viewport = page.getViewport({ scale: 1 }), canvas = document.createElement('canvas');
    canvas.width = viewport.width; canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    pages.set(n, { canvas, viewport });
  }
  return (n, rect) => {
    const { canvas, viewport } = pages.get(n), [ax, ay, bx, by] = viewport.convertToViewportRectangle(rect);
    return isDark(canvas, 1, Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
  };
}

/** What the print dialog draws from: the file itself, or a copy with the user's markup written in (the same copy "save marked" makes). */
async function printSource(withMarks) {
  const tab = cur, marks = withMarks ? marker.items() : [];
  if (!marks.length) return { doc: tab.doc, dispose() {} };
  const { exportPdf } = await import('./annot-export.js');
  const bytes = await exportPdf(await tab.blob.arrayBuffer(), marks, { isDark: await darkTest(tab, marks) });
  const task = lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false });
  return { doc: await task.promise, dispose: () => task.destroy() };
}

async function exportMarked() {
  const tab = cur, marks = marker.items(), say = text => { if (root) $('.pv-hits').textContent = text; };
  if (!marks.length) return say('Nothing to export yet');
  say('Exporting…');
  try {
    const { exportPdf, exportName } = await import('./annot-export.js'); // the PDF writer loads only when needed
    const bytes = await exportPdf(await tab.blob.arrayBuffer(), marks, { isDark: await darkTest(tab, marks) });
    download(new Blob([bytes], { type: 'application/pdf' }), exportName(tab.name));
    say('Exported with marks');
  } catch (error) { say(''); alert(error.message); }
}
/** Page manager for the open PDF. Marks are written in first, so they travel with their pages. */
function managePages() {
  const tab = cur;
  manager?.close();
  manager = openPageManager({
    root, download,
    first: { name: tab.name, doc: tab.doc, bytes: async () => {
      const bytes = await tab.blob.arrayBuffer(), marks = marker.items();
      if (!marks.length) return bytes;
      const { exportPdf } = await import('./annot-export.js');
      return exportPdf(bytes, marks, { isDark: await darkTest(tab, marks) });
    } },
    open: async file => {
      const task = lib.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false });
      task.onPassword = () => task.destroy(); // protected files cannot be merged
      return { name: file.name, doc: await task.promise, bytes: () => file.arrayBuffer(), close: () => task.destroy() };
    },
  });
}
function zoom(z) { cur.mode = 'custom'; cur.zoom = clampZoom(z); layout(); save(); }

const HISTORY = 'pv-find-history', PREFS = 'pv-find-prefs';
const readJson = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const options = () => ({ caseSensitive: $('[data-a=scase]').classList.contains('on'), wholeWord: $('[data-a=sword]').classList.contains('on') });
function loadPrefs() { const p = readJson(PREFS, {}); $('[data-a=scase]').classList.toggle('on', p.caseSensitive === true); $('[data-a=sword]').classList.toggle('on', p.wholeWord === true); $('.pv-scope').value = p.scope === 'page' ? 'page' : 'all'; }
function savePrefs() { try { localStorage.setItem(PREFS, JSON.stringify({ ...options(), scope: $('.pv-scope').value })); } catch {} }
function refreshHistory() { const list = readJson(HISTORY, []); $('#pv-history').replaceChildren(...(Array.isArray(list) ? list : []).map(q => Object.assign(document.createElement('option'), { value: String(q) }))); }

function openSearch() { $('.pv-search').hidden = false; refreshHistory(); $('.pv-find').focus(); $('.pv-find').select(); window.dispatchEvent(new Event('resize')); }
function closeSearch() { clearSearch(false); $('.pv-search').hidden = true; window.dispatchEvent(new Event('resize')); $('.pv-main').focus(); }
function clearSearch(wipe = true) { S = blank(); $('.pv-count').textContent = ''; if (wipe) { $('.pv-find').value = ''; $('.pv-find').focus(); } repaint(); }

/** Highlights the matching words of a page, the current match in a stronger colour. */
function paintHits(text, n) {
  const live = S.matcher && S.tab === cur, now = live && S.at?.page === n ? S.at.nth : -1;
  let seen = 0;
  for (const span of text.querySelectorAll('span')) {
    if (!live) { if (span.firstElementChild) span.textContent = span.textContent; continue; }
    const parts = splitMatches(span.textContent, S.matcher);
    if (!parts.some(p => p.hit)) { if (span.firstElementChild) span.textContent = span.textContent; continue; }
    span.replaceChildren(...parts.map(p => {
      if (!p.hit) return document.createTextNode(p.text);
      const mark = Object.assign(document.createElement('mark'), { textContent: p.text, className: seen++ === now ? 'hit now' : 'hit' }); return mark; }));
  }
}
function repaint() { for (const el of $('.pv-main').children) { const text = el.querySelector('.pv-text'); if (text) paintHits(text, +el.dataset.n); } }

async function pageText(tab, n) {
  tab.texts ??= new Map(); tab.reading ??= new Map();
  if (tab.texts.has(n)) return tab.texts.get(n);
  if (!tab.reading.has(n)) tab.reading.set(n, (async () => {
    const page = await tab.doc.getPage(n);
    let items = (await page.getTextContent()).items.map(i => i.str).filter(Boolean);
    page.cleanup?.(); // lets pdf.js free this page's memory while we scan a big book
    if (!items.some(s => /[\p{L}\p{N}]/u.test(s))) { const rec = await ocr.page(tab, n); if (rec?.lines.length) items = rec.lines.map(l => l.t); } // scanned page: use the OCR text
    tab.texts.set(n, items); return items;
  })().finally(() => tab.reading.delete(n)));
  return tab.reading.get(n);
}

async function runSearch(dir = 1) {
  const tab = cur, q = $('.pv-find').value.trim();
  if (!q) return clearSearch(false);
  const o = options(), scope = $('.pv-scope').value, key = JSON.stringify([q, o, scope, scope === 'page' ? tab.page : 0]);
  if (S.key === key && S.tab === tab && S.done) return stepMatch(dir);
  const ticket = Symbol(), total = tab.doc.numPages;
  S = { ...blank(), key, tab, matcher: makeMatcher(q, o), ticket };
  try { localStorage.setItem(HISTORY, JSON.stringify(addHistory(readJson(HISTORY, []), q))); } catch {}
  refreshHistory();
  const pages = scope === 'page' ? [tab.page] : Array.from({ length: total }, (_, i) => i + 1);
  $('.pv-count').textContent = 'Searching…';
  for (const group of batches(pages, READ_AHEAD)) { // a few pages at a time: much faster than one by one, still light
    const texts = await Promise.all(group.map(n => pageText(tab, n).catch(() => null))); // an unreadable page is skipped, not fatal
    if (S.ticket !== ticket || cur !== tab) return;
    group.forEach((n, i) => {
      const count = texts[i] ? texts[i].reduce((sum, str) => sum + countMatches(str, S.matcher), 0) : 0;
      if (count) { S.rows.push({ page: n, count }); S.total += count; }
    });
    const done = group[group.length - 1];
    if (total > 25) $('.pv-count').textContent = `Searching ${done} of ${total} pages… ${S.total ? S.total + ' found' : ''}`.trim();
  }
  S.done = true;
  if (!S.total) { $('.pv-count').textContent = 'No matches'; return repaint(); }
  S.idx = startIndex(S.rows, tab.page) - 1; // the first match on or after the current page
  stepMatch(1);
}

function stepMatch(dir) {
  if (!S.total) return;
  S.idx = (S.idx + dir + S.total) % S.total;
  S.at = locate(S.rows, S.idx);
  $('.pv-count').textContent = `${S.idx + 1} of ${S.total} · page ${S.at.page}`;
  if (cur.page !== S.at.page || !$('.pv-main').querySelector(`[data-n="${S.at.page}"]`)) go(S.at.page); // the page's draw paints the highlight
  repaint();
  const mark = $('.pv-main').querySelector('mark.now');
  if (mark) mark.scrollIntoView({ block: 'center', inline: 'nearest' }); else S.scrollOnDraw = S.at.page; // the page is not drawn yet
}

function thumbs() {
  const tab = cur, lazy = new IntersectionObserver(list => list.forEach(async e => {
    if (!e.isIntersecting) return; lazy.unobserve(e.target);
    const p = await tab.doc.getPage(+e.target.dataset.go), v = p.getViewport({ scale: 160 / p.getViewport({ scale: 1 }).width });
    const c = e.target.firstChild; c.width = v.width; c.height = v.height; p.render({ canvasContext: c.getContext('2d'), viewport: v });
  }), { root: $('.pv-side') });
  $('.pv-side').replaceChildren(...Array.from({ length: tab.doc.numPages }, (_, i) => {
    const el = document.createElement('button'); el.dataset.go = i + 1; el.append(document.createElement('canvas'), String(i + 1)); lazy.observe(el); return el; }));
}

async function contents() {
  const tab = cur, side = $('.pv-side');
  tab.toc ??= await outlineRows(tab); // read once per PDF: big books have long outlines
  if (cur !== tab) return;
  const marks = bookmarks.nodes(), kids = [...marks];
  if (tab.toc.length) { if (marks.length) kids.push(Object.assign(document.createElement('div'), { className: 'pv-toc-head', textContent: 'Outline' })); kids.push(...tab.toc.map(([text, n]) => Object.assign(document.createElement('button'), { textContent: text, dataset: { go: n } }))); }
  if (!kids.length) side.textContent = 'No outline or bookmarks yet.'; else side.replaceChildren(...kids);
}
async function outlineRows(tab) {
  const rows = [], outline = await tab.doc.getOutline() || [];
  const walk = async (items, depth) => { for (const it of items) {
    try { const d = typeof it.dest === 'string' ? await tab.doc.getDestination(it.dest) : it.dest; if (d) rows.push(['  '.repeat(depth) + it.title, await tab.doc.getPageIndex(d[0]) + 1]); } catch {}
    await walk(it.items || [], depth + 1); } };
  await walk(outline, 0);
  return rows;
}

async function act(a) {
  if (a === 'open') return $('input[type=file]').click();
  if (a === 'close') return close();
  if (!cur) return;
  if (a === 'export') return exportMarked();
  if (a === 'pages') return managePages();
  if (a === 'undo' || a === 'redo') return marker[a]();
  if (a === 'draw') { drawer.toggle(); return resized(); }
  if (a === 'present') return present.start();
  if (a === 'print') return printer.open();
  if (a === 'ocr') { const s = $('.pv-side'); s.hidden = !s.hidden && s.dataset.kind === a; s.dataset.kind = a; if (!s.hidden) ocr.show(s); return layout(); }
  if (a === 'ai') { const s = $('.pv-side'); s.hidden = !s.hidden && s.dataset.kind === a; s.dataset.kind = a; if (!s.hidden) ai.show(s); return layout(); }
  if (a === 'quiz') { const s = $('.pv-side'); s.hidden = !s.hidden && s.dataset.kind === a; s.dataset.kind = a; if (!s.hidden) quiz.show(s); return layout(); }
  if (a === 'cards') { const s = $('.pv-side'); s.hidden = !s.hidden && s.dataset.kind === a; s.dataset.kind = a; if (!s.hidden) cards.show(s); return layout(); }
  if (a === 'study') { const s = $('.pv-side'); s.hidden = !s.hidden && s.dataset.kind === a; s.dataset.kind = a; if (!s.hidden) study.show(s); return layout(); }
  if (a === 'notes') { const s = $('.pv-side'); s.hidden = !s.hidden && s.dataset.kind === a; s.dataset.kind = a; if (!s.hidden) drawer.list(s); return layout(); }
  if (a === 'min' || a === 'restore') return windowAction(document, a === 'min' ? 'minimize' : 'restore');
  if (a === 'side' || a === 'toc') { const s = $('.pv-side'); s.hidden = !s.hidden && s.dataset.kind === a; s.dataset.kind = a; if (!s.hidden) a === 'side' ? thumbs() : contents(); return layout(); }
  if (a === 'info') return showProps();
  if (a === 'find') return openSearch();
  if (a === 'snext' || a === 'sprev') return runSearch(a === 'snext' ? 1 : -1);
  if (a === 'scase' || a === 'sword') { $(`[data-a=${a}]`).classList.toggle('on'); savePrefs(); if ($('.pv-find').value.trim()) runSearch(1); return; }
  if (a === 'sclear') return clearSearch(true);
  if (a === 'sclose') return closeSearch();
  if (a === 'prev' || a === 'next') return go(cur.page + (a === 'next' ? 1 : -1) * stepSize());
  if (a === 'in' || a === 'out') return zoom(cur.scale * (a === 'in' ? 1.25 : 0.8));
  if (a === 'page' || a === 'width' || a === 'actual') cur.mode = a;
  else if (a === 'two') cur.two = !cur.two;
  else if (a === 'rot') cur.rot = (cur.rot + 90) % 360;
  else if (a === 'mark') { const s = $('.pv-side'); bookmarks.toggle(!s.hidden && s.dataset.kind === 'toc'); return; }
  else if (a === 'full') return document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen();
  else if (a === 'speak') { reader.toggle(); return resized(); }
  else if (a === 'copy') return download(cur.blob, cur.name);
  save(); layout();
}

// Fit-to-page and fit-to-width follow the window when it is restored down or resized.
let resizing;
const resized = () => { clearTimeout(resizing); resizing = setTimeout(() => { if (root && cur && !root.classList.contains('is-min') && ['page', 'width'].includes(cur.mode)) layout(); }, 150); };

// The saved shortcut changes, parsed again only when they change.
let keymapRaw, keymapValue;
function keymap() {
  let raw = null; try { raw = localStorage.getItem(KEYS_KEY); } catch {}
  if (!keymapValue || raw !== keymapRaw) { keymapRaw = raw; keymapValue = bindings(raw); }
  return keymapValue;
}
// Toolbar tooltips show the keys that are really set, for example "Zoom in (Ctrl++)".
const HINTED = { open: 'open', prev: 'prevpage', next: 'nextpage', out: 'out', in: 'in', rot: 'rot', mark: 'mark', undo: 'undo', redo: 'redo', find: 'find', present: 'present', print: 'print', full: 'full' };
function retitle() {
  if (!root) return;
  const { byId } = keymap();
  for (const [a, id] of Object.entries(HINTED)) for (const b of root.querySelectorAll(`.pv-bar button[data-a="${a}"]`)) {
    const text = b.title.replace(/\s*\([^)]*\)\s*$/, '') + (byId[id]?.length ? ` (${byId[id][0]})` : '');
    b.title = text; b.setAttribute('aria-label', text);
  }
}

function keys(e) {
  if (root.classList.contains('is-min')) return; // a minimised file must not grab the keyboard
  if (present.handle(e)) return; // presenting: every key belongs to the slideshow
  if (e.key === 'Escape' && $('.pv-props')) { e.preventDefault(); e.stopPropagation(); return $('.pv-props').remove(); }
  if (e.key === 'Escape' && !$('.pv-search').hidden) { e.preventDefault(); e.stopPropagation(); return closeSearch(); }
  const k = e.key.toLowerCase(), typing = /INPUT|SELECT|TEXTAREA/.test(e.target.tagName);
  if ($('.pv-pages')) { e.stopPropagation(); if (k === 'escape') { e.preventDefault(); manager.close(); } return; }
  // Stopping the event here also hides it from the field itself, so Enter in Find is handled here.
  if (k === 'enter' && e.target.classList.contains('pv-find')) { e.preventDefault(); e.stopPropagation(); return runSearch(e.shiftKey ? -1 : 1); }
  if (k === 'escape' && (reader.escape() || ocr.escape() || quiz.escape() || cards.escape() || study.escape() || bookmarks.escape())) { e.preventDefault(); return e.stopPropagation(); }
  if (k === 'escape' && drawer.escape()) { e.preventDefault(); return e.stopPropagation(); }
  if (cur && !typing && (k === 'delete' || k === 'backspace') && drawer.removeSelected()) { e.preventDefault(); return e.stopPropagation(); }
  if (k === 'escape' && marker.hide()) { e.preventDefault(); return e.stopPropagation(); }
  if (cur && !typing && !e.ctrlKey && !e.altKey && (quiz.key(k) || cards.key(k) || reader.key(k))) { e.preventDefault(); return e.stopPropagation(); }
  // The keys come from the person's own settings (Settings → PDF viewer shortcuts); Escape is fixed.
  const combo = comboOf(e), id = keymap().byCombo.get(combo), live = !!id && (!typing || worksWhileTyping(combo));
  if (cur && live && !typing) {
    if (id === 'highlight' || id === 'underline' || id === 'strike') { if (marker.apply(id)) { e.preventDefault(); return e.stopPropagation(); } }
    else if (id === 'undo' || id === 'redo') { e.preventDefault(); e.stopPropagation(); return marker[id](); }
  }
  const a = live && TOOLBAR_ACTIONS.has(id) ? id : k === 'escape' && !e.ctrlKey && !e.altKey ? 'close' : null;
  e.stopPropagation();
  if (cur && live && !typing) {
    const n = { first: 1, last: cur.doc.numPages, prevpage: cur.page - stepSize(), nextpage: cur.page + stepSize() }[id];
    if (n !== undefined) { e.preventDefault(); return go(n); }
  }
  if (!a) return;
  e.preventDefault();
  if (a === 'find') openSearch();
  else if (a === 'num') $('.pv-num').select();
  else if (a === 'shut') cur && shut(cur);
  else if (a === 'next' || a === 'prevtab') show(tabs[(tabs.indexOf(cur) + (a === 'prevtab' ? tabs.length - 1 : 1)) % tabs.length]);
  else act(a);
}

function shut(tab) { tab.task.destroy(); tabs = tabs.filter(t => t !== tab); if (!tabs.length) close(); else show(tab === cur ? tabs[0] : cur); }
function close() { clearSession(localStorage); present?.abort(); printer?.abort(); manager?.close(); manager = null; observer?.disconnect(); reader?.stop(); ocr?.reset(); speechSynthesis.cancel(); tabs.forEach(t => t.task.destroy()); tabs = []; cur = null; window.removeEventListener('keydown', keys, true); window.removeEventListener('resize', resized); clearTimeout(resizing); root.remove(); root = null; document.dispatchEvent(new Event('pv-closed')); }
