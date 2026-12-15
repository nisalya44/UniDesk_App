import { clampZoom, clampPage, fitZoom, outputScale } from './rules.js';
import { windowAction, reveal } from '../window-actions.js';
import { loadPins, savePins, isPinned, togglePin } from './pins.js';

let root, lib, tabs = [], cur, observer, matches = [], query = '';
const $ = s => root.querySelector(s);
const memory = key => { try { return JSON.parse(localStorage.getItem('pv:' + key)) || {}; } catch { return {}; } };
const save = () => { if (!cur) return; try { localStorage.setItem('pv:' + cur.key, JSON.stringify({ page: cur.page, zoom: cur.zoom, mode: cur.mode, rot: cur.rot, marks: cur.marks })); } catch {} };

function shell() {
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./viewer.css', import.meta.url).href });
  css.dataset.pv = '';
  if (!document.querySelector('link[data-pv]')) document.head.append(css);
  root = Object.assign(document.createElement('div'), { className: 'pv' });
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'PDF viewer');
  const b = (a, label, title) => `<button data-a="${a}" title="${title}" aria-label="${title}">${label}</button>`;
  root.innerHTML = `<div class="pv-bar pv-tabs"></div><div class="pv-bar">${b('open', 'Open', 'Open (Ctrl+O)')}${b('side', '☰', 'Thumbnails')}${b('toc', 'Contents', 'Outline and bookmarks')}
  <input type="number" class="pv-num" aria-label="Page" min="1"><span class="pv-total"></span>${b('out', '−', 'Zoom out (Ctrl -)')}<input type="number" class="pv-zoom" aria-label="Zoom percent">${b('in', '+', 'Zoom in (Ctrl +)')}
  ${b('page', 'Fit page', 'Ctrl+0')}${b('width', 'Fit width', 'Ctrl+2')}${b('two', '2-up', 'Two pages')}${b('rot', '⟳', 'Rotate (R)')}${b('mark', '🔖', 'Bookmark (Ctrl+D)')}
  <input type="search" class="pv-find" placeholder="Find, then Enter" aria-label="Find in document"><span class="pv-hits" aria-live="polite"></span>
  <select class="pv-theme" aria-label="Reading theme"><option>light</option><option>dark</option><option>sepia</option></select>${b('speak', '🔊', 'Read page aloud')}${b('copy', 'Save copy', 'Ctrl+S')}${b('min', '–', 'Minimize')}${b('restore', '❐', 'Restore down')}${b('full', '⛶', 'Fullscreen (F11)')}${b('close', '✕', 'Close viewer')}</div>
  <div class="pv-body"><nav class="pv-side" hidden></nav><main class="pv-main" tabindex="0"></main></div><input type="file" accept="application/pdf" multiple hidden>`;
  document.body.append(root);
  root.onclick = e => { const t = e.target.closest('button'); if (!t) return; const d = t.dataset;
    if (d.tab) show(tabs[d.tab]); else if (d.shut) shut(tabs[d.shut]); else if (d.pin) pin(tabs[d.pin]); else if (d.go) go(+d.go); else act(d.a); };
  $('.pv-num').onchange = e => go(e.target.value);
  $('.pv-zoom').onchange = e => zoom(e.target.value / 100);
  $('.pv-theme').onchange = e => { root.dataset.theme = e.target.value; try { localStorage.setItem('pv-theme', e.target.value); } catch {} };
  try { root.dataset.theme = $('.pv-theme').value = localStorage.getItem('pv-theme') || 'light'; } catch {}
  $('.pv-find').onkeydown = e => { if (e.key === 'Enter') find(e.target.value, e.shiftKey ? -1 : 1); };
  $('input[type=file]').onchange = e => { [...e.target.files].forEach(f => openPdf(f, f.name)); e.target.value = ''; };
  root.ondragover = e => e.preventDefault();
  root.ondrop = e => { e.preventDefault(); e.stopPropagation(); [...e.dataTransfer.files].filter(f => /\.pdf$/i.test(f.name)).forEach(f => openPdf(f, f.name)); };
  $('.pv-main').onscroll = () => { const top = $('.pv-main').scrollTop;
    const el = [...$('.pv-main').children].find(p => p.offsetTop + p.offsetHeight - $('.pv-main').offsetTop > top + 40);
    if (el) { cur.page = +el.dataset.n; $('.pv-num').value = cur.page; save(); } };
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
    task.onPassword = (retry, reason) => askPassword(task, retry, reason);
    const doc = await task.promise, m = memory(key);
    const tab = { key, name, blob, doc, task, page: clampPage(m.page, doc.numPages), zoom: m.zoom || 1, mode: m.mode || 'width', rot: m.rot || 0, marks: m.marks || [], two: false, ref };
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
  cur = tab; matches = []; query = ''; $('.pv-hits').textContent = '';
  paintTabs();
  $('.pv-total').textContent = '/ ' + tab.doc.numPages;
  await layout(); if (!$('.pv-side').hidden) thumbs();
}

