// Study notes panel: write notes per page, quote selected text, search, export. Stored apart from the PDF (pv-study:<file key>).
import { parseNotes, makeNote, addNote, removeNote, editNote, sortNotes, filterNotes, toMarkdown, exportName, MAX_TEXT } from './study-rules.js';

const PREFIX = 'pv-study:';
const read = key => { try { return localStorage.getItem(key); } catch { return null; } };

export function createStudy({ root, main, tab, go, notify, download }) {
  let side = null, editing = null, query = '', undoable = null;

  // Reloads when the stored copy changed underneath us, for example after restoring a backup.
  function notes(t = tab()) {
    const raw = read(PREFIX + t.key);
    if (!t.study || t.studyRaw !== raw) { t.studyRaw = raw; t.study = parseNotes(raw); }
    return t.study;
  }
  function commit(next) {
    const t = tab();
    if (next === notes(t)) return false;
    t.study = next;
    try { localStorage.setItem(PREFIX + t.key, JSON.stringify(next)); } catch { notify('Could not save notes: browser storage is full'); }
    t.studyRaw = read(PREFIX + t.key);
    render();
    return true;
  }

  /** The selected page text and the page it sits on, or null. */
  function selection() {
    const s = getSelection();
    if (!s || !s.rangeCount || s.isCollapsed) return null;
    const range = s.getRangeAt(0);
    if (!main.contains(range.commonAncestorContainer)) return null;
    const text = s.toString().replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const el = (range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement)?.closest?.('.pv-page');
    return { text, page: el ? +el.dataset.n : tab().page };
  }

  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (label, title, run, props = {}) => {
    const b = el('button', { type: 'button', textContent: label, title, ...props });
    b.setAttribute('aria-label', title);
    b.onclick = e => { e.stopPropagation(); run(); };
    return b;
  };

  function editor(draft) {
    const t = tab(), box = el('div', { className: 'pv-study-edit' });
    const page = el('input', { type: 'number', min: 1, max: t.doc.numPages, value: draft.page, ariaLabel: 'Page' });
    page.setAttribute('aria-label', 'Page');
    const area = el('textarea', { value: draft.text, placeholder: 'Write your note', maxLength: MAX_TEXT });
    area.setAttribute('aria-label', 'Note text');
    const save = () => {
      const n = Math.min(Math.max(1, Math.trunc(Number(page.value)) || draft.page), t.doc.numPages);
      if (!area.value.trim()) return area.focus();
      editing = null;
      if (draft.id) commit(editNote(notes(), draft.id, { text: area.value, page: n }));
      else commit(addNote(notes(), makeNote({ page: n, text: area.value, quote: draft.quote })));
      render();
    };
    area.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } };
    const row = el('div', { className: 'pv-study-row' }, el('label', {}, 'Page ', page), button('Save', 'Save note (Ctrl+Enter)', save), button('Cancel', 'Cancel', () => { editing = null; render(); }));
    box.append(...(draft.quote ? [el('blockquote', { textContent: draft.quote })] : []), area, row);
    setTimeout(() => area.focus(), 0);
    return box;
  }

  function card(n) {
    if (editing?.id === n.id) return editor(editing);
    const c = el('article', { className: 'pv-study-note' });
    const when = n.edited ? 'edited' : 'added', stamp = new Date(n.edited ?? n.made).toLocaleDateString();
    c.append(
      el('div', { className: 'pv-study-head' }, button(`p.${n.page}`, `Go to page ${n.page}`, () => go(n.page)), el('small', { textContent: `${when} ${stamp}` })),
      ...(n.quote ? [el('blockquote', { textContent: n.quote })] : []),
      el('p', { textContent: n.text }),
      el('div', { className: 'pv-study-row' },
        button('Edit', `Edit note on page ${n.page}`, () => { editing = { id: n.id, page: n.page, text: n.text, quote: n.quote }; render(); }),
        button('Delete', `Delete note on page ${n.page}`, () => { undoable = n; if (editing?.id === n.id) editing = null; commit(removeNote(notes(), n.id)); })),
    );
    return c;
  }

  function startNew(withQuote) {
    const t = tab(), sel = withQuote ? selection() : null;
    if (withQuote && !sel) return notify('Select some text in the PDF first');
    editing = { id: null, page: sel?.page ?? t.page, text: '', quote: sel?.text || '' };
    render();
  }

  function render() {
    if (!side || !tab()) return;
    const all = notes(), shown = sortNotes(filterNotes(all, query));
    const find = el('input', { type: 'search', className: 'pv-study-find', placeholder: 'Search notes', value: query });
    find.setAttribute('aria-label', 'Search notes');
    find.oninput = () => { query = find.value; render(); const f = side.querySelector('.pv-study-find'); f.focus(); f.setSelectionRange(query.length, query.length); };
    const quote = button('❝ Quote', 'New note from the selected text', () => startNew(true));
    quote.onmousedown = e => e.preventDefault(); // keeps the text selected while the button is pressed
    const tools = el('div', { className: 'pv-study-row' },
      button('+ Note', 'New note on this page', () => startNew(false)), quote,
      button('Export', 'Save the notes as a Markdown file', () => { if (all.length) download(new Blob([toMarkdown(tab().name, all)], { type: 'text/markdown' }), `${exportName(tab().name)}-notes.md`); else notify('No notes to export yet'); }),
      button('Copy', 'Copy the notes as Markdown', async () => { if (!all.length) return notify('No notes to copy yet'); try { await navigator.clipboard.writeText(toMarkdown(tab().name, all)); notify('Notes copied'); } catch { notify('Could not copy'); } }));
    const kids = [find, tools];
    if (undoable) kids.push(el('div', { className: 'pv-study-row' }, el('small', { textContent: 'Note deleted.' }), button('Undo', 'Put the deleted note back', () => { const n = undoable; undoable = null; commit(addNote(notes(), n)); render(); })));
    if (editing && !editing.id) kids.push(editor(editing));
    kids.push(...shown.map(card));
    if (!shown.length && !(editing && !editing.id)) kids.push(el('p', { className: 'pv-study-empty', textContent: all.length ? 'No notes match.' : 'No notes yet. Use + Note, or select text and press ❝ Quote.' }));
    side.replaceChildren(...kids);
  }

  return {
    /** Fills the given side panel. */
    show(target) { side = target; render(); },
    /** A different PDF is shown: drop the half-written note and the undo. */
    reset() { editing = null; undoable = null; query = ''; },
    /** Escape closes the editor, then clears the search. Returns false when there is nothing to close. */
    escape() {
      if (!side || side.hidden || side.dataset.kind !== 'study') return false;
      if (editing) { editing = null; render(); return true; }
      if (query) { query = ''; render(); return true; }
      return false;
    },
  };
}
