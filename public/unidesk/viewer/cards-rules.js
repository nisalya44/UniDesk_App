// Flashcards for a PDF: pure rules (no DOM, no storage).
// A card is { id, page, front, back, box, made, due, src? }. `box` is the Leitner box 1-5, `due` the time it is next asked, `src` the note it came from.
export const MAX_CARDS = 500, MAX_SIDE = 1000, DAY = 86400000;
/** Days until a card is asked again after it lands in each box. Box 1 means "ask again in this session". */
export const WAIT_DAYS = { 1: 0, 2: 1, 3: 3, 4: 7, 5: 14 };

export const cleanSide = s => String(s ?? '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_SIDE);

const text = v => typeof v === 'string' && v.trim() !== '';
const valid = c => c && text(c.id) && Number.isInteger(c.page) && c.page > 0 && text(c.front) && text(c.back)
  && Number.isInteger(c.box) && c.box >= 1 && c.box <= 5 && Number.isFinite(c.made) && Number.isFinite(c.due) && (c.src === undefined || typeof c.src === 'string');

/** Damaged entries are dropped; they never stop a PDF from opening. */
export function parseCards(raw) {
  try { const list = JSON.parse(raw); return Array.isArray(list) ? list.filter(valid).slice(0, MAX_CARDS) : []; } catch { return []; }
}

/** A new card that is due now, or null when a side is empty or the page is not real. */
export function makeCard({ page, front, back, src = '' }, now = Date.now(), id = crypto.randomUUID()) {
  const f = cleanSide(front), b = cleanSide(back), n = Math.trunc(Number(page));
  if (!f || !b || !Number.isFinite(n) || n < 1) return null;
  return { id, page: n, front: f, back: b, ...(src ? { src } : {}), box: 1, made: now, due: now };
}

export const addCard = (list, card) => card && list.length < MAX_CARDS ? [...list, card] : list;
export const removeCard = (list, id) => list.some(c => c.id === id) ? list.filter(c => c.id !== id) : list;
/** Changes front, back and/or page. An empty side or a bad page leaves the card as it was. */
export function editCard(list, id, patch) {
  const old = list.find(c => c.id === id);
  if (!old) return list;
  const front = patch.front === undefined ? old.front : cleanSide(patch.front);
  const back = patch.back === undefined ? old.back : cleanSide(patch.back);
  const page = patch.page === undefined ? old.page : Math.trunc(Number(patch.page));
  if (!front || !back || !Number.isFinite(page) || page < 1) return list;
  if (front === old.front && back === old.back && page === old.page) return list;
  return list.map(c => c.id === id ? { ...c, front, back, page } : c);
}

/** Got it moves the card up one box and waits longer; Again drops it to box 1, due now. */
export function review(list, id, ok, now = Date.now()) {
  if (!list.some(c => c.id === id)) return list;
  return list.map(c => {
    if (c.id !== id) return c;
    const box = ok ? Math.min(5, c.box + 1) : 1;
    return { ...c, box, due: now + WAIT_DAYS[box] * DAY };
  });
}

export const dueCards = (list, now = Date.now()) => list.filter(c => c.due <= now).sort((a, b) => a.due - b.due || a.made - b.made);
export const sortCards = list => [...list].sort((a, b) => a.page - b.page || a.made - b.made);
export const stats = (list, now = Date.now()) => ({ total: list.length, due: list.filter(c => c.due <= now).length, mastered: list.filter(c => c.box === 5).length });

/** A note as a card: a quote is the question and the note the answer; otherwise the first line asks and the rest answers. */
export function splitNote(note) {
  if (note.quote) return { front: note.quote, back: note.text };
  const lines = note.text.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.length >= 2 ? { front: lines[0], back: lines.slice(1).join('\n') } : null;
}
/** Makes cards from notes that have none yet. Returns the new list plus how many were added and skipped. */
export function cardsFromNotes(cards, notes, now = Date.now(), newId = () => crypto.randomUUID()) {
  const have = new Set(cards.map(c => c.src).filter(Boolean));
  let list = cards, added = 0, skipped = 0;
  for (const n of [...notes].sort((a, b) => a.page - b.page || a.made - b.made)) {
    if (have.has(n.id)) continue;
    const parts = splitNote(n), card = parts && makeCard({ page: n.page, ...parts, src: n.id }, now, newId());
    if (!card) { skipped++; continue; }
    const next = addCard(list, card);
    if (next === list) { skipped++; continue; }
    list = next; added++;
  }
  return { cards: list, added, skipped };
}

/** A review round: the ids still to ask, in order. */
export const startSession = (list, now = Date.now()) => { const queue = dueCards(list, now).map(c => c.id); return { queue, total: queue.length, retried: 0 }; };
/** Answers the first card. A wrong answer goes to the back of the queue; a right one is finished. */
export function answer(session, ok) {
  const [first, ...rest] = session.queue;
  if (first === undefined) return session;
  return ok ? { ...session, queue: rest } : { ...session, queue: [...rest, first], retried: session.retried + 1 };
}

/** Tab-separated front/back lines that Anki and most flashcard apps can import. */
export const toTsv = list => sortCards(list).map(c => [c.front, c.back].map(s => s.replace(/\t/g, ' ').replace(/\n/g, '<br>')).join('\t')).join('\n') + (list.length ? '\n' : '');
