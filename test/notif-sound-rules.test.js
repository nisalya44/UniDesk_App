// Notification sound: defaults, switches, cool-down and import checks (separate from alarm sounds).
import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTIF_SOUNDS, NOTIF_COOLDOWN_MS, normalizeNotifSound, shouldPlayNotifSound, validateNotifFile } from '../public/unidesk/notif-sound-rules.js';

test('old data with no notification sound settings gets safe defaults', () => {
  assert.deepEqual(normalizeNotifSound(undefined), { enabled: true, sound: 'ping', volume: 0.6, activity: false, customName: '', customSize: 0 });
});

test('unknown sounds fall back to Ping; custom needs a saved file name', () => {
  assert.equal(normalizeNotifSound({ sound: 'chime' }).sound, 'ping');          // an ALARM sound name is not a notification sound
  assert.equal(normalizeNotifSound({ sound: 'custom' }).sound, 'ping');
  assert.equal(normalizeNotifSound({ sound: 'custom', customName: 'a.mp3' }).sound, 'custom');
  for (const [k] of NOTIF_SOUNDS) assert.equal(normalizeNotifSound({ sound: k }).sound, k);
});

test('volume is kept between 10% and 100%', () => {
  assert.equal(normalizeNotifSound({ volume: 5 }).volume, 1);
  assert.equal(normalizeNotifSound({ volume: 0 }).volume, 0.1);
  assert.equal(normalizeNotifSound({ volume: 0.25 }).volume, 0.25);
});

test('the sound switch turns every notification sound off', () => {
  assert.equal(shouldPlayNotifSound({ enabled: false }, 'exam', 0, 10000), false);
  assert.equal(shouldPlayNotifSound({ enabled: false }, 'test', 0, 10000), false);
});

test('activity pop-ups are quiet unless switched on', () => {
  assert.equal(shouldPlayNotifSound({}, 'activity', 0, 10000), false);
  assert.equal(shouldPlayNotifSound({ activity: true }, 'activity', 0, 10000), true);
  assert.equal(shouldPlayNotifSound({}, 'exam', 0, 10000), true);
});

test('two sounds are never closer than the cool-down (except an explicit test)', () => {
  assert.equal(shouldPlayNotifSound({}, 'exam', 10000, 10000 + NOTIF_COOLDOWN_MS - 1), false);
  assert.equal(shouldPlayNotifSound({}, 'exam', 10000, 10000 + NOTIF_COOLDOWN_MS), true);
  assert.equal(shouldPlayNotifSound({}, 'test', 10000, 10001), true);
});

test('import checks: type and size', () => {
  assert.equal(validateNotifFile({ name: 'ding.mp3', type: 'audio/mpeg', size: 1000 }), '');
  assert.equal(validateNotifFile({ name: 'ding.wav', type: '', size: 1000 }), '');
  assert.match(validateNotifFile({ name: 'notes.pdf', type: 'application/pdf', size: 1000 }), /audio file/);
  assert.match(validateNotifFile({ name: 'big.mp3', type: 'audio/mpeg', size: 6 * 1024 * 1024 }), /5 MB/);
  assert.match(validateNotifFile(null), /audio file/);
});
