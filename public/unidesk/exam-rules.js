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
 *   validateCustomLead() / normalizeCustomLeads() / describeLead()
 *                     the student's own "N minutes/hours/days/weeks before" reminders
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

/* ------------------------------------------------------------------ */
/* Custom lead times ("2 hours before", "10 days before", ...)         */
/* ------------------------------------------------------------------ */

/**
 * A custom lead time is stored as { id, amount, unit, enabled } and nothing else.
 * It only says HOW EARLY to remind - it has nothing to do with how long the alarm sound plays.
 */
export const CUSTOM_LEAD_UNITS = { minute: 1, hour: 60, day: 1440, week: 10080 };
/** Longest lead time allowed (12 weeks, in minutes) and the most custom lead times a student can keep. */
export const MAX_CUSTOM_LEAD_MINUTES = 12 * 10080;
export const MAX_CUSTOM_LEADS = 12;
/** Built-in reminders that sit an exact distance before the start. A custom lead may not repeat these. */
const BUILTIN_OFFSETS = { h3: 180, h1: 60, m15: 15 };

/** How many minutes before the start a custom lead rings; NaN when it is not a usable lead. */
export function leadMinutes(lead) {
  const per = CUSTOM_LEAD_UNITS[lead?.unit];
  const amount = Number(lead?.amount);
  return per && Number.isInteger(amount) && amount > 0 ? amount * per : NaN;
}

/** "15 minutes before", "1 hour before", "2 weeks before". */
export function describeLead(lead) {
  const n = Number(lead.amount);
  return `${n} ${lead.unit}${n === 1 ? '' : 's'} before`;
}

/**
 * Check one custom lead before it is saved.
 * @param {{amount:any, unit:string}} input
 * @param {Array<object>} existing  the custom leads already saved
 * @param {string|null} [ignoreId]  id of the lead being edited (it may not clash with itself)
 * @returns {{ok:true, lead:{amount:number, unit:string}} | {ok:false, error:string}}
 */
export function validateCustomLead(input, existing = [], ignoreId = null) {
  const unit = String(input?.unit || '');
  const amount = Number(input?.amount);
  if (!CUSTOM_LEAD_UNITS[unit]) return { ok: false, error: 'Choose minutes, hours, days or weeks.' };
  if (!Number.isInteger(amount) || amount < 1) return { ok: false, error: 'Enter a whole number of 1 or more.' };
  const minutes = amount * CUSTOM_LEAD_UNITS[unit];
  if (minutes > MAX_CUSTOM_LEAD_MINUTES) return { ok: false, error: 'Reminders can be at most 12 weeks before an exam.' };
  const builtIn = Object.keys(BUILTIN_OFFSETS).find((k) => BUILTIN_OFFSETS[k] === minutes);
  if (builtIn) return { ok: false, error: `That is the same as the built-in “${EXAM_LEADS.find((l) => l.key === builtIn).label}” reminder. Switch that one on instead.` };
  const others = existing.filter((l) => l.id !== ignoreId);
  if (others.some((l) => leadMinutes(l) === minutes)) return { ok: false, error: 'You already have a custom reminder for that time.' };
  if (!ignoreId && others.length >= MAX_CUSTOM_LEADS) return { ok: false, error: `You can keep up to ${MAX_CUSTOM_LEADS} custom reminders.` };
  return { ok: true, lead: { amount, unit } };
}

/**
 * Clean whatever is saved (or restored from an old backup) into a safe list:
 * invalid entries are dropped, repeats of the same time are collapsed (first one wins),
 * unknown fields - for example anything about sound - are removed.
 */
export function normalizeCustomLeads(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const minutes = leadMinutes(item);
    if (!Number.isFinite(minutes) || minutes > MAX_CUSTOM_LEAD_MINUTES || seen.has(minutes)) continue;
    seen.add(minutes);
    out.push({ id: typeof item.id === 'string' && item.id ? item.id : `c${minutes}`, amount: Number(item.amount), unit: item.unit, enabled: item.enabled !== false });
    if (out.length >= MAX_CUSTOM_LEADS) break;
  }
  return out;
}

/** The moment a custom lead rings for one exam. Days and weeks keep the same clock time across clock changes. */
function customLeadTime(start, lead) {
  if (lead.unit === 'day' || lead.unit === 'week') {
    const d = new Date(start);
    d.setDate(d.getDate() - lead.amount * (lead.unit === 'week' ? 7 : 1));
    return d.getTime();
  }
  return start.getTime() - leadMinutes(lead) * 60000;
}

