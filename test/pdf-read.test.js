import test from 'node:test';
import assert from 'node:assert/strict';
import { joinItems, splitSentences, speakable, overlapping, sentenceAt, clampRate, parsePrefs, MAX_SENTENCE } from '../public/unidesk/viewer/read-rules.js';

const texts = raw => splitSentences(raw).map(s => s.text);

test('items are joined with the right spaces and line breaks, and every item keeps its place', () => {
  const { raw, ranges } = joinItems([{ str: 'Hello', eol: false }, { str: 'world.', eol: true }, { str: 'Next line', eol: false }, { str: '', eol: false }, { str: ' tail', eol: false }]);
  assert.equal(raw, 'Hello world.\nNext line tail');
  assert.deepEqual(ranges.map(r => raw.slice(r.start, r.end)), ['Hello', 'world.', 'Next line', '', ' tail']);
});
test('plain sentences split at . ! ? and offsets point back into the text', () => {
  const raw = 'First one. Second one! Third one? Last';
  const list = splitSentences(raw);
  assert.deepEqual(list.map(s => s.text), ['First one.', 'Second one!', 'Third one?', 'Last']);
  for (const s of list) assert.equal(raw.slice(s.start, s.end), s.text);
});
test('abbreviations, initials, decimals and lowercase continuations do not split', () => {
  assert.deepEqual(texts('Dr. Smith met Prof. Jones. They agreed.'), ['Dr. Smith met Prof. Jones.', 'They agreed.']);
  assert.deepEqual(texts('See Fig. 2 for details. Then stop.'), ['See Fig. 2 for details.', 'Then stop.']);
  assert.deepEqual(texts('J. R. Tolkien wrote it. Fine.'), ['J. R. Tolkien wrote it.', 'Fine.']);
  assert.deepEqual(texts('Pi is 3.14 roughly. Next.'), ['Pi is 3.14 roughly.', 'Next.']);
  assert.deepEqual(texts('Use tools, e.g. a hammer. Done.'), ['Use tools, e.g. a hammer.', 'Done.']);
  assert.deepEqual(texts('It ended. and then it went on.'), ['It ended. and then it went on.']);
});
test('closing quotes and brackets stay with their sentence', () => {
  assert.deepEqual(texts('He said "stop." Then left. (Really.) Ok.'), ['He said "stop."', 'Then left.', '(Really.)', 'Ok.']);
  assert.deepEqual(texts('Wait... What? Yes!!'), ['Wait...', 'What?', 'Yes!!']);
});
test('Chinese and Japanese full stops split without needing a space', () => {
  assert.deepEqual(texts('今日は晴れです。明日は雨です！'), ['今日は晴れです。', '明日は雨です！']);
});
test('wrapped lines join, headings and list items stand alone', () => {
  assert.deepEqual(texts('This sentence wraps over\ntwo lines and ends here.\nNext sentence.'), ['This sentence wraps over\ntwo lines and ends here.', 'Next sentence.']);
  assert.deepEqual(texts('Introduction\nThe text starts here.'), ['Introduction', 'The text starts here.']);
  assert.deepEqual(texts('Steps:\n• first thing\n• second thing\n1. numbered'), ['Steps:', '• first thing', '• second thing', '1. numbered']);
  assert.deepEqual(texts('A long line that keeps going and going until the edge,\nthen continues on the next line.'), ['A long line that keeps going and going until the edge,\nthen continues on the next line.']);
});
test('pieces without letters or digits are dropped; empty text gives no sentences', () => {
  assert.deepEqual(texts('...\n---\nReal text.'), ['Real text.']);
  assert.deepEqual(splitSentences(''), []);
  assert.deepEqual(splitSentences('   \n  '), []);
});
test('long sentences are cut near commas and never exceed the limit or lose text', () => {
  const clause = 'this clause goes on for quite a while';
  const raw = Array.from({ length: 30 }, () => clause).join(', ') + '.';
  const list = splitSentences(raw);
  assert.ok(list.length > 3);
  for (const s of list) { assert.ok(s.text.length <= MAX_SENTENCE); assert.equal(raw.slice(s.start, s.end), s.text); }
  assert.equal(list.map(s => s.text).join(' ').replace(/\s+/g, ' '), raw.replace(/\s+/g, ' '));
  const word = 'x'.repeat(700), hard = splitSentences(word);
  assert.ok(hard.every(s => s.text.length <= MAX_SENTENCE)); assert.equal(hard.map(s => s.text).join(''), word);
});
test('what the voice reads: hyphenated line ends are mended and spaces tidied', () => {
  assert.equal(speakable('inter-\nnational  trade\nrules'), 'international trade rules');
  assert.equal(speakable('well-\nKnown'), 'well- Known', 'a capital after the hyphen keeps it');
  assert.equal(speakable('  a   b '), 'a b');
});
test('a sentence maps to the text-layer pieces it covers', () => {
  const { raw, ranges } = joinItems([{ str: 'One two', eol: false }, { str: 'three. Four', eol: false }, { str: '', eol: false }, { str: 'five.', eol: false }]);
  const [a, b] = splitSentences(raw);
  assert.deepEqual(overlapping(ranges, a.start, a.end), [0, 1]);
  assert.deepEqual(overlapping(ranges, b.start, b.end), [1, 3], 'the empty piece is never lit');
  assert.deepEqual(overlapping(ranges, 999, 1000), []);
});
test('starting from a selection finds the sentence that holds it', () => {
  const list = splitSentences('One. Two. Three.');
  assert.equal(sentenceAt(list, 0), 0); assert.equal(sentenceAt(list, 6), 1); assert.equal(sentenceAt(list, 11), 2);
  assert.equal(sentenceAt(list, 999), 2); assert.equal(sentenceAt([], 3), -1);
});
test('saved choices are checked', () => {
  assert.deepEqual(parsePrefs(null), { voice: '', rate: 1, auto: true });
  assert.deepEqual(parsePrefs('nope'), { voice: '', rate: 1, auto: true });
  assert.deepEqual(parsePrefs('[1]'), { voice: '', rate: 1, auto: true });
  assert.deepEqual(parsePrefs(JSON.stringify({ voice: 'v1', rate: 9, auto: false })), { voice: 'v1', rate: 2.5, auto: false });
  assert.deepEqual(parsePrefs(JSON.stringify({ voice: 5, rate: 'x' })), { voice: '', rate: 1, auto: true });
  assert.equal(clampRate(0.1), 0.5); assert.equal(clampRate(1.26), 1.3);
});
