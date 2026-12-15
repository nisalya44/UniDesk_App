// Highlight / underline / strikethrough on selected text. Kept apart from the PDF, which is never changed.
import { COLORS, nameOf, toRect, mergeRects, markBox, emptyHistory, addMarks, removeMark, editMark, undo, redo, parseMarks } from './annot-rules.js';

const PREFIX = 'pv-annot:', LAST = 'pv-annot-color';
const read = key => { try { return localStorage.getItem(key); } catch { return null; } };

/** Is the page dark under this box? Highlights need a different blend there. */
export function isDark(canvas, scale, left, top, width, height) {
  try {
    const probe = document.createElement('canvas'); probe.width = probe.height = 8;
    const ctx = probe.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, left * scale, top * scale, Math.max(1, width * scale), Math.max(1, height * scale), 0, 0, 8, 8);
    const d = ctx.getImageData(0, 0, 8, 8).data, light = [];
    for (let i = 0; i < d.length; i += 4) light.push(d[i + 3] ? 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] : 255);
    return light.sort((a, b) => a - b)[32] < 128; // the middle value is the background, not the letters
  } catch { return false; }
}

export function createAnnotator({ root, main, tab, notify, changed = () => {} }) {
  let menu = null;
  // Reloads when the stored copy changed underneath us, for example after restoring a backup.
  const history = t => {
    const raw = read(PREFIX + t.key);
    if (!t.annots || t.raw !== raw) { t.raw = raw; t.annots = emptyHistory(parseMarks(raw)); }
    return t.annots;
  };
  const lastColor = () => Object.hasOwn(COLORS, read(LAST)) ? read(LAST) : 'yellow';

  function commit(next) {
    const t = tab();
    if (next === history(t)) return false;
    t.annots = next;
    try { localStorage.setItem(PREFIX + t.key, JSON.stringify(next.items)); }
    catch { notify('Could not save: browser storage is full'); }
    t.raw = read(PREFIX + t.key);
    for (const el of main.children) paint(el);
    changed();
    return true;
  }

  /** Draws the marks of one rendered page; the page remembers its viewport. */
  function paint(el) {
    const layer = el.querySelector('.pv-marks'), viewport = el.viewport;
    if (!layer || !viewport) return;
    layer.replaceChildren(...history(tab()).items.filter(m => m.rects && m.page === +el.dataset.n).flatMap(m => m.rects.map(rect => {
      const [ax, ay, bx, by] = viewport.convertToViewportRectangle(rect);
      const [left, top, width, height] = markBox(toRect([ax, ay], [bx, by]), m.kind, (viewport.rotation - m.rot + 360) % 360);
      const div = document.createElement('div');
      const canvas = el.querySelector('canvas');
      const dark = canvas && isDark(canvas, canvas.width / parseFloat(el.style.width), ...toBox(rect, viewport));
      div.className = `pv-mark ${m.kind}${dark ? ' on-dark' : ''}`;
      div.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px;background:${COLORS[m.color]}`;
      return div;
    })));
  }

  const toBox = (rect, viewport) => { const [ax, ay, bx, by] = viewport.convertToViewportRectangle(rect), r = toRect([ax, ay], [bx, by]); return [r[0], r[1], r[2] - r[0], r[3] - r[1]]; };

  /** The current selection, split by page and converted to PDF units. */
  function selected() {
    const selection = getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return [];
    const range = selection.getRangeAt(0), pages = [];
    for (const el of main.children) {
      const text = el.querySelector('.pv-text');
      if (!text || !el.viewport || !range.intersectsNode(text)) continue;
      const box = el.getBoundingClientRect(), found = [], walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!range.intersectsNode(node)) continue;
        const part = document.createRange();
        part.selectNodeContents(node);
        if (node === range.startContainer) part.setStart(node, range.startOffset);
        if (node === range.endContainer) part.setEnd(node, range.endOffset);
        if (part.collapsed) continue;
        for (const r of part.getClientRects()) found.push([r.left - box.left, r.top - box.top, r.right - box.left, r.bottom - box.top]);
      }
      const rects = mergeRects(found).map(([x1, y1, x2, y2]) => toRect(el.viewport.convertToPdfPoint(x1, y1), el.viewport.convertToPdfPoint(x2, y2)));
      if (rects.length) pages.push({ page: +el.dataset.n, rot: el.viewport.rotation, rects });
    }
    return pages;
  }

  function apply(kind, color = lastColor()) {
    const marks = selected().map(p => ({ id: crypto.randomUUID(), kind, color, ...p }));
    if (!marks.length) return false;
    commit(addMarks(history(tab()), marks));
    getSelection().removeAllRanges();
    hide();
    return true;
  }

  function hide() { if (!menu) return false; menu.remove(); menu = null; return true; }

  function popup(x, y, buttons) {
    hide();
    menu = document.createElement('div');
    menu.className = 'pv-menu';
    menu.setAttribute('role', 'toolbar');
    menu.onmousedown = e => e.preventDefault(); // keeps the text selected
    menu.append(...buttons.map(({ label, title, color, run }) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = label; b.title = title; b.setAttribute('aria-label', title);
      if (color) { b.className = 'pv-swatch'; b.style.background = color; }
      b.onclick = e => { e.stopPropagation(); run(); };
      return b;
    }));
    root.append(menu);
    const area = root.getBoundingClientRect();
    menu.style.left = Math.max(6, Math.min(x - area.left, area.width - menu.offsetWidth - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y - area.top + 10, area.height - menu.offsetHeight - 6)) + 'px';
  }

  const hit = e => {
    const el = e.target.closest('.pv-page');
    if (!el?.viewport) return null;
    const box = el.getBoundingClientRect(), [x, y] = el.viewport.convertToPdfPoint(e.clientX - box.left, e.clientY - box.top);
    return history(tab()).items.findLast(m => m.rects && m.page === +el.dataset.n && m.rects.some(([x1, y1, x2, y2]) => x >= x1 && x <= x2 && y >= y1 && y <= y2));
  };

  main.addEventListener('mouseup', e => {
    if (e.button !== 0 || !tab()) return;
    const { clientX: x, clientY: y } = e;
    setTimeout(() => { // the selection settles after mouseup
      if (!tab()) return;
      if (selected().length) {
        return popup(x, y, [
          ...Object.entries(COLORS).map(([name, color]) => ({ label: '', title: `Highlight ${name}`, color, run: () => { try { localStorage.setItem(LAST, name); } catch {} apply('highlight', name); } })),
          { label: 'U̲', title: 'Underline (U)', run: () => apply('underline') },
          { label: 'S̶', title: 'Strikethrough (S)', run: () => apply('strike') },
        ]);
      }
      const mark = hit(e);
      if (!mark) return hide();
      popup(x, y, [
        ...Object.entries(COLORS).map(([name, color]) => ({ label: '', title: `Change to ${name}`, color, run: () => { commit(editMark(history(tab()), mark.id, { color: name })); hide(); } })),
        { label: '🗑', title: `Delete ${nameOf(mark).toLowerCase()}`, run: () => { commit(removeMark(history(tab()), mark.id)); hide(); } },
      ]);
    });
  });
  main.addEventListener('scroll', hide);

  return {
    paint, hide, apply, popup, lastColor,
    items: () => history(tab()).items,
    add: marks => commit(addMarks(history(tab()), marks)),
    edit: (id, patch) => commit(editMark(history(tab()), id, patch)),
    remove: id => commit(removeMark(history(tab()), id)),
    undo: () => { hide(); notify(commit(undo(history(tab()))) ? 'Undone' : 'Nothing to undo'); },
    redo: () => { hide(); notify(commit(redo(history(tab()))) ? 'Redone' : 'Nothing to redo'); },
  };
}