/** How late a custom reminder may still be shown (same idea as the built-in ones). */
export function customGraceMs(minutes) {
  return minutes <= 15 ? 10 * 60000 : minutes <= 180 ? 20 * 60000 : 6 * 3600000;
}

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
 * @param {Array<object>} [customLeads]  the student's own lead times (see normalizeCustomLeads); only `enabled` ones count
 * @returns {Array<{key:string, at:number, kind:string, entryId:string, title:string, body:string, graceMs?:number}>} sorted by time
 *
 * `key` is unique and stable ("ex:<entryId>:<lead>", or "ex:<entryId>:c<minutes>" for a custom lead) -
 * the app stores when each key fired, so a reminder never rings twice for the same time, even after
 * restoring a backup. Editing the exam moves `at`, which makes the reminder due again (see isHandled).
 * A custom reminder is left out when a reminder for the same exam already rings at the same moment.
 */
export function examReminderPlan(entries, leads = defaultExamLeads(), customLeads = []) {
  const list = enabledSorted(entries);
  const custom = normalizeCustomLeads(customLeads).filter((l) => l.enabled);
  const out = [];
  list.forEach((entry, i) => {
    const taken = new Set();
    for (const { key } of EXAM_LEADS) {
      if (key === 'over' || leads[key] === false) continue;
      const r = buildReminder(key, entry, list[i + 1] || null);
      if (r) { out.push({ key: `ex:${entry.id}:${key}`, kind: key, entryId: entry.id, ...r }); taken.add(r.at); }
    }
    const { start } = examWindow(entry);
    for (const lead of custom) {
      const at = customLeadTime(start, lead);
      if (taken.has(at)) continue;                 // same moment as another reminder for this exam: show it once
      taken.add(at);
      const minutes = leadMinutes(lead);
      const venue = entry.venue ? ` in ${entry.venue}` : '';
      out.push({
        key: `ex:${entry.id}:c${minutes}`, kind: 'custom', entryId: entry.id, at, graceMs: customGraceMs(minutes),
        title: `${entry.title} in ${describeLead(lead).replace(' before', '')}`,
        body: `${describeExam(entry)}.${entry.time ? ` Starts at ${clock(entry.time)}${venue}.` : ''}`,
      });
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

/* ------------------------------------------------------------------ */
/* Deciding what rings now                                             */
/* ------------------------------------------------------------------ */

/** How late (after its time) a built-in reminder may still be shown. Older ones are skipped silently. */
const BUILTIN_GRACE_MS = { w1: 6 * 3600000, d3: 6 * 3600000, d1: 6 * 3600000, h3: 20 * 60000, h1: 20 * 60000, m15: 10 * 60000, start: 10 * 60000, end: 6 * 3600000, over: 6 * 3600000 };
export const reminderGraceMs = (item) => item.graceMs ?? BUILTIN_GRACE_MS[item.kind] ?? 3600000;

/**
 * Has this reminder already been dealt with AT ITS CURRENT TIME? `fired[key]` is when it last rang.
 * A record from before the reminder time belongs to the old schedule of an edited exam, so it is ignored.
 */
export const isHandled = (item, fired) => fired[item.key] >= item.at;

/** Saved-state key for countdown-style reminders: a new date or time is a new schedule. */
export const scheduleKey = (item) => `${item.key}@${item.date}T${item.time || ''}`;

/**
 * Which reminders in the plan have come due and not been handled yet?
 * `show` = ring now; `skip` = too late to be useful, just remember them so they never ring later.
 * @param {Record<string,number>} fired  keys already handled
 */
export function dueReminders(plan, fired, now = Date.now()) {
  const show = [], skip = [];
  for (const item of plan) {
    if (item.at > now || isHandled(item, fired)) continue;
    (now - item.at <= reminderGraceMs(item) ? show : skip).push(item);
  }
  return { show, skip };
}

/**
 * Used when the reminder SETTINGS change: remember every reminder whose time has already passed,
 * so switching one on, adding or editing a lead time never makes an old reminder ring now.
 * Reminders still in the future are untouched. Changes `fired` in place; returns how many were added.
 */
export function settlePastReminders(plan, fired, now = Date.now()) {
  let added = 0;
  for (const item of plan) if (item.at <= now && !isHandled(item, fired)) { fired[item.key] = now; added++; }
  return added;
}
