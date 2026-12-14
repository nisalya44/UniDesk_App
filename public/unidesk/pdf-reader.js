/**
 * pdf-reader.js
 * ---------------------------------------------------------------------------
 * Opens a PDF file and returns its text as LINES (what a person reads left to
 * right, top to bottom). The result is handed to timetable-parser.js.
 *
 * Two ways to read a PDF:
 *   readPdfLines()      just the text, as lines (simple layouts)
 *   readPdfDocument()   text lines PLUS the position of every piece of text and the
 *                       thick separator bars drawn between table blocks. Table-style
 *                       timetables (a date cell merged over many rows, text vertically
 *                       centred in cells) can only be read correctly with positions.
 *
 * - pdf.js is bundled with the app (vendor/pdf.min.js + vendor/pdf.worker.min.js)
 *   so reading a PDF works completely OFFLINE. The files were renamed from
 *   ".mjs" to ".js" on purpose: the desktop app's tiny web server (main.cjs)
 *   only knows the ".js" content-type.
 * - The pdf.js library is loaded lazily (only when the student actually
 *   imports a PDF) so the app still starts quickly.
 * - `pdfjs` can be passed in, which is how the Node tests reuse this file.
 */

let cachedLib = null;

/** Load pdf.js once and tell it where its worker file is. */
async function loadPdfJs() {
  if (cachedLib) return cachedLib;
  const lib = await import('./vendor/pdf.min.js');
  lib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.js', import.meta.url).href;
  cachedLib = lib;
  return lib;
}

/**
 * Group the small text pieces pdf.js returns into whole lines.
 * Each piece has a position: transform[4] = x (left), transform[5] = y (bottom).
 * Pieces whose y is almost the same belong to the same line.
 * @param {Array<{str:string,transform:number[],width:number,height:number}>} items
 * @returns {string[]} lines, top to bottom
 */
export function itemsToLines(items) {
  const pieces = items
    .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
    .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, h: it.height || 10 }));
  // PDF y grows upwards, so sort from the largest y (top of the page) downwards.
  pieces.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows = [];
  for (const p of pieces) {
    const row = rows[rows.length - 1];
    const tolerance = Math.max(2.5, p.h * 0.55);          // how far apart (in y) two pieces may be and still share a line
    if (row && Math.abs(row.y - p.y) <= tolerance) row.items.push(p);
    else rows.push({ y: p.y, items: [p] });
  }

  return rows.map((row) => {
    row.items.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEnd = null;
    for (const it of row.items) {
      // A visible gap -> put a space. Pieces that touch (split words) are glued back together.
      if (prevEnd !== null) text += it.x - prevEnd > it.h * 0.15 ? ' ' : '';
      text += it.str;
      prevEnd = it.x + it.w;
    }
    return text;
  });
}

/**
 * Read every page of a PDF.
 * @param {ArrayBuffer|Uint8Array} source  the PDF file bytes
 * @param {object} [pdfjs]  an already loaded pdf.js module (tests); default = bundled copy
 * @returns {Promise<{lines:string[], pages:number, chars:number}>}
 */
export async function readPdfLines(source, pdfjs) {
  const lib = pdfjs || (await loadPdfJs());
  // pdf.js takes ownership of the buffer it is given, so hand it a copy.
  const bytes = source instanceof Uint8Array ? source.slice() : new Uint8Array(source.slice(0));
  const doc = await lib.getDocument({ data: bytes, useSystemFonts: true, isEvalSupported: false }).promise;
  const lines = [];
  let chars = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const pageLines = itemsToLines(content.items);
    chars += pageLines.join('').length;
    lines.push(...pageLines);
    page.cleanup();
  }
  const pages = doc.numPages;
  await doc.destroy();
  return { lines, pages, chars };
}


/* ------------------------------------------------------------------ */
/* Page model: text pieces with positions + separator bars             */
/* ------------------------------------------------------------------ */

/** 3x3 matrix helpers for the PDF "current transformation matrix" (CTM). [a,b,c,d,e,f] */
const mulM = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
const applyM = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * Find the dark grey horizontal bars that run across the whole table (they separate one exam
 * day from the next).
 *
 * pdf.js gives us the page's drawing commands. We replay them, track the transformation matrix
 * and keep every FILLED rectangle that is
 *   - almost as wide as the page,
 *   - not too tall (<= 24 pt: the coloured session bands are much taller), and
 *   - a NEUTRAL, DARK grey (red = green = blue, luminance below 0.7).
 *     Blue/pink session bands, the white date cells and the light-grey header row are all excluded
 *     by colour - this is more reliable than judging the thickness (bars vary between 8 and 15 pt).
 * @returns {Array<{y0:number,y1:number}>} bars in page coordinates (y grows upwards), top first
 */
