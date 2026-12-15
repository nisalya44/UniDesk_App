import test from 'node:test';
import assert from 'node:assert/strict';
import { shuffle, usableCards, whyNot, buildQuiz, startRun, answered, finished, choose, next, outcome, parseResults, addResult, percent, KEEP_RESULTS } from '../public/unidesk/viewer/quiz-rules.js';
import { collectPdfData, replacePdfData } from '../public/unidesk/viewer/study-backup.js';
import { createBackup, readBackup } from '../public/unidesk/backup.js';

const card = (id, back, over = {}) => ({ id, page: 1, front: 'Q ' + id, back, box: 1, made: 1, due: 1, ...over });
const four = [card('a', 'Alpha'), card('b', 'Beta'), card('c', 'Gamma'), card('d', 'Delta')];
const seeded = () => { let x = 7; return () => (x = (x * 16807) % 2147483647) / 2147483647; };
function fake(start = {}, limit = Infinity) {
  const map = new Map(Object.entries(start));
  return { map, get length() { return map.size; }, key: i => [...map.keys()][i], getItem: k => map.get(k) ?? null,
    setItem(k, v) { if (v.length > limit) throw new Error('full'); map.set(k, v); }, removeItem: k => map.delete(k) };
}

test('shuffle keeps every item and does not change the original', () => {
  const list = [1, 2, 3, 4, 5], out = shuffle(list, seeded());
  assert.deepEqual([...out].sort(), list); assert.deepEqual(list, [1, 2, 3, 4, 5]);
});
test('a quiz needs four cards whose answers read differently', () => {
  assert.equal(usableCards(four.slice(0, 3)).length, 0);
  assert.match(whyNot(four.slice(0, 3)), /at least 4/);
  assert.equal(whyNot(four), '');
  const same = [card('a', 'Same'), card('b', ' same '), card('c', 'SAME'), card('d', 'Other')];
  assert.equal(usableCards(same).length, 0, 'only two different answers');
  assert.deepEqual(buildQuiz(same), []);
});
test('every question has four different options and exactly one right answer', () => {
  const cards = [...four, card('e', 'Epsilon'), card('f', 'alpha ')]; // f repeats a's answer
  for (let round = 0; round < 40; round++) {
    const quiz = buildQuiz(cards, 10, seeded());
    assert.equal(quiz.length, 6);
    for (const q of quiz) {
      const src = cards.find(c => c.id === q.id);
      assert.equal(q.options.length, 4);
      assert.equal(q.options.filter(o => o.correct).length, 1);
      assert.equal(q.options.find(o => o.correct).text, src.back);
      assert.equal(new Set(q.options.map(o => o.text.trim().toLowerCase())).size, 4, 'no two options read the same');
    }
  }
});
test('the quiz is limited to the chosen length and never repeats a card', () => {
  const many = Array.from({ length: 30 }, (_, i) => card('c' + i, 'Answer ' + i));
  const quiz = buildQuiz(many, 5);
  assert.equal(quiz.length, 5); assert.equal(new Set(quiz.map(q => q.id)).size, 5);
  assert.equal(buildQuiz(many, 0).length, 1);
});
test('answers are locked once chosen and the score counts the right ones', () => {
  const quiz = buildQuiz(four, 3, seeded());
  let run = startRun(quiz);
  assert.equal(next(run), run, 'cannot skip an unanswered question');
  assert.equal(choose(run, 9), run); assert.equal(choose(run, -1), run); assert.equal(choose(run, 1.5), run);
  const right = q => q.options.findIndex(o => o.correct), wrong = q => q.options.findIndex(o => !o.correct);
  run = choose(run, right(quiz[0])); assert.ok(answered(run));
  assert.equal(choose(run, wrong(quiz[0])), run, 'a second pick is ignored');
  run = next(run); run = choose(run, wrong(quiz[1])); run = next(run);
  run = choose(run, right(quiz[2])); assert.ok(!finished(run)); run = next(run);
  assert.ok(finished(run));
  const res = outcome(run);
  assert.deepEqual([res.correct, res.total, res.missed.map(q => q.id)], [2, 3, [quiz[1].id]]);
  assert.equal(choose(run, 0), run); assert.equal(next(run), run);
  assert.equal(percent({ correct: 2, total: 3 }), 67);
});
test('only the last ten scores are kept and damaged ones are dropped', () => {
  let list = [];
  for (let i = 0; i < 14; i++) list = addResult(list, { at: i, correct: 1, total: 2 });
  assert.equal(list.length, KEEP_RESULTS); assert.equal(list[0].at, 4);
  assert.equal(addResult(list, { at: 1, correct: 3, total: 2 }), list);
  assert.deepEqual(parseResults(JSON.stringify([{ at: 1, correct: 1, total: 2 }, { at: 2, correct: 5, total: 2 }, { at: 3, correct: 1, total: 0 }, null])), [{ at: 1, correct: 1, total: 2 }]);
  assert.deepEqual(parseResults('x'), []);
});
test('quiz scores travel in a backup', async () => {
  const pdfMarks = [{ key: 'a.pdf:10', items: [], notes: [], cards: [], quiz: [{ at: 5, correct: 3, total: 4 }] }];
  const blob = await createBackup({ modules: [], assignments: [], pdfMarks }, []);
  const { state } = await readBackup(await blob.arrayBuffer());
  const s = fake({ 'pv:keep': '1', 'pv-quiz:old:1': JSON.stringify([{ at: 1, correct: 1, total: 1 }]) });
  replacePdfData(s, state.pdfMarks);
  assert.deepEqual(collectPdfData(s), pdfMarks);
  assert.equal(s.getItem('pv:keep'), '1');
});
test('a failed restore puts back the old scores', () => {
  const s = fake({ 'pv-quiz:old:1': JSON.stringify([{ at: 1, correct: 1, total: 1 }]) }, 60);
  const before = [...s.map.entries()];
  assert.throws(() => replacePdfData(s, [{ key: 'b:2', quiz: Array.from({ length: 5 }, (_, i) => ({ at: i, correct: 1, total: 2 })) }]));
  assert.deepEqual([...s.map.entries()], before);
});
