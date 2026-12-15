// Document properties. Anything the PDF does not say is shown as "Not available", never guessed.
const MM = 25.4 / 72, NA = 'Not available';
const PAPERS = [['A3', 297, 420], ['A4', 210, 297], ['A5', 148, 210], ['Letter', 215.9, 279.4], ['Legal', 215.9, 355.6]];
const PERMS = { 4: 'Printing', 8: 'Editing', 16: 'Copying text', 32: 'Annotating', 256: 'Filling forms', 512: 'Accessibility copying', 1024: 'Page assembly', 2048: 'High-quality printing' };

/** "D:20190115120000+05'30'" -> Date, or null when it is not a PDF date. */
export function parsePdfDate(text) {
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}(?:'?\d{2}'?)?)?/.exec(String(text || '').trim());
  if (!m) return null;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00', z] = m;
  let date;
  if (!z) date = new Date(+y, +mo - 1, +d, +h, +mi, +se);
  else {
    const t = z === 'Z' ? null : /([+-])(\d{2})'?(\d{2})?/.exec(z);
    date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${se}${t ? `${t[1]}${t[2]}:${t[3] || '00'}` : 'Z'}`);
  }
  return Number.isNaN(date.getTime()) || +mo > 12 || +d > 31 ? null : date;
}

export function pageSizeLabel(width, height) {
  const a = width * MM, b = height * MM, [s, l] = a < b ? [a, b] : [b, a];
  const paper = PAPERS.find(([, x, y]) => Math.abs(s - x) <= 2 && Math.abs(l - y) <= 2)?.[0];
  const shape = Math.abs(a - b) < 1 ? 'square' : a < b ? 'portrait' : 'landscape';
  return `${a.toFixed(0)} × ${b.toFixed(0)} mm${paper ? ` (${paper})` : ''}, ${shape}`;
}

export const formatBytes = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;

export function permissionLabel(perms) {
  if (!Array.isArray(perms)) return 'No restrictions';
  const denied = Object.entries(PERMS).filter(([flag]) => !perms.includes(+flag)).map(([, name]) => name);
  return denied.length ? `Not allowed: ${denied.join(', ')}` : 'No restrictions';
}

export function propRows({ info = {}, pages, size, bytes, perms, attachments, locked, ocr }) {
  const text = key => (typeof info[key] === 'string' && info[key].trim()) || NA;
  const date = key => { const raw = info[key]; if (!raw) return NA; const d = parsePdfDate(raw); return d ? d.toLocaleString() : String(raw); };
  return [
    ['Title', text('Title')], ['Author', text('Author')], ['Subject', text('Subject')], ['Keywords', text('Keywords')],
    ['Created with', text('Creator')], ['PDF producer', text('Producer')], ['Created', date('CreationDate')], ['Modified', date('ModDate')],
    ['Pages', String(pages)], ['File size', formatBytes(bytes)], ['PDF version', text('PDFFormatVersion')],
    ['Page size (page 1)', pageSizeLabel(size[0], size[1])],
    ['Password to open', locked ? 'Required' : 'Not required'], ['Permissions', permissionLabel(perms)],
    ['Attachments', attachments ? String(attachments) : 'None'],
    ['Form fields', info.IsAcroFormPresent === true ? 'Yes' : info.IsAcroFormPresent === false ? 'No' : NA],
    ['Embedded fonts', 'Not read in this version'], ['OCR text', ocr ?? 'Not available in the viewer yet'],
  ];
}
