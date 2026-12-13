/**
 * activity-rules.js
 * ---------------------------------------------------------------------------
 * Pure rules for "app activity" notifications (create / edit / delete news
 * from Assignments, Notes, Exams, Planner, Files, Profile, Settings, Backups).
 * No DOM, no saved data - app.js owns those.
 *
 * Saved shape (state.settings.activity):
 *   { inApp: true, desktop: false, sections: { assignments: true, ... } }
 *   - inApp    -> show the short pop-up inside UniDesk
 *   - desktop  -> also send a Windows (OS) notification
 *   - sections -> one on/off switch per part of the app
 * Old backups have no `activity` key, so every field has a safe default.
 */

/** Order = order of the switches on the Notifications & Reminders page. */
export const ACTIVITY_SECTIONS = [
  { key: 'assignments', label: 'Assignments', hint: 'Added, edited, deleted' },
  { key: 'notes', label: 'My Notes', hint: 'Added, edited, deleted' },
  { key: 'exams', label: 'Exams & Results', hint: 'Added, edited, deleted' },
  { key: 'planner', label: 'Study Planner', hint: 'Sessions, tasks, completed work, smart plans' },
  { key: 'files', label: 'Resources & Files', hint: 'Uploaded or removed' },
  { key: 'media', label: 'Media Library', hint: 'Videos, pictures and links added, edited, removed' },
  { key: 'general', label: 'Modules, timetable & countdowns', hint: 'Added, edited, deleted' },
  { key: 'profile', label: 'Profile', hint: 'Details and photos' },
  { key: 'settings', label: 'Settings', hint: 'Theme, start page, grading scale, resets' },
  { key: 'backups', label: 'Backups', hint: 'Exported or restored' },
];

export const ACTIVITY_DEDUPE_MS = 4000;

/** Fill in anything missing so old saved data and old backups keep working. */
export function normalizeActivityCfg(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const saved = r.sections && typeof r.sections === 'object' ? r.sections : {};
  const sections = {};
  for (const s of ACTIVITY_SECTIONS) sections[s.key] = saved[s.key] !== false;   // on unless switched off
  return { inApp: r.inApp !== false, desktop: r.desktop === true, sections };
}

/** Which channels should show a message for this section? */
export function activityChannels(cfg, section) {
  const c = normalizeActivityCfg(cfg);
  if (!c.sections[section]) return { inApp: false, desktop: false };
  return { inApp: c.inApp, desktop: c.desktop };
}

/**
 * Remembers what was just announced so the same event is not shown twice
 * (double clicks, a handler that runs twice, edit + re-save in a few seconds).
 * allow(key, now) -> true the first time, false for repeats inside the window.
 */
export function createDeduper(windowMs = ACTIVITY_DEDUPE_MS) {
  const seen = new Map();
  return {
    allow(key, now = Date.now()) {
      for (const [k, at] of seen) if (now - at >= windowMs) seen.delete(k);
      if (seen.has(key)) return false;
      seen.set(key, now);
      return true;
    },
    clear() { seen.clear(); },
  };
}

/** "Assignment created" / "Note deleted" - one wording for every section. */
export function activityTitle(label, verb) {
  return `${label} ${verb}`;
}
