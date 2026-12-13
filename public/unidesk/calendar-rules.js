// Calendar and timetable entries. No DOM, no storage.
// Entries are worked out from the saved items every time and never stored, so
// creating, editing or deleting an item is reflected at once and cannot duplicate.
import { occurrenceOn, localISO } from './alarm-rules.js';

export const CAL_TYPES = {
  exam: { label: 'Exam', color: '#b194ff' },
  event: { label: 'Class / event', color: '#6d9aff' },
  study: { label: 'Study session', color: '#5ccbbd' },
  assignment: { label: 'Assignment', color: '#e7af6b' },
  studyTask: { label: 'To-Do', color: '#c3e06a' },
  reminder: { label: 'Reminder', color: '#f08aa0' },
  countdown: { label: 'Countdown', color: '#5ccfff' },
};

export const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return localISO(d); };
export const weekDates = iso => {
  const monday = addDays(iso, -((new Date(`${iso}T12:00:00`).getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
};

/** Every entry dated from `from` to `to` (both included), in day and time order. */
export function calendarEntries(state, from, to) {
  const out = [], byRef = new Map();
  const add = (type, item, date, fields) => {
    if (!date) return;
    byRef.set(`${type}:${item.id}`, date);
    if (date >= from && date <= to) out.push({ key: `${type}:${item.id}:${date}`, type, id: item.id, date, start: '', end: '', done: false, moduleId: item.moduleId || '', title: item.title || item.name || CAL_TYPES[type].label, ...fields });
  };
  for (const e of state.exams || []) add('exam', e, e.date, { title: e.name || 'Exam', start: e.time || '', end: e.endTime || '' });
  for (const e of state.events || []) add('event', e, e.date, { start: e.startTime || '', end: e.endTime || '' });
  for (const s of state.sessions || []) add('study', s, s.date, { start: s.startTime || '', end: s.endTime || '', done: !!s.completed });
  for (const a of state.assignments || []) add('assignment', a, a.dueDate, { done: ['Completed', 'Submitted'].includes(a.status) });
  for (const t of state.studyTasks || []) add('studyTask', t, t.deadline, { done: !!t.completed });

  // Repeating reminders are expanded over the visible range only.
  for (const alarm of state.alarms || []) {
    // A one-off reminder stays on its day after it has been switched off.
    const probe = alarm.date ? { ...alarm, enabled: true } : alarm;
    for (let date = alarm.date || from; date <= to; date = addDays(date, 1)) {
      if (date >= from && occurrenceOn(probe, new Date(`${date}T12:00:00`)) !== null) add('reminder', alarm, date, { start: alarm.time, done: !alarm.enabled });
      if (alarm.date) break;
    }
  }

  // A countdown linked to an item on the same day would show that day twice.
  for (const c of state.countdowns || []) {
    if (c.targetId && byRef.get(c.targetId) === c.date) continue;
    add('countdown', c, c.date, { start: c.time || '' });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

/** Hour rows for the timetable: 08–17, widened to fit anything earlier or later. */
export function hourRows(entries) {
  const hours = entries.filter(e => e.start).map(e => Number(e.start.slice(0, 2)));
  const first = Math.min(8, ...hours), last = Math.max(17, ...hours);
  return Array.from({ length: last - first + 1 }, (_, i) => String(first + i).padStart(2, '0'));
}
