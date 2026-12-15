// Viewer OCR rules: turning the OCR engine's answer into stored lines, and placing those lines over a page. Pure; no DOM, no storage.
// A stored line is { t: text, r: [x1, y1, x2, y2] } with the rectangle in PDF units, so zoom and rotation never move it
// (the same idea as annotations). A page record is { rot, lines } where rot is the page's own rotation when it was read.
export const MIN_CONFIDENCE = 35, MAX_LINES = 2000, MAX_LINE_TEXT = 1000, TARGET_SCALE = 2.5, MAX_SIDE = 3600;

/** How big to draw a page for the reader: sharp enough for small print, never huge. */
export const renderScale = (width, height) => Math.min(TARGET_SCALE, MAX_SIDE / Math.max(width, height, 1));

const round = n => Math.round(n * 10) / 10;
const hasWord = s => /[\p{L}\p{N}]/u.test(s);

/** Does a page's own text layer hold anything readable? Such pages are not read again by OCR. */
export const hasNativeText = items => items.some(i => typeof i?.str === 'string' && hasWord(i.str));

/**
 * Lines from the engine's result. `toPdf(x, y)` turns a pixel of the page image into PDF units.
 * Lines the engine is unsure about, and lines with no letters or digits (stray marks), are left out.
 */
export function linesFromData(data, toPdf, minConfidence = MIN_CONFIDENCE) {
  const found = Array.isArray(data?.lines) ? data.lines
    : (data?.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => p.lines || []));
  const out = [];
  for (const l of found) {
    const t = String(l?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LINE_TEXT), b = l?.bbox;
    if (!t || !hasWord(t) || !(Number(l.confidence) >= minConfidence) || !b || ![b.x0, b.y0, b.x1, b.y1].every(Number.isFinite)) continue;
    const [ax, ay] = toPdf(b.x0, b.y0), [bx, by] = toPdf(b.x1, b.y1);
    const r = [round(Math.min(ax, bx)), round(Math.min(ay, by)), round(Math.max(ax, bx)), round(Math.max(ay, by))];
    if (r[2] - r[0] <= 0 || r[3] - r[1] <= 0) continue;
    out.push({ t, r });
    if (out.length >= MAX_LINES) break;
  }
  return out;
}

const validLine = l => l && typeof l.t === 'string' && l.t.trim() !== '' && Array.isArray(l.r) && l.r.length === 4 && l.r.every(Number.isFinite) && l.r[2] > l.r[0] && l.r[3] > l.r[1];
/** A stored page record, or null when it is damaged. Damaged lines are dropped; a page with no lines is valid ("read, nothing found"). */
export function parseRecord(rec) {
  if (!rec || typeof rec !== 'object' || !Array.isArray(rec.lines) || ![0, 90, 180, 270].includes(rec.rot)) return null;
  return { rot: rec.rot, lines: rec.lines.filter(validLine).slice(0, MAX_LINES) };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/**
 * Where one line goes on screen. `box` is [left, top, width, height] of the line in the page as drawn,
 * `turn` how far the page is turned from when it was read (0, 90, 180 or 270), and `widthPer100` how wide the text is at a font size of 100.
 * The text is squeezed or stretched along its own direction so it covers exactly the printed line.
 */
export function placeLine([left, top, w, h], turn, widthPer100) {
  const flat = turn % 180 === 0, along = flat ? w : h, across = flat ? h : w;
  const font = Math.max(4, across * 0.85), natural = widthPer100 * font / 100;
  const stretch = natural > 0 ? clamp(along / natural, 0.2, 5) : 1;
  const [x, y] = turn === 90 ? [left + w, top] : turn === 180 ? [left + w, top + h] : turn === 270 ? [left, top + h] : [left, top];
  return { left: x, top: y, font, transform: `${turn ? `rotate(${turn}deg) ` : ''}scaleX(${Math.round(stretch * 1000) / 1000})` };
}

/** Pages still to read, in order. */
export const pagesToRead = (total, done) => Array.from({ length: total }, (_, i) => i + 1).filter(n => !done.has(n));
export const summary = (count, total) => count ? `${count} of ${total} page${total === 1 ? '' : 's'}` : 'None';
