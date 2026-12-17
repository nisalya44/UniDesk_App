// When should sync act, and when should it ask first? Pure rules, so they are easy to test.
//   mode 'ask'  (default): never moves data without the person saying yes. If they say "not now",
//                          it stays quiet for ASK_AGAIN_MS, then asks again, with whatever is new by then.
//   mode 'auto'          : syncs by itself. everyHours 0 = soon after each change, otherwise on that schedule.
export const ASK_AGAIN_MS = 10 * 3600 * 1000;
export const CHECK_EVERY_MS = 30 * 60 * 1000;   // how often "is there something to ask about?" is looked at
export const SCHEDULES = [[0, 'As soon as I change something'], [1, 'Every hour'], [3, 'Every 3 hours'], [6, 'Every 6 hours'], [12, 'Every 12 hours'], [24, 'Once a day']];

/** 'sync' = go ahead quietly, 'ask' = look for changes and ask, 'wait' = do nothing now. */
export function nextAction({ enabled, mode = 'ask', everyHours = 0, lastRunAt = 0, lastCheckAt = 0, snoozeUntil = 0, now }) {
  if (!enabled) return 'wait';
  if (now < snoozeUntil) return 'wait';   // "Not now" or a cancelled sync: quiet in both modes until it runs out
  if (mode === 'auto') {
    const gap = (everyHours || 0.08) * 3600 * 1000;   // "as soon as" still checks every few minutes
    return now - lastRunAt >= gap ? 'sync' : 'wait';
  }
  return now - lastCheckAt >= CHECK_EVERY_MS ? 'ask' : 'wait';
}

export const snoozeUntil = now => now + ASK_AGAIN_MS;

/** "12.4 MB", "830 KB", "0 KB" */
export function formatSize(bytes) {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 ** 2).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1)} MB`;
  return bytes > 0 && bytes < 1024 ? 'under 1 KB' : `${Math.round(bytes / 1024)} KB`;
}

/** The sentence shown in the "sync now?" box. */
export function describePlan(p) {
  const parts = [];
  if (p.downloadBytes || p.downloadFiles) parts.push(`${formatSize(p.downloadBytes)} to this device (${p.downloadFiles} file${p.downloadFiles === 1 ? '' : 's'})`);
  if (p.uploadBytes || p.uploadFiles) parts.push(`${formatSize(p.uploadBytes)} to Google Drive (${p.uploadFiles} file${p.uploadFiles === 1 ? '' : 's'})`);
  return { total: formatSize(p.downloadBytes + p.uploadBytes), parts, textOnly: !parts.length };
}
