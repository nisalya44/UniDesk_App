// Which PDFs were open the last time, so UniDesk can bring them back. Only a file's id and name are kept (never the file itself),
// and only files that live in the workspace: a PDF dragged in from elsewhere cannot be found again.
const KEY = 'pv-session', MAX = 20;
const valid = t => t && t.id != null && typeof t.name === 'string';
const empty = () => ({ tabs: [], active: null });

export function loadSession(storage) {
  try {
    const v = JSON.parse(storage.getItem(KEY));
    if (!v || typeof v !== 'object' || Array.isArray(v) || !Array.isArray(v.tabs)) return empty();
    const tabs = v.tabs.filter(valid).slice(0, MAX).map(t => ({ id: t.id, name: t.name }));
    return { tabs, active: tabs.some(t => t.id === v.active) ? v.active : null };
  } catch { return empty(); }
}
/** Remembers the open tabs (and which one is in front). An empty list forgets the session. */
export function saveSession(storage, tabs, active = null) {
  try {
    const list = tabs.filter(valid).slice(0, MAX).map(t => ({ id: t.id, name: t.name }));
    if (!list.length) return clearSession(storage);
    storage.setItem(KEY, JSON.stringify({ tabs: list, active: list.some(t => t.id === active) ? active : null }));
  } catch { /* storage full or blocked */ }
}
export function clearSession(storage) { try { storage.removeItem?.(KEY); } catch { /* blocked */ } }

/**
 * What to bring back: last session's tabs first, then pinned PDFs that were not among them, without repeats.
 * `usable(id)` says whether the file still exists in the workspace. The tab that was in front goes last, so it ends up in front again.
 */
export function planRestore(pins, session, usable) {
  const seen = new Set(), list = [];
  for (const t of [...session.tabs, ...pins]) {
    if (!usable(t.id) || seen.has(t.id)) continue;
    seen.add(t.id); list.push({ id: t.id, name: t.name });
  }
  const at = list.findIndex(t => t.id === session.active);
  if (at >= 0 && at < list.length - 1) list.push(...list.splice(at, 1));
  return { list, fromSession: session.tabs.some(t => usable(t.id)) };
}
