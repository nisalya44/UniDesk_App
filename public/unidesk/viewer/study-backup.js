// Moves PDF markup, study notes, flashcards and quiz scores between their own localStorage entries and a backup.
// One entry per PDF: { key, items, notes, cards, quiz }. Older backups lack some of these; they still restore.
import { parseMarks } from './annot-rules.js';
import { parseNotes } from './study-rules.js';
import { parseCards } from './cards-rules.js';
import { parseResults } from './quiz-rules.js';

const PREFIX = { items: 'pv-annot:', notes: 'pv-study:', cards: 'pv-deck:', quiz: 'pv-quiz:' };
const PARSE = { items: parseMarks, notes: parseNotes, cards: parseCards, quiz: parseResults };
const kindOf = k => Object.keys(PREFIX).find(kind => k.startsWith(PREFIX[kind])) ?? null;
const keysOf = storage => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(k => kindOf(k));

/** [{ key, items, notes, cards, quiz }] for every PDF that has any of them. */
export function collectPdfData(storage) {
  const by = new Map();
  for (const k of keysOf(storage)) {
    const kind = kindOf(k), key = k.slice(PREFIX[kind].length);
    const entry = by.get(key) || { key, items: [], notes: [], cards: [], quiz: [] };
    entry[kind] = PARSE[kind](storage.getItem(k));
    by.set(key, entry);
  }
  return [...by.values()].filter(e => Object.keys(PREFIX).some(kind => e[kind].length));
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
