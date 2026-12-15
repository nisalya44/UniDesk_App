// Builds a new PDF from a page plan. Source files are only read.
import { PDFDocument, degrees } from '../vendor/pdf-lib.min.js';

export async function buildPdf(sources, plan) {
  if (!plan.length) throw new Error('A PDF needs at least one page.');
  const out = await PDFDocument.create(), pages = new Map();
  for (const [src, { bytes, name }] of sources.entries()) {
    const wanted = [...new Set(plan.filter(p => p.src === src).map(p => p.page))];
    if (!wanted.length) continue;
    let doc;
    try { doc = await PDFDocument.load(bytes, { updateMetadata: false }); }
    catch { throw new Error(`${name} is protected or damaged, so its pages cannot be copied.`); }
    (await out.copyPages(doc, wanted)).forEach((page, i) => pages.set(`${src}:${wanted[i]}`, page));
  }
  for (const entry of plan) {
    const page = pages.get(`${entry.src}:${entry.page}`);
    if (entry.turn) page.setRotation(degrees((page.getRotation().angle + entry.turn) % 360));
    out.addPage(page);
  }
  return out.save();
}
