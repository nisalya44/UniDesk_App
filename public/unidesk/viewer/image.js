import { clampZoom, fitZoom, zoomAt, step } from './image-rules.js';
import { windowAction } from '../window-actions.js';

const ADJUST = [['brightness', 0, 200, 100, '%'], ['contrast', 0, 200, 100, '%'], ['saturate', 0, 200, 100, '%'], ['hue-rotate', 0, 360, 0, 'deg'], ['grayscale', 0, 100, 0, '%'], ['sepia', 0, 100, 0, '%'], ['invert', 0, 100, 0, '%'], ['blur', 0, 20, 0, 'px']];
let root, items, index, s, info, timer, observer, ticket, urls = new Map();
const $ = q => root.querySelector(q);
const favs = () => { try { return JSON.parse(localStorage.getItem('iv-favs')) || []; } catch { return []; } };
const fresh = () => ({ zoom: 1, x: 0, y: 0, rot: 0, fx: 1, fy: 1, mode: 'fit', adj: Object.fromEntries(ADJUST.map(a => [a[0], a[3]])) });
const filter = () => ADJUST.filter(a => s.adj[a[0]] !== a[3]).map(a => `${a[0]}(${s.adj[a[0]]}${a[4]})`).join(' ') || 'none';

async function source(item) {
  if (!urls.has(item)) urls.set(item, (async () => { const r = await item.load(); if (!r) throw new Error('missing'); return { blob: r, url: URL.createObjectURL(r) }; })());
  return urls.get(item);
}

export function openImages(list, start = 0) {
  if (root) close();
  items = [...list]; 
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./image.css', import.meta.url).href });
  css.onload = () => root && apply(true);
  css.dataset.iv = '';
  root = Object.assign(document.createElement('div'), { className: 'iv' });
  root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Image viewer');
  const b = (a, t, tip) => `<button data-a="${a}" title="${tip}" aria-label="${tip}">${t}</button>`;
  root.innerHTML = `<div class="iv-bar">${b('open', 'Open', 'Open images (Ctrl+O)')}${b('prev', '‹', 'Previous (←)')}${b('next', '›', 'Next (→)')}${b('out', '−', 'Zoom out (-)')}<span class="iv-zoom"></span>${b('in', '+', 'Zoom in (+)')}
  ${b('fit', 'Fit', 'Fit window (0)')}${b('actual', '100%', 'Actual size (1)')}${b('width', 'Width', 'Fit width (2)')}${b('height', 'Height', 'Fit height (3)')}${b('rot', '⟳', 'Rotate (R)')}${b('fh', '⇋', 'Flip horizontal (H)')}${b('fv', '⇵', 'Flip vertical (V)')}
  ${b('fav', '☆', 'Favourite (F)')}${b('slide', '▶', 'Slideshow (S)')}<select aria-label="Slideshow interval"><option value="3">3s</option><option value="5">5s</option><option value="10">10s</option></select>
  ${b('edit', 'Adjust', 'Adjust (Ctrl+E)')}${b('info', 'Info', 'Information (I)')}${b('bg', 'BG', 'Background')}${b('copy', 'Copy', 'Copy image (Ctrl+C)')}${b('save', 'Save copy', 'Save edited copy (Ctrl+S)')}${b('min', '–', 'Minimize')}${b('restore', '❐', 'Restore down')}${b('full', '⛶', 'Fullscreen (F11)')}${b('close', '✕', 'Close (Esc)')}<span class="iv-msg" aria-live="polite"></span></div>
  <div class="iv-body"><div class="iv-stage"></div><aside class="iv-panel" hidden></aside></div><div class="iv-strip"></div><input type="file" accept="image/*" multiple hidden>`;
  if (!document.querySelector('link[data-iv]')) document.head.append(css);
  document.body.append(root);
  root.onclick = e => { const t = e.target.closest('button'); if (!t) return; t.dataset.i ? show(+t.dataset.i) : act(t.dataset.a); };
  $('input[type=file]').onchange = e => { add(e.target.files); e.target.value = ''; };
  root.ondragover = e => e.preventDefault();
  root.ondrop = e => { e.preventDefault(); e.stopPropagation(); add(e.dataTransfer.files); };
  const stage = $('.iv-stage');
  stage.addEventListener('wheel', e => { e.preventDefault(); const r = stage.getBoundingClientRect(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2); }, { passive: false });
  stage.onpointerdown = e => { e.preventDefault(); stage.setPointerCapture(e.pointerId); };
  stage.onpointermove = e => { if (stage.hasPointerCapture(e.pointerId)) { s.x += e.movementX; s.y += e.movementY; s.mode = 'custom'; apply(); } };
  window.addEventListener('keydown', keys, true); window.addEventListener('resize', resized);
  strip(); show(Math.max(0, start));
}

