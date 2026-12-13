// Pure schedule rules for automatic backups (local time, no DOM, no storage).
export const DEFAULTS = { on: false, destination: 'drive', every: 'daily', days: [0], day: 1, month: 1, gap: 3, from: '00:00', to: '06:00', since: 0 };
export const MAX_ATTEMPTS = 3, RETRY_MS = 15 * 60000;

export const dayKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const at = (d, time, add = 0) => { const [h, m] = time.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add, h, m); };
const midnight = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
// A window such as 23:00-02:00 belongs to the day it starts on.
export const windowOf = (date, cfg) => ({ key: dayKey(date), start: at(date, cfg.from), end: at(date, cfg.to, cfg.to > cfg.from ? 0 : 1) });

export function validate(cfg) {
  if (!cfg.from || !cfg.to || cfg.from === cfg.to) return 'Choose different start and end times.';
  if (cfg.every === 'weekly' && !cfg.days.length) return 'Choose at least one day.';
  if (cfg.every === 'custom' && !(cfg.gap >= 1 && cfg.gap <= 365)) return 'Choose 1 to 365 days.';
  if ((cfg.every === 'monthly' || cfg.every === 'yearly') && !(cfg.day >= 1 && cfg.day <= 31)) return 'Choose a day from 1 to 31.';
  return '';
}

// Monthly / yearly date on or before `date` (day 31 becomes the month's last day).
function lastScheduled(date, cfg) {
  const make = (y, m) => new Date(y, m, Math.min(cfg.day, new Date(y, m + 1, 0).getDate()));
  const y = date.getFullYear(), m = cfg.every === 'yearly' ? cfg.month - 1 : date.getMonth();
  const now = make(y, m);
  return now <= date ? now : cfg.every === 'yearly' ? make(y - 1, m) : make(y, m - 1);
}

function eligible(date, cfg, status) {
  const done = status.done || '';
  if (dayKey(date) <= done || dayKey(date) === status.gaveUp) return false; // duplicate-run protection
  if (cfg.every === 'weekly') return cfg.days.includes(date.getDay());
  if (cfg.every === 'custom') {
    if (!done) return true;
    const [y, m, d] = done.split('-').map(Number);
    return date >= new Date(y, m - 1, d + cfg.gap);
  }
  if (cfg.every === 'monthly' || cfg.every === 'yearly') {
    // A missed date is caught up in the next window.
    const due = lastScheduled(date, cfg);
    return dayKey(due) > done && due >= midnight(new Date(cfg.since)) && (!status.gaveUp || dayKey(due) > status.gaveUp);
  }
  return true;
}

/** Next allowed start, or null. `due` is true only while inside the allowed window. */
export function nextRun(cfg, status, now = new Date()) {
  if (!cfg.on || validate(cfg)) return null;
  for (let i = -1; i <= 800; i++) {
    const w = windowOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), cfg);
    if (w.end <= now || !eligible(midnight(w.start), cfg, status)) continue;
    const retry = status.retryKey === w.key ? status.retryAt || 0 : 0;
    const time = new Date(Math.max(now, w.start, retry));
    if (time < w.end) return { time, key: w.key, end: w.end, due: time <= now };
  }
  return null;
}

export function succeeded(status, key, now = Date.now()) {
  return { ...status, done: key, lastSuccess: now, error: '', attempts: 0, retryAt: 0, retryKey: '' };
}

export function failed(status, key, message, now = Date.now()) {
  const attempts = (status.retryKey === key ? status.attempts || 0 : 0) + 1;
  return { ...status, error: message, errorAt: now, attempts, retryKey: key, retryAt: now + RETRY_MS, gaveUp: attempts >= MAX_ATTEMPTS ? key : status.gaveUp };
}
