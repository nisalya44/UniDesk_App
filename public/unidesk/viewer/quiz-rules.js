// Quizzes from flashcards: pure rules (no DOM, no storage).
// A question is { id, page, front, options: [{ text, correct }] } with 4 options, one of them right.
export const CHOICES = 4, MIN_CARDS = CHOICES, KEEP_RESULTS = 10;

const norm = s => String(s).toLowerCase().replace(/\s+/g, ' ').trim();

/** Fisher-Yates on a copy. `rng` gives numbers in [0, 1) so tests can fix the order. */
export function shuffle(list, rng = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/** Cards that can be asked: at least 3 other answers that read differently must exist for the wrong options. */
export function usableCards(cards) {
  const distinct = new Set(cards.map(c => norm(c.back)));
  return distinct.size >= CHOICES ? cards : [];
}
/** Why a quiz cannot start, or '' when it can. */
export const whyNot = cards => usableCards(cards).length ? '' : `A quiz needs at least ${MIN_CARDS} cards whose answers are different from each other.`;

/** Up to `count` questions. The wrong options are other cards' answers, never the same text as the right one. */
export function buildQuiz(cards, count = 10, rng = Math.random) {
  const pool = usableCards(cards);
  if (!pool.length) return [];
  return shuffle(pool, rng).slice(0, Math.max(1, count)).map(c => {
    const seen = new Set([norm(c.back)]), wrong = [];
    for (const o of shuffle(pool, rng)) { const k = norm(o.back); if (!seen.has(k)) { seen.add(k); wrong.push(o.back); if (wrong.length === CHOICES - 1) break; } }
    const options = shuffle([{ text: c.back, correct: true }, ...wrong.map(text => ({ text, correct: false }))], rng);
    return { id: c.id, page: c.page, front: c.front, options };
  });
}

/** The state of one run. `at` is the question being asked, `picks` the option chosen for each answered question. */
export const startRun = questions => ({ questions, at: 0, picks: [] });
export const answered = run => run.picks.length > run.at;
export const finished = run => run.at >= run.questions.length;
/** Chooses an option for the current question. Ignored once it is answered or the option does not exist. */
export function choose(run, option) {
  if (finished(run) || answered(run) || !Number.isInteger(option) || option < 0 || option >= run.questions[run.at].options.length) return run;
  return { ...run, picks: [...run.picks, option] };
}
/** Moves on after an answer. */
export const next = run => answered(run) && !finished(run) ? { ...run, at: run.at + 1 } : run;
export function outcome(run) {
  const missed = run.questions.filter((q, i) => run.picks[i] !== undefined && !q.options[run.picks[i]].correct);
  return { total: run.questions.length, correct: run.picks.length - missed.length, missed };
}

const valid = r => r && Number.isFinite(r.at) && Number.isInteger(r.correct) && Number.isInteger(r.total) && r.total >= 1 && r.correct >= 0 && r.correct <= r.total;
export function parseResults(raw) {
  try { const list = JSON.parse(raw); return Array.isArray(list) ? list.filter(valid).slice(-KEEP_RESULTS) : []; } catch { return []; }
}
export const addResult = (list, r) => valid(r) ? [...list, { at: r.at, correct: r.correct, total: r.total }].slice(-KEEP_RESULTS) : list;
export const percent = r => Math.round(100 * r.correct / r.total);