function add(files) {
  const more = [...files].filter(f => f.type.startsWith('image/') || /\.(jpe?g|png|apng|gif|webp|bmp|ico|svg|avif)$/i.test(f.name)).map(f => ({ name: f.name, load: async () => f }));
  if (!more.length) return say('No supported images there');
  const at = items.length; items.push(...more); strip(); show(at);
}

function strip() {
  observer?.disconnect();
  observer = new IntersectionObserver(list => list.forEach(async e => { if (!e.isIntersecting) return; observer.unobserve(e.target);
    try { const { url } = await source(items[e.target.dataset.i]); e.target.replaceChildren(Object.assign(new Image(), { src: url, alt: '' })); } catch { e.target.textContent = '⚠️'; } }), { root: $('.iv-strip') });
  $('.iv-strip').replaceChildren(...items.map((it, i) => { const el = document.createElement('button'); el.dataset.i = i; el.title = it.name; el.setAttribute('aria-label', it.name); observer.observe(el); return el; }));
}

async function show(i) {
  const mine = ticket = Symbol(); index = i; s = fresh(); info = null;
  [...$('.iv-strip').children].forEach((el, n) => el.classList.toggle('on', n === i));
  $('.iv-strip').children[i]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const item = items[i]; say('Loading…'); $('.iv-stage').replaceChildren();
  try {
    const { url, blob } = await source(item), img = new Image();
    img.src = url; img.alt = item.name; img.draggable = false; await img.decode();
    if (mine !== ticket) return;
    info = { img, blob, name: item.name }; $('.iv-stage').replaceChildren(img);
    say(`${i + 1}/${items.length} · ${item.name} · ${img.naturalWidth}×${img.naturalHeight}`);
    apply(true); panel();
  } catch { if (mine === ticket) say(`Can’t show ${item.name}: the file is missing, damaged or an unsupported format`); }
}

function apply(refit) {
  if (!info) return;
  const { img } = info, stage = $('.iv-stage');
  if (refit && s.mode !== 'custom') { s.zoom = fitZoom(s.mode, img.naturalWidth || 300, img.naturalHeight || 150, stage.clientWidth, stage.clientHeight, s.rot); s.x = s.y = 0; }
  img.style.transform = `translate(-50%,-50%) translate(${s.x}px,${s.y}px) scale(${s.zoom}) rotate(${s.rot}deg) scale(${s.fx},${s.fy})`;
  img.style.filter = filter();
  $('.iv-zoom').textContent = Math.round(s.zoom * 100) + '%';
  $('[data-a=fav]').textContent = favs().includes(info.name) ? '★' : '☆';
}
function zoom(by, cx, cy) { Object.assign(s, zoomAt(s, clampZoom(s.zoom * by), cx, cy), { mode: 'custom' }); apply(); }
const resized = () => apply(true);
const say = text => { $('.iv-msg').textContent = text; };

async function panel() {
  const box = $('.iv-panel'); if (box.hidden || !info) return;
  if (box.dataset.kind === 'edit') {
    box.replaceChildren(...ADJUST.map(([key, min, max]) => { const label = document.createElement('label'), range = Object.assign(document.createElement('input'), { type: 'range', min, max, value: s.adj[key] });
      range.oninput = () => { s.adj[key] = +range.value; apply(); }; label.append(key, range); return label; }),
      Object.assign(document.createElement('button'), { textContent: 'Reset all', onclick: () => { s = fresh(); apply(true); panel(); } }));
    return;
  }
  const { img, blob, name } = info, mine = ticket;
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(n => n.toString(16).padStart(2, '0')).join('');
  if (mine !== ticket) return;
  box.replaceChildren(...[['Name', name], ['Type', blob.type || 'unknown'], ['Size', (blob.size / 1024).toFixed(1) + ' KB'], ['Dimensions', `${img.naturalWidth} × ${img.naturalHeight}`], ['Aspect ratio', (img.naturalWidth / img.naturalHeight).toFixed(3)], ['SHA-256', hash]]
    .map(([k, v]) => { const p = document.createElement('p'), t = document.createElement('b'); t.textContent = k; p.append(t, document.createElement('br'), v); return p; }));
}

