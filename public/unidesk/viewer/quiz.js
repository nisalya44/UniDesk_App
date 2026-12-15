// Quiz panel: multiple-choice questions made from the flashcards, a score at the end. Results are kept per PDF (pv-quiz:<file key>).
import { parseCards, review } from './cards-rules.js';
import { buildQuiz, whyNot, usableCards, startRun, answered, finished, choose, next, outcome, parseResults, addResult, percent, CHOICES } from './quiz-rules.js';

const DECK = 'pv-deck:', RESULTS = 'pv-quiz:';
const read = key => { try { return localStorage.getItem(key); } catch { return null; } };

export function createQuiz({ tab, go, notify }) {
  let side = null, run = null, length = 10, sendMissed = true, saved = false;

  const deck = () => parseCards(read(DECK + tab().key));
  const results = () => parseResults(read(RESULTS + tab().key));
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (label, title, fn, props = {}) => {
    const b = el('button', { type: 'button', textContent: label, title, ...props });
    b.setAttribute('aria-label', title);
    b.onclick = e => { e.stopPropagation(); fn(); };
    return b;
  };

  function start() {
    const cards = deck(), problem = whyNot(cards);
    if (problem) return notify(problem);
    run = startRun(buildQuiz(cards, length)); saved = false; render();
  }

  /** Stores the score once, and sends missed cards back to box 1 when that is switched on. */
  function finish() {
    if (saved) return; saved = true;
    const t = tab(), res = outcome(run);
    try { localStorage.setItem(RESULTS + t.key, JSON.stringify(addResult(results(), { at: Date.now(), correct: res.correct, total: res.total }))); } catch { notify('Could not save the score: browser storage is full'); }
    if (sendMissed && res.missed.length) {
      try { let list = deck(); for (const q of res.missed) list = review(list, q.id, false); localStorage.setItem(DECK + t.key, JSON.stringify(list)); } catch {}
    }
  }

  function startScreen() {
    const cards = deck(), ok = usableCards(cards).length > 0, past = results();
    const pick = el('select'); pick.setAttribute('aria-label', 'Number of questions');
    pick.append(...[5, 10, 20].map(n => new Option(`${n} questions`, n, false, n === length)));
    pick.onchange = () => { length = +pick.value; };
    const tick = el('input', { type: 'checkbox', checked: sendMissed }); tick.onchange = () => { sendMissed = tick.checked; };
    const kids = [
      el('p', { className: 'pv-study-empty', textContent: ok ? `${cards.length} cards ready. Each question shows a card's front and ${CHOICES} possible answers.` : whyNot(cards) + ` You have ${cards.length}. Make cards in 🃏 Cards first.` }),
      el('div', { className: 'pv-study-row' }, pick, button('Start quiz', 'Start the quiz', start, { disabled: !ok })),
      el('label', { className: 'pv-study-row' }, tick, ' Send missed cards back to review'),
    ];
    if (past.length) kids.push(el('small', { textContent: 'Recent scores' }), el('p', { textContent: past.slice().reverse().map(r => `${percent(r)}% (${r.correct}/${r.total})`).join(' · ') }));
    return kids;
  }

  function questionScreen() {
    const q = run.questions[run.at], done = answered(run), kids = [];
    kids.push(el('div', { className: 'pv-study-head' }, el('small', { textContent: `Question ${run.at + 1} of ${run.questions.length}` }), button('Quit', 'Stop the quiz (Esc)', () => { run = null; render(); })),
      el('div', { className: 'pv-flash' }, el('p', { className: 'pv-card-front', textContent: q.front })));
    q.options.forEach((o, i) => {
      const cls = !done ? '' : o.correct ? ' ok' : run.picks[run.at] === i ? ' bad' : '';
      kids.push(button(`${i + 1}. ${o.text}`, `Answer ${i + 1}`, () => { run = choose(run, i); render(); }, { className: 'pv-quiz-opt' + cls, disabled: done }));
    });
    if (done) kids.push(el('div', { className: 'pv-study-row' }, button(run.at + 1 === run.questions.length ? 'See score' : 'Next', 'Next question (Space)', () => { run = next(run); render(); }), button(`p.${q.page}`, `Go to page ${q.page}`, () => go(q.page))));
    return kids;
  }

  function scoreScreen() {
    finish();
    const res = outcome(run), kids = [el('div', { className: 'pv-flash' }, el('p', { className: 'pv-card-front', textContent: `${res.correct} / ${res.total} · ${percent(res)}%` }))];
    if (res.missed.length) {
      kids.push(el('small', { textContent: sendMissed ? 'Missed (sent back to review):' : 'Missed:' }));
      for (const q of res.missed) kids.push(el('article', { className: 'pv-study-note' }, el('div', { className: 'pv-study-head' }, button(`p.${q.page}`, `Go to page ${q.page}`, () => go(q.page))),
        el('p', { className: 'pv-card-front', textContent: q.front }), el('p', { className: 'pv-card-back', textContent: q.options.find(o => o.correct).text })));
    } else kids.push(el('p', { className: 'pv-study-empty', textContent: 'Perfect score!' }));
    kids.push(el('div', { className: 'pv-study-row' }, button('Quiz again', 'Start another quiz', start), button('Back', 'Back to the start', () => { run = null; render(); })));
    return kids;
  }

  function render() {
    if (!side || !tab()) return;
    side.replaceChildren(...(!run ? startScreen() : finished(run) ? scoreScreen() : questionScreen()));
  }

  return {
    /** Fills the given side panel. */
    show(target) { side = target; render(); },
    /** A different PDF is shown: drop the running quiz. */
    reset() { run = null; saved = false; },
    active: () => !!run && !!side && !side.hidden && side.dataset.kind === 'quiz',
    /** 1-4 choose an answer; Space, Enter or N go on. Returns true when the key was used. */
    key(k) {
      if (!this.active() || finished(run)) return false;
      if (!answered(run) && /^[1-9]$/.test(k)) { const before = run; run = choose(run, +k - 1); if (run === before) return false; render(); return true; }
      if (answered(run) && (k === ' ' || k === 'enter' || k === 'n')) { run = next(run); render(); return true; }
      return false;
    },
    /** Escape ends a running quiz. Returns false when there is none. */
    escape() { if (!this.active()) return false; run = null; render(); return true; },
  };
}
