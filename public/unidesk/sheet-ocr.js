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
      for (const t of tables) {
        const idImg = prepareColumn(gray, pg.width, pg.height, { x0: t.xs[0], x1: t.xs[1], y0: t.y0, y1: t.y1 });
        const grImg = prepareColumn(gray, pg.width, pg.height, { x0: t.xs[1], x1: t.xs[t.xs.length - 1], y0: t.y0, y1: t.y1 });
        if (!idImg || !grImg) continue;
        const a = (await idWorker.recognize(toImage(idImg), {}, { blocks: true })).data;
        const b = (await gradeWorker.recognize(toImage(grImg), {}, { blocks: true })).data;
        const lines = (d) => (d.lines || []).map((l) => ({ text: l.text.trim(), yc: (l.bbox.y0 + l.bbox.y1) / 2, conf: l.confidence })).filter((l) => l.text);
        const L = lines(a), G = lines(b);
        const rowH = L.length > 1 ? (L[L.length - 1].yc - L[0].yc) / (L.length - 1) : 60;
        const used = new Set();
        for (const [li, l] of L.entries()) {
          let best = -1;
          G.forEach((g, i) => { if (!used.has(i) && Math.abs(g.yc - l.yc) < rowH * 0.6 && (best < 0 || Math.abs(g.yc - l.yc) < Math.abs(G[best].yc - l.yc))) best = i; });
          if (best >= 0) used.add(best);
          cells.push({ id: l.text.replace(/\s+/g, ''), grade: best >= 0 ? G[best].text.replace(/\s+/g, ' ') : '', idConf: l.conf, gradeConf: best >= 0 ? G[best].conf : 0, page: p + 1, row: li });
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
