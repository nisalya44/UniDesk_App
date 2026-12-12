/**
 * timetable-parser.js
 * ---------------------------------------------------------------------------
 * Turns the TEXT of an exam-timetable PDF into a list of exam entries.
 *
 * This file is "pure logic": it never touches the page (DOM), the network or
 * the saved workspace, so it can be tested on its own in Node.
 * (The code that actually opens a PDF and extracts the text lives in
 *  pdf-reader.js; the screens live in app.js.)
 *
 * HOW IT WORKS (read this first if you want to change something)
 * 1. pdf-reader.js hands us an array of text "lines" (top of page -> bottom).
 *    Every line is a plain string such as
 *      "02/12/2026  9.00 a.m. - 11.00 a.m.  ISC 1013  Mathematics 01  Hall A"
 * 2. For each line we look for
 *      - a DATE   (02/12/2026, 2026-12-02, 2nd December 2026, Dec 2 ...)
 *      - a TIME   (9.00 a.m. - 11.00 a.m., 09:00-11:00, 1.30 pm ...)
 *      - a MODULE (code like "ISC 1013", or the module's name)
 * 3. Many timetables print the date (or the time) only ONCE for several rows.
 *    So we "carry forward" the last date/time we saw until a new one appears.
 * 4. A line that has a module + a date becomes one entry. Lines with no module
 *    that continue the previous row (wrapped titles) are appended to it.
 * 5. Every entry is matched to one of the student's own modules (by code first,
 *    then by name). Entries that cannot be matched keep moduleId = '' and the
 *    screen lets the student choose the module by hand.
 *
 * TWO READING MODES (parseTimetableDocument picks automatically)
 *   "table"  Real faculty timetables: a date cell merged over many rows, text
 *            vertically centred in cells, thick bars between days. Uses the
 *            POSITION of every piece of text (see parseGridPages below).
 *   "lines"  Simple layouts where each row is one line of text (parseTimetable).
 *
 * Everything returned is plain data; nothing here is saved automatically.
 */

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

/** Month name (or its first 3 letters) -> month number. */
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/** Regex source that matches any month name or abbreviation (January, Jan, Sept ...). */
const MONTH_RE = '(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)';

const pad2 = (n) => String(n).padStart(2, '0');
/** "2026-12-02" from numbers; returns '' when the date does not exist (e.g. 31 Feb). */
function toISO(y, m, d) {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return '';
  return `${y}-${pad2(m)}-${pad2(d)}`;
}
const monthNumber = (word) => MONTHS[word.slice(0, 3).toLowerCase()];

/** Replace odd PDF characters with plain ones and squeeze whitespace. */
export function normalizeLine(text) {
  return String(text)
    .replace(/[\u2013\u2014\u2212]/g, '-')   // en/em dash, minus -> hyphen
    .replace(/[\u00a0\u2009\u202f]/g, ' ')   // non-breaking spaces -> space
    .replace(/[|]/g, ' ')                    // table borders drawn as text
    .replace(/\s+/g, ' ')
    .trim();
}

/** Blank out part of a string with spaces (keeps the other indexes valid). */
const blank = (text, start, end) => text.slice(0, start) + ' '.repeat(end - start) + text.slice(end);

/* ------------------------------------------------------------------ */
/* DATE detection                                                      */
/* ------------------------------------------------------------------ */

/**
 * Find the first date in a line.
 * @param {string} text      the (normalised) line
 * @param {number} defaultYear  used when the date has no year ("2 December")
 * @param {string} today     "YYYY-MM-DD"; used to decide if a year-less date means this or next year
 * @returns {{iso:string,start:number,end:number}|null}
 */
