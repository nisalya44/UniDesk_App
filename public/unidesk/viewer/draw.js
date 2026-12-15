// Pen, shapes and sticky notes, with select / move / delete and the annotation list.
// Marks share the text-markup store, so undo, saving and backups work the same way.
import { COLORS, DRAWN, nameOf, movePoints, bounds, bigEnough } from './annot-rules.js';

const TOOLS = { select: 'Select', pen: 'Pen', line: 'Line', arrow: 'Arrow', box: 'Box', ellipse: 'Ellipse', note: 'Note' };
const WIDTHS = { Thin: 1.5, Medium: 3, Thick: 7 };
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };

export function createDrawer({ root, main, marker, tab, go }) {
  let bar = null, tool = null, color = 'red', width = WIDTHS.Medium, selected = null, drag = null, editor = null;

  const layer = () => svg('svg', { class: 'pv-draw' });
  const find = id => marker.items().find(m => m.id === id);
  const repaint = () => { for (const el of main.children) paint(el); };

  function shape(m, viewport) {
    const pts = m.points.map(([x, y]) => viewport.convertToViewportPoint(x, y)), ink = COLORS[m.color];
    const g = svg('g', { 'data-id': m.id });
    if (m.kind === 'note') {
      const [x, y] = pts[0];
      g.append(svg('rect', { x: x - 11, y: y - 11, width: 22, height: 22, rx: 4, fill: ink, stroke: '#0008' }));
      const icon = svg('text', { x, y: y + 5, 'text-anchor': 'middle', 'font-size': 13 }); icon.textContent = '📝';
      const tip = svg('title', {}); tip.textContent = m.text;
      g.append(icon, tip);
    } else {
      const thick = m.width * viewport.scale, [x1, y1, x2, y2] = bounds([pts[0], pts.at(-1)]);
      let d;
      if (m.kind === 'box') d = `M${x1} ${y1}H${x2}V${y2}H${x1}Z`;
      else if (m.kind === 'ellipse') { const rx = (x2 - x1) / 2, ry = (y2 - y1) / 2; d = `M${x1} ${y1 + ry}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`; }
      else d = 'M' + pts.map(p => p.join(' ')).join('L') + (pts.length === 1 ? 'h0.1' : '');
      if (m.kind === 'arrow') {
        const [[ax, ay], [bx, by]] = [pts[0], pts.at(-1)], turn = Math.atan2(by - ay, bx - ax), size = 8 + thick * 2;
        const wing = a => `${bx - size * Math.cos(turn + a)} ${by - size * Math.sin(turn + a)}`;
        d += `M${wing(0.5)}L${bx} ${by}L${wing(-0.5)}`;
      }
      const line = { d, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
      g.append(svg('path', { ...line, stroke: ink, 'stroke-width': thick }), svg('path', { ...line, class: 'pv-grab', stroke: 'transparent', 'stroke-width': Math.max(14, thick) }));
    }
    if (m.id === selected) {
      const [x1, y1, x2, y2] = bounds(pts), pad = m.kind === 'note' ? 15 : 8;
      g.append(svg('rect', { class: 'pv-selected', x: x1 - pad, y: y1 - pad, width: x2 - x1 + 2 * pad, height: y2 - y1 + 2 * pad }));
    }
    return g;
  }

  function paint(el) {
    const target = el.querySelector('.pv-draw');
    if (!target || !el.viewport) return;
    const list = marker.items().filter(m => m.points && m.page === +el.dataset.n).map(m => drag?.id === m.id ? { ...m, points: drag.points } : m);
    if (drag?.draft && drag.el === el) list.push(drag.draft);
    target.replaceChildren(...list.map(m => shape(m, el.viewport)));
    target.dataset.tool = tool || '';
  }

  function closeNote() { if (!editor) return false; editor.remove(); editor = null; return true; }
  function note(existing, at) {
    closeNote();
    editor = document.createElement('div'); editor.className = 'pv-note'; editor.setAttribute('role', 'dialog'); editor.setAttribute('aria-label', 'Note');
    const area = document.createElement('textarea'); area.value = existing?.text || ''; area.placeholder = 'Write your note'; area.maxLength = 2000;
    const button = (label, run) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = e => { e.stopPropagation(); run(); }; return b; };
    const row = document.createElement('div');
    row.append(button('Save', () => {
      const text = area.value.trim();
      if (!text) return;
      existing ? marker.edit(existing.id, { text }) : marker.add([{ id: crypto.randomUUID(), kind: 'note', color: color === 'red' ? 'yellow' : color, text, ...at }]);
      closeNote();
    }), button('Cancel', closeNote));
    if (existing) row.append(button('Delete', () => { selected = null; marker.remove(existing.id); closeNote(); }));
    editor.append(area, row); root.append(editor); area.focus();
  }

  const point = (e, el) => { const box = el.getBoundingClientRect(); return el.viewport.convertToPdfPoint(e.clientX - box.left, e.clientY - box.top); };

  main.addEventListener('pointerdown', e => {
    const el = e.target.closest('.pv-page');
    if (!tool || e.button !== 0 || !el?.viewport) return;
    e.preventDefault(); marker.hide();
    const at = point(e, el), page = +el.dataset.n, rot = el.viewport.rotation;
    if (tool === 'note') return note(null, { page, rot, points: [at] });
    if (tool === 'select') {
      const id = e.target.closest('[data-id]')?.dataset.id;
      selected = id || null;
      if (id) drag = { id, el, from: at, start: find(id).points, points: find(id).points };
      repaint();
    } else drag = { el, draft: { id: crypto.randomUUID(), kind: tool, color, width, page, rot, points: [at] } };
    if (drag) main.setPointerCapture(e.pointerId);
  });
  main.addEventListener('pointermove', e => {
    if (!drag) return;
    const at = point(e, drag.el);
    if (drag.draft) drag.draft.points = drag.draft.kind === 'pen' ? [...drag.draft.points, at] : [drag.draft.points[0], at];
    else { drag.points = movePoints(drag.start, at[0] - drag.from[0], at[1] - drag.from[1]); drag.moved ||= Math.hypot(at[0] - drag.from[0], at[1] - drag.from[1]) > 2; }
    paint(drag.el);
  });
  const finish = () => {
    if (!drag) return;
    const done = drag; drag = null;
    if (done.draft) {
      const m = done.draft;
      if (m.kind === 'pen' && m.points.length === 1) m.points.push(m.points[0]);
      if (bigEnough(m.kind, m.points)) return marker.add([m]);
    } else if (done.moved) return marker.edit(done.id, { points: done.points });
    repaint();
  };
  main.addEventListener('pointerup', finish);
  main.addEventListener('pointercancel', () => { drag = null; repaint(); });
  main.addEventListener('dblclick', e => {
    const m = find(e.target.closest?.('[data-id]')?.dataset.id);
    if (m?.kind === 'note') note(m);
  });

  function sync() {
    if (!bar) return;
    for (const b of bar.querySelectorAll('button')) {
      const on = b.dataset.tool === tool || b.dataset.color === color;
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    }
    main.classList.toggle('pv-drawing', !!tool);
    repaint();
  }
  function toggle() {
    if (bar) { bar.remove(); bar = null; tool = null; selected = null; closeNote(); main.classList.remove('pv-drawing'); repaint(); return; }
    bar = document.createElement('div'); bar.className = 'pv-bar pv-tools'; bar.setAttribute('role', 'toolbar');
    const button = (data, label, title, run) => {
      const b = document.createElement('button'); b.type = 'button'; Object.assign(b.dataset, data); b.textContent = label; b.title = title; b.setAttribute('aria-label', title);
      b.onclick = e => { e.stopPropagation(); run(); sync(); }; return b;
    };
    bar.append(...Object.entries(TOOLS).map(([k, v]) => button({ tool: k }, v, v, () => { tool = k; if (k !== 'select') selected = null; })));
    bar.append(...Object.entries(COLORS).map(([k, v]) => {
      const b = button({ color: k }, '', `Colour ${k}`, () => { color = k; if (find(selected)) marker.edit(selected, { color: k }); });
      b.className = 'pv-swatch'; b.style.background = v; return b;
    }));
    const thickness = document.createElement('select'); thickness.setAttribute('aria-label', 'Line thickness');
    thickness.append(...Object.entries(WIDTHS).map(([label, value]) => new Option(label, value, false, value === width)));
    thickness.onchange = () => { width = +thickness.value; if (find(selected)?.width) marker.edit(selected, { width }); };
    bar.append(thickness);
    root.querySelector('.pv-body').before(bar);
    tool = 'pen'; sync();
  }

  /** The side panel: every annotation in page order. */
  function list(side) {
    const items = [...marker.items()].sort((a, b) => a.page - b.page);
    side.replaceChildren(...items.map(m => {
      const row = document.createElement('div'); row.className = 'pv-row';
      const open = document.createElement('button'), shut = document.createElement('button'), dot = document.createElement('i');
      dot.style.background = COLORS[m.color];
      open.type = shut.type = 'button';
      open.append(dot, `p.${m.page} · ${nameOf(m)}${m.text ? ': ' + m.text.slice(0, 40) : ''}`);
      open.onclick = e => { e.stopPropagation(); go(m.page); if (Object.hasOwn(DRAWN, m.kind)) { selected = m.id; repaint(); } };
      shut.textContent = '×'; shut.title = 'Delete'; shut.setAttribute('aria-label', `Delete ${nameOf(m)} on page ${m.page}`);
      shut.onclick = e => { e.stopPropagation(); marker.remove(m.id); };
      row.append(open, shut); return row;
    }));
    if (!items.length) side.textContent = 'No annotations yet.';
  }

  return {
    layer, paint, toggle, list,
    refresh: () => { if (selected && !find(selected)) selected = null; repaint(); },
    clear: () => { selected = null; drag = null; closeNote(); },
    removeSelected() { if (!selected || !find(selected)) return false; const id = selected; selected = null; marker.remove(id); return true; },
    escape() {
      if (closeNote()) return true;
      if (selected) { selected = null; repaint(); return true; }
      if (bar) { toggle(); return true; }
      return false;
    },
  };
}
