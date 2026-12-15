// Moves PDF markup AND study notes between their own localStorage entries and a backup.
// One entry per PDF: { key, items, notes }. Older backups have no `notes`; they still restore.
import { parseMarks } from './annot-rules.js';
import { parseNotes } from './study-rules.js';

const MARKS = 'pv-annot:', NOTES = 'pv-study:';
const keysOf = storage => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(k => k.startsWith(MARKS) || k.startsWith(NOTES));

/** [{ key, items, notes }] for every PDF that has markup or notes. */
export function collectPdfData(storage) {
  const by = new Map();
  for (const k of keysOf(storage)) {
    const marks = k.startsWith(MARKS), key = k.slice((marks ? MARKS : NOTES).length), raw = storage.getItem(k);
    const entry = by.get(key) || { key, items: [], notes: [] };
    if (marks) entry.items = parseMarks(raw); else entry.notes = parseNotes(raw);
    by.set(key, entry);
  }
  return [...by.values()].filter(e => e.items.length || e.notes.length);
}

/** Makes the stored markup and notes match the backup. On failure everything old is put back. */
export function replacePdfData(storage, list) {
  const old = keysOf(storage).map(k => [k, storage.getItem(k)]);
  const next = [];
  for (const e of list.filter(e => typeof e?.key === 'string')) {
    const items = parseMarks(JSON.stringify(e.items ?? [])), notes = parseNotes(JSON.stringify(e.notes ?? []));
    if (items.length) next.push([MARKS + e.key, JSON.stringify(items)]);
    if (notes.length) next.push([NOTES + e.key, JSON.stringify(notes)]);
  }
  const wipe = () => keysOf(storage).forEach(k => storage.removeItem(k));
  try { wipe(); for (const [k, v] of next) storage.setItem(k, v); }
  catch (error) { wipe(); for (const [k, v] of old) storage.setItem(k, v); throw error; }
}
