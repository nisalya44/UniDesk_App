// Study notes for a PDF: pure rules (no DOM, no storage). A note is { id, page, text, quote?, made, edited }.
export const MAX_TEXT = 4000, MAX_QUOTE = 500, MAX_NOTES = 500;

export const cleanText = s => String(s ?? '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_TEXT);
/** A quote from the page: one line, single spaces. */
export const cleanQuote = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUOTE);

const valid = n => n && typeof n.id === 'string' && n.id && Number.isInteger(n.page) && n.page > 0
  && typeof n.text === 'string' && n.text.trim() !== '' && (n.quote === undefined || typeof n.quote === 'string')
  && Number.isFinite(n.made) && (n.edited === undefined || Number.isFinite(n.edited));

/** Damaged entries are dropped; they never stop a PDF from opening. */
export function parseNotes(text) {
  try { const list = JSON.parse(text); return Array.isArray(list) ? list.filter(valid).slice(0, MAX_NOTES) : []; } catch { return []; }
}

/** A new note, or null when there is no text or the page is not a real page number. */
export function makeNote({ page, text, quote = '' }, now = Date.now(), id = crypto.randomUUID()) {
  const body = cleanText(text), q = cleanQuote(quote), n = Math.trunc(Number(page));
  if (!body || !Number.isFinite(n) || n < 1) return null;
  return { id, page: n, text: body, ...(q ? { quote: q } : {}), made: now };
}

export const addNote = (list, note) => note && list.length < MAX_NOTES ? [...list, note] : list;
export const removeNote = (list, id) => list.some(n => n.id === id) ? list.filter(n => n.id !== id) : list;
/** Changes text and/or page. An empty text or a bad page leaves the note as it was. */
export function editNote(list, id, patch, now = Date.now()) {
  const old = list.find(n => n.id === id);
  if (!old) return list;
  const text = patch.text === undefined ? old.text : cleanText(patch.text);
  const page = patch.page === undefined ? old.page : Math.trunc(Number(patch.page));
  if (!text || !Number.isFinite(page) || page < 1) return list;
  if (text === old.text && page === old.page) return list;
  return list.map(n => n.id === id ? { ...n, text, page, edited: now } : n);
}

/** Page order first, then the order the notes were written. */
export const sortNotes = list => [...list].sort((a, b) => a.page - b.page || a.made - b.made);

/** Notes whose text or quote holds every word of the query (any case). An empty query keeps all. */
export function filterNotes(list, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter(n => { const hay = `${n.text}\n${n.quote || ''}`.toLowerCase(); return words.every(w => hay.includes(w)); });
}

const quoteBlock = text => text.split('\n').map(l => `> ${l}`.trimEnd()).join('\n');
/** The notes as a Markdown study sheet, grouped by page. */
export function toMarkdown(name, list, now = new Date()) {
  const out = [`# Study notes: ${name}`, '', `Exported ${now.toISOString().slice(0, 10)} · ${list.length} note${list.length === 1 ? '' : 's'}`];
  let page = 0;
  for (const n of sortNotes(list)) {
    if (n.page !== page) { page = n.page; out.push('', `## Page ${page}`); }
    out.push('');
    if (n.quote) out.push(quoteBlock(n.quote), '');
    out.push(n.text);
  }
  return out.join('\n') + '\n';
}

/** A safe file name for the export. */
export const exportName = name => String(name ?? 'document').replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 80) || 'document';
