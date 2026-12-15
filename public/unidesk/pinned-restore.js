// A small "Reopen PDFs" button, shown when UniDesk starts and after the PDF viewer is closed: last session's PDFs plus pinned ones.
// With `auto` (only at startup, and only if the person turned it on) they are reopened straight away instead.
import { loadPins } from './viewer/pins.js';
import { loadSession, planRestore } from './viewer/session-rules.js';

export function showPinned(doc, { storage, files, getBlob, openPdf, auto = false }) {
  doc.querySelector('.pin-chip')?.remove();
  const known = new Map(files().map(f => [f.id, f]));
  // The PDFs that were open last time, then pinned ones; deleted files and web links drop out.
  const plan = planRestore(loadPins(storage), loadSession(storage), id => known.has(id) && !known.get(id).url), pins = plan.list;
  if (!pins.length || doc.querySelector('.pv')) return null;
  const restore = async () => {
    for (const pin of pins) {
      const blob = await getBlob(pin.id).catch(() => null);
      if (blob) await openPdf(blob, known.get(pin.id).name, pin.id);
    }
  };
  if (auto) { restore().catch(() => {}); return null; } // the person chose to have them reopened without asking
  if (!doc.querySelector('style[data-pin]')) {
    const style = doc.createElement('style'); style.dataset.pin = '';
    style.textContent = '.pin-chip{position:fixed;right:16px;bottom:16px;z-index:80;display:flex;align-items:center;border-radius:12px;background:#20222a;color:#fff;box-shadow:0 10px 30px #0007,0 0 0 1px #fff2;font:13px system-ui,sans-serif}.pin-chip button{background:none;border:0;color:inherit;font:inherit;padding:11px 14px;cursor:pointer}.pin-chip button:hover{background:#ffffff1a}.pin-chip button:first-child{border-radius:12px 0 0 12px}.pin-chip button:last-child{border-radius:0 12px 12px 0;font-size:18px;line-height:1}';
    doc.head.append(style);
  }
  const chip = doc.createElement('div'), open = doc.createElement('button'), dismiss = doc.createElement('button');
  chip.className = 'pin-chip';
  open.type = dismiss.type = 'button';
  open.textContent = plan.fromSession ? `↩️ Reopen ${pins.length} PDF${pins.length === 1 ? '' : 's'} from last time` : `📌 Open ${pins.length} pinned PDF${pins.length === 1 ? '' : 's'}`;
  dismiss.textContent = '×'; dismiss.title = 'Not now'; dismiss.setAttribute('aria-label', 'Not now');
  dismiss.addEventListener('click', () => chip.remove());
  open.addEventListener('click', async () => { chip.remove(); await restore(); });
  chip.append(open, dismiss);
  doc.body.append(chip);
  return chip;
}