/** Placeholders for every page; only pages near the screen get a canvas. */
async function layout() {
  const tab = cur, main = $('.pv-main'), ticket = tab.ticket = Symbol();
  const first = await tab.doc.getPage(tab.page), rotation = (first.rotate + tab.rot) % 360;
  const size = first.getViewport({ scale: 1, rotation });
  if (ticket !== tab.ticket || tab !== cur) return;
  tab.scale = tab.mode === 'custom' ? tab.zoom : fitZoom(tab.mode, size, { width: main.clientWidth, height: main.clientHeight }, tab.two ? 2 : 1);
  $('.pv-zoom').value = Math.round(tab.scale * 100); $('.pv-num').value = tab.page;
  observer?.disconnect();
  observer = new IntersectionObserver(list => list.forEach(e => e.isIntersecting ? draw(e.target) : drop(e.target)), { root: main, rootMargin: '600px' });
  main.style.gridTemplateColumns = tab.two ? 'auto auto' : 'auto';
  const page = tab.page;
  main.replaceChildren(...Array.from({ length: tab.doc.numPages }, (_, i) => {
    const el = document.createElement('div'); el.className = 'pv-page'; el.dataset.n = i + 1;
    el.style.cssText = `width:${size.width * tab.scale}px;height:${size.height * tab.scale}px`; return el; }));
  [...main.children].forEach(el => observer.observe(el)); go(page);
}

function drop(el) { el.job?.cancel(); el.job = null; el.busy = null; el.replaceChildren(); }

async function draw(el) {
  if (el.busy) return; const id = el.busy = Symbol(), tab = cur;
  try {
    const page = await tab.doc.getPage(+el.dataset.n), viewport = page.getViewport({ scale: tab.scale, rotation: (page.rotate + tab.rot) % 360 });
    if (el.busy !== id) return;
    const canvas = document.createElement('canvas'), r = outputScale(viewport.width, viewport.height, devicePixelRatio);
    canvas.width = viewport.width * r; canvas.height = viewport.height * r;
    el.style.width = viewport.width + 'px'; el.style.height = viewport.height + 'px'; el.style.setProperty('--scale-factor', tab.scale);
    const text = Object.assign(document.createElement('div'), { className: 'pv-text' });
    el.replaceChildren(canvas, text);
    el.job = page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: [r, 0, 0, r, 0, 0] });
    await el.job.promise;
    const source = await page.getTextContent();
    if (lib.TextLayer) await new lib.TextLayer({ textContentSource: source, container: text, viewport }).render();
    else await lib.renderTextLayer({ textContentSource: source, container: text, viewport }).promise;
    if (query) text.querySelectorAll('span').forEach(s => s.classList.toggle('hit', s.textContent.toLowerCase().includes(query)));
  } catch (err) { if (el.busy === id && err.name !== 'RenderingCancelledException') el.textContent = 'This page could not be rendered.'; }
}

function go(n) { cur.page = clampPage(n, cur.doc.numPages); $('.pv-num').value = cur.page; $('.pv-main').children[cur.page - 1]?.scrollIntoView(); save(); }
function zoom(z) { cur.mode = 'custom'; cur.zoom = clampZoom(z); layout(); save(); }

