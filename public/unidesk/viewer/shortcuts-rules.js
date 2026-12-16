// Rebindable keyboard shortcuts for the PDF viewer: pure rules (no DOM, no storage).
// A combo is written like "Ctrl+Shift+P", "R" or "PageDown": Ctrl, Alt, Shift in that order, then the key.
// Only the person's changes are stored ("pv-keys"), so new default keys in a later version still reach everyone else.
export const KEYS_KEY = 'pv-keys';

export const ACTIONS = [
  { id: 'open', label: 'Open a PDF', keys: ['Ctrl+O'] },
  { id: 'find', label: 'Find in document', keys: ['Ctrl+F'] },
  { id: 'print', label: 'Print', keys: ['Ctrl+P'] },
  { id: 'present', label: 'Presentation mode', keys: ['Ctrl+Shift+P'] },
  { id: 'copy', label: 'Save a copy', keys: ['Ctrl+S'] },
  { id: 'mark', label: 'Bookmark this page', keys: ['Ctrl+D'] },
  { id: 'num', label: 'Go to the page box', keys: ['Ctrl+G'] },
  { id: 'shut', label: 'Close this tab', keys: ['Ctrl+W'] },
  { id: 'next', label: 'Next tab', keys: ['Ctrl+Tab'] },
  { id: 'prevtab', label: 'Previous tab', keys: ['Ctrl+Shift+Tab'] },
  { id: 'in', label: 'Zoom in', keys: ['Ctrl++', 'Ctrl+='] },
  { id: 'out', label: 'Zoom out', keys: ['Ctrl+-'] },
  { id: 'page', label: 'Fit page', keys: ['Ctrl+0'] },
  { id: 'actual', label: 'Actual size', keys: ['Ctrl+1'] },
  { id: 'width', label: 'Fit width', keys: ['Ctrl+2'] },
  { id: 'rot', label: 'Rotate', keys: ['R'] },
  { id: 'full', label: 'Fullscreen', keys: ['F11'] },
  { id: 'first', label: 'First page', keys: ['Home'] },
  { id: 'last', label: 'Last page', keys: ['End'] },
  { id: 'prevpage', label: 'Previous page', keys: ['PageUp'] },
  { id: 'nextpage', label: 'Next page', keys: ['PageDown'] },
  { id: 'highlight', label: 'Highlight the selection', keys: ['H'] },
  { id: 'underline', label: 'Underline the selection', keys: ['U'] },
  { id: 'strike', label: 'Strike through the selection', keys: ['S'] },
  { id: 'undo', label: 'Undo markup', keys: ['Ctrl+Z'] },
  { id: 'redo', label: 'Redo markup', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'] },
];

/** Actions the viewer runs through its toolbar handler. The others (page keys, markup, undo) are handled in place. */
export const TOOLBAR_ACTIONS = new Set(['open', 'find', 'print', 'present', 'copy', 'mark', 'num', 'shut', 'next', 'prevtab', 'in', 'out', 'page', 'actual', 'width', 'rot', 'full']);

export const label = id => ACTIONS.find(a => a.id === id)?.label ?? id;

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS', 'CapsLock', 'NumLock', 'Dead', 'Unidentified']);

/** The combo for a key event, or '' for a lone modifier, AltGr or the Windows key. */
export function comboOf(e) {
  if (e.metaKey || e.getModifierState?.('AltGraph')) return '';
  let key = e.key;
  if (typeof key !== 'string' || !key || MODIFIER_KEYS.has(key)) return '';
  key = key === ' ' ? 'Space' : /^[a-z]$/.test(key) ? key.toUpperCase() : key;
  // Shift is part of a symbol or digit already ("+" is Shift+"="), so it only counts for letters and named keys.
  const shift = e.shiftKey && (key.length > 1 || /^[A-Z]$/.test(key));
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');
}

export function parse(combo) {
  let rest = String(combo ?? ''), ctrl = false, alt = false, shift = false;
  for (;;) {
    if (!ctrl && !alt && !shift && rest.startsWith('Ctrl+') && rest.length > 5) { ctrl = true; rest = rest.slice(5); }
    else if (!alt && !shift && rest.startsWith('Alt+') && rest.length > 4) { alt = true; rest = rest.slice(4); }
    else if (!shift && rest.startsWith('Shift+') && rest.length > 6) { shift = true; rest = rest.slice(6); }
    else break;
  }
  return { ctrl, alt, shift, key: rest };
}

const isF = k => /^F([1-9]|1[0-2])$/.test(k);
const PLAIN_OK = k => /^[A-Z]$/.test(k) || isF(k) || ['Home', 'End', 'PageUp', 'PageDown'].includes(k);
const MOD_OK = k => /^[A-Z0-9]$/.test(k) || isF(k) || ['Tab', 'Home', 'End', 'PageUp', 'PageDown', 'Insert'].includes(k) || (k.length === 1 && '=-+[];\',./`\\'.includes(k));
// Copy, paste, cut and select-all belong to the text; P pauses read-aloud; Alt+F4 closes the window.
const RESERVED = new Set(['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+A', 'P', 'Shift+P', 'Alt+F4']);

/** '' when the combo can be used, otherwise a sentence that says why not. */
export function problem(combo) {
  const p = parse(combo);
  const text = [p.ctrl && 'Ctrl', p.alt && 'Alt', p.shift && 'Shift', p.key].filter(Boolean).join('+');
  if (typeof combo !== 'string' || text !== combo || !p.key) return 'That is not a key combination.';
  if (RESERVED.has(combo)) return `${combo} is reserved (copy and paste, reading aloud, or closing the window).`;
  if (p.ctrl || p.alt) return MOD_OK(p.key) ? '' : 'That key cannot be used in a shortcut.';
  return PLAIN_OK(p.key) ? '' : 'Single keys must be a letter, F1–F12, Home, End, PageUp or PageDown. Add Ctrl or Alt for other keys.';
}

/** Ctrl or Alt shortcuts and F-keys work even while a text box has focus; single keys would type into it instead. */
export function worksWhileTyping(combo) { const p = parse(combo); return p.ctrl || p.alt || isF(p.key); }

/** The person's changes: { actionId: [combo, …] }. An empty list means "no shortcut". Damaged parts are dropped. */
export function overridesOf(raw) {
  let value; try { value = JSON.parse(raw); } catch { return {}; }
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const a of ACTIONS) {
    if (!Array.isArray(value[a.id])) continue;
    const list = [...new Set(value[a.id].filter(c => typeof c === 'string' && !problem(c)))].slice(0, 2);
    if (list.length || !value[a.id].length) out[a.id] = list; // [] = "no shortcut" on purpose; a list of only bad keys falls back to the default
  }
  return out;
}

