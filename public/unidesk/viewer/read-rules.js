// Read-aloud rules: turning page text into sentences and finding which text-layer pieces a sentence covers. Pure; no DOM, no speech.
export const MAX_SENTENCE = 280, MIN_RATE = 0.5, MAX_RATE = 2.5;

const END = /[.!?…。！？]/u, CLOSE = /["'”’)\]»」』]/u, CJK_END = /[。！？]/u;
// Words that end in a full stop without ending the sentence.
const ABBR = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'fig', 'figs', 'eq', 'eqs', 'no', 'vol', 'pp', 'ch', 'sec', 'cf', 'approx', 'dept', 'e.g', 'i.e', 'ca', 'viz', 'ed', 'eds']);

/**
 * The page text as one string, plus where each item sits in it. `items` are { str, eol } in reading order
 * (eol = the line ends after this item). Item i always gets ranges[i], even when its text is empty.
 */
export function joinItems(items) {
  let raw = '', lineEnded = false;
  const ranges = [];
  for (const { str, eol } of items) {
    const text = String(str ?? '');
    if (raw && !lineEnded && !/\s$/.test(raw) && !/^\s/.test(text) && text) raw += ' ';
    const start = raw.length;
    raw += text; ranges.push({ start, end: raw.length });
    lineEnded = !!eol;
    if (eol) raw += '\n';
  }
  return { raw, ranges };
}

/** Does a line break between two lines also end the sentence? Headings, list items and blank lines do; wrapped lines do not. */
function breaksHere(raw, at) {
  const before = raw.slice(raw.lastIndexOf('\n', at - 1) + 1, at).trim();
  const after = raw.slice(at + 1, (raw.indexOf('\n', at + 1) + 1 || raw.length + 1) - 1).trim();
  if (!before || !after || !/[\p{L}\p{N}]/u.test(before)) return true; // blank lines and rules like ---
  if (/^([•●▪◦‣■□]|\d{1,2}[.)])\s/u.test(after)) return true;
  return before.length < 40 && !/[.,;:!?…\-–—)]$/u.test(before) && /^[\p{Lu}\p{N}]/u.test(after);
}

/** Cuts text that is too long for one utterance, preferably after a comma, semicolon or colon. */
function chunks(raw, start, end, max) {
  const out = [];
  while (end - start > max) {
    const window = raw.slice(start, start + max);
    let cut = Math.max(window.lastIndexOf(', '), window.lastIndexOf('; '), window.lastIndexOf(': ')) + 1;
    if (cut < max * 0.4) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = max;
    let e = start + cut;
    while (e > start && /\s/.test(raw[e - 1])) e--;
    if (e > start) out.push({ start, end: e, text: raw.slice(start, e) });
    start += cut;
    while (start < end && /\s/.test(raw[start])) start++;
  }
  if (end > start) out.push({ start, end, text: raw.slice(start, end) });
  return out;
}

/** Sentences in reading order, each { start, end, text } with offsets into `raw`. Nothing is longer than `max`. */
export function splitSentences(raw, max = MAX_SENTENCE) {
  const out = [], n = raw.length;
  let start = 0;
  const push = (s, e) => {
    while (s < e && /\s/.test(raw[s])) s++;
    while (e > s && /\s/.test(raw[e - 1])) e--;
    if (e > s && /[\p{L}\p{N}]/u.test(raw.slice(s, e))) out.push(...chunks(raw, s, e, max));
  };
  for (let i = 0; i < n; i++) {
    const ch = raw[i];
    if (ch === '\n') { if (breaksHere(raw, i)) { push(start, i); start = i + 1; } continue; }
    if (!END.test(ch)) continue;
    let j = i + 1;
    while (j < n && (END.test(raw[j]) || CLOSE.test(raw[j]))) j++;
    const cjk = CJK_END.test(ch);
    if (!cjk && j < n && !/\s/.test(raw[j])) { i = j - 1; continue; } // 3.14, e.g.x
    if (ch === '.' && !cjk) {
      let k = i; while (k > 0 && /[\p{L}.]/u.test(raw[k - 1])) k--;
      const word = raw.slice(k, i).replace(/^\.+/, '').toLowerCase();
      let m = j; while (m < n && /\s/.test(raw[m])) m++;
      if (ABBR.has(word) || /^\p{L}$/u.test(word) || (m < n && /\p{Ll}/u.test(raw[m]))) { i = j - 1; continue; }
    }
    push(start, j); start = j; i = j - 1;
  }
  push(start, n);
  return out;
}

/** What the voice is given: wrapped lines joined, hyphenated line ends mended, spaces tidied. */
export const speakable = text => String(text).replace(/(\p{L})-\n\s*(?=\p{Ll})/gu, '$1').replace(/\s+/g, ' ').trim();

/** Indexes of the ranges that overlap [start, end). Empty ranges never match. */
export function overlapping(ranges, start, end) {
  const hit = [];
  ranges.forEach((r, i) => { if (r.end > r.start && r.start < end && r.end > start) hit.push(i); });
  return hit;
}
/** The sentence that holds `offset`, or the first one after it; the last one when the offset is past the end. -1 when there are none. */
export function sentenceAt(sentences, offset) {
  if (!sentences.length) return -1;
  const i = sentences.findIndex(s => s.end > offset);
  return i === -1 ? sentences.length - 1 : i;
}

export const clampRate = v => { const n = Number(v); return Number.isFinite(n) ? Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(n * 10) / 10)) : 1; };
/** Saved reading choices: { voice, rate, auto }. Anything unreadable falls back to the defaults. */
export function parsePrefs(raw) {
  let p = {};
  try { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) p = v; } catch {}
  return { voice: typeof p.voice === 'string' ? p.voice.slice(0, 300) : '', rate: clampRate(p.rate ?? 1), auto: p.auto !== false };
}
