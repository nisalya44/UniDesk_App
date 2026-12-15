// Pinned PDFs are remembered across restarts so the viewer can bring them back.
// Only the file's id and name are stored; the file itself stays in the workspace.
const KEY = 'pv-pinned';

export function loadPins(storage) {
  try {
    const list = JSON.parse(storage.getItem(KEY));
    return Array.isArray(list) ? list.filter(p => p && p.id != null && typeof p.name === 'string').slice(0, 20) : [];
  } catch { return []; }
}
export function savePins(storage, list) { try { storage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ } }
export const isPinned = (list, id) => list.some(p => p.id === id);
export const togglePin = (list, item) => isPinned(list, item.id) ? list.filter(p => p.id !== item.id) : [...list, { id: item.id, name: item.name }];
