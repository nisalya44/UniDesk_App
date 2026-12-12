/**
 * exam-rules.js
 * ---------------------------------------------------------------------------
 * Pure rules (no DOM, no saved data) for the exam timetable:
 *
 *   examWindow()      when does one exam start and end?
 *   examStatus()      is it upcoming / today / live / done?
 *   timetablePhase()  where is the student in the WHOLE timetable?
 *                     (not started, between exams, last exam over, all done)
 *   examReminderPlan() the full list of automatic reminders for every exam
 *
 * An "entry" is one row of the student's exam timetable:
 *   { id, moduleId, title, date:'YYYY-MM-DD', time:'HH:MM', endTime:'HH:MM',
 *     venue, enabled }
 * Only entries with enabled === true count ("I am sitting this exam").
 *
 * Because everything is a plain function of (entries, now) it is easy to test
 * and to change: edit a message or a lead time here and every screen follows.
 */

/** The whole timetable counts as finished from this local hour on the day of the last enabled exam. */
export const OVER_HOUR = 19;
/** Exam length used when a timetable shows only a start time. */
export const DEFAULT_EXAM_MINUTES = 120;

const pad2 = (n) => String(n).padStart(2, '0');
/** Local Date from "YYYY-MM-DD" + "HH:MM". */
const at = (date, hhmm = '09:00') => new Date(`${date}T${hhmm || '09:00'}:00`);
const addDays = (date, n) => { const d = new Date(`${date}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const clock = (hhmm) => (hhmm ? new Date(`2000-01-01T${hhmm}:00`).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '');
const dayLabel = (date) => new Date(`${date}T00:00:00`).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });

/* ------------------------------------------------------------------ */
/* One exam                                                            */
/* ------------------------------------------------------------------ */

/** Start and end (as Date objects) of an exam. */
export function examWindow(entry) {
  const start = at(entry.date, entry.time || '09:00');
  let end = entry.endTime ? at(entry.date, entry.endTime) : new Date(start.getTime() + DEFAULT_EXAM_MINUTES * 60000);
  if (end <= start) end = new Date(start.getTime() + DEFAULT_EXAM_MINUTES * 60000);   // bad end time -> default length
  return { start, end };
}

/** 'upcoming' | 'today' | 'live' | 'done' */
export function examStatus(entry, now = Date.now()) {
  const { start, end } = examWindow(entry);
  if (now >= end.getTime()) return 'done';
  if (now >= start.getTime()) return 'live';
  const todayISO = (() => { const d = new Date(now); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; })();
  return entry.date === todayISO ? 'today' : 'upcoming';
}

/* ------------------------------------------------------------------ */
/* The whole timetable                                                 */
/* ------------------------------------------------------------------ */

const enabledSorted = (entries) =>
  entries.filter((e) => e.enabled && e.date).sort((a, b) => examWindow(a).start - examWindow(b).start);

/**
 * The moment the student's exam period is over:
 * 7 PM (OVER_HOUR) on the date of the LAST enabled exam - or the end of that exam if it finishes later.
 * @returns {Date|null} null when no exam is switched on
 */
export function allOverTime(entries, overHour = OVER_HOUR) {
  const list = enabledSorted(entries);
  if (!list.length) return null;
  const last = list[list.length - 1];
  const sevenPm = at(last.date, `${pad2(overHour)}:00`);
  const lastEnd = list.reduce((m, e) => Math.max(m, examWindow(e).end.getTime()), 0);
  return new Date(Math.max(sevenPm.getTime(), lastEnd));
}

/**
 * Where is the student in the timetable right now?
 * @returns {{phase:'none'|'upcoming'|'live'|'between'|'lastOver'|'allDone',
 *            current:object|null, next:object|null, lastEnded:object|null,
 *            doneAt:Date|null, total:number, finished:number}}
 *
 *  none      no exam is switched on
 *  upcoming  nothing has been written yet
 *  live      an exam is being written right now           -> current
 *  between   at least one exam is over and another is coming -> lastEnded + next
 *  lastOver  the last exam has ended but it is not 7 PM yet
 *  allDone   it is past 7 PM on the last exam day (timetable complete)
 */
export function timetablePhase(entries, now = Date.now(), overHour = OVER_HOUR) {
  const list = enabledSorted(entries);
  const base = { current: null, next: null, lastEnded: null, doneAt: allOverTime(entries, overHour), total: list.length, finished: 0 };
  if (!list.length) return { phase: 'none', ...base };

  base.finished = list.filter((e) => examWindow(e).end.getTime() <= now).length;
  base.current = list.find((e) => { const w = examWindow(e); return now >= w.start.getTime() && now < w.end.getTime(); }) || null;
  base.next = list.find((e) => examWindow(e).start.getTime() > now) || null;
  const ended = list.filter((e) => examWindow(e).end.getTime() <= now);
  base.lastEnded = ended.length ? ended[ended.length - 1] : null;

  if (now >= base.doneAt.getTime()) return { phase: 'allDone', ...base };
  if (base.current) return { phase: 'live', ...base };
  if (base.lastEnded && base.next) return { phase: 'between', ...base };
  if (base.lastEnded && !base.next) return { phase: 'lastOver', ...base };
  return { phase: 'upcoming', ...base };
}

/* ------------------------------------------------------------------ */
/* Automatic reminders                                                 */
/* ------------------------------------------------------------------ */

/**
 * Every kind of automatic exam reminder. `on` = default for new users.
 * To add a new one: add a line here and a matching case in `buildReminder` below.
 */
export const EXAM_LEADS = [
  { key: 'w1', label: '1 week before', hint: '9:00 AM, seven days before', on: true },
  { key: 'd3', label: '3 days before', hint: '9:00 AM, three days before', on: true },
  { key: 'd1', label: 'The evening before', hint: '8:00 PM the day before', on: true },
  { key: 'h3', label: '3 hours before', hint: 'Morning-of heads-up', on: true },
  { key: 'h1', label: '1 hour before', hint: 'Last checks', on: true },
  { key: 'm15', label: '15 minutes before', hint: 'Time to head to the hall', on: true },
  { key: 'start', label: 'When it starts', hint: 'Exam starting now', on: true },
  { key: 'end', label: 'When it ends', hint: 'Exam finished + what is next', on: true },
  { key: 'over', label: 'All exams over (after 7 PM)', hint: 'Shown after your last exam day', on: true },
];

/** Default on/off map for the reminder types. */
export const defaultExamLeads = () => Object.fromEntries(EXAM_LEADS.map((l) => [l.key, l.on]));

/** Short "Thursday, 3 December · 9:00 AM – 11:00 AM · Hall A" description. */
export function describeExam(entry) {
  const t = entry.time ? `${clock(entry.time)}${entry.endTime ? ' – ' + clock(entry.endTime) : ''}` : '';
  return [dayLabel(entry.date), t, entry.venue].filter(Boolean).join(' · ');
}

/** Turn one (entry, lead) pair into a timestamp + the text to show. */
function buildReminder(lead, entry, next) {
  const { start, end } = examWindow(entry);
  const name = entry.title;
  const when = describeExam(entry);
  const venue = entry.venue ? ` in ${entry.venue}` : '';
  const ms = start.getTime();
  switch (lead) {
    case 'w1': return { at: at(addDays(entry.date, -7), '09:00').getTime(), title: `One week to ${name}`, body: `${when}. Make a revision plan: list the topics and tick them off.` };
    case 'd3': return { at: at(addDays(entry.date, -3), '09:00').getTime(), title: `3 days to ${name}`, body: `${when}. Time for past papers and one more revision round.` };
    case 'd1': return { at: at(addDays(entry.date, -1), '20:00').getTime(), title: `Tomorrow: ${name}`, body: `${when}. Pack your ID, pens and calculator, then get an early night.` };
    case 'h3': return { at: ms - 3 * 3600000, title: `${name} today`, body: `Starts at ${clock(entry.time)}${venue}. Have a light meal and plan your journey.` };
    case 'h1': return { at: ms - 3600000, title: `${name} in 1 hour`, body: `Check your ID, stationery and exam hall${venue}.` };
    case 'm15': return { at: ms - 15 * 60000, title: `${name} in 15 minutes`, body: `Head to ${entry.venue || 'the exam hall'} now. Good luck! 🍀` };
    case 'start': return { at: ms, title: `${name} is starting now`, body: 'Stay calm and read every question first. You have got this! 💪' };
    case 'end': return {
      at: end.getTime(), title: `${name} exam is over ✓`,
      body: next ? `Well done! Next: ${next.title} on ${dayLabel(next.date)}${next.time ? ' at ' + clock(next.time) : ''}.` : 'Well done! That was your last exam.',
    };
    default: return null;
  }
}

/**
 * The complete schedule of automatic exam reminders.
 * @param {Array<object>} entries  timetable entries (only `enabled` ones are used)
 * @param {Record<string,boolean>} [leads]  which reminder types are switched on (see EXAM_LEADS)
 * @returns {Array<{key:string, at:number, kind:string, entryId:string, title:string, body:string}>} sorted by time
 *
 * `key` is unique and stable ("ex:<entryId>:<lead>") - the app stores fired keys so
 * a reminder never rings twice, even after restoring a backup.
 */
export function examReminderPlan(entries, leads = defaultExamLeads()) {
  const list = enabledSorted(entries);
  const out = [];
  list.forEach((entry, i) => {
    for (const { key } of EXAM_LEADS) {
      if (key === 'over' || leads[key] === false) continue;
      const r = buildReminder(key, entry, list[i + 1] || null);
      if (r) out.push({ key: `ex:${entry.id}:${key}`, kind: key, entryId: entry.id, ...r });
    }
  });
  const done = allOverTime(entries);
  if (done && leads.over !== false) {
    const last = list[list.length - 1];
    out.push({
      key: `ex:over:${last.date}`, kind: 'over', entryId: last.id, at: done.getTime(),
      title: '🎉 All your exams are over!',
      body: `Your exam timetable is complete (${list.length} exam${list.length > 1 ? 's' : ''}). Enjoy a well-earned rest.`,
    });
  }
  return out.sort((a, b) => a.at - b.at);
}
