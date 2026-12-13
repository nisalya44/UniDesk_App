import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAudio, clampSection, parseClock, formatClock, stopDeadline, playPlan, describeAudio, resolveAudio } from '../public/unidesk/alarm-audio.js';

const at = (date, hhmm) => new Date(`${date}T${hhmm}:00`).getTime();

test('bad saved values fall back to safe defaults', () => {
  const a = normalizeAudio({ mode: 'x', count: 500, start: -3, stopTime: '99:00' });
  assert.deepEqual([a.sound, a.mode, a.count, a.start, a.stopTime], ['default', 'app', 99, 0, '']);
});

test('a section that does not fit the file becomes the whole file', () => {
  assert.deepEqual(clampSection(10, 20, 60), { start: 10, end: 20 });
  assert.deepEqual(clampSection(10, 0, 60), { start: 10, end: 60 });
  assert.deepEqual(clampSection(90, 100, 60), { start: 0, end: 60 });
  assert.deepEqual(clampSection(30, 20, 60), { start: 0, end: 60 });
});

test('clock text', () => {
  assert.equal(parseClock('1:05.5'), 65.5);
  assert.equal(parseClock('42'), 42);
  assert.equal(parseClock('1:75'), null);
  assert.equal(parseClock('abc'), null);
  assert.equal(formatClock(65.5), '1:05.5');
  assert.equal(formatClock(59.99), '1:00.0');
});

test('stop time later today, or tomorrow when it is before the alarm time', () => {
  assert.equal(stopDeadline('07:00', '07:15', at('2026-12-13', '07:00')), at('2026-12-13', '07:15'));
  assert.equal(stopDeadline('23:50', '00:10', at('2026-12-13', '23:50')), at('2026-12-14', '00:10'));
  assert.equal(stopDeadline('23:59', '00:10', at('2026-12-14', '00:02')), at('2026-12-14', '00:10'));
});

test('play plans', () => {
  const now = at('2026-12-13', '07:00');
  assert.equal(playPlan(null, '07:00', now).plays, Infinity);
  assert.equal(playPlan({ mode: 'once' }, '07:00', now).plays, 1);
  assert.equal(playPlan({ mode: 'repeat', count: 4 }, '07:00', now).plays, 4);
  assert.equal(playPlan({ mode: 'until', stopTime: '07:05' }, '07:00', now).deadline, at('2026-12-13', '07:05'));
  assert.equal(playPlan({ mode: 'until', stopTime: '07:05' }, '07:00', at('2026-12-13', '07:10')).plays, 1);
});

test('list label', () => {
  assert.equal(describeAudio(undefined), '');
  assert.equal(describeAudio({ mode: 'repeat', count: 3 }), 'Plays 3×');
});

test('reminders follow the Alarm sound card unless they choose their own', () => {
  const cfg = { sound: 'custom', customName: 'a.mp3', audio: { start: 5, end: 9, mode: 'repeat', count: 2, fileName: 'a.mp3' } };
  const follow = resolveAudio(undefined, cfg);
  assert.deepEqual([follow.sound, follow.start, follow.end, follow.mode, follow.count], ['custom', 5, 9, 'repeat', 2]);
  const own = resolveAudio({ sound: 'track:x', start: 1, end: 3, mode: 'once' }, cfg);
  assert.deepEqual([own.sound, own.start, own.end, own.mode], ['track:x', 1, 3, 'once']);
  assert.equal(resolveAudio(undefined, { ...cfg, customName: 'b.mp3' }).end, 0);   // file was replaced
  assert.equal(resolveAudio(undefined, { sound: 'chime' }).mode, 'dismiss');
});
