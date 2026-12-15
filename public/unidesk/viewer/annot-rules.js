// Text markup rules: rectangles, undo/redo and safe loading. Stored rects are in PDF units, so zoom and rotation do not move them.
export const KINDS = { highlight: 'Highlight', underline: 'Underline', strike: 'Strikethrough' };
// Things drawn freely on a page. They keep `points` in PDF units instead of text rectangles.
export const DRAWN = { pen: 'Pen', line: 'Line', arrow: 'Arrow', box: 'Box', ellipse: 'Ellipse', note: 'Note' };
export const nameOf = m => KINDS[m.kind] ?? DRAWN[m.kind];

export const movePoints = (points, dx, dy) => points.map(([x, y]) => [x + dx, y + dy]);
/** [x1,y1,x2,y2] around a drawn mark. */
export const bounds = points => [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
/** A click without a drag makes no line or shape; pen dots and notes are fine. */
export const bigEnough = (kind, points, min = 3) => kind === 'pen' || kind === 'note' || (([x1, y1, x2, y2]) => Math.max(x2 - x1, y2 - y1) >= min)(bounds(points));

export const COLORS = { yellow: '#ffd83d', green: '#6fe08a', blue: '#6cc4ff', pink: '#ff8cc6', red: '#ff5a5a' };

/** [x1,y1,x2,y2] from two opposite corners in any order. */
export const toRect = ([ax, ay], [bx, by]) => [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];

/** Joins the pieces of a selection that sit on the same line, so a highlight has no seams or double shading. */
export function mergeRects(rects) {
  const out = [];
  for (const r of rects.filter(r => r[2] - r[0] > 0.5 && r[3] - r[1] > 0.5)) {
    const [x1, y1, x2, y2] = r;
    const same = out.find(o => Math.min(o[3], y2) - Math.max(o[1], y1) > 0.5 * Math.min(o[3] - o[1], y2 - y1) && x1 <= o[2] + (y2 - y1) && x2 >= o[0] - (y2 - y1));
    if (same) same.splice(0, 4, Math.min(same[0], x1), Math.min(same[1], y1), Math.max(same[2], x2), Math.max(same[3], y2));
    else out.push([...r]);
  }
  return out;
}

/** The area to paint, as [left, top, width, height] on screen. `turn` is the rotation added since the mark was made. */
export function markBox([x1, y1, x2, y2], kind, turn = 0) {
  const w = x2 - x1, h = y2 - y1;
  if (kind === 'highlight') return [x1, y1, w, h];
  const upright = turn % 180 === 0, thick = Math.max(1, (upright ? h : w) * 0.08);
  if (kind === 'strike') return upright ? [x1, y1 + (h - thick) / 2, w, thick] : [x1 + (w - thick) / 2, y1, thick, h];
  if (turn === 90) return [x1, y1, thick, h];
  if (turn === 180) return [x1, y1, w, thick];
  if (turn === 270) return [x2 - thick, y1, thick, h];
  return [x1, y2 - thick, w, thick];
}

export const emptyHistory = (items = []) => ({ items, past: [], future: [] });
/** Every change goes through here, so it can be undone. */
export const change = (h, items, limit = 100) => ({ items, past: [...h.past, h.items].slice(-limit), future: [] });
export const addMarks = (h, marks) => marks.length ? change(h, [...h.items, ...marks]) : h;
export const removeMark = (h, id) => h.items.some(m => m.id === id) ? change(h, h.items.filter(m => m.id !== id)) : h;
export const editMark = (h, id, patch) => h.items.some(m => m.id === id) ? change(h, h.items.map(m => m.id === id ? { ...m, ...patch } : m)) : h;
export const undo = h => h.past.length ? { items: h.past.at(-1), past: h.past.slice(0, -1), future: [h.items, ...h.future] } : h;
export const redo = h => h.future.length ? { items: h.future[0], past: [...h.past, h.items], future: h.future.slice(1) } : h;

const tuples = (list, size) => Array.isArray(list) && list.length > 0 && list.every(r => Array.isArray(r) && r.length === size && r.every(Number.isFinite));
const valid = m => m && typeof m.id === 'string' && Object.hasOwn(COLORS, m.color) && Number.isInteger(m.page) && m.page > 0
  && (Object.hasOwn(KINDS, m.kind) ? tuples(m.rects, 4)
    : Object.hasOwn(DRAWN, m.kind) && tuples(m.points, 2) && (m.kind === 'note' ? typeof m.text === 'string' : m.points.length > 1 && m.width > 0));
/** Damaged or unknown entries are dropped; they never stop a PDF from opening. */
export function parseMarks(text) {
  try { const list = JSON.parse(text); return Array.isArray(list) ? list.filter(valid) : []; } catch { return []; }
}
