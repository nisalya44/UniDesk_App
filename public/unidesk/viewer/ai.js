// AI side panel: explain, summarise, ask a question, make flashcards. The Gemini call happens in the desktop app (main process).
import { scopePages, clip, gather, buildRequest, parseCards, blocks, MAX_SELECTION, MAX_PAGES, CARD_COUNT } from './ai-rules.js';

const api = () => { try { return window.parent.unideskAi || window.unideskAi || null; } catch { return window.unideskAi || null; } };

export function createAi({ root, main, tab, go, notify, pageText, addCards }) {
  let side = null, busy = false, last = null, scope = 'auto', from = '', to = '', typed = '';

  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (label, title, run, props = {}) => {
    const b = el('button', { type: 'button', textContent: label, title, ...props });
    b.setAttribute('aria-label', title);
    b.onmousedown = e => e.preventDefault(); // keeps the text selected while the button is pressed
    b.onclick = e => { e.stopPropagation(); run(); };
    return b;
  };

  function selection() {
    const s = getSelection();
    if (!s || !s.rangeCount || s.isCollapsed || !main.contains(s.getRangeAt(0).commonAncestorContainer)) return null;
    const text = s.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const r = s.getRangeAt(0), pg = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement)?.closest?.('.pv-page');
    return { text, page: pg ? +pg.dataset.n : tab().page };
  }

  /** The text that will be sent, and where it comes from. */
  async function source() {
    const t = tab(), sel = scope === 'auto' ? selection() : null;
    if (sel) { const c = clip(sel.text, MAX_SELECTION); return { text: c.text, cut: c.cut, pages: [sel.page], label: `your selection on page ${sel.page}` }; }
    const nums = scopePages(scope === 'range' ? 'range' : 'page', { current: t.page, total: t.doc.numPages, from, to });
    const pages = [];
    for (const n of nums) { try { pages.push({ n, text: (await pageText(t, n)).join(' ') }); } catch {} } // an unreadable page is skipped
    const g = gather(pages);
    return { text: g.text, cut: g.cut, pages: g.pages, label: nums.length === 1 ? `page ${nums[0]}` : `pages ${nums[0]}–${nums[nums.length - 1]}` };
  }

  async function run(task, question = '') {
    const ai = api(), t = tab();
    if (!ai) return notify('The AI assistant works in the installed desktop app only');
    if (busy || !t) return;
    if (task === 'ask' && !question.trim()) return notify('Type a question first');
    let status;
    try { status = await ai.status(); } catch (e) { return notify(e.message); }
    if (!status.enabled) { last = { error: 'The AI assistant is off. Turn it on in Settings → Preferences → AI assistant, after saving your Gemini API key.' }; return render(); }
    const src = await source();
    if (!src.text) { last = { error: 'No text found here. If this page is a scan, run OCR first.' }; return render(); }
    busy = true; last = null; render();
    try {
      const reply = await ai.ask(buildRequest(task, { text: src.text, question, count: CARD_COUNT }));
      if (tab() !== t) return; // another PDF was opened while waiting
      last = task === 'cards'
        ? { task, src, cards: parseCards(reply.text), page: src.pages[0] || t.page, cut: reply.cut }
        : { task, src, text: reply.text, cut: reply.cut };
      if (task === 'cards' && !last.cards.length) last = { error: 'The AI did not return usable flashcards. Try again, or select a smaller piece of text.' };
    } catch (e) { if (tab() === t) last = { error: e.message }; }
    finally { busy = false; if (side && !side.hidden && side.dataset.kind === 'ai') render(); }
  }

  const note = text => el('small', { className: 'pv-ai-note', textContent: text });

  function result() {
    if (busy) return [el('p', { className: 'pv-study-empty', textContent: 'Thinking…' })];
    if (!last) return [el('p', { className: 'pv-study-empty', textContent: 'Select text in the PDF, or just use the current page, then pick an action.' })];
    if (last.error) return [el('p', { className: 'pv-ai-error', role: 'alert', textContent: last.error })];
    const kids = [note(`From ${last.src.label}${last.src.cut ? ' (shortened to fit)' : ''}${last.cut ? ' · the answer was cut off' : ''}`)];
    if (last.cards) {
      for (const c of last.cards) kids.push(el('article', { className: 'pv-study-note' }, el('p', { className: 'pv-card-front', textContent: c.front }), el('p', { className: 'pv-card-back', textContent: c.back })));
      kids.push(el('div', { className: 'pv-study-row' },
        button(`Add ${last.cards.length} card${last.cards.length === 1 ? '' : 's'}`, 'Add these flashcards to this PDF', () => {
          const n = addCards(last.cards.map(c => ({ page: last.page, ...c })));
          last = null; render(); notify(n ? `${n} card${n === 1 ? '' : 's'} added. Open 🃏 Cards to review them` : 'No cards added (the deck is full)');
        }),
        button('Discard', 'Throw these cards away', () => { last = null; render(); })));
      return kids;
    }
    const body = el('div', { className: 'pv-ai-answer' });
    for (const b of blocks(last.text)) body.append(el('p', { className: b.bullet ? 'pv-ai-bullet' : '' }, ...b.parts.map(p => p.b ? el('strong', { textContent: p.t }) : document.createTextNode(p.t))));
    kids.push(body, el('div', { className: 'pv-study-row' }, button('Copy', 'Copy the answer', async () => { try { await navigator.clipboard.writeText(last.text); notify('Copied'); } catch { notify('Could not copy'); } }), button('Clear', 'Clear the answer', () => { last = null; render(); })));
    return kids;
  }

  function render() {
    if (!side || !tab()) return;
    const scopeBox = el('select', { className: 'pv-ai-scope' }, ...[['auto', 'Selection, or this page'], ['page', 'This page only'], ['range', `A range of pages (max ${MAX_PAGES})`]].map(([v, l]) => el('option', { value: v, textContent: l, selected: v === scope })));
    scopeBox.setAttribute('aria-label', 'What to send');
    scopeBox.onchange = () => { scope = scopeBox.value; render(); };
    const kids = [el('p', { className: 'pv-ai-head', textContent: '✨ AI assistant (Gemini)' }), scopeBox];
    if (scope === 'range') {
      const t = tab(), num = (label, value, set) => { const i = el('input', { type: 'number', min: 1, max: t.doc.numPages, value, placeholder: label }); i.setAttribute('aria-label', label); i.onchange = () => set(i.value); return i; };
      kids.push(el('div', { className: 'pv-study-row' }, el('label', {}, 'From ', num('From page', from || t.page, v => { from = v; })), el('label', {}, 'to ', num('To page', to || from || t.page, v => { to = v; }))));
    }
    const off = { disabled: busy };
    kids.push(el('div', { className: 'pv-study-row' },
      button('Explain', 'Explain this in simple terms', () => run('explain'), off),
      button('Summarise', 'Summarise this', () => run('summarise'), off),
      button('🃏 Flashcards', `Make ${CARD_COUNT} flashcards to review`, () => run('cards'), off)));
    const q = el('input', { type: 'text', className: 'pv-study-find', maxLength: 500, value: typed, placeholder: 'Ask a question about this text…' });
    q.setAttribute('aria-label', 'Question');
    q.oninput = () => { typed = q.value; };
    q.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); run('ask', q.value); } };
    q.onkeyup = e => e.stopPropagation();
    kids.push(q, el('div', { className: 'pv-study-row' }, button('Ask', 'Ask the question (Enter)', () => run('ask', q.value), off)));
    kids.push(...result(), note('Only the text above is sent to Google. Free-tier limits apply, so wait a moment between requests. AI can be wrong: check important facts in the PDF.'));
    side.replaceChildren(...kids);
  }

  return {
    show(target) { side = target; render(); },
    /** A different PDF is shown: drop the answer. */
    reset() { last = null; },
  };
}
