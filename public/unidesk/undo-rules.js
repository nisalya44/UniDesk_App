/**
 * undo-rules.js
 * ---------------------------------------------------------------------------
 * Pure rules for Undo / Redo of create, edit and delete changes.
 * No DOM, no storage - app.js owns those.
 *
 * How it works: after every save, app.js compares the current data with the
 * snapshot taken after the previous save. Each item that was added, edited or
 * removed becomes a small "change" ({ key, id, before, after, index }), and the
 * changes from one save become one undo step. Only the changed items are kept
 * (as JSON text), never a copy of the whole workspace, so steps stay small.
 *
 * Supported data: modules, assignments, notes, exams, timetable items,
 * countdowns, lessons, study tasks, study sessions, resources and media items.
 * Not supported (on purpose): settings, timers, focus log, alerts, profile and
 * the exam-timetable PDF - those are not simple create/edit/delete actions.
 */

export const UNDO_KEYS = ['modules', 'assignments', 'notes', 'exams', 'events', 'countdowns', 'lessons', 'studyTasks', 'sessions', 'files', 'media'];
export const UNDO_MAX_STEPS = 50;          // oldest step falls off after this many
export const UNDO_MAX_BYTES = 3_000_000;   // ...or when the saved text grows past this
export const UNDO_MERGE_MS = 1500;         // quick edits of the same item become one step
export const UNDO_BULK_LIMIT = 40;         // more items than this in one save = import/restore, not a user step
export const UNDO_GESTURE_MS = 5000;       // a save only counts as a user action shortly after a click/key/submit

const NOUN = { modules: 'module', assignments: 'assignment', notes: 'note', exams: 'exam', events: 'timetable item', countdowns: 'countdown', lessons: 'lesson', studyTasks: 'study task', sessions: 'study session', files: 'resource', media: 'media item' };

/* ---------- blobs (attachments / uploaded resources live outside the data) ---------- */

/** Ids of stored files that this item points at, so Undo never loses them. */
export function blobIdsOfItem(key, item) {
  const ids = [];
  if (!item || typeof item !== 'object') return ids;
  if (key === 'files' && item.id != null) ids.push(String(item.id));
  if (key === 'media' && item.source === 'local' && item.id != null) ids.push(String(item.id), `${item.id}-thumb`);
  if (Array.isArray(item.attachments)) for (const a of item.attachments) if (a && a.id != null) ids.push(String(a.id));
  return ids;
}

/* ---------- snapshots and changes ---------- */

/** { key: { ids: [...in order], json: Map(id -> JSON text) } } plus every blob id in use. */
export function snapshotOf(state, keys = UNDO_KEYS) {
  const snap = { keys: {}, blobs: new Set() };
  for (const key of keys) {
    const ids = [], json = new Map();
    for (const item of Array.isArray(state?.[key]) ? state[key] : []) {
      if (!item || typeof item !== 'object' || item.id == null) continue;
      let text;
      try { text = JSON.stringify(item); } catch { continue; }
      const id = String(item.id);
      if (json.has(id)) continue;
      ids.push(id); json.set(id, text);
      for (const b of blobIdsOfItem(key, item)) snap.blobs.add(b);
    }
    snap.keys[key] = { ids, json };
  }
  return snap;
}

const blobsOfText = (key, text) => {
  if (text == null || (key !== 'files' && key !== 'media' && !text.includes('"attachments"'))) return [];
  try { return blobIdsOfItem(key, JSON.parse(text)); } catch { return []; }
};

/** What was added, edited or removed between two snapshots. */
export function diffSnapshots(prev, next, keys = UNDO_KEYS) {
  const changes = [];
  for (const key of keys) {
    const p = prev?.keys?.[key] || { ids: [], json: new Map() };
    const n = next?.keys?.[key] || { ids: [], json: new Map() };
    p.ids.forEach((id, index) => {
      if (!n.json.has(id)) changes.push({ key, id, before: p.json.get(id), after: null, index });
    });
    n.ids.forEach((id, index) => {
      if (!p.json.has(id)) changes.push({ key, id, before: null, after: n.json.get(id), index });
      else if (p.json.get(id) !== n.json.get(id)) changes.push({ key, id, before: p.json.get(id), after: n.json.get(id), index });
    });
  }
  for (const c of changes) c.blobs = [...new Set([...blobsOfText(c.key, c.before), ...blobsOfText(c.key, c.after)])];
  return changes;
}

const kindOf = c => (c.before == null ? 'add' : c.after == null ? 'delete' : 'edit');
const titleOf = c => {
  try { const o = JSON.parse(c.after ?? c.before); return String(o.title || o.name || '').replace(/\s+/g, ' ').trim(); } catch { return ''; }
};

