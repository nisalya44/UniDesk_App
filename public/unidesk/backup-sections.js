// Pure logic for selective backup / restore. No DOM, no storage, so it is easy to test.
// The "settings" section is the catch-all: any state key or setting added in the
// future lands there, so a full selection never drops data.

export const SECTIONS = [
  { id: 'profile', label: 'Profile & photos', hint: 'Name, degree, profile photo, dashboard emblem', keys: ['profile'], settings: ['emblem'] },
  { id: 'modules', label: 'Modules', hint: 'Years, semesters and archived modules', keys: ['modules'] },
  { id: 'assignments', label: 'Assignments', hint: 'Including attached files', keys: ['assignments'] },
  { id: 'notes', label: 'My Notes', hint: 'All your notes', keys: ['notes'] },
  { id: 'files', label: 'Resources & Files', hint: 'Uploaded files and links', keys: ['files'] },
  { id: 'media', label: 'Media Library', hint: 'Videos, pictures, online links and thumbnails', keys: ['media'] },
  { id: 'calendar', label: 'Timetable & Calendar', hint: 'Classes and events', keys: ['events'] },
  { id: 'countdowns', label: 'Countdowns', hint: 'Your countdowns', keys: ['countdowns'] },
  { id: 'exams', label: 'Exams & Results', hint: 'Results, exam timetable PDF, grading scale', keys: ['exams', 'examTimetable'], settings: ['gradeScale', 'examRem'] },
  { id: 'planner', label: 'Study Planner', hint: 'Sessions, lessons, tasks, focus log, goals', keys: ['sessions', 'lessons', 'studyTasks', 'focusLog', 'studyGoals', 'timerSettings'] },
  { id: 'reminders', label: 'Notifications & Reminders', hint: 'Reminders, sounds and alert history', keys: ['alarms', 'alertLog', 'audioTracks'], settings: ['alarm', 'alarmSnooze', 'alertFired', 'remSeen', 'remFired', 'reminders', 'notifSound', 'activity'] },
  { id: 'pdfMarks', label: 'PDF markup, notes, flashcards & quizzes', hint: 'Highlights, drawings, page notes, study notes, flashcards and quiz scores', keys: ['pdfMarks'] },
  { id: 'settings', label: 'Appearance & settings', hint: 'Theme, background image, preferences', keys: [], settings: [] },
];
export const SECTION_IDS = SECTIONS.map(s => s.id);

const keyOwner = new Map(SECTIONS.flatMap(s => s.keys.map(k => [k, s.id])));
const settingOwner = new Map(SECTIONS.flatMap(s => (s.settings || []).map(k => [k, s.id])));
export const sectionOfKey = key => keyOwner.get(key) || 'settings';
export const sectionOfSetting = key => settingOwner.get(key) || 'settings';

/** Copy of the state holding only the selected sections. */
export function pickSections(state, ids) {
  const want = new Set(ids), out = {}, settings = {};
  for (const [key, value] of Object.entries(state)) {
    if (key !== 'settings' && want.has(sectionOfKey(key))) out[key] = value;
  }
  for (const [key, value] of Object.entries(state.settings || {})) {
    if (want.has(sectionOfSetting(key))) settings[key] = value;
  }
  out.settings = settings;
  return out;
}

/** Which section owns each stored file (IndexedDB id -> section id). */
export function blobOwners(state) {
  const owners = new Map();
  for (const f of state.files || []) owners.set(f.id, 'files');
  for (const m of state.media || []) if (m.source === 'local') { owners.set(m.id, 'media'); owners.set(`${m.id}-thumb`, 'media'); }
  for (const a of state.assignments || []) for (const f of a.attachments || []) owners.set(f.id, 'assignments');
  for (const t of state.audioTracks || []) owners.set(`track-${t.id}`, 'reminders');
  if (state.examTimetable?.fileId) owners.set(state.examTimetable.fileId, 'exams');
  owners.set('timetable-pdf', 'exams');
  owners.set('alarm-sound', 'reminders');
  owners.set('notif-sound', 'reminders');
  owners.set('app-bg', 'settings');
  return owners;
}

