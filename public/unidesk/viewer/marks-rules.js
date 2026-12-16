// Page bookmarks for the PDF viewer: pure rules (no DOM, no storage).
// A bookmark is { page, name, color }. There is one per page, as before. Old files stored plain page numbers; those still load.
export const MAX_NAME = 60, MAX_MARKS = 300;
export const COLORS = [
  { id: 'red', label: 'Red', hex: '#e5484d' }, { id: 'orange', label: 'Orange', hex: '#f5871f' }, { id: 'yellow', label: 'Yellow', hex: '#e2b714' },
  { id: 'green', label: 'Green', hex: '#30a46c' }, { id: 'blue', label: 'Blue', hex: '#3e63dd' }, { id: 'purple', label: 'Purple', hex: '#8e4ec6' }, { id: 'gray', label: 'Gray', hex: '#8b8d98' },
];
const IDS = new Set(COLORS.map(c => c.id));
const byPage = (a, b) => a.page - b.page;

export const cleanName = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
export const hexOf = id => COLORS.find(c => c.id === id)?.hex ?? '';
export const label = m => m.name || `Page ${m.page}`;

/** Bookmarks from stored data: numbers (old format) or objects. Bad entries, repeats and pages outside the file are dropped. */
export function parseMarks(value, numPages = Infinity) {
  if (!Array.isArray(value)) return [];
  const seen = new Set(), out = [];
  for (const v of value) {
    const o = typeof v === 'number' ? { page: v } : v && typeof v === 'object' ? v : null;
    const page = o?.page;
    if (!Number.isInteger(page) || page < 1 || page > numPages || seen.has(page)) continue;
    seen.add(page);
    out.push({ page, name: cleanName(o.name), color: IDS.has(o.color) ? o.color : '' });
    if (out.length >= MAX_MARKS) break;
  }
  return out.sort(byPage);
}

/** What is saved: a plain number while a bookmark has no name or colour, so files stay readable by older versions. */
export const toStored = list => list.map(m => (m.name || m.color ? { page: m.page, ...(m.name && { name: m.name }), ...(m.color && { color: m.color }) } : m.page));

export const markAt = (list, page) => list.find(m => m.page === page) ?? null;

/** Adds a bookmark on the page, or removes the one that is there. `removed` lets the panel offer Undo. */
export function toggleMark(list, page) {
  const at = markAt(list, page);
  if (at) return { list: list.filter(m => m.page !== page), added: false, removed: at };
  if (list.length >= MAX_MARKS) return { list, added: false, removed: null, full: true };
  return { list: [...list, { page, name: '', color: '' }].sort(byPage), added: true, removed: null };
}

/** Changes the name and/or colour of the bookmark on a page. Unknown colours become "no colour". */
export const editMark = (list, page, { name, color } = {}) => list.map(m => m.page !== page ? m : { ...m, ...(name !== undefined && { name: cleanName(name) }), ...(color !== undefined && { color: IDS.has(color) ? color : '' }) });

export const removeMark = (list, page) => list.filter(m => m.page !== page);

/** Puts a removed bookmark back, unless its page has a new one by now. */
export const restoreMark = (list, mark) => (!mark || markAt(list, mark.page) || list.length >= MAX_MARKS ? list : [...list, mark].sort(byPage));

/** Search by name or page number, and/or one colour. */
export function filterMarks(list, { query = '', color = '' } = {}) {
  const q = query.trim().toLowerCase().replace(/^p\.?\s*/, '');
  return list.filter(m => (!color || m.color === color) && (!q || label(m).toLowerCase().includes(q) || String(m.page) === q));
}

/** The colours that at least one bookmark uses, for the filter chips. */
export const colorsUsed = list => COLORS.filter(c => list.some(m => m.color === c.id));
