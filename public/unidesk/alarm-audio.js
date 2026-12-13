/**
 * alarm-audio.js
 * ---------------------------------------------------------------------------
 * Pure rules for the per-reminder audio settings. No DOM, no saved data.
 *
 * A reminder may carry:
 *   audio: { sound, start, end, mode, count, stopTime, fileName }
 *   sound    'default' | built-in name | 'custom' | 'track:<id>'
 *   start/end  section of an audio file in seconds (end 0 = end of file)
 *   mode     'app' (same as the Alarm sound card) | 'dismiss' (loop until dismissed)
 *            | 'once' | 'repeat' | 'until'
 *   count    number of plays for 'repeat'
 *   stopTime 'HH:MM' for 'until'
 * A reminder without `audio` follows the Alarm sound card, whose own choices are
 * saved in the same shape in settings.alarm.audio.
 */

export const MIN_SECTION = 0.5;
export const MAX_REPEAT = 99;
export const PLAY_MODES = ['app', 'dismiss', 'once', 'repeat', 'until'];

const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

export function normalizeAudio(raw) {
  const a = raw && typeof raw === 'object' ? raw : {};
  return {
    sound: typeof a.sound === 'string' && a.sound ? a.sound : 'default',
    start: Math.max(0, num(a.start, 0)),
    end: Math.max(0, num(a.end, 0)),
    mode: PLAY_MODES.includes(a.mode) ? a.mode : 'app',
    count: Math.min(MAX_REPEAT, Math.max(1, Math.round(num(a.count, 3)))),
    stopTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(a.stopTime || '') ? a.stopTime : '',
    fileName: typeof a.fileName === 'string' ? a.fileName : '',
  };
}

/**
 * What a reminder really plays. `cfg` is the Alarm sound card: {sound, customName, audio}.
 * 'default' takes the card's sound and section; mode 'app' takes the card's play setting.
 */
export function resolveAudio(reminderAudio, cfg) {
  const own = normalizeAudio(reminderAudio), card = normalizeAudio(cfg.audio);
  const followSound = own.sound === 'default';
  const sound = followSound ? cfg.sound : own.sound;
  const section = followSound ? card : own;
  // A section of the card's file only belongs to the file it was chosen on.
  const sameFile = sound !== 'custom' || section.fileName === cfg.customName;
  const play = own.mode === 'app' ? card : own;
  return {
    sound,
    start: sameFile ? section.start : 0,
    end: sameFile ? section.end : 0,
    mode: play.mode === 'app' ? 'dismiss' : play.mode,
    count: play.count,
    stopTime: play.stopTime,
  };
}

/** Fit a saved section inside a file of `duration` seconds. A section that no longer fits means "whole file". */
export function clampSection(start, end, duration) {
  const s = Math.max(0, num(start, 0));
  let e = num(end, 0);
  if (e <= 0 || e > duration) e = duration;
  if (s >= duration || e - s < Math.min(MIN_SECTION, duration)) return { start: 0, end: duration };
  return { start: s, end: e };
}

/** "1:05.5" / "65.5" -> seconds, or null when it is not a time. */
export function parseClock(text) {
  const m = /^\s*(?:(\d+):)?(\d+(?:\.\d+)?)\s*$/.exec(String(text));
  if (!m || (m[1] !== undefined && Number(m[2]) >= 60)) return null;
  return Number(m[1] || 0) * 60 + Number(m[2]);
}

export function formatClock(seconds) {
  const tenths = Math.round(Math.max(0, seconds) * 10);
  return `${Math.floor(tenths / 600)}:${((tenths % 600) / 10).toFixed(1).padStart(4, '0')}`;
}

/**
 * When must an 'until' alarm go quiet? The stop time is counted from the reminder's own clock time,
 * so a stop time "earlier" than the alarm means the next day.
 */
export function stopDeadline(alarmTime, stopTime, now = Date.now()) {
  const on = (base, hhmm) => { const [h, m] = hhmm.split(':').map(Number); const d = new Date(base); d.setHours(h, m, 0, 0); return d; };
  const from = on(now, alarmTime);
  if (from.getTime() > now + 60000) from.setDate(from.getDate() - 1);   // rang late, after midnight
  const stop = on(from, stopTime);
  if (stop <= from) stop.setDate(stop.getDate() + 1);
  return stop.getTime();
}

/**
 * How many plays, and until when. `plays` may be Infinity; `deadline` is a timestamp or null.
 * A snoozed alarm that rings after its stop time plays once.
 */
export function playPlan(audio, alarmTime, now = Date.now()) {
  const a = normalizeAudio(audio);
  if (a.mode === 'once') return { plays: 1, deadline: null };
  if (a.mode === 'repeat') return { plays: a.count, deadline: null };
  if (a.mode === 'until' && a.stopTime && alarmTime) {
    const deadline = stopDeadline(alarmTime, a.stopTime, now);
    return now < deadline ? { plays: Infinity, deadline } : { plays: 1, deadline: null };
  }
  return { plays: Infinity, deadline: null };
}

export function describeAudio(audio) {
  if (!audio) return '';
  const a = normalizeAudio(audio);
  if (a.mode === 'once') return 'Plays once';
  if (a.mode === 'repeat') return `Plays ${a.count}×`;
  if (a.mode === 'until' && a.stopTime) return `Loops until ${a.stopTime}`;
  return '';
}
