import test from 'node:test';
import assert from 'node:assert/strict';
import { nextAction, snoozeUntil, ASK_AGAIN_MS, CHECK_EVERY_MS, formatSize, describePlan } from '../public/unidesk/sync-policy.js';

const H = 3600 * 1000, T0 = 1_000_000_000_000;

test('ask mode asks, then stays quiet for 10 hours after "not now", then asks again', () => {
  const base = { enabled: true, mode: 'ask', now: T0 };
  assert.equal(nextAction(base), 'ask');
  const declined = { ...base, snoozeUntil: snoozeUntil(T0), lastCheckAt: T0 };
  assert.equal(nextAction({ ...declined, now: T0 + 9 * H + 59 * 60 * 1000 }), 'wait');
  assert.equal(nextAction({ ...declined, now: T0 + ASK_AGAIN_MS }), 'ask');
});

test('ask mode does not look for changes more often than every 30 minutes', () => {
  assert.equal(nextAction({ enabled: true, mode: 'ask', lastCheckAt: T0, now: T0 + CHECK_EVERY_MS - 1 }), 'wait');
  assert.equal(nextAction({ enabled: true, mode: 'ask', lastCheckAt: T0, now: T0 + CHECK_EVERY_MS }), 'ask');
});

test('auto mode syncs on its schedule and never asks', () => {
  const auto = { enabled: true, mode: 'auto', everyHours: 6, lastRunAt: T0 };
  assert.equal(nextAction({ ...auto, now: T0 + 5 * H }), 'wait');
  assert.equal(nextAction({ ...auto, now: T0 + 6 * H }), 'sync');
  assert.equal(nextAction({ enabled: true, mode: 'auto', everyHours: 0, lastRunAt: T0, now: T0 + 60 * 1000 }), 'wait');
  assert.equal(nextAction({ enabled: true, mode: 'auto', everyHours: 0, lastRunAt: T0, now: T0 + 10 * 60 * 1000 }), 'sync');
});

test('nothing happens while sync is off', () => {
  assert.equal(nextAction({ enabled: false, mode: 'auto', now: T0 }), 'wait');
  assert.equal(nextAction({ enabled: false, mode: 'ask', now: T0 }), 'wait');
});

test('sizes read naturally and the box says what moves where', () => {
  assert.equal(formatSize(830 * 1024), '830 KB');
  assert.equal(formatSize(21), 'under 1 KB');
  assert.equal(formatSize(0), '0 KB');
  assert.equal(formatSize(12.4 * 1024 * 1024), '12.4 MB');
  assert.equal(formatSize(250 * 1024 * 1024), '250 MB');
  const d = describePlan({ downloadBytes: 5 * 1024 * 1024, downloadFiles: 1, uploadBytes: 2 * 1024 * 1024, uploadFiles: 3 });
  assert.equal(d.total, '7.0 MB');
  assert.deepEqual(d.parts, ['5.0 MB to this device (1 file)', '2.0 MB to Google Drive (3 files)']);
  assert.equal(describePlan({ downloadBytes: 0, downloadFiles: 0, uploadBytes: 0, uploadFiles: 0 }).textOnly, true);
});

test('a stopped sync keeps automatic mode quiet too, until the wait is over', () => {
  const base = { enabled: true, mode: 'auto', everyHours: 0, lastRunAt: 0, now: 1_000_000 };
  assert.equal(nextAction({ ...base, snoozeUntil: 2_000_000 }), 'wait');
  assert.equal(nextAction({ ...base, snoozeUntil: 500_000 }), 'sync');
});