/** Short wording for the toast, e.g. "Delete assignment “Lab report”". */
export function labelFor(changes) {
  if (!changes.length) return 'Change';
  const VERB = { add: 'Add', edit: 'Edit', delete: 'Delete' };
  const primary = changes.find(c => c.key === 'modules') || changes[0];
  const kinds = new Set(changes.map(kindOf)), keys = new Set(changes.map(c => c.key));
  if (changes.length > 1 && kinds.size === 1 && keys.size === 1) return `${VERB[kindOf(primary)]} ${changes.length} ${NOUN[primary.key]}s`;
  const t = titleOf(primary);
  const base = `${VERB[kindOf(primary)]} ${NOUN[primary.key] || 'item'}${t ? ` “${t.length > 40 ? `${t.slice(0, 39)}…` : t}”` : ''}`;
  return changes.length > 1 ? `${base} (+${changes.length - 1} related)` : base;
}

/* ---------- applying a step ---------- */

const listOf = (state, key) => (Array.isArray(state[key]) ? state[key] : (state[key] = []));
const findIndex = (list, id) => list.findIndex(x => x && x.id != null && String(x.id) === id);
const insertAt = (list, item, index) => {
  const at = findIndex(list, String(item.id));
  if (at >= 0) { list[at] = item; return; }          // already there: replace, never duplicate
  list.splice(Math.max(0, Math.min(index, list.length)), 0, item);
};

/**
 * Applies one step to `state` in place. direction 'undo' puts the "before" side
 * back, 'redo' puts the "after" side back. Items that are no longer there are skipped.
 */
export function applyChanges(state, changes, direction) {
  const undo = direction === 'undo';
  const take = c => (undo ? c.before : c.after), leave = c => (undo ? c.after : c.before);
  let applied = 0;
  for (const c of changes) if (take(c) != null && leave(c) != null) {               // edits
    const list = listOf(state, c.key), at = findIndex(list, c.id);
    if (at >= 0) { list[at] = JSON.parse(take(c)); applied++; }
  }
  for (const c of changes) if (take(c) == null) {                                     // items that must disappear
    const list = listOf(state, c.key), at = findIndex(list, c.id);
    if (at >= 0) { list.splice(at, 1); applied++; }
  }
  const back = changes.filter(c => take(c) != null && leave(c) == null).sort((a, b) => a.index - b.index);
  for (const c of back) { insertAt(listOf(state, c.key), JSON.parse(take(c)), c.index); applied++; }   // in original order
  return applied;
}

/* ---------- the undo / redo stacks ---------- */

const sizeOf = e => e.changes.reduce((n, c) => n + (c.before ? c.before.length : 0) + (c.after ? c.after.length : 0), 0);
const sameEditTarget = (a, b) => a.changes.length === 1 && b.changes.length === 1 && a.changes[0].key === b.changes[0].key && a.changes[0].id === b.changes[0].id && kindOf(a.changes[0]) === 'edit' && kindOf(b.changes[0]) === 'edit';

export function createUndoManager({ maxSteps = UNDO_MAX_STEPS, maxBytes = UNDO_MAX_BYTES, mergeMs = UNDO_MERGE_MS } = {}) {
  let undoList = [], redoList = [];
  const trim = () => {
    let bytes = undoList.reduce((n, e) => n + sizeOf(e), 0);
    while (undoList.length > maxSteps || (bytes > maxBytes && undoList.length > 0)) bytes -= sizeOf(undoList.shift());
  };
  return {
    /** Adds a step. Returns false when it was too big to keep. */
    record(entry) {
      if (!entry || !entry.changes?.length) return false;
      if (sizeOf(entry) > maxBytes) { undoList = []; redoList = []; return false; }
      redoList = [];                                                    // a new action ends the redo chain
      const last = undoList[undoList.length - 1];
      if (last && sameEditTarget(last, entry) && entry.at - last.at < mergeMs) {
        last.changes = [{ ...last.changes[0], after: entry.changes[0].after, blobs: [...new Set([...last.changes[0].blobs || [], ...entry.changes[0].blobs || []])] }];
        last.at = entry.at;
        if (last.changes[0].before === last.changes[0].after) undoList.pop();   // edited and put back: nothing to undo
      } else undoList.push(entry);
      trim();
      return true;
    },
    undo() { const e = undoList.pop(); if (e) redoList.push(e); return e || null; },
    redo() { const e = redoList.pop(); if (e) undoList.push(e); return e || null; },
    clear() { undoList = []; redoList = []; },
    get undoCount() { return undoList.length; },
    get redoCount() { return redoList.length; },
    get bytes() { return undoList.reduce((n, e) => n + sizeOf(e), 0) + redoList.reduce((n, e) => n + sizeOf(e), 0); },
    /** Stored-file ids that some step may still need. */
    blobIds() { return new Set([...undoList, ...redoList].flatMap(e => e.changes.flatMap(c => c.blobs || []))); },
  };
}

/* ---------- keyboard ---------- */

/** 'undo' | 'redo' | null for a keydown event. Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z (Cmd on a Mac). */
export function shortcutAction(e) {
  if (!e || !(e.ctrlKey || e.metaKey) || e.altKey || typeof e.key !== 'string') return null;
  const key = e.key.toLowerCase();
  if (key === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !e.shiftKey) return 'redo';
  return null;
}

/** True where the browser's own text undo must keep working (inputs, text areas, editable text). */
export function isEditableTarget(t) {
  if (!t) return false;
  if (t.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(String(t.tagName || '').toUpperCase());
}
