// Presentation mode rules: what a key or click means, and which page it leads to. Pure; no DOM.
const NEXT = new Set(['arrowright', 'arrowdown', 'pagedown', ' ', 'enter', 'n']);
const PREV = new Set(['arrowleft', 'arrowup', 'pageup', 'backspace', 'p']);
export const MAX_TYPED = 5;

/**
 * One key press. `typed` is the page number being typed so far.
 * Returns { action, typed, page? }; action is next, prev, first, last, jump, black, white, exit or null (nothing to do yet).
 */
export function interpretKey(key, typed = '') {
  const k = String(key).toLowerCase();
  if (/^[0-9]$/.test(k)) return { action: null, typed: (typed + k).slice(0, MAX_TYPED) };
  if (typed) {
    if (k === 'enter') return { action: 'jump', typed: '', page: Number(typed) };
    if (k === 'backspace') return { action: null, typed: typed.slice(0, -1) };
    if (k === 'escape') return { action: null, typed: '' };
  }
  const action = k === 'escape' ? 'exit' : NEXT.has(k) ? 'next' : PREV.has(k) ? 'prev' : k === 'home' ? 'first' : k === 'end' ? 'last' : k === 'b' || k === '.' ? 'black' : k === 'w' || k === ',' ? 'white' : null;
  return { action, typed: '' };
}

export const clampPage = (n, total) => Math.min(Math.max(1, total), Math.max(1, Math.trunc(Number(n)) || 1));
/** The page an action leads to; actions that do not move stay where they are. */
export function pageFor(action, page, total, jump) {
  if (action === 'next') return clampPage(page + 1, total);
  if (action === 'prev') return clampPage(page - 1, total);
  if (action === 'first') return 1;
  if (action === 'last') return Math.max(1, total);
  if (action === 'jump') return clampPage(jump, total);
  return page;
}
/** A click on the left third goes back; anywhere else goes forward. */
export const clickAction = (x, width) => width > 0 && x < width * 0.3 ? 'prev' : 'next';
/** The blank screen after an action: black or white toggles; moving or leaving clears it; anything else keeps it. */
export function blankAfter(current, action) {
  if (action === 'black' || action === 'white') return current === action ? null : action;
  return action ? null : current;
}
