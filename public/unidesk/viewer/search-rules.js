// Search rules for the PDF viewer: building the matcher, counting, locating the n-th match, history.
const WORD = '[\\p{L}\\p{N}_]';
export const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A global RegExp for the query, or null when there is nothing to look for. Spaces match any run of spaces. */
export function makeMatcher(query, { caseSensitive = false, wholeWord = false } = {}) {
  const q = String(query ?? '').trim();
  if (!q) return null;
  const body = escapeRegex(q).replace(/\s+/g, '\\s+');
  return new RegExp(wholeWord ? `(?<!${WORD})${body}(?!${WORD})` : body, caseSensitive ? 'gu' : 'giu');
}
export const countMatches = (text, matcher) => matcher ? [...String(text).matchAll(matcher)].length : 0;

/** Cuts a text into plain and matching pieces, in order. */
export function splitMatches(text, matcher) {
  const parts = []; let at = 0;
  if (matcher) for (const m of String(text).matchAll(matcher)) {
    if (m.index > at) parts.push({ text: text.slice(at, m.index), hit: false });
    parts.push({ text: m[0], hit: true }); at = m.index + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return parts;
}

/** rows are [{ page, count }]. Maps the n-th match overall to its page and its position on that page. */
export function locate(rows, index) {
  let rest = index;
  for (const { page, count } of rows) { if (rest < count) return { page, nth: rest }; rest -= count; }
  return null;
}
/** Overall index of the first match on `page` or later; 0 when there is none. */
export function startIndex(rows, page) {
  let before = 0;
  for (const { page: p, count } of rows) { if (p >= page) return before; before += count; }
  return 0;
}

export function addHistory(list, query, max = 12) {
  const q = String(query ?? '').trim();
  return q ? [q, ...list.filter(x => x !== q)].slice(0, max) : list;
}
