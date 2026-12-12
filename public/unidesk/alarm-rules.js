/**
 * alarm-rules.js
 * ---------------------------------------------------------------------------
 * Pure rules for the "alarm clock" style reminders the student creates on the
 * Notifications & Reminders page. No DOM, no saved data.
 *
 * An alarm is stored like this:
 *   { id, title, time:'HH:MM', date:'YYYY-MM-DD' | '', repeat:[0..6] | [],
 *     enabled:true, note:'' }
 *   - date set        -> rings once, on that day
 *   - repeat = [1,3]  -> rings every Monday and Wednesday (0 = Sunday ... 6 = Saturday)
 *   - repeat = [0..6] -> every day
 * (The form always fills `date` for one-off alarms, so one of the two is always set.)
 */

const pad2 = (n) => String(n).padStart(2, '0');
/** "YYYY-MM-DD" in LOCAL time (toISOString would shift the day for UTC+ time zones). */
export const localISO = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/**
 * When does this alarm ring on the given calendar day?
 * @param {object} alarm
 * @param {Date} day  any moment on that day
 * @returns {number|null} timestamp (ms) or null if it does not ring that day
 */
export function occurrenceOn(alarm, day) {
  if (!alarm.enabled || !alarm.time) return null;
  const iso = localISO(day);
  const applies = alarm.date ? alarm.date === iso : (alarm.repeat || []).includes(day.getDay());
  if (!applies) return null;
  const [h, m] = alarm.time.split(':').map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0).getTime();
}

/** The next time (after `now`) this alarm will ring, looking up to 8 days ahead; null if never. */
export function nextAlarmAt(alarm, now = Date.now()) {
  for (let i = 0; i < 8; i++) {
    const day = new Date(now);
    day.setDate(day.getDate() + i);
    const t = occurrenceOn(alarm, day);
    if (t !== null && t > now) return t;
  }
  return null;
}

/**
 * Is the alarm ringing right now and not yet handled?
 * `graceMs` lets an alarm still ring if the app was busy/asleep for a short while.
 * @param {Record<string,number>} fired  keys already handled ("al:<id>:<YYYY-MM-DD>")
 * @returns {{key:string, at:number}|null}
 */
export function dueAlarm(alarm, now = Date.now(), fired = {}, graceMs = 10 * 60000) {
  // Check yesterday too so an alarm set for 23:59 still works just after midnight.
  for (let back = 1; back >= 0; back--) {
    const day = new Date(now);
    day.setDate(day.getDate() - back);
    const at = occurrenceOn(alarm, day);
    if (at === null) continue;
    const key = `al:${alarm.id}:${localISO(day)}`;
    if (now >= at && now < at + graceMs && !fired[key]) return { key, at };
  }
  return null;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Human text such as "Every day", "Weekdays", "Mon, Wed" or "Once · Wed 2 Dec". */
export function describeRepeat(alarm) {
  if (alarm.date) {
    const d = new Date(`${alarm.date}T00:00:00`);
    return `Once · ${d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short' })}`;
  }
  const r = [...(alarm.repeat || [])].sort();
  if (r.length === 7) return 'Every day';
  if (r.join() === '1,2,3,4,5') return 'Weekdays';
  if (r.join() === '0,6') return 'Weekends';
  return r.map((n) => DAY_NAMES[n]).join(', ') || 'Never';
}
