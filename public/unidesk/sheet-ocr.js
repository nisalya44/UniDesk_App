/**
 * sheet-ocr.js
 * ---------------------------------------------------------------------------
 * Reads scanned "Index No | Grade" result sheets with a LOCAL OCR engine (tesseract.js + the bundled English model).
 * Nothing leaves the computer: workerPath / corePath / langPath all point at files shipped inside the app.
 *
 * How it reads a page:
 *   1. find the table grids (sheet-grid.js)
 *   2. take the Index column and the Grade column of each table as two clean images
 *      (ruling lines wiped), and read each with a character whitelist - far more accurate than reading the whole page
 *   3. pair the two columns by their vertical position
 * If no table is found, the whole page is read as plain text instead.
 *
 * The OCR engine and the image conversion are injected, so this file also runs in Node tests.
 */
import { toGray, findTables, prepareColumn } from './sheet-grid.js';

const ID_CHARS = 'ICT/0123456789';
const GRADE_CHARS = 'ABCDEFSNW+-()& ';

/**
 * OCR often loses the small "+" or "-" after a grade on low-resolution scans, so look at the ink itself:
 * a second blob right of the letter is the sign. Flat = "-", about as tall as wide = "+".
 * Returns '+', '-' or null (no separate blob: keep what OCR read).
 */
export function signFromInk(img, y0, y1) {
  const top = Math.max(0, Math.floor(y0) - 4), bottom = Math.min(img.height, Math.ceil(y1) + 4);
  const blobs = [];
  let cur = null;
  for (let x = 0; x < img.width; x++) {
    let lo = -1, hi = -1;
    for (let y = top; y < bottom; y++) if (img.data[y * img.width + x] < 128) { if (lo < 0) lo = y; hi = y; }
    if (lo < 0) { cur = null; continue; }
    if (!cur) blobs.push((cur = { x0: x, x1: x, lo, hi }));
    else { cur.x1 = x; cur.lo = Math.min(cur.lo, lo); cur.hi = Math.max(cur.hi, hi); }
  }
  const real = blobs.filter((b) => b.x1 - b.x0 >= 4);
  if (real.length !== 2) return null;
  const [letter, sign] = real;
  const lh = letter.hi - letter.lo + 1, sh = sign.hi - sign.lo + 1, sw = sign.x1 - sign.x0 + 1;
  const middle = (sign.lo + sign.hi) / 2;
  if (sw > (letter.x1 - letter.x0 + 1) * 1.1 || middle < letter.lo || middle > letter.hi) return null;
  if (sh <= lh * 0.38 && sw >= sh * 1.1) return '-';
  if (sh >= lh * 0.4 && sh <= lh * 0.85 && sw >= sh * 0.6) return '+';
  return null;
}

/**
 * @param pages   [{ width, height, rgba }]
 * @param opts    { createWorker, workerOptions, toImage(prepared) -> OCR input, onProgress(done,total,message) }
 * @returns       { cells:[{id,grade,idConf,gradeConf,page}], fallbackLines:string[], pagesWithoutTables:number[] }
 */
export async function ocrSheetPages(pages, { createWorker, workerOptions = {}, toImage, onProgress = () => {} }) {
  const mk = async (chars, psm = '6') => {
    const w = await createWorker('eng', 1, workerOptions);
    await w.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: chars, preserve_interword_spaces: '1' });
    return w;
  };
  onProgress(0, pages.length, 'Starting the offline reader…');
  const idWorker = await mk(ID_CHARS), gradeWorker = await mk(GRADE_CHARS);
  let textWorker = null;
  const cells = [], fallbackLines = [], pagesWithoutTables = [];
  try {
    for (let p = 0; p < pages.length; p++) {
      const pg = pages[p];
      onProgress(p, pages.length, `Reading page ${p + 1} of ${pages.length}…`);
      const gray = toGray(pg.rgba, pg.width, pg.height);
      const tables = findTables(gray, pg.width, pg.height);
      if (!tables.length) {
        pagesWithoutTables.push(p + 1);
        if (!textWorker) { textWorker = await createWorker('eng', 1, workerOptions); await textWorker.setParameters({ tessedit_pageseg_mode: '6' }); }
        const t = await textWorker.recognize(toImage({ data: gray, width: pg.width, height: pg.height }));
        fallbackLines.push(...t.data.text.split('\n').map((l) => l.trim()).filter(Boolean));
        continue;
      }
      for (const [ti, t] of tables.entries()) {
        const idImg = prepareColumn(gray, pg.width, pg.height, { x0: t.xs[0], x1: t.xs[1], y0: t.y0, y1: t.y1 });
        const grImg = prepareColumn(gray, pg.width, pg.height, { x0: t.xs[1], x1: t.xs[t.xs.length - 1], y0: t.y0, y1: t.y1 });
        if (!idImg || !grImg) continue;
        const a = (await idWorker.recognize(toImage(idImg), {}, { blocks: true })).data;
        const b = (await gradeWorker.recognize(toImage(grImg), {}, { blocks: true })).data;
        const lines = (d) => (d.lines || []).map((l) => ({ text: l.text.trim(), yc: (l.bbox.y0 + l.bbox.y1) / 2, y0: l.bbox.y0, y1: l.bbox.y1, conf: l.confidence })).filter((l) => l.text);
        const L = lines(a), G = lines(b);
        const rowH = L.length > 1 ? (L[L.length - 1].yc - L[0].yc) / (L.length - 1) : 60;
        const used = new Set();
        for (const [li, l] of L.entries()) {
          let best = -1;
          G.forEach((g, i) => { if (!used.has(i) && Math.abs(g.yc - l.yc) < rowH * 0.6 && (best < 0 || Math.abs(g.yc - l.yc) < Math.abs(G[best].yc - l.yc))) best = i; });
          if (best >= 0) used.add(best);
          const letter = best >= 0 && /^([ABC])[+-]?$/.exec(G[best].text.replace(/\s+/g, ''));
          if (letter && grImg.data) { const sign = signFromInk(grImg, G[best].y0, G[best].y1); if (sign) G[best].text = letter[1] + sign; }
          cells.push({ id: l.text.replace(/\s+/g, ''), grade: best >= 0 ? G[best].text.replace(/\s+/g, ' ') : '', idConf: l.conf, gradeConf: best >= 0 ? G[best].conf : 0, page: p + 1, row: li, table: `${p + 1}-${ti}`, pos: Math.round((l.yc - L[0].yc) / rowH) });
        }
      }
      onProgress(p + 1, pages.length, `Page ${p + 1} of ${pages.length} done`);
    }
  } finally {
    await Promise.allSettled([idWorker.terminate(), gradeWorker.terminate(), textWorker && textWorker.terminate()]);
  }
  return { cells, fallbackLines, pagesWithoutTables };
}

/** Convert a prepared gray image into a canvas (browser) that the OCR engine accepts. */
export function grayToCanvas(img) {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d');
  const out = ctx.createImageData(img.width, img.height);
  for (let i = 0, p = 0; i < img.data.length; i++, p += 4) { out.data[p] = out.data[p + 1] = out.data[p + 2] = img.data[i]; out.data[p + 3] = 255; }
  ctx.putImageData(out, 0, 0);
  return c;
}
