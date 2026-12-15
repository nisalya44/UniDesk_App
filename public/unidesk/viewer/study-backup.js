// Moves PDF markup, study notes and flashcards between their own localStorage entries and a backup.
// One entry per PDF: { key, items, notes, cards }. Older backups lack `notes` and/or `cards`; they still restore.
import { parseMarks } from './annot-rules.js';
import { parseNotes } from './study-rules.js';
import { parseCards } from './cards-rules.js';

const MARKS = 'pv-annot:', NOTES = 'pv-study:', CARDS = 'pv-deck:';
const kindOf = k => k.startsWith(MARKS) ? 'items' : k.startsWith(NOTES) ? 'notes' : k.startsWith(CARDS) ? 'cards' : null;
const PREFIX = { items: MARKS, notes: NOTES, cards: CARDS }, PARSE = { items: parseMarks, notes: parseNotes, cards: parseCards };
const keysOf = storage => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(k => kindOf(k));

/** [{ key, items, notes, cards }] for every PDF that has markup, notes or cards. */
export function collectPdfData(storage) {
  const by = new Map();
  for (const k of keysOf(storage)) {
    const kind = kindOf(k), key = k.slice(PREFIX[kind].length);
    const entry = by.get(key) || { key, items: [], notes: [], cards: [] };
    entry[kind] = PARSE[kind](storage.getItem(k));
    by.set(key, entry);
  }
  return [...by.values()].filter(e => e.items.length || e.notes.length || e.cards.length);
}

/** Makes the stored data match the backup. On failure everything old is put back. */
export function replacePdfData(storage, list) {
  const old = keysOf(storage).map(k => [k, storage.getItem(k)]);
  const next = [];
  for (const e of list.filter(e => typeof e?.key === 'string')) {
    for (const kind of Object.keys(PREFIX)) {
      const good = PARSE[kind](JSON.stringify(e[kind] ?? []));
      if (good.length) next.push([PREFIX[kind] + e.key, JSON.stringify(good)]);
    }
  }
  const wipe = () => keysOf(storage).forEach(k => storage.removeItem(k));
  try { wipe(); for (const [k, v] of next) storage.setItem(k, v); }
  catch (error) { wipe(); for (const [k, v] of old) storage.setItem(k, v); throw error; }
}