/** { byCombo: Map(combo → action id), byId: { id: [combos] } }. A changed key wins over another action's default. */
export function bindings(raw) {
  const o = overridesOf(raw), byCombo = new Map(), byId = {};
  for (const pass of [true, false]) for (const a of ACTIONS) {
    if ((a.id in o) !== pass) continue;
    byId[a.id] ??= [];
    for (const c of pass ? o[a.id] : a.keys) if (!byCombo.has(c)) { byCombo.set(c, a.id); byId[a.id].push(c); }
  }
  return { byCombo, byId };
}

const save = o => JSON.stringify(o);

/** Gives an action one new combo. Returns { raw } to store, or { error } to show. */
export function assign(raw, id, combo) {
  if (!ACTIONS.some(a => a.id === id)) return { error: 'Unknown action.' };
  const why = problem(combo);
  if (why) return { error: why };
  const other = bindings(raw).byCombo.get(combo);
  if (other && other !== id) return { error: `${combo} is already used by “${label(other)}”. Change that one first.` };
  return { raw: save({ ...overridesOf(raw), [id]: [combo] }) };
}
/** No shortcut for this action. */
export const unassign = (raw, id) => ACTIONS.some(a => a.id === id) ? { raw: save({ ...overridesOf(raw), [id]: [] }) } : { error: 'Unknown action.' };
/** Back to the default keys for this action. Returns the new stored text, or '' when nothing is left to store. */
export function reset(raw, id) { const o = overridesOf(raw); delete o[id]; return Object.keys(o).length ? save(o) : ''; }

/** "Ctrl+O", "Ctrl+= or Ctrl++", or "Not set". */
export const show = combos => combos?.length ? combos.join(' or ') : 'Not set';
