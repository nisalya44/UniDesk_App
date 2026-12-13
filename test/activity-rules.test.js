// App activity notifications: defaults, per-section switches, channel switches and de-duplication.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVITY_SECTIONS, normalizeActivityCfg, activityChannels, createDeduper } from '../public/unidesk/activity-rules.js';

test('old data with no activity settings gets safe defaults', () => {
  const c = normalizeActivityCfg(undefined);
  assert.equal(c.inApp, true);
  assert.equal(c.desktop, false);
  for (const s of ACTIVITY_SECTIONS) assert.equal(c.sections[s.key], true);
});

test('a section switched off stays silent on both channels', () => {
  const cfg = { inApp: true, desktop: true, sections: { notes: false } };
  assert.deepEqual(activityChannels(cfg, 'notes'), { inApp: false, desktop: false });
  assert.deepEqual(activityChannels(cfg, 'exams'), { inApp: true, desktop: true });
});

test('in-app and desktop are independent', () => {
  assert.deepEqual(activityChannels({ inApp: false, desktop: true }, 'files'), { inApp: false, desktop: true });
  assert.deepEqual(activityChannels({ inApp: true, desktop: false }, 'files'), { inApp: true, desktop: false });
});

test('the same event is announced once inside the window, again after it', () => {
  const d = createDeduper(4000);
  assert.equal(d.allow('a', 1000), true);
  assert.equal(d.allow('a', 2500), false);
  assert.equal(d.allow('b', 2500), true);
  assert.equal(d.allow('a', 5000), true);
});
