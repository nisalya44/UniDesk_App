// Print rules: page ranges, picture size and page orientation. Pure; no DOM.
export const MAX_PRINT_PAGES = 300, DPI = 150, MAX_SIDE = 4200;

/** "1-3, 5, 8-" -> the page numbers, ascending and without repeats. "8-" runs to the last page and "-4" starts at page 1. */
export function parseRanges(text, total) {
  const src = String(text ?? '').replace(/\s+/g, '');
  if (!src) return { pages: [], error: 'Type the pages to print, for example 1-3, 5, 8-' };
  const set = new Set();
  for (const part of src.split(/[,;]/).filter(Boolean)) {
    const m = /^(\d+)$|^(\d+)-(\d+)$|^(\d+)-$|^-(\d+)$/.exec(part);
    if (!m) return { pages: [], error: `"${part}" is not a page or a range` };
    const [from, to] = m[1] ? [+m[1], +m[1]] : m[2] ? [+m[2], +m[3]] : m[4] ? [+m[4], total] : [1, +m[5]];
    if (from < 1 || to < 1 || from > total || to > total) return { pages: [], error: `Pages must be between 1 and ${total}` };
    if (from > to) return { pages: [], error: `"${part}" goes backwards` };
    for (let n = from; n <= to; n++) set.add(n);
    if (set.size > MAX_PRINT_PAGES) return { pages: [], error: `Print at most ${MAX_PRINT_PAGES} pages at a time` };
  }
  return { pages: [...set].sort((a, b) => a - b), error: '' };
}

/** What to print from the dialog's choice. */
export function choosePages(kind, text, total, current) {
  if (kind === 'page') return { pages: [current], error: '' };
  if (kind === 'range') return parseRanges(text, total);
  if (total > MAX_PRINT_PAGES) return { pages: [], error: `This document has ${total} pages. Print at most ${MAX_PRINT_PAGES} at a time, using a range` };
  return { pages: Array.from({ length: total }, (_, i) => i + 1), error: '' };
}

/** Picture scale for about 150 dpi, kept small enough for very large pages. */
export const printScale = (width, height) => Math.min(DPI / 72, MAX_SIDE / Math.max(width, height, 1));
export const orientation = (width, height) => width > height ? 'landscape' : 'portrait';
