// Print: asks which pages, draws them as pictures at about 150 dpi and hands them to the system print dialog.
// The pictures are made one at a time and kept as small JPEG files, so a long document does not fill memory.
import { choosePages, printScale, orientation, MAX_PRINT_PAGES } from './print-rules.js';

export function createPrint({ root, tab, hasMarks, source, say }) {
  let box = null, busy = null, area = null, urls = [], fallback = 0;
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

  function cleanup() {
    clearTimeout(fallback); window.removeEventListener('afterprint', cleanup);
    area?.remove(); area = null;
    urls.forEach(u => URL.revokeObjectURL(u)); urls = [];
  }

  async function run(pages, withMarks) {
    const job = busy = { stop: false };
    let src = null;
    try {
      say('Preparing to print…');
      try { src = await source(withMarks); }
      catch (error) { if (!withMarks) throw error; say(`Could not include your markup (${error.message}). Printing without it.`); src = await source(false); }
      cleanup();
      area = document.body.appendChild(el('div', { className: 'pv-printarea' }));
      for (const [i, n] of pages.entries()) {
        if (job.stop) throw new Error('Printing cancelled');
        say(`Preparing page ${i + 1} of ${pages.length}…`);
        const p = await src.doc.getPage(n), base = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: printScale(base.width, base.height) });
        const canvas = el('canvas', { width: Math.ceil(v.width), height: Math.ceil(v.height) });
        try {
          await p.render({ canvasContext: canvas.getContext('2d'), viewport: v }).promise;
          const blob = await new Promise((ok, no) => canvas.toBlob(b => b ? ok(b) : no(new Error('Could not make the picture')), 'image/jpeg', 0.92));
          const url = URL.createObjectURL(blob); urls.push(url);
          area.append(el('div', { className: `pv-sheet ${orientation(base.width, base.height)}` }, el('img', { src: url, alt: `Page ${n}` })));
        } finally { canvas.width = canvas.height = 0; p.cleanup?.(); }
      }
      if (job.stop) throw new Error('Printing cancelled');
      window.addEventListener('afterprint', cleanup); fallback = setTimeout(cleanup, 300000);
      say(''); window.print();
    } catch (error) { cleanup(); say(error.message === 'Printing cancelled' ? 'Printing cancelled' : `Could not print: ${error.message}`); }
    finally { src?.dispose?.(); busy = null; }
  }

  function close() { if (busy) busy.stop = true; box?.remove(); box = null; }

  function open() {
    if (box) { if (box.isConnected) return close(); box = null; } // Esc may have removed it already
    const t = tab(), total = t.doc.numPages;
    const radio = (value, label, checked) => { const r = el('input', { type: 'radio', name: 'pv-print-what', value, checked }); return [r, el('label', {}, r, ' ', label)]; };
    const [rAll, lAll] = radio('all', `All ${total} page${total === 1 ? '' : 's'}`, total <= MAX_PRINT_PAGES), [rPage, lPage] = radio('page', `This page (${t.page})`, total > MAX_PRINT_PAGES);
    const [rRange, lRange] = radio('range', 'Pages', false);
    const range = el('input', { type: 'text', placeholder: '1-3, 5, 8-', size: 14 }); range.setAttribute('aria-label', 'Pages to print');
    range.oninput = () => { rRange.checked = true; };
    const marks = el('input', { type: 'checkbox', checked: true }), marksLabel = el('label', {}, marks, ' Include my highlights and drawings');
    const msg = el('p', { className: 'pv-study-empty', role: 'alert' });
    const go = el('button', { type: 'button', textContent: 'Print…' }), cancel = el('button', { type: 'button', textContent: 'Cancel' });
    go.onclick = () => {
      const kind = [rAll, rPage, rRange].find(r => r.checked)?.value, { pages, error } = choosePages(kind, range.value, total, t.page);
      if (error) { msg.textContent = error; return range.focus(); }
      box.remove(); box = null; run(pages, marks.checked && hasMarks());
    };
    cancel.onclick = close;
    const note = el('p', { className: 'pv-ocr-note', textContent: 'Pages are printed as pictures at about 150 dpi. Choose your printer, paper and copies in the next window.' });
    box = el('div', { className: 'pv-props pv-printbox', role: 'dialog' }, el('div', {}, el('h2', { textContent: 'Print' }),
      el('div', { className: 'pv-printopts' }, lAll, lPage, el('span', {}, lRange, ' ', range), ...(hasMarks() ? [marksLabel] : [])), msg, note, el('div', { className: 'pv-study-row' }, go, cancel)));
    box.setAttribute('aria-label', 'Print');
    box.onclick = e => { if (e.target === box) close(); };
    root.append(box); (total <= MAX_PRINT_PAGES ? rAll : rPage).focus();
  }

  return { open, close, abort() { close(); cleanup(); }, busy: () => !!busy };
}
