/**
 * results-import.js
 * ---------------------------------------------------------------------------
 * Turns CSV / Excel (.xlsx) / PDF text into REVIEW ROWS. Nothing here saves anything:
 * the review screen shows the rows, the user corrects them, and only then results-db.addResults runs.
 *
 * - Student matching is ID-first (results-db.matchStudent). A name-only match is never trusted silently.
 * - A grade is only taken from a grade column / grade token. Marks are kept as information; they are not
 *   turned into a grade here (the handbook marks table is only an examiner guideline).
 * - Everything runs on this computer. Images need OCR, which is not part of this build (see README of the feature).
 */
import { normalizeGrade, moduleKey, parseModuleCode, suggestGradeForMarks } from './gpa-rules.js';
import { matchStudent, studentKey, cleanStudentId, validateResult, classStudents } from './results-db.js';

// ---------------------------------------------------------------- CSV / table helpers

export function parseCsv(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const first = src.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

const HEADERS = {
  id: /^(student\s*(id|no|number)|reg(istration)?\s*(no|number|id)?|index\s*(no|number)?|id|s\.?\s*no)$/i,
  name: /^(student\s*)?(full\s*)?name$/i,
  moduleCode: /^(module\s*)?(code|course\s*code)$/i,
  moduleName: /^(module|course)(\s*name|\s*title)?$/i,
  grade: /^(final\s*)?grade$/i,
  marks: /^(final\s*|total\s*)?(marks?|score|percentage|%)$/i,
  ca: /^(ca|continuous\s*assessment)(\s*marks?)?$/i,
  esa: /^(esa|end[-\s]*semester(\s*assessment)?)(\s*marks?)?$/i,
  credits: /^credits?$/i,
};

/** Find which column holds what, from the header row. */
export function detectColumns(header) {
  const map = {};
  header.forEach((h, i) => {
    const t = String(h ?? '').trim();
    for (const [field, re] of Object.entries(HEADERS)) if (map[field] === undefined && re.test(t)) map[field] = i;
  });
  return map;
}

/** Roster rows (id + name) from a table whose first row is a header. */
export function rosterFromTable(rows) {
  if (!rows.length) return { rows: [], problems: ['The file is empty.'] };
  const cols = detectColumns(rows[0]);
  if (cols.id === undefined || cols.name === undefined) return { rows: [], problems: ['Could not find a "Student ID" column and a "Name" column in the first row.'] };
  const out = [], problems = [];
  rows.slice(1).forEach((r, i) => {
    const id = cleanStudentId(r[cols.id]), name = String(r[cols.name] ?? '').trim();
    if (!id && !name) return;
    if (!id || !name) problems.push(`Row ${i + 2}: ${!id ? 'student ID' : 'name'} is missing.`);
    else out.push({ id, name });
  });
  return { rows: out, problems };
}

/** Result rows from a table with a header row. Columns can be in any order. */
export function resultsFromTable(rows, ctx = {}) {
  if (!rows.length) return { rows: [], problems: ['The file is empty.'] };
  const cols = detectColumns(rows[0]);
  if (cols.id === undefined && cols.name === undefined) return { rows: [], problems: ['Could not find a Student ID or Name column.'] };
  if (cols.grade === undefined) return { rows: [], problems: ['Could not find a Grade column. A grade is required for every result.'] };
  const out = rows.slice(1).map((r, i) => ({
    line: i + 2,
    sourceText: r.join(' | '),
    studentId: cols.id !== undefined ? cleanStudentId(r[cols.id]) : '',
    studentName: cols.name !== undefined ? String(r[cols.name] ?? '').trim() : '',
    moduleCode: cols.moduleCode !== undefined ? String(r[cols.moduleCode] ?? '').trim() : ctx.moduleCode || '',
    grade: String(r[cols.grade] ?? '').trim(),
    marks: cols.marks !== undefined ? String(r[cols.marks] ?? '').trim() : '',
    ca: cols.ca !== undefined ? String(r[cols.ca] ?? '').trim() : '',
    esa: cols.esa !== undefined ? String(r[cols.esa] ?? '').trim() : '',
    confidence: 1,
  })).filter((r) => r.studentId || r.studentName || r.grade);
  return { rows: out, problems: [] };
}

// ---------------------------------------------------------------- xlsx (a zip of XML files)

/** Read the first worksheet of an .xlsx into rows of strings. `unzipSync` and `strFromU8` come from the bundled fflate. */
export function readXlsx(bytes, { unzipSync, strFromU8 }) {
  const files = unzipSync(bytes);
  const text = (name) => (files[name] ? strFromU8(files[name]) : '');
  const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => decode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  const sheetName = Object.keys(files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort()[0];
  if (!sheetName) throw new Error('No worksheet found in this Excel file.');
  const col = (ref) => ref.replace(/\d+/g, '').split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const rows = [];
  for (const rm of text(sheetName).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+\d+)"/.exec(cm[1]);
      const type = /t="(\w+)"/.exec(cm[1]);
      const inner = cm[2] || '';
      let v = '';
      if (type && type[1] === 's') v = shared[Number(/<v>(\d+)<\/v>/.exec(inner)?.[1])] ?? '';
      else if (type && type[1] === 'inlineStr') v = decode([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
      else v = decode(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '');
      row[ref ? col(ref[1]) : row.length] = v;
    }
    rows.push(Array.from(row, (c) => c ?? ''));
  }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

// ---------------------------------------------------------------- PDF text lines

const GRADE_TOKEN = /(?<![A-Za-z0-9.])(A\+|A-|A|B\+|B-|B|C\+|C-|C|D|E|N|W)(?![A-Za-z0-9+\-])/g;
const MODULE_CODE = /\b([A-Za-z]{3})\s?(\d{4})\b/g;

/**
 * Read result rows out of lines of text (PDF text or OCR text).
 * The roster drives the search: a line is a result row when it contains a roster student ID (or, failing that, a roster name).
 * Module code lines ("ISC 1013 Mathematics ...") set the module for the rows below them.
 */
export function resultsFromLines(lines, roster, ctx = {}) {
  const students = roster.map((s) => ({ ...s, _k: studentKey(s.id), _n: s.name.toLowerCase().replace(/\s+/g, ' ') }));
  let currentModule = ctx.moduleCode || '';
  const out = [];
  lines.forEach((raw, i) => {
    let line = String(raw).replace(/\s+/g, ' ').trim();
    if (!line) return;
    const compact = studentKey(line);
    const byId = students.filter((s) => s._k && compact.includes(s._k));
    const lower = line.toLowerCase();
    const byName = byId.length ? [] : students.filter((s) => s._n.length > 5 && lower.includes(s._n));
    const found = byId.length === 1 ? byId[0] : byName.length === 1 ? byName[0] : null;
    if (!found) {
      const code = [...line.matchAll(MODULE_CODE)].map((m) => parseModuleCode(m[0]))?.find(Boolean);
      if (code) currentModule = code.code; // a heading line such as "ISC 1013 Mathematics 01"
      return;
    }
    // Remove what we already identified so initials in names are not mistaken for grades.
    let rest = line;
    rest = rest.replace(new RegExp(found.id.split('').map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'i'), ' ');
    rest = rest.replace(new RegExp(found.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'), 'i'), ' ');
    const flags = [];
    let moduleCode = currentModule;
    const codes = [...rest.matchAll(MODULE_CODE)].map((m) => parseModuleCode(m[0])).filter(Boolean);
    if (codes.length) { moduleCode = codes[0].code; rest = rest.replace(MODULE_CODE, ' '); }
    const grades = [...rest.matchAll(GRADE_TOKEN)].map((m) => m[1]);
    const nums = [...rest.matchAll(/(?<![\w.])(\d{1,3}(?:\.\d+)?)(?![\w.])/g)].map((m) => Number(m[1])).filter((n) => n >= 0 && n <= 100);
    let grade = '';
    if (grades.length === 1) grade = grades[0];
    else if (grades.length > 1) { grade = grades[grades.length - 1]; flags.push('Several grade-like tokens on this line. Check the grade.'); }
    else flags.push('No grade found on this line.');
    let marks = '';
    if (nums.length === 1) marks = String(nums[0]);
    else if (nums.length > 1) flags.push('Several numbers on this line. Marks left blank: type the right one if you need it.');
    if (!moduleCode) flags.push('No module code found. Choose the module.');
    out.push({
      line: i + 1, sourceText: line, studentId: found.id, studentName: found.name, moduleCode, grade, marks, ca: '', esa: '',
      confidence: (byId.length === 1 ? 0.9 : 0.55) - 0.15 * flags.length, flags, matchedBy: byId.length === 1 ? 'id' : 'name',
    });
  });
  return { rows: out, problems: out.length ? [] : ['No lines contained a student from the class list.'] };
}

// ---------------------------------------------------------------- sheets without a class list

/** Module code from the file name ("IIC1082 Computer Organization.pdf") or from the text of the sheet. File name first, then the first lines. */
export function detectModuleCode(fileName, lines = []) {
  const find = (text) => { for (const m of String(text).matchAll(/\b([A-Za-z]{3})[\s-]?(\d{4})\b/g)) { const c = parseModuleCode(m[1] + m[2]); if (c) return c.code; } return ''; };
  const fromText = find(lines.slice(0, 40).join(' \n '));
  const fromName = find(String(fileName || '').replace(/[_.-]/g, ' '));
  return { fromName, fromText, code: fromName || fromText, conflict: !!(fromName && fromText && moduleKey(fromName) !== moduleKey(fromText)) };
}

const idLike = (t) => {
  if (!/^[A-Za-z0-9][A-Za-z0-9/\-_.]{3,}$/.test(t)) return false;
  const digits = (t.match(/\d/g) || []).length;
  if (digits < 3) return false;
  if (/^\d+(\.\d+)?$/.test(t)) return /^\d{4,}$/.test(t); // pure numbers: 4+ digits only (marks are at most 100)
  if (parseModuleCode(t)) return false;
  return true;
};

/**
 * Read result rows when NO class list exists yet. A row is a line that has an index-number-like token and a grade.
 * The student's own index (selfIndex) is always accepted. The review screen is the safety net for everything else.
 */
/** Sheets with two tables side by side give one text line with two students: cut it before every index number. */
function splitStudents(line) {
  const tokens = line.split(' ');
  const starts = tokens.map((t, i) => (idLike(t) ? i : -1)).filter((i) => i >= 0);
  if (starts.length < 2) return [line];
  const parts = starts.map((s, n) => tokens.slice(n ? s : 0, starts[n + 1] ?? tokens.length).join(' '));
  // Only split when every part has its own grade (a row with a registration AND index number stays whole).
  return parts.every((p) => [...p.matchAll(GRADE_TOKEN)].length) ? parts : [line];
}

export function resultsFromLinesOpen(lines, { moduleCode = '', selfIndex = '' } = {}) {
  const selfKey = studentKey(selfIndex);
  const out = [];
  lines.flatMap((raw, i) => splitStudents(String(raw).replace(/\s+/g, ' ').trim()).map((line) => [line, i])).forEach(([line, i]) => {
    if (!line) return;
    let tokens = line.split(' ');
    if (tokens.length > 2 && /^\d{1,4}[.)]?$/.test(tokens[0]) && tokens.slice(1).some(idLike)) tokens = tokens.slice(1); // serial number column
    let idTok = selfKey ? tokens.find((t) => studentKey(t) === selfKey) : null;
    if (!idTok) idTok = tokens.find(idLike);
    if (!idTok) return;
    const rest = tokens.filter((t) => t !== idTok).join(' ');
    const grades = [...rest.matchAll(GRADE_TOKEN)].map((m) => m[1]);
    if (!grades.length) return;
    const flags = [];
    const grade = grades[grades.length - 1];
    if (grades.length > 1) flags.push('Several grade-like tokens on this line. Check the grade.');
    const nums = [...rest.matchAll(/(?<![\w.])(\d{1,3}(?:\.\d+)?)(?![\w.])/g)].map((m) => Number(m[1])).filter((n) => n >= 0 && n <= 100);
    let marks = '';
    if (nums.length === 1) marks = String(nums[0]); else if (nums.length > 1) flags.push('Several numbers on this line. Marks left blank.');
    const name = tokens.filter((t) => t !== idTok && /^[A-Za-z][A-Za-z.'-]+$/.test(t) && t.length > 1 && !/^(A\+|A-|A|B\+|B-|B|C\+|C-|C|D|E|N|W)$/.test(t)).join(' ');
    out.push({ line: i + 1, sourceText: line, studentId: cleanStudentId(idTok), studentName: name.length > 3 ? name : '', moduleCode, grade, marks, ca: '', esa: '', confidence: 0.85 - 0.15 * flags.length, flags, isSelf: !!selfKey && studentKey(idTok) === selfKey });
  });
  return { rows: out, problems: out.length ? [] : ['No lines with an index number and a grade were found. If this is a scanned image it has no text to read.'] };
}

// ---------------------------------------------------------------- scanned sheets (OCR output)

const parseId = (id) => { const m = /^([A-Z]{2,5})\/(\d{2})\/(\d{1,5})$/.exec(String(id || '').trim().toUpperCase()); return m ? { prefix: m[1], year: m[2], num: Number(m[3]), width: m[3].length } : null; };
const digitsDiffer = (a, b) => { const x = String(a), y = String(b); if (x.length !== y.length) return 99; let d = 0; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) d++; return d; };

/**
 * OCR sometimes misreads one digit of an index number ("ICT/25/953" read as "ICT/25/983"). Index numbers on a sheet
 * run in order, so when both neighbours are valid and differ by exactly 2, the number between them is certain and an
 * unreadable or one-digit-off value is replaced. Every repair is flagged for the review screen. Gaps that cannot be
 * explained are reported, never filled with invented rows.
 */
export function repairIdSequence(rows) {
  const out = rows.map((r) => ({ ...r, flags: [...(r.flags || [])] }));
  const repaired = [];
  for (let i = 0; i < out.length; i++) {
    const prev = i > 0 ? parseId(out[i - 1].studentId) : null, next = i + 1 < out.length ? parseId(out[i + 1].studentId) : null, cur = parseId(out[i].studentId);
    if (!prev || !next || prev.prefix !== next.prefix || prev.year !== next.year || next.num - prev.num !== 2) continue;
    const expect = `${prev.prefix}/${prev.year}/${String(prev.num + 1).padStart(prev.width, '0')}`;
    if (out[i].studentId === expect) continue;
    const close = !cur || (cur.prefix === prev.prefix && cur.year === prev.year && digitsDiffer(cur.num, prev.num + 1) <= 1);
    if (!close) continue;
    out[i].flags.push(`Index number repaired from its neighbours (scan read "${out[i].studentId || '?'}").`);
    out[i].confidence = Math.min(out[i].confidence ?? 1, 0.6);
    repaired.push({ from: out[i].studentId, to: expect });
    out[i].studentId = expect;
  }
  const gaps = [];
  for (let i = 0; i + 1 < out.length; i++) {
    const a = parseId(out[i].studentId), b = parseId(out[i + 1].studentId);
    if (a && b && a.prefix === b.prefix && a.year === b.year && b.num - a.num > 1 && b.num - a.num < 20) gaps.push(`${a.prefix}/${a.year}/${String(a.num + 1).padStart(a.width, '0')}${b.num - a.num > 2 ? '–' + String(b.num - 1).padStart(a.width, '0') : ''}`);
  }
  return { rows: out, repaired, gaps };
}

/**
 * A sheet's index numbers run in order, so inside one table "number - row position" is the same for neighbouring rows.
 * Rows that disagree with what most of their neighbours say (or cannot be read) get the number from the sequence.
 */
export function alignToSequence(cells) {
  const out = cells.map((c) => ({ ...c }));
  const tables = new Map();
  out.forEach((c) => { if (c.table !== undefined) (tables.get(c.table) || tables.set(c.table, []).get(c.table)).push(c); });
  const top = (list) => { const m = new Map(); list.forEach((v) => m.set(v, (m.get(v) || 0) + 1)); return [...m].sort((a, b) => b[1] - a[1])[0] || []; };
  for (const rows of tables.values()) {
    const read = rows.map((c) => parseId(c.id));
    const [series, support] = top(read.filter(Boolean).map((r) => `${r.prefix}/${r.year}`));
    if (!(support >= 4)) continue;
    const offs = read.map((r, i) => (r && `${r.prefix}/${r.year}` === series ? r.num - rows[i].pos : null));
    rows.forEach((c, i) => {
      const near = offs.slice(Math.max(0, i - 6), i + 7).filter((v) => v !== null);
      const [off, votes] = top(near);
      if (!(votes >= 3) || !/\d\d/.test(c.id || '')) return;
      if (offs[i] === off) { c.bySequence = true; return; }
      // A clearly read index of another batch (ICT/24/839), or a real jump in the numbering, is left alone.
      if (read[i] && `${read[i].prefix}/${read[i].year}` !== series && read[i].width === 3 && c === rows.find((x) => /\d{3}/.test(x.id || ''))) return;
      if (offs[i] !== null && near.filter((v) => v === offs[i]).length >= 3) return;
      const to = `${series}/${String(off + c.pos).padStart(3, '0')}`;
      c.fixedFrom = c.id; c.id = to; c.bySequence = true;
    });
  }
  return out;
}

/** Review rows from the cell reader: [{ id, grade, idConf, gradeConf }] in reading order. */
export function rowsFromOcrCells(cells, { moduleCode = '', selfIndex = '' } = {}) {
  const selfKey = studentKey(selfIndex);
  // Low-resolution scans lose a "/" or read it as I, 1 or 7: "ICTI25829" -> "ICT/25/829".
  const fixId = (id) => String(id || '').replace(/^([A-Z]{3})[\/I17]?(2\d)[\/I17]?(\d{3})$/, '$1/$2/$3');
  const rows = alignToSequence(cells.map((c) => ({ ...c, id: fixId(c.id), grade: normalizeGrade(c.grade) ? c.grade : String(c.grade || '').replace(/^([A-EW][+-]?)\)$/, '$1') }))).filter((c) => !(/^.{0,3}$/.test(c.id || '') && !/\d\d/.test(c.id || '') && c.id)).filter((c) => /\d{3}/.test(c.id || '') || normalizeGrade(c.grade)).map((c, i) => {
    const flags = ['Read from a scanned image. Check against the original.'];
    const gradeOk = !!normalizeGrade(c.grade);
    if (!gradeOk) flags.push(`Could not read the grade ("${c.grade || ''}").`);
    if (c.fixedFrom !== undefined) flags.push(`Index number taken from the numbering sequence (scan read "${c.fixedFrom}").`);
    return { line: i + 1, sourceText: `${c.id || '?'}  ${c.grade || '?'}`, studentId: cleanStudentId(c.id), studentName: '', moduleCode, grade: gradeOk ? normalizeGrade(c.grade) : '', marks: '', ca: '', esa: '', confidence: Math.max(0.3, Math.min(0.9, (c.bySequence ? c.gradeConf ?? 80 : Math.min(c.idConf ?? 80, c.gradeConf ?? 80)) / 100)), flags };
  });
  const rep = repairIdSequence(rows);
  rep.rows.forEach((r) => { r.isSelf = !!selfKey && studentKey(r.studentId) === selfKey; if (!parseId(r.studentId) && r.studentId) r.flags.push('Index number does not look like ICT/25/123. Check it.'); });
  return { rows: rep.rows, problems: rep.rows.length ? [] : ['No rows could be read from the image.'], repaired: rep.repaired, gaps: rep.gaps };
}

// ---------------------------------------------------------------- review screen model

/**
 * Check every extracted row against the database and say what the user must look at.
 * status: ok | check (uncertain) | unmatched | missing | duplicate | invalid
 */
export function buildReview(db, classId, extracted, { moduleCode = '', allowNew = false } = {}) {
  const opts = { allowNew };
  const seen = new Map();
  return extracted.map((x, index) => {
    const row = { ...x, index, moduleCode: x.moduleCode || moduleCode };
    const flags = [...(x.flags || [])];
    const match = matchStudent(db, classId, { id: x.studentId, name: x.studentName });
    row.match = match;
    row.matchedStudentId = match.student ? match.student.id : '';
    let status = 'ok';
    if (match.type === 'none' && opts.allowNew && x.studentId) { status = 'new'; row.matchedStudentId = cleanStudentId(x.studentId); flags.push('New index number: will be added to the class.'); }
    else if (match.type === 'none') { status = 'unmatched'; flags.push('Student is not on the class list.'); }
    else if (match.type === 'name') { status = 'check'; flags.push(match.note); }
    if (x.confidence !== undefined && x.confidence < 0.6 && status === 'ok') { status = 'check'; flags.push('Low confidence extraction.'); }
    if (!row.moduleCode || !row.grade) status = status === 'unmatched' ? status : 'missing';
    if (status === 'new' && (row.matchedStudentId === '' )) status = 'unmatched';
    const g = normalizeGrade(row.grade);
    if (row.grade && !g) { status = 'invalid'; flags.push(`"${row.grade}" is not a handbook grade.`); }
    if (g && row.marks !== '') {
      const guide = suggestGradeForMarks(row.marks);
      if (guide && guide !== g) flags.push(`Marks ${row.marks} suggest ${guide} by the examiner guideline; the grade ${g} was kept. Check if unsure.`);
    }
    const effStudent = match.student || (status === 'new' ? { id: row.matchedStudentId } : null);
    if (effStudent && row.moduleCode) {
      const key = `${studentKey(effStudent.id)}|${moduleKey(row.moduleCode)}`;
      if (seen.has(key)) { status = 'duplicate'; flags.push(`Same student and module also appear on line ${seen.get(key)}.`); } else seen.set(key, x.line ?? index + 1);
      const errors = status === 'new' ? validateResult({ ...db, students: [...db.students, { id: effStudent.id, classId, name: effStudent.id, removed: false }] }, { classId, studentId: effStudent.id, moduleCode: row.moduleCode, grade: row.grade, marks: row.marks, ca: row.ca, esa: row.esa, date: row.date || '', attempt: row.attempt || 1, examType: row.examType }) : validateResult(db, { classId, studentId: effStudent.id, moduleCode: row.moduleCode, grade: row.grade, marks: row.marks, ca: row.ca, esa: row.esa, date: row.date || '', attempt: row.attempt || 1, examType: row.examType });
      if (errors.some((e) => e.code === 'duplicate')) { status = 'duplicate'; flags.push('A result for this student and module is already saved.'); }
      else if (errors.some((e) => e.code === 'unknown-module')) { status = 'invalid'; flags.push(`Module ${row.moduleCode} is not set up for this class.`); }
    }
    row.flags = flags;
    row.status = status;
    return row;
  });
}

/** Only rows the user has confirmed, with a matched student and no blocking status, become results. */
export function confirmedRows(review, confirmedIndexes) {
  const ok = new Set(confirmedIndexes);
  return review.filter((r) => ok.has(r.index) && r.matchedStudentId && r.moduleCode && r.grade && !['unmatched', 'invalid', 'duplicate', 'missing'].includes(r.status)).map((r) => ({
    studentId: r.matchedStudentId, moduleCode: r.moduleCode, grade: r.grade, marks: r.marks, ca: r.ca, esa: r.esa, date: r.date || '', examType: r.examType, attempt: r.attempt || 1,
  }));
}
