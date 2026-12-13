import test from 'node:test';
import assert from 'node:assert/strict';
import { formatClock, stepSpeed, keyAction, describeMediaError, toVtt, decodeSubtitle } from '../public/unidesk/media-player.js';

test('player time', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(75.9), '1:15');
  assert.equal(formatClock(3725), '1:02:05');
  assert.equal(formatClock(NaN), '0:00');
});

test('player speed stays inside the list', () => {
  assert.equal(stepSpeed(1, 1), 1.25);
  assert.equal(stepSpeed(2, 1), 2);
  assert.equal(stepSpeed(0.5, -1), 0.5);
});

test('player keys', () => {
  assert.deepEqual(keyAction({ key: ' ' }), { type: 'toggle' });
  assert.deepEqual(keyAction({ key: 'K' }), { type: 'toggle' });
  assert.deepEqual(keyAction({ key: '5' }), { type: 'percent', value: 0.5 });
  assert.equal(keyAction({ key: 'k', ctrlKey: true }), null);
  assert.equal(keyAction({ key: 'Tab' }), null);
});

test('player errors differ for links and files', () => {
  assert.match(describeMediaError(4, { online: true }), /link/);
  assert.match(describeMediaError(4), /codec/);
});

test('SRT becomes WebVTT', () => {
  const vtt = toVtt('﻿1\r\n00:00:01,000 --> 00:00:02,5\r\nආයුබෝවන්, hi\r\n');
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.match(vtt, /00:00:01\.000 --> 00:00:02\.500/);
  assert.match(vtt, /ආයුබෝවන්, hi/);
  assert.match(toVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nHi'), /00:00:01\.000 --> 00:00:02\.000/);
  assert.equal(toVtt('just some text'), null);
});

test('subtitle encodings', () => {
  assert.equal(decodeSubtitle(new TextEncoder().encode('café').buffer), 'café');
  assert.equal(decodeSubtitle(new Uint8Array([0x63, 0x61, 0x66, 0xe9]).buffer), 'café');
  assert.equal(decodeSubtitle(new Uint8Array([0xff, 0xfe, 0x41, 0]).buffer), 'A');
});