/** A new PNG with the edits applied. The original is never touched. */
function render() {
  const { img } = info, w = img.naturalWidth, h = img.naturalHeight, turned = s.rot % 180;
  const c = Object.assign(document.createElement('canvas'), { width: turned ? h : w, height: turned ? w : h }), g = c.getContext('2d');
  g.filter = filter(); g.translate(c.width / 2, c.height / 2); g.rotate(s.rot * Math.PI / 180); g.scale(s.fx, s.fy); g.drawImage(img, -w / 2, -h / 2);
  return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('export')), 'image/png'));
}

async function act(a) {
  if (a === 'open') return $('input[type=file]').click();
  if (a === 'close') return close();
  if (a === 'prev' || a === 'next') return show(step(index, a === 'next' ? 1 : -1, items.length));
  if (a === 'min' || a === 'restore') return windowAction(document, a === 'min' ? 'minimize' : 'restore');
  if (a === 'full') return document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen();
  if (a === 'slide') { if (timer) { clearInterval(timer); timer = null; } else timer = setInterval(() => act('next'), $('select').value * 1000); $('[data-a=slide]').textContent = timer ? '⏸' : '▶'; return; }
  if (a === 'bg') { const all = ['dark', 'light', 'checker']; root.dataset.bg = all[(all.indexOf(root.dataset.bg || 'dark') + 1) % 3]; return; }
  if (a === 'info' || a === 'edit') { const box = $('.iv-panel'); box.hidden = !box.hidden && box.dataset.kind === a; box.dataset.kind = a; panel(); return apply(true); }
  if (!info) return;
  if (a === 'in' || a === 'out') return zoom(a === 'in' ? 1.25 : 0.8);
  if (['fit', 'actual', 'width', 'height'].includes(a)) s.mode = a;
  else if (a === 'rot' || a === 'rotback') s.rot = (s.rot + (a === 'rot' ? 90 : 270)) % 360;
  else if (a === 'fh' || a === 'fv') s[(a === 'fh') !== Boolean(s.rot % 180) ? 'fx' : 'fy'] *= -1;
  else if (a === 'fav') { const all = favs(), next = all.includes(info.name) ? all.filter(n => n !== info.name) : [...all, info.name]; try { localStorage.setItem('iv-favs', JSON.stringify(next)); } catch {} }
  else if (a === 'copy' || a === 'save') {
    try {
      const png = await render();
      if (a === 'copy') { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]); return say('Image copied'); }
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(png), download: info.name.replace(/\.[^.]+$/, '') + '-edited.png' }); link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch { say(a === 'copy' ? 'Copy was blocked' : 'Could not export this image'); }
    return;
  }
  apply(true);
}

function keys(e) {
  if (root.classList.contains('is-min')) return; // a minimised file must not grab the keyboard
  e.stopPropagation();
  const k = e.key.toLowerCase();
  if (/INPUT|SELECT/.test(e.target.tagName) && k !== 'escape' && !e.ctrlKey) return;
  const map = e.ctrlKey ? { o: 'open', c: 'copy', s: 'save', e: 'edit', i: 'info', w: 'close', '+': 'in', '=': 'in', '-': 'out' }
    : { arrowleft: 'prev', arrowright: 'next', '+': 'in', '=': 'in', '-': 'out', 0: 'fit', 1: 'actual', 2: 'width', 3: 'height', f11: 'full', escape: 'close', r: e.shiftKey ? 'rotback' : 'rot', h: 'fh', v: 'fv', s: 'slide', i: 'info', f: 'fav' };
  if (k === 'home' || k === 'end') { e.preventDefault(); return show(k === 'home' ? 0 : items.length - 1); }
  if (map[k]) { e.preventDefault(); act(map[k]); }
}

function close() {
  clearInterval(timer); timer = null; ticket = null; observer?.disconnect();
  window.removeEventListener('keydown', keys, true); window.removeEventListener('resize', resized);
  urls.forEach(p => p.then(r => URL.revokeObjectURL(r.url), () => {})); urls = new Map();
  root.remove(); root = null;
}
