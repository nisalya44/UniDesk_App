// Page manager: reorder, rotate, delete, extract and merge. The result is always saved as a new file.
import { planFor, move, rotate, remove, only, parseRange } from './pages-rules.js';

/** `first` is the open PDF: { name, doc, bytes() }. `open(file)` reads another one with pdf.js. */
export function openPageManager({ root, first, open, download }) {
  const sources = [first];
  let plan = planFor(0, first.doc.numPages), picked = new Set(), history = [], busy = false;

  const box = document.createElement('div');
  box.className = 'pv-pages'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Manage pages');
  box.innerHTML = '<div class="pv-bar"></div><div class="pv-bar"><input type="text" placeholder="Select pages, e.g. 1-3, 7" aria-label="Select pages"><span class="pv-pick" aria-live="polite"></span></div><div class="pv-grid"></div><input type="file" accept="application/pdf" multiple hidden>';
  const [tools, second] = box.querySelectorAll('.pv-bar'), grid = box.querySelector('.pv-grid'), range = second.querySelector('input'), file = box.querySelector('input[type=file]');
  const say = text => { second.querySelector('span').textContent = text; };

  const lazy = new IntersectionObserver(list => list.forEach(async e => {
    if (!e.isIntersecting) return;
    lazy.unobserve(e.target);
    const entry = e.target.entry, page = await sources[entry.src].doc.getPage(entry.page + 1);
    const rotation = (page.rotate + entry.turn) % 360, viewport = page.getViewport({ scale: 150 / page.getViewport({ scale: 1, rotation }).width, rotation });
    const canvas = e.target.querySelector('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
    page.render({ canvasContext: canvas.getContext('2d'), viewport });
  }), { root: grid });

  // Cards are kept and reused, so a thumbnail is drawn again only after it is turned.
  const cards = new Map();
  function card(entry) {
    const key = `${entry.id}:${entry.turn}`;
    let el = cards.get(key);
    if (!el) {
      el = document.createElement('button'); el.type = 'button'; el.append(document.createElement('canvas'), document.createElement('span'));
      el.onclick = e => { e.stopPropagation(); picked.has(entry.id) ? picked.delete(entry.id) : picked.add(entry.id); paint(); };
      cards.set(key, el); lazy.observe(el);
    }
    el.entry = entry;
    return el;
  }
  function paint() {
    grid.replaceChildren(...plan.map((entry, i) => {
      const el = card(entry), on = picked.has(entry.id);
      el.className = on ? 'pv-card on' : 'pv-card'; el.setAttribute('aria-pressed', on);
      el.lastChild.textContent = `${i + 1}${entry.src ? ' · ' + sources[entry.src].name : ''}`;
      return el;
    }));
    say(`${picked.size} selected · ${plan.length} pages`);
  }
  const change = next => { history.push(plan); plan = next; paint(); };
  const need = () => picked.size || (say('Click the pages first'), false);

  async function save(list, suffix) {
    if (busy) return;
    busy = true; say('Saving…');
    try {
      const { buildPdf } = await import('./pages-build.js');
      const files = await Promise.all(sources.map(async (s, i) => ({ name: s.name, bytes: list.some(p => p.src === i) ? await s.bytes() : null })));
      const bytes = await buildPdf(files, list);
      download(new Blob([bytes], { type: 'application/pdf' }), first.name.replace(/\.pdf$/i, '') + ` (${suffix}).pdf`);
      say(`Saved a new PDF with ${list.length} page${list.length === 1 ? '' : 's'}`);
    } catch (error) { say(error.message); }
    busy = false;
  }

  function close() { lazy.disconnect(); sources.slice(1).forEach(s => s.close()); box.remove(); }

  for (const [label, run] of [
    ['◀ Move', () => need() && change(move(plan, picked, -1))],
    ['Move ▶', () => need() && change(move(plan, picked, 1))],
    ['⟳ Rotate', () => need() && change(rotate(plan, picked))],
    ['🗑 Delete', () => { if (!need()) return; if (picked.size >= plan.length) return say('Keep at least one page'); change(remove(plan, picked)); picked = new Set(); paint(); }],
    ['↶ Undo', () => { if (!history.length) return; plan = history.pop(); paint(); }],
    ['Select all', () => { picked = picked.size === plan.length ? new Set() : new Set(plan.map(p => p.id)); paint(); }],
    ['➕ Add PDF', () => file.click()],
    ['Extract selected', () => need() && save(only(plan, picked), 'extract')],
    ['💾 Save new PDF', () => save(plan, 'edited')],
    ['✕ Close', close],
  ]) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = label;
    b.onclick = e => { e.stopPropagation(); run(); }; tools.append(b);
  }
  range.oninput = () => { picked = new Set(parseRange(range.value, plan.length).map(n => plan[n - 1].id)); paint(); };
  file.onchange = async () => {
    for (const f of file.files) {
      try { const source = await open(f); const src = sources.push(source) - 1; change([...plan, ...planFor(src, source.doc.numPages)]); }
      catch { say(`Could not open ${f.name}`); }
    }
    file.value = '';
  };
  // Keep drops and clicks away from the viewer underneath.
  box.ondragover = box.ondrop = e => { e.preventDefault(); e.stopPropagation(); };
  box.onclick = e => e.stopPropagation();
  root.append(box); paint();
  return { close };
}
