// Bookmarks section of the Contents panel: list, filter, name, colour, remove (with undo).
import { COLORS, MAX_NAME, toggleMark, editMark, removeMark, restoreMark, filterMarks, colorsUsed, markAt, label, hexOf } from './marks-rules.js';

export function createBookmarks({ tab, go, changed, notify }) {
  let editing = null, undoable = null, query = '', color = '';

  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (text, title, run, props = {}) => { const b = el('button', { type: 'button', textContent: text, title, ...props }); b.setAttribute('aria-label', title); b.onclick = e => { e.stopPropagation(); run(); }; return b; };
  const dot = c => el('i', { className: 'pv-dot', style: c ? `background:${hexOf(c)}` : '', title: c || 'No colour' });
  const commit = list => { tab().marks = list; changed(); };

  function editor(m) {
    const t = tab(), wrap = el('div', { className: 'pv-study-edit' });
    let pick = m.color;
    const name = el('input', { type: 'text', value: m.name, maxLength: MAX_NAME, placeholder: `Name (page ${m.page})` });
    name.setAttribute('aria-label', 'Bookmark name');
    const swatches = el('div', { className: 'pv-swatches' });
    const paint = () => swatches.replaceChildren(...[{ id: '', label: 'No colour' }, ...COLORS].map(c => {
      const b = el('button', { type: 'button', className: 'pv-swatch' + (pick === c.id ? ' on' : ''), title: c.label });
      b.setAttribute('aria-label', c.label); b.setAttribute('aria-pressed', pick === c.id);
      if (c.id) b.style.background = c.hex; else b.textContent = '∅';
      b.onclick = e => { e.stopPropagation(); pick = c.id; paint(); };
      return b;
    }));
    paint();
    const save = () => { editing = null; commit(editMark(t.marks, m.page, { name: name.value, color: pick })); };
    name.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); save(); } };
    name.onkeyup = e => e.stopPropagation();
    wrap.append(name, swatches, el('div', { className: 'pv-study-row' },
      button('Save', 'Save the bookmark (Enter)', save),
      button('Remove', 'Remove this bookmark', () => remove(m.page)),
      button('Cancel', 'Cancel (Esc)', () => { editing = null; changed(); })));
    setTimeout(() => name.focus(), 0);
    return wrap;
  }

  function remove(page) {
    const t = tab(), at = markAt(t.marks, page);
    editing = null; undoable = at && (at.name || at.color) ? at : null; // an unnamed bookmark is not worth an Undo row
    commit(removeMark(t.marks, page));
  }

  function row(m) {
    if (editing === m.page) return editor(m);
    return el('div', { className: 'pv-mark-row' }, dot(m.color),
      button(label(m), `Go to page ${m.page}`, () => go(m.page), { className: 'pv-mark-go' }),
      ...(m.name ? [el('small', { textContent: `p.${m.page}` })] : []),
      button('✎', `Edit the bookmark on page ${m.page}`, () => { editing = m.page; changed(); }, { className: 'pv-mark-edit' }));
  }

  return {
    /** The nodes for the top of the Contents panel. Empty when there are no bookmarks (and nothing to undo). */
    nodes() {
      const t = tab(), all = t.marks, kids = [], rows = el('div');
      const fill = () => {
        const shown = filterMarks(all, { query, color });
        rows.replaceChildren(...shown.map(row), ...(all.length && !shown.length ? [el('p', { className: 'pv-study-empty', textContent: 'No bookmark matches.' })] : []));
      };
      fill();
      if (!all.length && !undoable) return [];
      kids.push(el('div', { className: 'pv-toc-head', textContent: `🔖 Bookmarks (${all.length})` }));
      if (undoable) kids.push(el('div', { className: 'pv-study-row' }, el('small', { textContent: 'Bookmark removed.' }), button('Undo', 'Put the bookmark back', () => { const m = undoable; undoable = null; commit(restoreMark(tab().marks, m)); })));
      if (all.length > 4) {
        const q = el('input', { type: 'search', className: 'pv-study-find', value: query, placeholder: 'Find a bookmark…' });
        q.setAttribute('aria-label', 'Find a bookmark');
        q.oninput = () => { query = q.value; fill(); }; // only the rows redraw, so typing keeps its focus
        q.onkeyup = e => e.stopPropagation();
        kids.push(q);
        const used = colorsUsed(all);
        if (used.length) kids.push(el('div', { className: 'pv-swatches' }, ...[{ id: '', label: 'All colours' }, ...used].map(c => {
          const b = el('button', { type: 'button', className: 'pv-swatch' + (color === c.id ? ' on' : ''), title: c.label });
          b.setAttribute('aria-label', c.label); b.setAttribute('aria-pressed', color === c.id);
          if (c.id) b.style.background = c.hex; else b.textContent = 'All';
          b.onclick = e => { e.stopPropagation(); color = c.id; changed(); };
          return b;
        })));
      }
      kids.push(rows);
      return kids;
    },
    /** The 🔖 button / shortcut. Adds or removes the bookmark on the current page and says what happened. */
    toggle(openPanel) {
      const t = tab(), r = toggleMark(t.marks, t.page);
      if (r.full) return notify('Too many bookmarks in this PDF');
      if (r.added) { undoable = null; editing = openPanel ? t.page : null; commit(r.list); return notify(openPanel ? 'Bookmarked. Give it a name below' : 'Bookmarked. Open Contents to name or colour it'); }
      undoable = r.removed.name || r.removed.color ? r.removed : null; editing = null;
      commit(r.list); notify('Bookmark removed');
    },
    /** A different PDF is shown. */
    reset() { editing = null; undoable = null; query = ''; color = ''; },
    /** Escape closes the name editor. Returns false when none is open. */
    escape() { if (editing === null) return false; editing = null; changed(); return true; },
  };
}