export function findDate(text, defaultYear, today) {
  let m;
  // 1) ISO style: 2026-12-02, 2026/12/02, 2026.12.02
  if ((m = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(text))) {
    const iso = toISO(+m[1], +m[2], +m[3]);
    if (iso) return { iso, start: m.index, end: m.index + m[0].length };
  }
  // 2) Numeric day/month/year: 02/12/2026, 2-12-26, 02.12.2026
  //    Sri Lankan / UK order (day first) is assumed, unless the numbers make that impossible.
  if ((m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2}|\d{2})\b/.exec(text))) {
    let a = +m[1], b = +m[2], y = +m[3];
    if (y < 100) y += 2000;
    let day = a, month = b;
    if (a <= 12 && b > 12) { day = b; month = a; }   // 12/25/2026 can only be month-first
    const iso = toISO(y, month, day);
    if (iso) return { iso, start: m.index, end: m.index + m[0].length };
  }
  // 3) Day first with a month name: 2nd December 2026, 02-Dec-2026, 2 Dec, 2 of December
  // The year may be 4 digits after a space ("2 December 2026") or 2 digits glued on ("14-Dec-26", "2-Jan-27").
  if ((m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-]*(?:of\\s+)?(${MONTH_RE})\\b\\.?,?(?:\\s*(20\\d{2})\\b|[-/'](\\d{2})\\b)?`, 'i').exec(text))) {
    const iso = withYear(+m[1], monthNumber(m[2]), m[3] ? +m[3] : m[4] ? 2000 + +m[4] : 0, defaultYear, today);
    if (iso) return { iso, start: m.index, end: m.index + m[0].length };
  }
  // 4) Month name first: December 2, 2026 / Dec 2nd
  if ((m = new RegExp(`\\b(${MONTH_RE})\\b\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b,?(?:\\s*(20\\d{2})\\b)?`, 'i').exec(text))) {
    const iso = withYear(+m[2], monthNumber(m[1]), m[3] ? +m[3] : 0, defaultYear, today);
    if (iso) return { iso, start: m.index, end: m.index + m[0].length };
  }
  return null;
}

/** Build an ISO date when the year may be missing: use the header year, or roll to next year if it would be long past. */
function withYear(day, month, year, defaultYear, today) {
  if (year) return toISO(year, month, day);
  let iso = toISO(defaultYear, month, day);
  if (iso && today) {
    const gapDays = (Date.parse(today) - Date.parse(iso)) / 864e5;
    if (gapDays > 60) iso = toISO(defaultYear + 1, month, day);   // e.g. a January exam listed in a December timetable
  }
  return iso;
}

/* ------------------------------------------------------------------ */
/* TIME detection                                                      */
/* ------------------------------------------------------------------ */

/**
 * Turn "9", "30", "pm" into a 24-hour "HH:MM" string.
 * `hint` is the AM/PM of the OTHER time in a range ("9.00 - 12.00 pm": the 9 is am).
 */
function to24(hour, minute, suffix, hint) {
  const s = (suffix || '').toLowerCase().replace(/[\s.]/g, '');
  if (hour > 23 || minute > 59) return '';
  if (s === 'noon') return '12:00';
  if (s.startsWith('p') || s.startsWith('a')) {
    if (hour < 1 || hour > 12) return '';
    if (s.startsWith('p')) hour = hour === 12 ? 12 : hour + 12;
    else hour = hour === 12 ? 0 : hour;
  } else if (hour <= 12) {
    // No am/pm printed. Use the neighbour's suffix, otherwise guess like a university day:
    // 7-11 are mornings, 12 is noon, 1-6 are afternoons.
    if (hint === 'p') hour = hour === 12 ? 12 : hour + 12;
    else if (hint === 'a') hour = hour === 12 ? 0 : hour;
    else if (hour >= 1 && hour <= 6) hour += 12;
  }
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** Matches one clock time: "9.00 a.m.", "09:30", "1.30pm", "9 am". */
const TIME_TOKEN = /(\d{1,2})\s*[.:]\s*(\d{2})\s*(a\.?\s?m\.?|p\.?\s?m\.?|noon)?|\b(\d{1,2})\s*(a\.?\s?m\.?|p\.?\s?m\.?)(?![a-z])/gi;

/**
 * Find the first time or time range in a line.
 * @returns {{start:string,end:string,from:number,to:number}|null}  end is '' when only a start time exists
 */
export function findTimes(text) {
  const tokens = [];
  TIME_TOKEN.lastIndex = 0;
  let m;
  while ((m = TIME_TOKEN.exec(text))) {
    const hasColon = m[1] !== undefined;
    tokens.push({
      hour: +(hasColon ? m[1] : m[4]),
      minute: hasColon ? +m[2] : 0,
      suffix: hasColon ? m[3] : m[5],
      from: m.index,
      to: m.index + m[0].length,
    });
  }
  if (tokens.length) {
    const a = tokens[0], b = tokens[1];
    // A range = two times joined by "-", "to", "until" or "till".
    const isRange = b && /^\s*(?:-|to|until|till)\s*$/i.test(text.slice(a.to, b.from));
    const hintA = isRange && b.suffix ? (/^p/i.test(b.suffix.replace(/[\s.]/g, '')) ? 'p' : /^a/i.test(b.suffix.replace(/[\s.]/g, '')) ? 'a' : '') : '';
    let start = to24(a.hour, a.minute, a.suffix, hintA);
    let end = isRange ? to24(b.hour, b.minute, b.suffix, '') : '';
    // "10.00 - 1.00 pm": the 10 must be a.m. (start must be before end).
    if (start && end && end <= start && !a.suffix) {
      const alt = to24(a.hour, a.minute, 'am', '');
      if (alt && alt < end) start = alt;
    }
    // Typos in printed timetables: "09.00am - 12.00am" means noon, not midnight.
    if (start && end && end <= start && b.hour === 12) end = '12:00';
    // Still before the start (e.g. "10.00 - 1.00"): assume the end is in the afternoon.
    if (start && end && end <= start && b.hour < 12) { const pm = to24(b.hour, b.minute, 'pm', ''); if (pm && pm > start) end = pm; }
    if (start) return { start, end, from: a.from, to: isRange ? b.to : a.to };
  }
  // Compact 24-hour range without separators inside: 0900-1100
  const compact = /\b([01]\d|2[0-3])([0-5]\d)\s*-\s*([01]\d|2[0-3])([0-5]\d)\b/.exec(text);
  if (compact) {
    const start = `${compact[1]}:${compact[2]}`, end = `${compact[3]}:${compact[4]}`;
    if (end > start) return { start, end, from: compact.index, to: compact.index + compact[0].length };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* MODULE detection and matching                                       */
/* ------------------------------------------------------------------ */

/** Words that look like codes ("ROOM 101") but are not module codes. */
const CODE_STOPWORDS = new Set(['ROOM', 'HALL', 'LAB', 'LH', 'DAY', 'PAGE', 'BLOCK', 'LEVEL', 'FLOOR', 'SEAT', 'SET', 'NO', 'PM', 'AM', 'JAN', 'FEB', 'MAR', 'APR', 'JUN', 'JUL', 'AUG', 'SEP', 'SEPT', 'OCT', 'NOV', 'DEC']);

/** Letters+digits only, upper case: "isc 1013" -> "ISC1013". Used to compare codes. */
export const normCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Find module codes in a line, including shorthand lists used by faculties:
 *   "ISC 1013"                       -> ISC1013
 *   "ESC 1092/BSC 1082/ISC 1092"     -> ESC1092, BSC1082, ISC1092
 *   "ESC/BSC/ISC 1142"               -> ESC1142, BSC1142, ISC1142   (letters share the next number)
 *   "ETC/BTC 1162/ITC 1172"          -> ETC1162, BTC1162, ITC1172
 * Every code of a list gets the span of the whole list (so it can be blanked out of the text).
 * @returns {Array<{code:string, from:number, to:number}>}
 */
export function findCodes(text) {
  const out = [];
  // A "list" = codes or bare letters joined by "/".  Plain words like ICT/FF 05 are dropped later (no 3+ digit number).
  const group = /\b[A-Z]{2,5}(?:\s?-?\s?\d{3,5}[A-Z]?)?(?:\s*\/\s*[A-Z]{2,5}(?:\s?-?\s?\d{3,5}[A-Z]?)?)*(?![A-Za-z0-9])/g;
  let m;
  while ((m = group.exec(text))) {
    const tokens = m[0].split('/').map((t) => t.trim()).map((t) => /^([A-Z]{2,5})\s?-?\s?(\d{3,5}[A-Z]?)?$/.exec(t)).filter(Boolean);
    tokens.forEach((t, i) => {
      if (CODE_STOPWORDS.has(t[1])) return;
      let digits = t[2];
      if (!digits) { for (let j = i + 1; j < tokens.length; j++) if (tokens[j][2]) { digits = tokens[j][2]; break; } }   // borrow the next number
      if (!digits) return;
      if (/^(19|20)\d{2}$/.test(digits) && MONTHS[t[1].slice(0, 3).toLowerCase()]) return;                                    // "DEC 2026"
      out.push({ code: t[1] + digits, from: m.index, to: m.index + m[0].length });
    });
  }
  return out;
}

const NAME_STOP = new Set(['and', 'for', 'the', 'of', 'to', 'in', 'a', 'an', 'with', 'fot']);
const tokens = (s) => String(s).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !NAME_STOP.has(w));

/**
 * Pick the student's module that a row refers to.
 *  1) any printed code equals the module's code              (best)
 *  2) the title's words match the module name closely         (fallback for modules without a code)
 * The name match is deliberately strict so that, for example,
 * "Personality Development and Ethical Conduct of Learners" (another programme's subject)
 * is NOT mistaken for the student's "Ethical Conduct of Learners".
 * @param {string|string[]} codes  codes found on the row
 * @param {string} text  the row's title text (without codes/date/time)
 * @param {Array<{id:string,name:string,code?:string}>} modules
 * @returns {{module:object|null, score:number}}
 */
export function matchModule(codes, text, modules) {
  const list = (Array.isArray(codes) ? codes : [codes]).filter(Boolean).map(normCode);
  // 1) the printed code equals (or nearly equals) the module's own code
  for (const c of list) {
    const hit = modules.find((m) => m.code && sameCode(m.code, c));
    if (hit) return { module: hit, score: 1 };
  }
  // 2) by name. The code is authoritative: a module that HAS a code is only matched by name when the
  //    row prints no code at all. (Otherwise "ESC 1103 Statistical Methods" - another programme -
  //    would be taken for the student's "Statistical Methods" ISC 1102.)
  const have = new Set(tokens(text));
  if (!have.size) return { module: null, score: 0 };
  let best = { module: null, score: 0 };
  for (const m of modules) {
    if (m.code && list.length) continue;
    const want = new Set(tokens(m.name));
    if (!want.size) continue;
    const common = [...want].filter((w) => have.has(w)).length;
    const jaccard = common / (want.size + have.size - common);
    // all module words present AND the row adds at most one extra word ("Mathematics II" vs "Mathematics II Theory")
    const contained = common === want.size && have.size <= want.size + 1;
    const score = contained ? Math.max(jaccard, 0.9) : jaccard;
    if (score >= 0.8 && score > best.score) best = { module: m, score };
  }
  return best;
}

/**
 * Are two module codes the same? Exact after cleaning, or - to forgive a typo in the
 * student's own list ("IC1113" instead of "IIC1113") - identical numbers and the letters of
 * one are contained in the other ("IC" inside "IIC").
 */
function sameCode(a, b) {
  const x = normCode(a), y = normCode(b);
  if (x === y) return true;
  const [lx, nx] = [x.replace(/\d+/g, ''), x.replace(/\D+/g, '')], [ly, ny] = [y.replace(/\d+/g, ''), y.replace(/\D+/g, '')];
  if (!nx || nx !== ny || !lx || !ly) return false;
  const [short, long] = lx.length <= ly.length ? [lx, ly] : [ly, lx];
  let i = 0; for (const ch of long) if (ch === short[i]) i++;   // is `short` a subsequence of `long`?
  return i === short.length && long.length - short.length <= 1;
}

/* ------------------------------------------------------------------ */
/* Venue                                                               */
/* ------------------------------------------------------------------ */

/** Pull a venue/hall out of the left-over text ("Hall A", "Lab 3", "Venue: LH 2"). */
function extractVenue(text) {
  const m = /(?:venue\s*[:\-]?\s*)?\(?\b((?:main\s+|new\s+)?(?:hall|lab(?:oratory)?|room|auditorium|theatre|lecture\s+hall|LH)\s*[A-Za-z0-9\-]{0,4})\)?/i.exec(text);
  return m ? { venue: m[1].trim(), from: m.index, to: m.index + m[0].length } : null;
}

/* ------------------------------------------------------------------ */
/* Main parser                                                         */
/* ------------------------------------------------------------------ */

const DEFAULT_MINUTES = 120;   // used when only a start time is printed
const addMinutes = (hhmm, minutes) => {
  const [h, m] = hhmm.split(':').map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + minutes);
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
};

/**
 * Parse all text lines of a timetable.
 *
 * @param {object}   input
 * @param {string[]} input.lines    text lines in reading order (all pages)
 * @param {Array<{id:string,name:string,code?:string}>} input.modules  the student's modules
 * @param {string}   [input.today]  "YYYY-MM-DD" (defaults to the real today)
 * @param {() => string} [input.makeId]  id generator for entries
 * @returns {{entries: Array<object>, stats: object, warnings: string[]}}
 *
 * Each entry: { id, moduleId, code, title, date, time, endTime, venue,
 *               matched, endGuessed, needsTime, raw }
 */
export function parseTimetable({ lines, modules = [], today, makeId }) {
  const now = today || new Date().toISOString().slice(0, 10);
  let counter = 0;
  const newId = makeId || (() => `tt-${Date.now().toString(36)}-${(counter++).toString(36)}`);
  const clean = lines.map(normalizeLine).filter(Boolean);

  // The year printed in the title ("December 2026", "2026/27") is used for dates that omit the year.
  const headYear = (/\b(20\d{2})\b/.exec(clean.slice(0, 8).join(' ')) || [])[1];
  const defaultYear = headYear ? +headYear : +now.slice(0, 4);

  const entries = [];
  const warnings = [];
  let carryDate = '';            // last date seen (table cells merged over several rows)
  let carryTime = null;          // last time seen ("Morning session 9.00 - 12.00")
  let last = null;               // previous entry, for wrapped titles
  let skipped = 0;

  for (const original of clean) {
    let text = original;

    // --- 1. date -------------------------------------------------------
    const d = findDate(text, defaultYear, now);
    if (d) { text = blank(text, d.start, d.end); carryDate = d.iso; carryTime = null; last = null; }

    // --- 2. time -------------------------------------------------------
    const t = findTimes(text);
    if (t) { text = blank(text, t.from, t.to); carryTime = { start: t.start, end: t.end }; }

    // --- 3. module code(s) and venue -----------------------------------
    const codes = findCodes(text);
    let rest = text;
    codes.forEach((c) => { rest = blank(rest, c.from, c.to); });
    const v = extractVenue(rest);
    if (v) rest = blank(rest, v.from, v.to);
    const title = rest.replace(/[()]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-:,.]+|[\s\-:,.]+$/g, '');

    // --- 4. does this line describe one (or more) exams? ---------------
    // A line may list several codes ("ISC1092 ... ISC1102 ..."): handle each code separately.
    const subjects = codes.length ? codes.map((c) => ({ code: c.code })) : [{ code: '' }];
    const hit = matchModule(codes.map((c) => c.code), title, modules);
    const looksLikeExam = codes.length > 0 || (hit.module && title.length > 0 && (d || t || carryDate));

    if (!looksLikeExam) {
      // Header / footer / continuation line.
      // A short line right after an exam row is usually the wrapped second half of its title.
      if (last && !d && !t && title && title.length < 60 && !/^(page|note|candidates|issued|date|time|code|venue|course|subject|module)\b/i.test(title)) {
        last.title = `${last.title} ${title}`.replace(/\s+/g, ' ').trim();
        if (!last.matched) {
          const again = matchModule([last.code], last.title, modules);
          if (again.module) { last.moduleId = again.module.id; last.matched = true; last.title = again.module.name; }
        }
      }
      continue;
    }

    if (!carryDate) { skipped++; continue; }   // no date anywhere yet -> cannot place this exam

    for (const s of subjects) {
      const m = s.code ? matchModule([s.code], title, modules) : hit;
      const start = (t && t.start) || (carryTime && carryTime.start) || '';
      let end = (t && t.end) || (carryTime && carryTime.end) || '';
      const endGuessed = !!start && !end;
      if (endGuessed) end = addMinutes(start, DEFAULT_MINUTES);
      const entry = {
        id: newId(),
        moduleId: m.module ? m.module.id : '',
        code: s.code || (m.module && m.module.code) || '',
        title: m.module ? m.module.name : (title || s.code),
        date: carryDate,
        time: start,
        endTime: end,
        venue: v ? v.venue : '',
        matched: !!m.module,
        endGuessed,
        needsTime: !start,
        raw: original,
      };
      entries.push(entry);
      last = entry;
    }
  }

  // Remove exact duplicates (same module/code + date + time) that wrapped rows or repeated headers can create.
  const seen = new Set();
  const unique = entries.filter((e) => {
    const key = [e.moduleId || e.code || e.title, e.date, e.time].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  unique.sort((a, b) => (a.date + (a.time || '99:99')).localeCompare(b.date + (b.time || '99:99')));

  const unmatched = unique.filter((e) => !e.matched).length;
  if (!unique.length) warnings.push('No exams were found. Is this an exam timetable with dates and times? You can add rows by hand.');
  if (unmatched) warnings.push(`${unmatched} row${unmatched > 1 ? 's' : ''} could not be matched to one of your modules — choose the module for them.`);
  if (unique.some((e) => e.needsTime)) warnings.push('Some rows have no start time. Please fill them in.');
  if (skipped) warnings.push(`${skipped} row${skipped > 1 ? 's' : ''} had no date and were skipped.`);

  return {
    entries: unique,
    stats: { rows: clean.length, found: unique.length, matched: unique.length - unmatched, unmatched, skipped },
    warnings,
  };
}

/* ===================================================================== */
/* TABLE MODE - real faculty timetables read by POSITION                  */
/* ===================================================================== */
/*
 * What such a PDF looks like (one printed page):
 *
 *   Date     | Time              | Mode     | Subject code and name        | Groups | Hall
 *   ---------+-------------------+----------+------------------------------+--------+--------
 *            | 09.00am - 11.00am | Physical | ESC 1092/ISC 1092 Maths II   | ICT    | FF 05
 *   14-Dec-26| 02.00pm - 04.00pm | Physical | ITC 4182 Professional ...    | ICT    | SF 01
 *   =========|===================|==========|==============================|========|========  <- thick grey bar = next day
 *   15-Dec-26| 09.00am - 11.00am | Physical | ECC 2192 Fluid Mechanics     | ...
 *
 * Problems for a plain text reader:
 *   - the date is printed ONCE, vertically centred in a merged cell, so in the
 *     text it appears in the MIDDLE of the day's rows (or after them);
 *   - a row's text is centred in its cell, so its lines sit above AND below the time;
 *   - a day can continue on the next page without repeating the date.
 *
 * How we solve it (all by position, y grows upwards):
 *   1. DAY BLOCKS  The thick grey bars cut the page into blocks, one per day.
 *   2. DATE        The date label inside a block is that block's date. A block
 *                  with no label continues the previous block / previous page.
 *   3. ROWS        Every time cell ("09.00am - 11.00am") starts one exam row.
 *   4. CELLS       All other text is handed to the nearest time cell (in the
 *                  same block) and sorted into columns by its x position.
 */

/** Column titles such as "Student Groups" must never become part of an exam row. */
const isHeaderText = (str) => /^(date|time|exam mode|mode|subject code and name|subject|student groups?|groups?|examination hall|hall|venue)$/i.test(str.trim());

const median = (arr) => { const a = [...arr].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : 0; };

/** If the whole text of a cell is a date, return it as "YYYY-MM-DD", else ''. */
function dateLabel(str, defaultYear, today) {
  const t = normalizeLine(str);
  if (t.length > 24) return '';
  const d = findDate(t, defaultYear, today);
  return d && d.end - d.start >= t.length * 0.8 ? d.iso : '';
}
/** If the whole text of a cell is a time (range), return it, else null. */
function timeCell(str) {
  const t = normalizeLine(str);
  const r = findTimes(t);
  return r && r.to - r.from >= t.length * 0.8 ? r : null;
}

/** Does this document look like a table with day blocks? (needs bars + date labels + time cells) */
function looksLikeTable(pages, defaultYear, today) {
  let bars = 0, labels = 0, times = 0;
  for (const pg of pages) {
    bars += pg.bars.length;
    for (const it of pg.items) {
      if (it.x < pg.width * 0.25 && dateLabel(it.str, defaultYear, today)) labels++;
      else if (it.x < pg.width * 0.5 && timeCell(it.str)) times++;
    }
  }
  return bars >= 1 && labels >= 2 && times >= 4;
}

/** The year printed in the timetable's title ("... December/January 2026/27 ...") or the current year. */
function titleYear(lines, today) {
  for (const l of lines) {
    if (!/timetable|examination|schedule/i.test(l)) continue;
    const m = /\b(20\d{2})\b/.exec(l);
    if (m) return +m[1];
  }
  return +today.slice(0, 4);
}

/** Group text pieces that sit on the same line (same y) into {y, text} lines, top to bottom. */
function toLines(items) {
  const rows = [];
  [...items].sort((a, b) => b.y - a.y || a.x - b.x).forEach((it) => {
    const row = rows.find((r) => Math.abs(r.y - it.y) <= 2.5);
    if (row) row.items.push(it); else rows.push({ y: it.y, items: [it] });
  });
  return rows.map((r) => ({ y: r.y, text: r.items.sort((a, b) => a.x - b.x).map((i) => i.str).join(' ') }));
}

/** Split row text into codes / title / "repeat" note. */
function readSubject(raw) {
  const codes = findCodes(raw);
  let text = raw;
  codes.forEach((c) => { text = blank(text, c.from, c.to); });
  let note = '';
  // "(Repeat for Batch 08 & 09)" is a note, not part of the subject name.
  text = text.replace(/\(?\s*(repeat[^)]*)\)?/i, (all, n) => { note = n.trim(); return ' '; });
  const title = text.replace(/\s+\//g, '/').replace(/\/\s+/g, '/ ').replace(/\s+/g, ' ').replace(/^[\s\-:,./]+|[\s\-:,./]+$/g, '').trim();
  return { codes: [...new Set(codes.map((c) => c.code))], title, note };
}

/**
 * Parse a table-style timetable from page models (see pdf-reader.js readPdfDocument).
 * @param {object} input
 * @param {Array} input.pages   [{width,height,items:[{str,x,y,w,h}],bars:[{y0,y1}]}]
 * @param {string[]} input.lines  all text lines (only used to find the year in the title)
 * @param {Array} input.modules  the student's modules
 * @param {string[]} [input.groupHints]  student-group names that mean "my programme" (e.g. ['ICT']) - picks the right hall
 */
export function parseGridPages({ pages, lines = [], modules = [], today, makeId, groupHints = [] }) {
  const now = today || new Date().toISOString().slice(0, 10);
  let counter = 0;
  const newId = makeId || (() => `tt-${Date.now().toString(36)}-${(counter++).toString(36)}`);
  const defaultYear = titleYear(lines, now);
  const hints = groupHints.map((h) => h.toUpperCase());

  // Column header positions (only some pages print the header row).
  const allItems = pages.flatMap((pg) => pg.items.map((it) => ({ ...it, pw: pg.width })));
  const headGroup = allItems.find((it) => /^student\s*groups?$/i.test(it.str));
  const headHall = allItems.find((it) => /^(examination\s*hall|venue|hall)$/i.test(it.str));

  const entries = [];
  let skipped = 0, rowCount = 0;

  // ---- PASS 1: cut every page into day blocks and find which blocks are the SAME day ----------------
  // A day that does not fit at the bottom of a page continues at the top of the next page. The date
  // label is printed in only ONE of the two parts, so the parts must be linked before dates are read.
  const prepared = [];                 // per page: classified text + blocks
  const days = [];                     // each day: { date, blocks:[{page,index}] }
  let openDay = null;                  // the day that is still "open" at the bottom of the previous page
  pages.forEach((pg, pageNo) => {
    const W = pg.width, bars = pg.bars;
    const blockOf = (y) => bars.filter((b) => b.y0 >= y).length;      // block index = number of bars ABOVE y
    const labels = [], anchors = [], others = [];
    for (const it of pg.items) {
      const iso = it.x < W * 0.25 ? dateLabel(it.str, defaultYear, now) : '';
      const tm = !iso && it.x < W * 0.5 ? timeCell(it.str) : null;
      if (iso) labels.push({ iso, y: it.y });
      else if (tm) anchors.push({ ...it, tm });
      else others.push(it);
    }
    anchors.sort((a, b) => b.y - a.y);
    const blocks = Array.from({ length: bars.length + 1 }, () => ({ day: null, rows: 0 }));
    anchors.forEach((a) => { blocks[blockOf(a.y)].rows++; });
    blocks.forEach((blk, k) => {
      if (!blk.rows) { if (k === 0) openDay = null; return; }
      // The first block of a page continues the previous page's last block (if that one had rows).
      if (k === 0 && openDay) blk.day = openDay;
      else { blk.day = { date: '', blocks: [] }; days.push(blk.day); }
      blk.day.blocks.push({ pageNo, k });
    });
    labels.forEach((l) => { const blk = blocks[blockOf(l.y)]; if (blk.day && !blk.day.date) blk.day.date = l.iso; });
    // the bottom block stays open only if it has rows (rows after the last bar)
    const last = blocks[blocks.length - 1];
    openDay = last.rows ? last.day : null;
    prepared.push({ pg, W, bars, blockOf, labels, anchors, others, blocks });
  });
  // A day without any label inherits the date of the day before it (best effort).
  let carryDate = '';
  for (const d of days) { if (!d.date) d.date = carryDate; carryDate = d.date || carryDate; }

  // ---- PASS 2: read the rows of every page ----------------------------------------------------------------
  for (const { pg, W, bars, blockOf, anchors, others, blocks } of prepared) {
    const blockDate = blocks.map((blk) => (blk.day ? blk.day.date : ''));
    if (!anchors.length) continue;
    rowCount += anchors.length;

    // --- column boundaries (x) --------------------------------------------------
    const timeEnd = median(anchors.map((a) => a.x + a.w));
    const modeItems = others.filter((it) => /^(physical|online|offline|practical|viva|oral|written|hybrid|take[- ]home)$/i.test(it.str));
    const nameStart = modeItems.length ? Math.max(...modeItems.map((m) => m.x + m.w)) - 3 : timeEnd + 4;
    const groupX = headGroup ? headGroup.x - 4 : W * 0.73;
    const hallX = headHall ? headHall.x - 4 : W * 0.84;

    // --- give every remaining piece of text to its nearest time cell ---------------
    const cells = anchors.map((a) => ({ a, name: [], group: [], hall: [] }));
    const sideItems = [];                                            // group/hall pieces of this page
    const MODE_WORD = /^(physical|online|offline|practical|viva|oral|written|hybrid|take[- ]home)\s+(\S.*)$/i;
    for (let it of others) {
      // Sometimes pdf.js glues the mode word and the subject into ONE piece ("Physical IIC 1113 Object ...").
      // Cut the mode word off and treat the rest as subject text.
      const glued = it.x < nameStart && MODE_WORD.exec(it.str);
      if (glued) it = { ...it, str: glued[2], x: nameStart };
      if (it.x < nameStart || isHeaderText(it.str)) continue;      // date / time / mode columns and header words
      const zone = it.x >= hallX ? 'hall' : it.x >= groupX ? 'group' : 'name';
      if (zone !== 'name') { sideItems.push({ ...it, zone }); continue; }     // group/hall: handled below
      const k = blockOf(it.y);
      let best = null, bd = Infinity;
      for (const c of cells) {
        if (blockOf(c.a.y) !== k) continue;                        // never cross a day separator
        const d = Math.abs(c.a.y - it.y);
        if (d < bd) { bd = d; best = c; }
      }
      if (best && bd <= 30) best.name.push(it);
    }
    // Subject text of every row (needed to know which rows are "Repeat" rows before the group column is read).
    for (const c of cells) {
      const rows = {};
      c.name.forEach((it) => { const k = Math.round(it.y / 3); (rows[k] = rows[k] || []).push(it); });
      c.raw = Object.keys(rows).map(Number).sort((a, b) => b - a).map((k) => rows[k].sort((a, b) => a.x - b.x).map((i) => i.str).join(' ')).join(' ').replace(/\s+/g, ' ').trim();
      c.repeat = /\brepeat\b/i.test(c.raw);
    }
    // Student-group and hall columns. Their merged cells are often taller than the subject row, so
    // "nearest row" is unreliable. This timetable gives a clue: REGULAR rows list programme names
    // (BST, ICT, EGT ...) and REPEAT rows print the word "Repeat". So:
    //   - a "Repeat" line goes to the nearest repeat row, any other group line to the nearest regular row;
    //   - a hall line follows the nearest group line (same y, or the line just above for wrapped halls).
    for (let k = 0; k <= bars.length; k++) {
      const blockCells = cells.filter((c) => blockOf(c.a.y) === k);
      if (!blockCells.length) continue;
      const nearest = (list, y) => list.reduce((best, c) => (!best || Math.abs(c.a.y - y) < Math.abs(best.a.y - y) ? c : best), null);
      const groupLines = toLines(sideItems.filter((it) => it.zone === 'group' && blockOf(it.y) === k));
      const owned = [];
      for (const l of groupLines) {
        const wantRepeat = /^repeat$/i.test(l.text.trim());
        const pool = blockCells.filter((c) => c.repeat === wantRepeat);
        const owner = nearest(pool.length ? pool : blockCells, l.y);
        owner.group.push(l); owned.push({ y: l.y, owner });
      }
      for (const l of toLines(sideItems.filter((it) => it.zone === 'hall' && blockOf(it.y) === k))) {
        const g = owned.reduce((best, o) => (!best || Math.abs(o.y - l.y) < Math.abs(best.y - l.y) ? o : best), null);
        (g && Math.abs(g.y - l.y) <= 16 ? g.owner : nearest(blockCells, l.y)).hall.push(l);
      }
    }

    // --- one entry per row -----------------------------------------------------------
    for (const c of cells) {
      const date = blockDate[blockOf(c.a.y)];
      if (!date) { skipped++; continue; }
      const raw = c.raw;                                          // subject text of the row (see above)
      if (!raw) { skipped++; continue; }

      const subject = readSubject(raw);
      const groupText = c.group.sort((a, b) => b.y - a.y).map((g) => g.text).join(' ');
      const isRepeat = c.repeat;                                  // decided by the subject text only (group column can be misaligned)
      const m = matchModule(subject.codes, subject.title, modules);

      // hall: if one of the row's student groups is "mine", take only the hall lines next to it
      let venue = '';
      const mine = c.group.find((g) => g.text.toUpperCase().split(/[^A-Z]+/).some((t) => hints.includes(t)));
      const hallPieces = mine ? c.hall.filter((h) => Math.abs(h.y - mine.y) <= 8) : c.hall;
      venue = hallPieces.sort((a, b) => b.y - a.y).map((h) => h.text).join(' ').replace(/\s*\/\s*$/, '').replace(/\s+/g, ' ').trim();

      let end = c.a.tm.end, endGuessed = false;
      if (!end) { end = addMinutes(c.a.tm.start, DEFAULT_MINUTES); endGuessed = true; }
      entries.push({
        id: newId(),
        moduleId: m.module ? m.module.id : '',
        code: subject.codes.find((x) => modules.some((mm) => mm.code && sameCode(mm.code, x))) || subject.codes[0] || (m.module && m.module.code) || '',
        // Use the module's own name, unless it was typed in shortened ("Object Oriented Analysis and De...") - then the PDF's full name is better.
        title: m.module && !/(\.\.\.|…)\s*$/.test(m.module.name) ? m.module.name : subject.title || (m.module && m.module.name) || subject.codes[0] || 'Exam',
        date, time: c.a.tm.start, endTime: end, venue,
        group: groupText.replace(/\s+/g, ' ').trim(),
        isRepeat, note: subject.note,
        matched: !!m.module, endGuessed, needsTime: false, raw,
      });
    }
  }

  // Prefer the regular sitting over "Repeat" sittings of the same subject, date and time.
  const best = new Map();
  for (const e of entries) {
    const key = [e.moduleId || e.code || e.title, e.date, e.time].join('|');
    const old = best.get(key);
    if (!old || (old.isRepeat && !e.isRepeat)) best.set(key, e);
  }
  const unique = [...best.values()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const unmatched = unique.filter((e) => !e.matched).length;
  const warnings = [];
  if (!unique.length) warnings.push('No exams were found in this PDF.');
  if (skipped) warnings.push(`${skipped} row${skipped > 1 ? 's' : ''} could not be placed on a date and were skipped.`);
  return { entries: unique, stats: { rows: rowCount, found: unique.length, matched: unique.length - unmatched, unmatched, skipped }, warnings };
}

/**
 * ONE ENTRY POINT for the app: pick the best reading mode.
 * @param {object} input  { lines, pages?, modules, today?, makeId?, groupHints? }
 * @returns {{entries, stats, warnings, mode:'table'|'lines'}}
 */
export function parseTimetableDocument(input) {
  const today = input.today || new Date().toISOString().slice(0, 10);
  if (input.pages && input.pages.length && looksLikeTable(input.pages, titleYear(input.lines || [], today), today)) {
    const grid = parseGridPages({ ...input, today });
    if (grid.entries.length) return { ...grid, mode: 'table' };
  }
  return { ...parseTimetable(input), mode: 'lines' };
}