export function selectRecords(state, records, ids) {
  const want = new Set(ids), owners = blobOwners(state);
  return records.filter(r => want.has(owners.get(r.id)));
}

export function countItems(state, id) {
  const section = SECTIONS.find(s => s.id === id);
  if (!section || id === 'profile' || id === 'settings') return null;
  return section.keys.reduce((n, k) => n + (Array.isArray(state[k]) ? state[k].length : 0), 0)
    + (id === 'exams' ? state.examTimetable?.entries?.length || 0 : 0);
}

/** Sections a backup can restore. Partial backups list theirs in the manifest. */
export function availableSections(state, listed = null) {
  if (listed) return SECTION_IDS.filter(id => listed.includes(id));
  const found = new Set(Object.keys(state).filter(k => k !== 'settings').map(sectionOfKey));
  for (const key of Object.keys(state.settings || {})) found.add(sectionOfSetting(key));
  return SECTION_IDS.filter(id => found.has(id));
}

const LINKED = ['assignments', 'notes', 'files', 'media', 'exams', 'events', 'sessions', 'countdowns', 'lessons', 'studyTasks', 'focusLog', 'alarms'];

// Module ids are random per installation, so reconnect broken links by module code.
function relinkModules(state, knownModules) {
  const modules = state.modules || [];
  const ids = new Set(modules.map(m => m.id));
  const byCode = new Map(modules.filter(m => m.code).map(m => [m.code, m.id]));
  const codeOf = new Map(knownModules.filter(m => m.code).map(m => [m.id, m.code]));
  let unlinked = 0;
  const fix = item => {
    if (!item?.moduleId || ids.has(item.moduleId)) return item;
    const match = byCode.get(codeOf.get(item.moduleId));
    if (match) return { ...item, moduleId: match };
    unlinked++;
    return item;
  };
  for (const key of LINKED) if (Array.isArray(state[key])) state[key] = state[key].map(fix);
  if (state.examTimetable?.entries) state.examTimetable = { ...state.examTimetable, entries: state.examTimetable.entries.map(fix) };
  return unlinked;
}

/**
 * Replace only the selected sections of `current` with those in `incoming`.
 * snapshot=true (zip backups): a value missing from the backup means "not set".
 * snapshot=false (old JSON backups): a missing value leaves yours alone.
 */
export function mergeSections(current, incoming, ids, { snapshot = true, moduleRefs = [], defaults = {} } = {}) {
  const want = new Set(ids);
  const state = structuredClone(current);
  const source = structuredClone(incoming);
  state.settings ||= {};
  const apply = (target, from, fallback, keys, owner) => {
    for (const key of keys) {
      if (!want.has(owner(key))) continue;
      if (key in from) target[key] = from[key];
      else if (snapshot) {
        if (key in fallback) target[key] = structuredClone(fallback[key]);
        else delete target[key];
      }
    }
  };
  const topKeys = new Set([...Object.keys(state), ...Object.keys(source)]);
  // Keep the screen you are on; the saved view is not user data.
  topKeys.delete('settings'); topKeys.delete('workspaceView');
  apply(state, source, defaults, topKeys, sectionOfKey);
  apply(state.settings, source.settings || {}, defaults.settings || {},
    new Set([...Object.keys(state.settings), ...Object.keys(source.settings || {})]), sectionOfSetting);

  const unlinked = relinkModules(state, [...moduleRefs, ...(current.modules || []), ...(incoming.modules || [])]);

  // Files to remove: ones the replaced sections used that nothing references any more.
  const after = blobOwners(state), stillUsed = new Set([
    ...(state.files || []).map(f => f.id),
    ...(state.media || []).filter(m => m.source === 'local').flatMap(m => [m.id, `${m.id}-thumb`]),
    ...(state.assignments || []).flatMap(a => (a.attachments || []).map(f => f.id)),
  ]);
  const deleteIds = [...blobOwners(current)]
    .filter(([id, owner]) => want.has(owner) && !stillUsed.has(id) && (id.startsWith('track-') ? !after.has(id) : true))
    .map(([id]) => id);
  return { state, deleteIds, unlinked };
}
