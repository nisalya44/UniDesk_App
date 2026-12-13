import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../public/unidesk/player/rules.js';
import { parseSubtitles, textAt, decodeSubtitle } from '../public/unidesk/player/subtitles.js';
import { probeMedia } from '../public/unidesk/player/probe.js';
import { flatAudio, isFlat } from '../public/unidesk/player/audio.js';

test('time and speed', () => {
  assert.equal(R.formatClock(3725), '1:02:05');
  assert.equal(R.parseTimecode('1:02:03'), 3723);
  assert.equal(R.parseTimecode('abc'), null);
  assert.equal(R.stepSpeed(1, 1), 1.25);
  assert.equal(R.stepSpeed(1.1, -1), 1);
  assert.equal(R.stepSpeed(4, 1), 4);
  assert.equal(R.clampSpeed(9), 4);
});

test('every requested shortcut is mapped and none clash', () => {
  assert.deepEqual(R.findConflicts(R.DEFAULT_KEYS), []);
  const run = event => R.commandFor(R.comboOf(event), R.DEFAULT_KEYS);
  assert.equal(run({ key: ' ' }), 'toggle');
  assert.equal(run({ key: 'ArrowLeft', shiftKey: true }), 'back30');
  assert.equal(run({ key: 'n', shiftKey: true }), 'previous');
  assert.equal(run({ key: 'n' }), 'next');
  assert.equal(run({ key: 's', ctrlKey: true }), 'screenshot');
  assert.equal(run({ key: ',', ctrlKey: true }), 'settings');
  assert.equal(run({ key: 'Enter', altKey: true }), 'fullscreen');
  assert.equal(run({ key: '+', shiftKey: true }), 'audioLater');
  assert.equal(run({ key: 'z', ctrlKey: true }), null);
});

test('custom shortcuts: conflicts and damaged settings', () => {
  assert.equal(R.findConflicts({ ...R.DEFAULT_KEYS, stop: ['K'] })[0].combo, 'K');
  const s = R.mergeSettings({ seekShort: 'x', volume: 0.4, keys: { stop: ['Q', 'Escape', 7] }, sub: { size: 150 } });
  assert.equal(s.seekShort, 5);
  assert.equal(s.volume, 0.4);
  assert.equal(s.sub.size, 150);
  assert.equal(s.sub.color, '#ffffff');
  assert.deepEqual(R.keyMap(s).stop, ['Q']);
});

test('playlist order', () => {
  assert.equal(R.nextIndex(3, 2), -1);
  assert.equal(R.nextIndex(3, 2, { repeat: 'all' }), 0);
  assert.equal(R.nextIndex(3, 1, { repeat: 'one', auto: true }), 1);
  assert.equal(R.nextIndex(3, 1, { repeat: 'one' }), 2);
  assert.equal(R.nextIndex(3, 0, { shuffle: true, auto: true, played: new Set([0, 2]), random: () => 0 }), 1);
  assert.equal(R.nextIndex(2, 0, { shuffle: true, auto: true, played: new Set([0, 1]) }), -1);
  assert.deepEqual(R.moveItem([1, 2, 3], 2, 0), [3, 1, 2]);
  assert.deepEqual(R.sortPlaylist([{ title: 'L10' }, { title: 'L2' }], 'title').map(m => m.title), ['L2', 'L10']);
});

test('chapters, skip and resume', () => {
  const c = R.parseChapters('0:00 Intro\n1:30 - Loops\nnot a line');
  assert.equal(c.length, 2);
  assert.deepEqual(R.skipTarget(c, 5, 300), { label: 'Skip intro', to: 90 });
  assert.equal(R.skipTarget(c, 100, 300), null);
  assert.equal(R.resumePoint(5, 100), 0);
  assert.equal(R.resumePoint(50, 100), 50);
  assert.equal(R.resumePoint(99, 100), 0);
});

test('SRT, VTT and ASS subtitles', () => {
  const srt = parseSubtitles('1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>ආයුබෝවන්</i>\r\n');
  assert.deepEqual(srt, [{ start: 1, end: 2.5, text: 'ආයුබෝවන්' }]);
  assert.equal(parseSubtitles('WEBVTT\n\n00:01.000 --> 00:02.000\nHi')[0].start, 1);
  const ass = parseSubtitles('[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:03.00,0:00:04.00,Default,{\\b1}One, two\\Nthree');
  assert.deepEqual(ass, [{ start: 3, end: 4, text: 'One, two\nthree' }]);
  assert.equal(textAt(srt, 1.5), 'ආයුබෝවන්');
  assert.equal(textAt(srt, 1.5, 2), '');
  assert.equal(textAt(srt, 3.5, 2), 'ආයුබෝවන්');
  assert.equal(decodeSubtitle(new Uint8Array([0x63, 0xe9]).buffer), 'cé');
});

test('unknown files give no invented details', async () => {
  assert.deepEqual(await probeMedia(new Blob(['not a video at all'])), {});
});

test('audio chain stays off until something is changed', () => {
  assert.equal(isFlat(flatAudio()), true);
  assert.equal(isFlat({ ...flatAudio(), boost: 2 }), false);
});
