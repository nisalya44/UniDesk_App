// Minimise and restore-down act on the file that is open in front (PDF, image or video),
// not on the whole app. Both return true when a file handled the request, so the caller
// only touches the real window when nothing is open.
const LAYERS = '.pv, .iv, .xp';
const has = (el, name) => el.classList.contains(name);
const press = (el, selector) => { const button = el.querySelector(selector); button?.click(); return !!button; };
const refit = doc => doc.defaultView?.dispatchEvent(new Event('resize')); // viewers re-fit to the new size
const leaveFullscreen = doc => { if (doc.fullscreenElement) Promise.resolve(doc.exitFullscreen?.()).catch(() => {}); };

const fileName = el => (el.querySelector('.pv-tabs button.on')?.textContent || el.querySelector('.iv-stage img')?.alt || 'File').trim();
// One tab is closed at a time, the same way the window's ✕ does it.
const shut = el => (el.querySelector('.pv-tabs button.on + button') || el.querySelector('[data-a="close"]'))?.click();

/** Brings a minimised file back to the size it had before. */
export function reveal(el) {
  el.classList.remove('is-min');
  if (el.style) el.style.bottom = '';
}
function unminimize(doc, el) {
  reveal(el);
  refit(doc);
}

function chip(doc, el) {
  let open = el.querySelector('.win-chip-open');
  if (!open) {
    const bar = doc.createElement('div'), close = doc.createElement('button');
    open = doc.createElement('button');
    bar.className = 'win-chip';
    open.type = close.type = 'button';
    open.className = 'win-chip-open'; open.title = 'Restore';
    close.className = 'win-chip-close'; close.title = 'Close'; close.setAttribute('aria-label', 'Close'); close.textContent = '×';
    open.addEventListener('click', () => unminimize(doc, el));
    close.addEventListener('click', () => { shut(el); if (el.isConnected) unminimize(doc, el); }); // other tabs stay visible
    bar.append(open, close);
    el.append(bar);
  }
  open.textContent = '❐  ' + fileName(el);
}

export function minimize(doc) {
  const el = [...doc.querySelectorAll(LAYERS)].filter(e => !has(e, 'is-min') && !has(e, 'mini')).pop();
  if (!el) return false;
  if (has(el, 'xp')) { // the video keeps playing in its mini player
    if (has(el, 'full')) press(el, '[data-act="fullscreen"]');
    return press(el, '[data-act="mini"]');
  }
  leaveFullscreen(doc);
  chip(doc, el);
  // Several minimised files stack upwards instead of sitting on top of each other.
  const others = [...doc.querySelectorAll(LAYERS)].filter(e => e !== el && has(e, 'is-min')).length;
  if (el.style && others) el.style.bottom = `${16 + others * 52}px`;
  el.classList.add('is-min');
  return true;
}

export function restoreDown(doc) {
  const el = [...doc.querySelectorAll(LAYERS)].pop();
  if (!el) return false;
  if (has(el, 'xp')) {
    if (has(el, 'full')) return press(el, '[data-act="fullscreen"]');
    if (has(el, 'mini')) return press(el, '[data-act="mini"]');
    return press(el, '[data-act="theater"]') || press(el, '[data-act="mini"]'); // window and theater swap
  }
  leaveFullscreen(doc);
  if (has(el, 'is-min')) unminimize(doc, el);
  else { el.classList.toggle('is-float'); refit(doc); }
  return true;
}

export const windowAction = (doc, action) => action === 'minimize' ? minimize(doc) : action === 'restore' ? restoreDown(doc) : false;

if (typeof document !== 'undefined' && !document.querySelector('link[data-win]')) {
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./window-actions.css', import.meta.url).href });
  css.dataset.win = '';
  document.head.append(css);
}
