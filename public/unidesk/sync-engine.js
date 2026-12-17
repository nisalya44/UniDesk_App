// Pure merge logic for syncing one workspace between devices. No DOM, no storage, no network.
//
// Three-way merge: `base` is what both devices agreed on at the last sync, `local` is this device now,
// `remote` is the other device's latest. Per item (matched by id):
//   - changed on one side only            -> that change wins
//   - deleted on one side, untouched on the other -> deleted
//   - deleted on one side, edited on the other    -> the edit is kept
//   - edited on both sides                -> the newer side wins (whole item)

// State that only means something on the device that holds it.
export const LOCAL_ONLY_TOP = ['workspaceView', 'welcomePending', 'alertLog'];
export const LOCAL_ONLY_SETTINGS = ['remSeen', 'remFired', 'alertFired', 'alarmSnooze'];

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

/** JSON with sorted keys, so equal data always gives equal text. */
export function stable(v) {
  if (v === undefined) return 'undefined';
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
export const same = (a, b) => stable(a) === stable(b);

/** Copy of the workspace without the parts that stay on one device. */
export function syncable(state) {
  const out = structuredClone(state || {});
  for (const k of LOCAL_ONLY_TOP) delete out[k];
  if (isObj(out.settings)) for (const k of LOCAL_ONLY_SETTINGS) delete out.settings[k];
  return out;
}

/** The merged shared state, with this device's own local-only parts put back. */
export function withLocalOnly(current, shared) {
  const out = structuredClone(shared);
  for (const k of LOCAL_ONLY_TOP) if (k in (current || {})) out[k] = structuredClone(current[k]);
  out.settings = { ...(out.settings || {}) };
  for (const k of LOCAL_ONLY_SETTINGS) if (k in (current?.settings || {})) out.settings[k] = structuredClone(current.settings[k]);
  return out;
}

const keyed = (...lists) => lists.every(l => l === undefined || (Array.isArray(l) && l.every(x => isObj(x) && typeof x.id === 'string')));

function pick(b, l, r, newer) {
  if (same(l, r)) return l;
  if (same(l, b)) return r;
  if (same(r, b)) return l;
  return newer === 'local' ? l : r;
}

function mergeList(base = [], local = [], remote = [], newer) {
  const index = list => new Map(list.map(x => [x.id, x]));
  const bm = index(base), lm = index(local), rm = index(remote);
  const out = [], seen = new Set();
  for (const id of [...remote.map(x => x.id), ...local.map(x => x.id)]) {
    if (seen.has(id)) continue;
    seen.add(id);
    const b = bm.get(id), l = lm.get(id), r = rm.get(id);
    let item;
    if (l && r) item = pick(b, l, r, newer);
    else if (l) item = bm.has(id) && same(l, b) ? undefined : l;   // gone remotely: drop it unless edited here
    else item = bm.has(id) && same(r, b) ? undefined : r;          // gone locally: drop it unless edited there
    if (item !== undefined) out.push(item);
  }
  return out;
}

function mergeValue(b, l, r, newer, depth) {
  if (same(l, r)) return l;
  if (Array.isArray(l ?? r ?? b) && keyed(b, l, r)) return mergeList(b, l, r, newer);
  const plain = v => v === undefined || isObj(v);
  if (depth < 2 && plain(b) && plain(l) && plain(r) && (isObj(l) || isObj(r))) return mergeObject(b, l, r, newer, depth + 1);
  return pick(b, l, r, newer);
}

function mergeObject(base = {}, local = {}, remote = {}, newer, depth) {
  const out = {};
  for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const v = mergeValue(base?.[key], local?.[key], remote?.[key], newer, depth);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/** Merge two workspaces. `newer` says whose edit wins when both changed the same item. */
export function mergeStates(base, local, remote, { newer = 'remote' } = {}) {
  return mergeObject(syncable(base), syncable(local), syncable(remote), newer, 0);
}

/** Merge a plain { id: value } map, e.g. the stored-file index. Each value is compared whole. */
export function mergeMap(base = {}, local = {}, remote = {}, { newer = 'remote' } = {}) {
  return mergeObject(base, local, remote, newer, 2);
}

// PDF markup is a list of { key, ... } entries; merge it as a map keyed by `key`.
const toMap = list => Object.fromEntries((list || []).filter(e => typeof e?.key === 'string').map(e => [e.key, e]));
export function mergeMarks(base, local, remote, opts) {
  return Object.values(mergeMap(toMap(base), toMap(local), toMap(remote), opts));
}

const USER_LISTS = ['assignments', 'notes', 'files', 'media', 'events', 'exams', 'sessions', 'countdowns', 'lessons', 'studyTasks', 'focusLog', 'alarms'];
/** True when the workspace holds anything a person typed or added (a brand-new install does not). */
export function hasUserData(state, marks = []) {
  if (!state) return false;
  return USER_LISTS.some(k => Array.isArray(state[k]) && state[k].length) || (state.modules || []).length > 1 || marks.length > 0
    || !!state.examTimetable || (!!state.profile?.degree) || (!!state.profile?.university);
}

const LINKED = [...USER_LISTS];
const norm = c => String(c || '').replace(/\s/g, '').toUpperCase();
/** Two modules with the same code are the same module created on two devices: keep one and relink. */
export function dedupeModules(state) {
  const keep = new Map(), remap = new Map(), modules = [];
  for (const m of state.modules || []) {
    const code = norm(m.code);
    if (code && keep.has(code)) { remap.set(m.id, keep.get(code)); continue; }
    if (code) keep.set(code, m.id);
    modules.push(m);
  }
  if (!remap.size) return state;
  const fix = item => remap.has(item?.moduleId) ? { ...item, moduleId: remap.get(item.moduleId) } : item;
  const out = { ...state, modules };
  for (const k of LINKED) if (Array.isArray(out[k])) out[k] = out[k].map(fix);
  if (out.examTimetable?.entries) out.examTimetable = { ...out.examTimetable, entries: out.examTimetable.entries.map(fix) };
  return out;
}
