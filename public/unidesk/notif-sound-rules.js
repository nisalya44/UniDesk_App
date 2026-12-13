/**
 * notif-sound-rules.js
 * ---------------------------------------------------------------------------
 * Pure rules for the NOTIFICATION sound (exam reminders, app activity pop-ups).
 * It is completely separate from the ALARM sound and the per-reminder alarm
 * tracks: different setting (state.settings.notifSound), different stored file
 * (IndexedDB 'notif-sound'), different built-in sounds. No DOM, no saved data.
 *
 * Saved shape (state.settings.notifSound):
 *   { enabled:true, sound:'ping'|'pop'|...|'custom', volume:0.6,
 *     activity:false, customName:'', customSize:0 }
 *   - enabled  -> master "play a sound with notifications" switch
 *   - activity -> also play it for create/edit/delete pop-ups (off = quiet)
 */

/** Short built-in notification sounds (synthesised in app.js). */
export const NOTIF_SOUNDS = [['ping', 'Ping'], ['pop', 'Pop'], ['glass', 'Glass tap'], ['drop', 'Water drop'], ['knock', 'Soft knock']];

export const NOTIF_MAX_BYTES = 5 * 1024 * 1024;      // 5 MB - a notification sound is short
export const NOTIF_MAX_SECONDS = 30;                 // longer clips are refused when importing
export const NOTIF_PLAY_CAP_MS = 6000;               // a custom file never plays longer than this
export const NOTIF_COOLDOWN_MS = 1200;               // never two notification sounds closer than this

const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i;

/** Fill in anything missing so old data and old backups keep working. */
export function normalizeNotifSound(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const customName = typeof r.customName === 'string' ? r.customName : '';
  const known = NOTIF_SOUNDS.some(([k]) => k === r.sound);
  const sound = known ? r.sound : r.sound === 'custom' && customName ? 'custom' : 'ping';
  const v = Number(r.volume);
  const volume = Number.isFinite(v) && r.volume !== null && r.volume !== '' ? Math.max(0.1, Math.min(1, v)) : 0.6;
  return { enabled: r.enabled !== false, sound, volume, activity: r.activity === true, customName, customSize: Number(r.customSize) || 0 };
}

/**
 * Should a notification sound play right now?
 * @param {object} cfg       state.settings.notifSound (any shape)
 * @param {'exam'|'activity'|'test'} source
 * @param {number} lastAt    timestamp of the previous notification sound (0 = never)
 */
export function shouldPlayNotifSound(cfg, source, lastAt = 0, now = Date.now()) {
  const c = normalizeNotifSound(cfg);
  if (!c.enabled) return false;
  if (source === 'activity' && !c.activity) return false;
  if (source !== 'test' && now - lastAt < NOTIF_COOLDOWN_MS) return false;
  return true;
}

/** '' when the file may be imported, otherwise a message for the student. */
export function validateNotifFile(file) {
  if (!file) return 'Please choose an audio file.';
  const okType = (file.type || '').startsWith('audio/') || AUDIO_EXT.test(file.name || '');
  if (!okType) return 'Please choose an audio file (MP3, WAV, OGG, M4A…).';
  if (file.size > NOTIF_MAX_BYTES) return 'That sound is larger than 5 MB. Notification sounds should be short.';
  return '';
}
