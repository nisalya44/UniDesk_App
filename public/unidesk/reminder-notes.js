/**
 * reminder-notes.js
 * ---------------------------------------------------------------------------
 * The student's personal note on a notification or reminder. No DOM.
 *
 * A note is found by the item's id ("ref"):
 *   al:<alarmId>          a reminder under "My reminders" (stored in alarm.note)
 *   ex:<entryId>:<lead>   an automatic exam reminder (stays put when the exam time is edited)
 *   c:<id> a:<id> e:<id>  a countdown, assignment or exam in the bell panel
 *   log:<id>              an alert that belongs to none of the above
 * Everything except alarms lives in state.reminderNotes[ref].
 * Saving a note touches the note only: never a time, title or type.
 */

export const MAX_NOTE = 2000;

const alarmFor = (state, ref) => (ref.startsWith('al:') ? (state.alarms || []).find((a) => `al:${a.id}` === ref) : null);

export const cleanNote = (text) => String(text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_NOTE);

export function getNote(state, ref) {
  const alarm = alarmFor(state, ref);
  return String((alarm ? alarm.note : state.reminderNotes?.[ref]) || '');
}

/** Add, change or (with empty text) clear a note. */
export function setNote(state, ref, text) {
  const note = cleanNote(text), alarm = alarmFor(state, ref);
  if (alarm) { alarm.note = note; return; }
  const notes = { ...(state.reminderNotes || {}) };
  if (note) notes[ref] = note; else delete notes[ref];
  state.reminderNotes = notes;
}