async function findSeparatorBars(page, lib, pageWidth) {
  const bars = [];
  try {
    const OPS = lib.OPS, list = await page.getOperatorList();
    let ctm = [1, 0, 0, 1, 0, 0]; const stack = []; let rgb = [0, 0, 0]; let paths = [];
    for (let i = 0; i < list.fnArray.length; i++) {
      const fn = list.fnArray[i], a = list.argsArray[i];
      if (fn === OPS.save) stack.push(ctm.slice());
      else if (fn === OPS.restore) ctm = stack.pop() || ctm;
      else if (fn === OPS.transform) ctm = mulM(a, ctm);
      else if (fn === OPS.setFillRGBColor) rgb = [a[0], a[1], a[2]];
      else if (fn === OPS.constructPath) {
        // a[0] = list of path commands, a[1] = their coordinates (pdf.js 4.x format)
        const data = a[1]; let k = 0; const pts = [];
        for (const op of a[0]) {
          if (op === OPS.moveTo || op === OPS.lineTo) { pts.push(applyM(ctm, data[k], data[k + 1])); k += 2; }
          else if (op === OPS.curveTo) k += 6; else if (op === OPS.curveTo2 || op === OPS.curveTo3) k += 4;
        }
        if (pts.length >= 3) { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); paths.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }); }
      } else if (fn === OPS.fill || fn === OPS.eoFill) {
        const luma = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
        const neutral = Math.max(...rgb) - Math.min(...rgb) <= 12;
        for (const r of paths) {
          const h = r.y1 - r.y0;
          if (neutral && luma < 0.7 && luma > 0.05 && r.x1 - r.x0 >= pageWidth * 0.8 && h >= 0.5 && h <= 24) bars.push({ y0: r.y0, y1: r.y1 });
        }
        paths = [];
      } else if (fn === OPS.endPath) paths = [];
    }
  } catch (e) { /* unknown drawing format -> no bars; the parser falls back to its other strategies */ }
  return bars.sort((a, b) => b.y1 - a.y1);
}

/**
 * Read a PDF with everything the table-aware parser needs.
 * @returns {Promise<{lines:string[], pages:Array<{width:number,height:number,items:Array,bars:Array}>, pageCount:number, chars:number}>}
 *   items: { str, x, y, w, h }  (x = left edge, y = baseline, PDF coordinates: y grows UPWARDS)
 */
export async function readPdfDocument(source, pdfjs) {
  const lib = pdfjs || (await loadPdfJs());
  const bytes = source instanceof Uint8Array ? source.slice() : new Uint8Array(source.slice(0));
  const doc = await lib.getDocument({ data: bytes, useSystemFonts: true, isEvalSupported: false }).promise;
  const lines = [], pages = [];
  let chars = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const pageLines = itemsToLines(content.items);
    chars += pageLines.join('').length;
    lines.push(...pageLines);
    const items = content.items
      .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
      .map((it) => ({ str: it.str.replace(/\s+/g, ' ').trim(), x: it.transform[4], y: it.transform[5], w: it.width || 0, h: it.height || 10 }));
    pages.push({ width: view.width, height: view.height, items, bars: await findSeparatorBars(page, lib, view.width) });
    page.cleanup();
  }
  const pageCount = doc.numPages;
  await doc.destroy();
  return { lines, pages, pageCount, chars };
}

/**
 * Draw PDF pages onto canvases and hand back their pixels (used for scanned result sheets that have no text).
 * @returns {Promise<Array<{pageNo:number,width:number,height:number,rgba:Uint8ClampedArray}>>}
 */
export async function renderPdfPages(source, { scale = 3, pdfjs, onPage } = {}) {
  const lib = pdfjs || (await loadPdfJs());
  const bytes = source instanceof Uint8Array ? source.slice() : new Uint8Array(source.slice(0));
  const doc = await lib.getDocument({ data: bytes, useSystemFonts: true, isEvalSupported: false }).promise;
  const out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    out.push({ pageNo: n, width: canvas.width, height: canvas.height, rgba: img.data });
    canvas.width = canvas.height = 0;
    page.cleanup();
    if (onPage) onPage(n, doc.numPages);
  }
  await doc.destroy();
  return out;
}
