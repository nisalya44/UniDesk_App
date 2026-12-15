// Writes the marks into a new copy of the PDF. The original file is never changed.
// Highlights and drawings are drawn onto the page; notes become real PDF sticky notes.
import { PDFDocument, PDFName, PDFHexString, BlendMode, LineCapStyle, rgb } from '../vendor/pdf-lib.min.js';
import { COLORS } from './annot-rules.js';

const ink = name => rgb(...[1, 3, 5].map(i => parseInt(COLORS[name].slice(i, i + 2), 16) / 255));

/** The area to paint for a text mark, in PDF units (y grows upwards). `rot` is how the page was turned when marked. */
export function pdfBox([x1, y1, x2, y2], kind, rot = 0) {
  const w = x2 - x1, h = y2 - y1;
  if (kind === 'highlight') return { x: x1, y: y1, width: w, height: h };
  const upright = rot % 180 === 0, t = Math.max(0.5, (upright ? h : w) * 0.08);
  if (kind === 'strike') return upright ? { x: x1, y: y1 + (h - t) / 2, width: w, height: t } : { x: x1 + (w - t) / 2, y: y1, width: t, height: h };
  if (rot === 90) return { x: x2 - t, y: y1, width: t, height: h };
  if (rot === 180) return { x: x1, y: y2 - t, width: w, height: t };
  if (rot === 270) return { x: x1, y: y1, width: t, height: h };
  return { x: x1, y: y1, width: w, height: t };
}

/** The two short strokes of an arrow head. */
export function arrowHead([ax, ay], [bx, by], width) {
  const turn = Math.atan2(by - ay, bx - ax), size = 8 + width * 2;
  return [0.5, -0.5].map(a => [bx - size * Math.cos(turn + a), by - size * Math.sin(turn + a)]);
}

function draw(doc, page, m, isDark) {
  const color = ink(m.color);
  if (m.rects) {
    for (const rect of m.rects) {
      const highlight = m.kind === 'highlight', dark = highlight && isDark(m.page, rect);
      page.drawRectangle({ ...pdfBox(rect, m.kind, m.rot), color, ...(highlight ? { blendMode: dark ? BlendMode.Screen : BlendMode.Multiply, opacity: dark ? 0.55 : 0.75 } : {}) });
    }
    return;
  }
  const pts = m.points;
  if (m.kind === 'note') {
    const [x, y] = pts[0];
    const note = doc.context.obj({ Type: 'Annot', Subtype: 'Text', Name: 'Note', Rect: [x - 10, y - 10, x + 10, y + 10], C: [color.red, color.green, color.blue], F: 4 });
    note.set(PDFName.of('Contents'), PDFHexString.fromText(m.text)); // any language, no font needed
    page.node.addAnnot(doc.context.register(note));
    return;
  }
  const line = (start, end) => page.drawLine({ start: { x: start[0], y: start[1] }, end: { x: end[0], y: end[1] }, thickness: m.width, color, lineCap: LineCapStyle.Round });
  const first = pts[0], last = pts.at(-1);
  if (m.kind === 'pen') pts.slice(1).forEach((p, i) => line(pts[i], p));
  else if (m.kind === 'line') line(first, last);
  else if (m.kind === 'arrow') { line(first, last); arrowHead(first, last, m.width).forEach(wing => line(wing, last)); }
  else {
    const x = Math.min(first[0], last[0]), y = Math.min(first[1], last[1]), width = Math.abs(last[0] - first[0]), height = Math.abs(last[1] - first[1]);
    const border = { borderColor: color, borderWidth: m.width };
    if (m.kind === 'box') page.drawRectangle({ x, y, width, height, ...border });
    else page.drawEllipse({ x: x + width / 2, y: y + height / 2, xScale: width / 2, yScale: height / 2, ...border });
  }
}

/** Returns the new file's bytes. Throws for password protected PDFs, which cannot be rewritten. */
export async function exportPdf(bytes, marks, { isDark = () => false } = {}) {
  let doc;
  try { doc = await PDFDocument.load(bytes, { updateMetadata: false }); }
  catch (error) { throw new Error(/encrypt/i.test(error.message) ? 'This PDF is protected, so marks cannot be written into it.' : 'This PDF could not be rewritten.'); }
  const pages = doc.getPages();
  for (const m of marks) if (pages[m.page - 1]) draw(doc, pages[m.page - 1], m, isDark);
  return doc.save();
}

export const exportName = name => name.replace(/\.pdf$/i, '') + ' (with marks).pdf';