async function find(text, step) {
  const tab = cur, q = text.trim().toLowerCase(); if (!q) return;
  if (q !== query) {
    query = q; matches = []; $('.pv-hits').textContent = 'Searching…';
    for (let n = 1; n <= tab.doc.numPages; n++) {
      const c = await (await tab.doc.getPage(n)).getTextContent();
      if (query !== q || cur !== tab) return;
      if (c.items.map(i => i.str).join('').toLowerCase().includes(q)) matches.push(n);
    }
    tab.hit = -1; await layout();
  }
  if (!matches.length) { $('.pv-hits').textContent = 'No matches'; return; }
  tab.hit = (tab.hit + step + matches.length) % matches.length; go(matches[tab.hit]);
  $('.pv-hits').textContent = `Match page ${tab.hit + 1}/${matches.length}`;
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
  const tab = cur, side = $('.pv-side'), outline = await tab.doc.getOutline() || [], rows = tab.marks.map(n => [`🔖 Page ${n}`, n]);
  const walk = async (items, depth) => { for (const it of items) {
    try { const d = typeof it.dest === 'string' ? await tab.doc.getDestination(it.dest) : it.dest; if (d) rows.push(['  '.repeat(depth) + it.title, await tab.doc.getPageIndex(d[0]) + 1]); } catch {}
    await walk(it.items || [], depth + 1); } };
  await walk(outline, 0);
  side.replaceChildren(...rows.map(([label, n]) => { const el = document.createElement('button'); el.textContent = label; el.dataset.go = n; return el; }));
  if (!rows.length) side.textContent = 'No outline or bookmarks yet.';
}

async function act(a) {
  if (a === 'open') return $('input[type=file]').click();
  if (a === 'close') return close();
  if (!cur) return;
  if (a === 'min' || a === 'restore') return windowAction(document, a === 'min' ? 'minimize' : 'restore');
  if (a === 'side' || a === 'toc') { const s = $('.pv-side'); s.hidden = !s.hidden && s.dataset.kind === a; s.dataset.kind = a; if (!s.hidden) a === 'side' ? thumbs() : contents(); return layout(); }
  if (a === 'in' || a === 'out') return zoom(cur.scale * (a === 'in' ? 1.25 : 0.8));
  if (a === 'page' || a === 'width' || a === 'actual') cur.mode = a;
  else if (a === 'two') cur.two = !cur.two;
  else if (a === 'rot') cur.rot = (cur.rot + 90) % 360;
  else if (a === 'mark') { cur.marks = cur.marks.includes(cur.page) ? cur.marks.filter(n => n !== cur.page) : [...cur.marks, cur.page].sort((x, y) => x - y); save(); $('.pv-hits').textContent = cur.marks.includes(cur.page) ? 'Bookmarked' : 'Bookmark removed'; return; }
  else if (a === 'full') return document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen();
  else if (a === 'speak') { if (speechSynthesis.speaking) return speechSynthesis.cancel(); const c = await (await cur.doc.getPage(cur.page)).getTextContent(); return speechSynthesis.speak(new SpeechSynthesisUtterance(c.items.map(i => i.str).join(' '))); }
  else if (a === 'copy') { const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(cur.blob), download: cur.name }); link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); return; }
  save(); layout();
}

// Fit-to-page and fit-to-width follow the window when it is restored down or resized.
let resizing;
const resized = () => { clearTimeout(resizing); resizing = setTimeout(() => { if (root && cur && !root.classList.contains('is-min') && ['page', 'width'].includes(cur.mode)) layout(); }, 150); };

function keys(e) {
  if (root.classList.contains('is-min')) return; // a minimised file must not grab the keyboard
  const k = e.key.toLowerCase(), typing = /INPUT|SELECT/.test(e.target.tagName);
  const ctrl = { o: 'open', f: 'find', s: 'copy', d: 'mark', g: 'num', w: 'shut', tab: 'next', '=': 'in', '+': 'in', '-': 'out', 0: 'page', 1: 'actual', 2: 'width' };
  let a = e.ctrlKey ? ctrl[k] : k === 'f11' ? 'full' : k === 'escape' ? 'close' : typing ? null : k === 'r' ? 'rot' : null;
  e.stopPropagation();
  if (!typing && !e.ctrlKey && cur) {
    const n = { home: 1, end: cur.doc.numPages, pageup: cur.page - 1, pagedown: cur.page + 1 }[k];
    if (n !== undefined) { e.preventDefault(); return go(n); }
  }
  if (!a) return;
  e.preventDefault();
  if (a === 'find' || a === 'num') $('.pv-' + a).select();
  else if (a === 'shut') cur && shut(cur);
  else if (a === 'next') show(tabs[(tabs.indexOf(cur) + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length]);
  else act(a);
}

function shut(tab) { tab.task.destroy(); tabs = tabs.filter(t => t !== tab); if (!tabs.length) close(); else show(tab === cur ? tabs[0] : cur); }
function close() { observer?.disconnect(); speechSynthesis.cancel(); tabs.forEach(t => t.task.destroy()); tabs = []; cur = null; window.removeEventListener('keydown', keys, true); window.removeEventListener('resize', resized); clearTimeout(resizing); root.remove(); root = null; document.dispatchEvent(new Event('pv-closed')); }
