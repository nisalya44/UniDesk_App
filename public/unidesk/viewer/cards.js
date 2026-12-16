// Flashcards panel: write cards, make them from notes, review the ones that are due. Stored apart from the PDF (pv-deck:<file key>).
import { parseCards, makeCard, addCard, removeCard, editCard, review, sortCards, stats, cardsFromNotes, startSession, answer, toTsv, MAX_SIDE } from './cards-rules.js';
import { parseNotes, exportName } from './study-rules.js';

const PREFIX = 'pv-deck:', NOTES = 'pv-study:';
const read = key => { try { return localStorage.getItem(key); } catch { return null; } };

export function createCards({ root, main, tab, go, notify, download }) {
  let side = null, editing = null, undoable = null, session = null, shown = false;

  // Reloads when the stored copy changed underneath us, for example after restoring a backup.
  function cards(t = tab()) {
    const raw = read(PREFIX + t.key);
    if (!t.deck || t.deckRaw !== raw) { t.deckRaw = raw; t.deck = parseCards(raw); }
    return t.deck;
  }
  function commit(next) {
    const t = tab();
    if (next === cards(t)) return false;
    t.deck = next;
    try { localStorage.setItem(PREFIX + t.key, JSON.stringify(next)); } catch { notify('Could not save cards: browser storage is full'); }
    t.deckRaw = read(PREFIX + t.key);
    render();
    return true;
  }

  function selectedText() {
    const s = getSelection();
    if (!s || !s.rangeCount || s.isCollapsed || !main.contains(s.getRangeAt(0).commonAncestorContainer)) return null;
    const text = s.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const r = s.getRangeAt(0), el = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest?.('.pv-page');
    return { text, page: el ? +el.dataset.n : tab().page };
  }

  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (label, title, run, props = {}) => {
    const b = el('button', { type: 'button', textContent: label, title, ...props });
    b.setAttribute('aria-label', title);
    b.onclick = e => { e.stopPropagation(); run(); };
    return b;
  };
  const box = n => '●'.repeat(n) + '○'.repeat(5 - n);

  function editor(draft) {
    const t = tab(), wrap = el('div', { className: 'pv-study-edit' });
    const page = el('input', { type: 'number', min: 1, max: t.doc.numPages, value: draft.page });
    page.setAttribute('aria-label', 'Page');
    const side1 = (label, value) => { const a = el('textarea', { value, placeholder: label, maxLength: MAX_SIDE }); a.setAttribute('aria-label', label); return a; };
    const front = side1('Front (question)', draft.front), back = side1('Back (answer)', draft.back);
    const save = () => {
      const n = Math.min(Math.max(1, Math.trunc(Number(page.value)) || draft.page), t.doc.numPages);
      if (!front.value.trim()) return front.focus();
      if (!back.value.trim()) return back.focus();
      editing = null;
      if (draft.id) commit(editCard(cards(), draft.id, { front: front.value, back: back.value, page: n }));
      else commit(addCard(cards(), makeCard({ page: n, front: front.value, back: back.value })));
      render();
    };
    for (const a of [front, back]) a.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } };
    wrap.append(front, back, el('div', { className: 'pv-study-row' }, el('label', {}, 'Page ', page), button('Save', 'Save card (Ctrl+Enter)', save), button('Cancel', 'Cancel', () => { editing = null; render(); })));
    setTimeout(() => (draft.front ? back : front).focus(), 0);
    return wrap;
  }

  function row(c) {
    if (editing?.id === c.id) return editor(editing);
    return el('article', { className: 'pv-study-note' },
      el('div', { className: 'pv-study-head' }, button(`p.${c.page}`, `Go to page ${c.page}`, () => go(c.page)), el('small', { textContent: box(c.box), title: `Box ${c.box} of 5` })),
      el('p', { className: 'pv-card-front', textContent: c.front }),
      el('p', { className: 'pv-card-back', textContent: c.back }),
      el('div', { className: 'pv-study-row' },
        button('Edit', `Edit card on page ${c.page}`, () => { editing = { ...c }; render(); }),
        button('Delete', `Delete card on page ${c.page}`, () => { undoable = c; if (editing?.id === c.id) editing = null; commit(removeCard(cards(), c.id)); })));
  }

  function startReview() {
    const s = startSession(cards());
    if (!s.total) return notify('No cards are due right now');
    session = s; shown = false; editing = null; render();
  }
  function grade(ok) {
    if (!session || !session.queue.length || !shown) return;
    const id = session.queue[0];
    session = answer(session, ok); shown = false;
    commit(review(cards(), id, ok));
    render();
  }

  function reviewScreen() {
    const list = cards(), done = !session.queue.length, kids = [];
    if (done) {
      kids.push(el('p', { className: 'pv-study-empty', textContent: `Done! ${session.total} card${session.total === 1 ? '' : 's'} reviewed${session.retried ? `, ${session.retried} needed another try` : ''}.` }),
        button('Back to cards', 'Back to the card list', () => { session = null; render(); }));
      return kids;
    }
    const c = list.find(x => x.id === session.queue[0]);
    kids.push(el('div', { className: 'pv-study-head' }, el('small', { textContent: `${session.queue.length} left` }), button('Quit', 'Stop reviewing (Esc)', () => { session = null; render(); })),
      el('div', { className: 'pv-flash' }, el('p', { className: 'pv-card-front', textContent: c.front }), ...(shown ? [el('hr'), el('p', { className: 'pv-card-back', textContent: c.back })] : [])),
      shown
        ? el('div', { className: 'pv-study-row' }, button('Again', 'Ask this card again soon (1)', () => grade(false)), button('Got it', 'I knew it (2)', () => grade(true)), button(`p.${c.page}`, `Go to page ${c.page}`, () => go(c.page)))
        : el('div', { className: 'pv-study-row' }, button('Show answer', 'Show the answer (Space)', () => { shown = true; render(); }), button(`p.${c.page}`, `Go to page ${c.page}`, () => go(c.page))));
    return kids;
  }

  function render() {
    if (!side || !tab()) return;
    if (session) return side.replaceChildren(...reviewScreen());
    const all = cards(), st = stats(all), kids = [];
    const quote = button('❝ Quote', 'New card from the selected text', () => {
      const sel = selectedText();
      if (!sel) return notify('Select some text in the PDF first');
      editing = { id: null, page: sel.page, front: sel.text, back: '' }; render();
    });
    quote.onmousedown = e => e.preventDefault(); // keeps the text selected while the button is pressed
    kids.push(
      el('div', { className: 'pv-study-row' }, button(`Review (${st.due})`, 'Review the cards that are due', startReview, { disabled: !st.due }),
        button('+ Card', 'New card', () => { editing = { id: null, page: tab().page, front: '', back: '' }; render(); }), quote,
        button('From notes', 'Make cards from your study notes', () => {
          const r = cardsFromNotes(cards(), parseNotes(read(NOTES + tab().key)));
          commit(r.cards);
          notify(r.added || r.skipped ? `${r.added} card${r.added === 1 ? '' : 's'} made${r.skipped ? `, ${r.skipped} note${r.skipped === 1 ? '' : 's'} skipped (need a quote or two lines)` : ''}` : 'No new notes to turn into cards');
        }),
        button('Export', 'Save the cards as a tab-separated file for Anki', () => all.length ? download(new Blob([toTsv(all)], { type: 'text/tab-separated-values' }), `${exportName(tab().name)}-cards.tsv`) : notify('No cards to export yet'))),
      el('small', { textContent: `${st.total} card${st.total === 1 ? '' : 's'} · ${st.due} due · ${st.mastered} mastered` }));
    if (undoable) kids.push(el('div', { className: 'pv-study-row' }, el('small', { textContent: 'Card deleted.' }), button('Undo', 'Put the deleted card back', () => { const c = undoable; undoable = null; commit(addCard(cards(), c)); render(); })));
    if (editing && !editing.id) kids.push(editor(editing));
    kids.push(...sortCards(all).map(row));
    if (!all.length && !(editing && !editing.id)) kids.push(el('p', { className: 'pv-study-empty', textContent: 'No cards yet. Use + Card, select text and press ❝ Quote, or make cards from your study notes.' }));
    side.replaceChildren(...kids);
  }

  return {
    /** Adds ready-made cards ({ page, front, back }) and returns how many fit. Redraws only when the cards panel is open. */
    addMany(items) {
      const t = tab(), before = cards(t);
      let next = before;
      for (const c of items) next = addCard(next, makeCard({ page: Math.min(Math.max(1, c.page | 0), t.doc.numPages), front: c.front, back: c.back }));
      const added = next.length - before.length;
      if (added) {
        t.deck = next;
        try { localStorage.setItem(PREFIX + t.key, JSON.stringify(next)); } catch { notify('Could not save cards: browser storage is full'); }
        t.deckRaw = read(PREFIX + t.key);
        if (side && !side.hidden && side.dataset.kind === 'cards') render();
      }
      return added;
    },
    /** Fills the given side panel. */
    show(target) { side = target; render(); },
    /** A different PDF is shown: drop the half-written card, the undo and any review. */
    reset() { editing = null; undoable = null; session = null; shown = false; },
    reviewing: () => !!session && !!side && !side.hidden && side.dataset.kind === 'cards',
    /** Space shows the answer; 1 = Again, 2 = Got it. Returns true when the key was used. */
    key(k) {
      if (!this.reviewing() || !session.queue.length) return false;
      if (k === ' ' || k === 'enter') { if (shown) return false; shown = true; render(); return true; }
      if (shown && (k === '1' || k === '2')) { grade(k === '2'); return true; }
      return false;
    },
    /** Escape closes the editor, then ends a review. Returns false when there is nothing to close. */
    escape() {
      if (!side || side.hidden || side.dataset.kind !== 'cards') return false;
      if (editing) { editing = null; render(); return true; }
      if (session) { session = null; render(); return true; }
      return false;
    },
  };
}
