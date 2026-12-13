import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, nextRun, succeeded, failed } from '../public/unidesk/auto-backup.js';

const cfg = extra => ({ ...DEFAULTS, on: true, ...extra });
const d = (day, h, m = 0) => new Date(2026, 11, day, h, m); // 13 Dec 2026 is a Sunday

test('runs only inside the window', () => {
  assert.equal(nextRun(cfg(), {}, d(13, 3)).due, true);
  const later = nextRun(cfg(), {}, d(13, 6));
  assert.equal(later.due, false);
  assert.deepEqual(later.time, d(14, 0));
});

test('window across midnight belongs to its start day', () => {
  const run = nextRun(cfg({ every: 'weekly', days: [0], from: '23:00', to: '02:00' }), {}, d(14, 1));
  assert.equal(run.due, true);
  assert.equal(run.key, '2026-12-13');
});

test('never twice for one scheduled day', () => {
  assert.deepEqual(nextRun(cfg(), succeeded({}, '2026-12-13'), d(13, 3)).time, d(14, 0));
});

test('weekly, custom and monthly schedules', () => {
  assert.deepEqual(nextRun(cfg({ every: 'weekly', days: [3] }), {}, d(13, 3)).time, d(16, 0));
  assert.deepEqual(nextRun(cfg({ every: 'custom', gap: 5 }), succeeded({}, '2026-12-13'), d(13, 3)).time, d(18, 0));
  const monthly = cfg({ every: 'monthly', day: 10, since: d(1, 0).getTime() });
  assert.equal(nextRun(monthly, {}, d(13, 3)).due, true, 'missed date is caught up');
});

test('retries, then gives up for that day', () => {
  let s = failed({}, '2026-12-13', 'offline', d(13, 1).getTime());
  assert.deepEqual(nextRun(cfg(), s, d(13, 1, 5)).time, d(13, 1, 15));
  s = failed(failed(s, '2026-12-13', 'x'), '2026-12-13', 'x');
  assert.deepEqual(nextRun(cfg(), s, d(13, 2)).time, d(14, 0));
});
