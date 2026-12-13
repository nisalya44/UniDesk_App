/**
 * history-rules.js
 * ---------------------------------------------------------------------------
 * Pure rules for the History page (a log of meaningful things the user did).
 * No DOM, no storage - app.js owns those.
 *
 * It is fed by notifyActivity() in app.js, which already ignores autosaves,
 * timer ticks and sliders, so those never reach History either.
 *
 * Saved shape (state.history, newest first):
 *   [{ id, at, section, action, item }]
 *   - at      -> time in ms
 *   - section -> a key from ACTIVITY_SECTIONS ('assignments', 'notes', ...)
 *   - action  -> short wording, e.g. "Assignment created"
 *   - item    -> the affected item's title only (never file contents or notes)
 * Old saves and old backups have no `history` key, so everything has a default.
 */
import { ACTIVITY_SECTIONS } from './activity-rules.js';

export const HISTORY_MAX = 500;          // oldest entries fall off after this
export const HISTORY_DEDUPE_MS = 4000;   // the same event twice inside this window is one entry
export const HISTORY_RENDER_MAX = 200;   // rows drawn at once, keeps the page light

const SECTION_KEYS = new Set(ACTIVITY_SECTIONS.map(s => s.key));
const SECRET = /\b(token|secret|password|passcode|api[_-]?key|authorization|bearer)\b\s*[:=]?\s*\S+/gi;

const clean = (value, max) => {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(SECRET, '[hidden]');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export const sectionLabel = key => ACTIVITY_SECTIONS.find(s => s.key === key)?.label || 'Other';

/** Build one entry, or null when there is nothing meaningful to record. */
export function makeEntry({ section, action, item = '', at = Date.now(), id } = {}) {
  const act = clean(action, 80);
  if (!act) return null;
  return {
    id: id || `h${Number(at).toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    at: Number.isFinite(Number(at)) ? Number(at) : Date.now(),
    section: SECTION_KEYS.has(section) ? section : 'general',
    action: act,
    item: clean(item, 80),
  };
}

/** Keep only well-formed entries, newest first, capped. Safe for old data. */
export function normalizeHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const list = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object' || typeof e.id !== 'string' || seen.has(e.id)) continue;
    const entry = makeEntry(e);
    if (!entry) continue;
    entry.id = e.id;
    seen.add(entry.id);
    list.push(entry);
  }
  return list.sort((a, b) => b.at - a.at).slice(0, HISTORY_MAX);
}

/** New list with `entry` on top. A repeat of the newest identical entry inside the window is dropped. */
export function addEntry(list, entry, windowMs = HISTORY_DEDUPE_MS) {
  const current = Array.isArray(list) ? list : [];
  if (!entry) return current;
  const same = current.find(e => e.section === entry.section && e.action === entry.action && e.item === entry.item);
  if (same && Math.abs(entry.at - same.at) < windowMs) return current;
  return [entry, ...current].slice(0, HISTORY_MAX);
}

export const removeEntry = (list, id) => (Array.isArray(list) ? list : []).filter(e => e.id !== id);

/** Search (action, item, section name) plus an optional section filter ('all' = every section). */
export function filterHistory(list, { query = '', section = 'all' } = {}) {
  const q = String(query).trim().toLowerCase();
  return (Array.isArray(list) ? list : []).filter(e => {
    if (section !== 'all' && e.section !== section) return false;
    return !q || `${e.action} ${e.item} ${sectionLabel(e.section)}`.toLowerCase().includes(q);
  });
}

const startOfDay = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "Today", "Yesterday" or a short date, in the user's own time zone. */
export function dayLabel(at, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Groups already-sorted entries by calendar day: [{ label, items }]. */
export function groupByDay(list, now = Date.now()) {
  const groups = [];
  let lastKey = null;
  for (const e of list) {
    const key = startOfDay(e.at);
    if (key !== lastKey) { groups.push({ label: dayLabel(e.at, now), items: [] }); lastKey = key; }
    groups[groups.length - 1].items.push(e);
  }
  return groups;
}
