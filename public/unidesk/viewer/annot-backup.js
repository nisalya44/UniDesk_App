// Moves PDF markup between its own localStorage entries and a backup. Viewer positions and pins are not touched.
import { parseMarks } from './annot-rules.js';

const PREFIX = 'pv-annot:';
const keysOf = storage => Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(k => k.startsWith(PREFIX));

/** [{ key, items }], one entry per PDF that has markup. */
export const collectMarks = storage => keysOf(storage)
  .map(k => ({ key: k.slice(PREFIX.length), items: parseMarks(storage.getItem(k)) }))
  .filter(e => e.items.length);

/** Makes the stored markup match the backup. On failure the old markup is put back. */
export function replaceMarks(storage, list) {
  const old = keysOf(storage).map(k => [k, storage.getItem(k)]);
  const next = list.filter(e => typeof e?.key === 'string').map(e => [PREFIX + e.key, parseMarks(JSON.stringify(e.items))]).filter(e => e[1].length);
  const wipe = () => keysOf(storage).forEach(k => storage.removeItem(k));
  try { wipe(); for (const [k, items] of next) storage.setItem(k, JSON.stringify(items)); }
  catch (error) { wipe(); for (const [k, v] of old) storage.setItem(k, v); throw error; }
}
