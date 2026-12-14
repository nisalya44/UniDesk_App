/**
 * data-check.js
 * ---------------------------------------------------------------------------
 * Finds what is "messed up" in the class data, as pure functions (no DOM, nothing is changed here):
 *
 *   analyzeIds       student IDs that do not fit the batch pattern (e.g. ICT/25/### with numbers 801-931),
 *                    each with a suggested correction (635 -> 835), found from look-alike digits (OCR slips),
 *                    and from other students that carry the same name.
 *   analyzeResults   problems inside a student's results: unreadable grade, marks outside 0-100,
 *                    marks that do not fit the grade, duplicate rows, and modules the rest of the class has but
 *                    this student does not.
 *   studentSheet     one student's results module by module (with the problems attached), for manual correction.
 *
 * The batch pattern is DETECTED from the class itself (nothing is hard-coded) and can be overridden.
 * Marks -> grade is only advisory in the handbook, so a grade/marks mismatch is a warning, never an error.
 */
import { POLICY, normalizeGrade, moduleKey, suggestGradeForMarks } from './gpa-rules.js';
import { studentKey, cleanStudentId, nameKey, classStudents, classModules } from './results-db.js';

/** Digits that scanned sheets confuse, most likely first. */
const CONFUSABLE = { 0: ['8', '6', '9'], 1: ['7'], 2: ['7'], 3: ['8'], 4: ['9'], 5: ['6', '8'], 6: ['8', '5', '0'], 7: ['1', '2'], 8: ['6', '3', '0', '9'], 9: ['8', '0', '4'] };
const LETTER_TO_DIGIT = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', T: '7', B: '8' };
const DIGIT_TO_LETTER = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B' };
/** Numbers further apart than this start a new block of the batch. */
const BLOCK_GAP = 40;

function lev(a, b) {
  const m = a.length, n = b.length;
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}

/** "ICT/25/835" -> { prefix: "ICT/25/", prefixKey: "ICT25", digits: "835", num: 835 }. */
export function splitId(id) {
  const clean = cleanStudentId(id);
  const m = /^(.*?)(\d+)$/.exec(clean);
  if (!m) return { clean, prefix: clean, prefixKey: studentKey(clean), digits: '', num: null };
  return { clean, prefix: m[1], prefixKey: studentKey(m[1]), digits: m[2], num: Number(m[2]) };
}

function blocks(nums) {
  const sorted = [...new Set(nums)].sort((a, b) => a - b);
  if (!sorted.length) return [];
  const groups = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) (sorted[i] - sorted[i - 1] > BLOCK_GAP ? groups.push([sorted[i]]) : groups[groups.length - 1].push(sorted[i]));
  // A real second block (several students) is part of the batch; one or two stray numbers are not.
  const big = Math.max(4, Math.ceil(sorted.length * 0.15));
  let keep = groups.filter((g) => g.length >= big);
  if (!keep.length) keep = [groups.reduce((a, b) => (b.length > a.length ? b : a))];
  return keep.map((g) => [g[0], g[g.length - 1]]);
}

/**
 * Work out the batch pattern from the IDs themselves: the most common "prefix + number of digits" and the
 * number range(s) it uses. `override` ({ prefix, min, max }, all optional strings) replaces what was detected.
 * Returns null when there are too few IDs to say what is normal.
 */
export function detectPattern(ids, override = null) {
  const parsed = ids.map(splitId).filter((p) => p.digits);
  const groups = new Map();
  for (const p of parsed) { const k = `${p.prefixKey}#${p.digits.length}`; (groups.get(k) || groups.set(k, []).get(k)).push(p); }
  let top = null;
  for (const g of groups.values()) if (!top || g.length > top.length) top = g;
  const hasOverride = override && (String(override.prefix || '').trim() || String(override.min || '').trim() || String(override.max || '').trim());
  if (!top || (ids.length < 3 && !hasOverride)) return null;

  const rawPrefixes = new Map();
  top.forEach((p) => rawPrefixes.set(p.prefix, (rawPrefixes.get(p.prefix) || 0) + 1));
  const commonPrefix = [...rawPrefixes.entries()].sort((a, b) => b[1] - a[1])[0][0];
  let prefix = commonPrefix, digits = top[0].digits.length, ranges = blocks(top.map((p) => p.num));
  let overridden = false;

  if (hasOverride) {
    overridden = true;
    const op = cleanStudentId(override.prefix || '');
    if (op) prefix = op;
    const lo = String(override.min ?? '').trim(), hi = String(override.max ?? '').trim();
    if (lo || hi) {
      digits = Math.max(lo.length, hi.length) || digits;
      const a = Number(lo || hi), b = Number(hi || lo);
      if (Number.isFinite(a) && Number.isFinite(b)) ranges = [[Math.min(a, b), Math.max(a, b)]];
    }
  }
  const prefixKey = studentKey(prefix);
  const fitting = parsed.filter((p) => p.prefixKey === prefixKey && p.digits.length === digits && ranges.some(([a, b]) => p.num >= a && p.num <= b)).length;
  return { prefix, prefixKey, digits, ranges, overridden, fitting, total: ids.length, example: `${prefix}${'#'.repeat(digits)}` };
}

/** Is this ID in the right shape AND inside the batch's numbers? */
export function idFits(id, pattern) {
  const p = splitId(id);
  const shape = !!p.digits && p.prefixKey === pattern.prefixKey && p.digits.length === pattern.digits;
  return { shape, inRange: shape && pattern.ranges.some(([a, b]) => p.num >= a && p.num <= b), parts: p };
}

/** Fix letter/digit mix-ups and a stray extra character, when the ID is then exactly the length of the pattern. */
function repairId(id, pattern) {
  const key = studentKey(id), headLen = pattern.prefixKey.length, expected = headLen + pattern.digits;
  const attempt = (k) => {
    if (k.length !== expected) return null;
    const head = k.slice(0, headLen);
    let tail = '';
    for (const ch of k.slice(headLen)) { const x = /\d/.test(ch) ? ch : LETTER_TO_DIGIT[ch]; if (!x) return null; tail += x; }
    const head2 = [...head].map((ch) => DIGIT_TO_LETTER[ch] || ch).join('');
    if (head !== pattern.prefixKey && lev(head, pattern.prefixKey) > 2 && lev(head2, pattern.prefixKey) > 2) return null;
    return pattern.prefix + tail;
  };
  const direct = attempt(key);
  if (direct) return direct;
  // One stray extra character (a doubled digit, a speck read as a letter): only trusted when the result is inside the batch.
  if (key.length === expected + 1) {
    for (let i = 0; i < key.length; i++) {
      const r = attempt(key.slice(0, i) + key.slice(i + 1));
      if (r && pattern.ranges.some(([a, b]) => Number(splitId(r).digits) >= a && Number(splitId(r).digits) <= b)) return r;
    }
  }
  return null;
}

function candidatesFor(student, parts, shape, pattern, taken, namesById, byName) {
  const list = new Map();
  const own = studentKey(student.id);
  const add = (id, why, score) => {
    const clean = cleanStudentId(id), k = studentKey(clean);
    if (!k || k === own || list.has(k)) return;
    const other = taken.get(k);
    list.set(k, { id: clean, why, taken: !!other, takenName: other && other.name && other.name !== other.id ? other.name : '', score: score + (other ? 3 : 0) });
  };
  // 1. another student with the very same name (the strongest hint)
  const nk = namesById.get(own);
  if (nk) for (const t of byName.get(nk) || []) if (studentKey(t.id) !== own) add(t.id, 'has the same name', idFits(t.id, pattern).inRange ? -10 : -2);
  // 2. letter/digit slips and a stray character
  const fixed = shape ? parts.clean : repairId(student.id, pattern);
  if (fixed && !shape) add(fixed, 'looks like a scanning slip', 0);
  // 3. one look-alike digit (6 <-> 8, 0 <-> 8 ...) that lands inside the batch numbers
  const base = fixed ? splitId(fixed) : null;
  if (base && base.digits.length === pattern.digits) {
    const digs = base.digits.split('');
    digs.forEach((d, i) => (CONFUSABLE[d] || []).forEach((c, j) => {
      const n = digs.slice(); n[i] = c;
      const num = Number(n.join(''));
      if (pattern.ranges.some(([a, b]) => num >= a && num <= b)) add(base.prefix + n.join(''), `${d} looks like ${c}`, 1 + j + i * 0.1);
    }));
  }
  return [...list.values()].sort((a, b) => a.score - b.score).slice(0, 6);
}

/**
 * Every student whose ID does not fit the batch pattern, with suggested corrections.
 * issue.suggestion.action is "rename" (the corrected ID is free) or "merge" (a student with that ID already exists,
 * so this row is a duplicate of them and its results move over).
 */
export function analyzeIds(db, classId, override = null) {
  const students = classStudents(db, classId);
  const pattern = detectPattern(students.map((s) => s.id), override);
  if (!pattern) return { pattern: null, issues: [], total: students.length, dismissed: 0 };
  const taken = new Map(students.map((s) => [studentKey(s.id), s]));
  const namesById = new Map(), byName = new Map();
  for (const s of students) {
    const k = nameKey(s.name);
    if (k.length < 5 || studentKey(s.name) === studentKey(s.id)) continue;
    namesById.set(studentKey(s.id), k);
    (byName.get(k) || byName.set(k, []).get(k)).push(s);
  }
  const counts = new Map();
  db.results.forEach((r) => { if (r.classId === classId && !r.deleted) counts.set(studentKey(r.studentId), (counts.get(studentKey(r.studentId)) || 0) + 1); });
  const dismissedKeys = new Set(db.dismissed || []);
  const spans = pattern.ranges.map(([a, b]) => `${String(a).padStart(pattern.digits, '0')}-${String(b).padStart(pattern.digits, '0')}`).join(', ');

  const issues = [];
  let dismissed = 0;
  for (const s of students) {
    const f = idFits(s.id, pattern);
    if (f.inRange) continue;
    const kind = f.shape ? 'range' : 'format';
    const cands = candidatesFor(s, f.parts, f.shape, pattern, taken, namesById, byName);
    const best = cands[0] || null;
    const free = cands.filter((c) => !c.taken);
    const confidence = !best ? 'none' : best.why === 'has the same name' || (!best.taken && free.length === 1) ? 'high' : !best.taken ? 'medium' : 'low';
    const key = `${studentKey(s.id)}:${kind}`;
    const issue = {
      key, studentId: s.id, name: s.name, kind, severity: kind === 'format' ? 'error' : 'warn',
      message: kind === 'format' ? `Does not fit the batch format ${pattern.example}.` : `Number ${f.parts.num} is outside the usual ${spans}.`,
      results: counts.get(studentKey(s.id)) || 0,
      candidates: cands,
      suggestion: best ? { to: best.id, action: best.taken ? 'merge' : 'rename', confidence, why: best.why, takenName: best.takenName } : null,
      dismissed: dismissedKeys.has(key),
    };
    if (issue.dismissed) { dismissed++; continue; }
    issues.push(issue);
  }
  // errors first, then the ones we are most sure how to fix
  const order = { high: 0, medium: 1, low: 2, none: 3 };
  issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1) || order[a.suggestion ? a.suggestion.confidence : 'none'] - order[b.suggestion ? b.suggestion.confidence : 'none'] || a.studentId.localeCompare(b.studentId));
  return { pattern, issues, total: students.length, dismissed };
}

// ---------------------------------------------------------------- results

const gradeStep = (g) => POLICY.grades.findIndex((x) => x.grade === g);

/**
 * Problems in every student's results. Returns a Map: studentKey -> [{ kind, severity, moduleCode, resultId, message }].
 *   invalid-grade / marks-range / duplicate   errors
 *   marks-grade                               warning (the handbook's marks ranges are only guidelines)
 *   missing                                   info: most of the class has a result for this module, this student has none
 */
export function analyzeResults(db, classId) {
  const students = classStudents(db, classId);
  const modules = classModules(db, classId);
  const live = db.results.filter((r) => r.classId === classId && !r.deleted);
  const byStudent = new Map(), coverage = new Map();
  for (const r of live) {
    const sk = studentKey(r.studentId);
    (byStudent.get(sk) || byStudent.set(sk, []).get(sk)).push(r);
    (coverage.get(moduleKey(r.moduleCode)) || coverage.set(moduleKey(r.moduleCode), new Set()).get(moduleKey(r.moduleCode))).add(sk);
  }
  const out = new Map();
  const total = students.length;
  for (const s of students) {
    const sk = studentKey(s.id), rs = byStudent.get(sk) || [], list = [];
    const seen = new Set();
    for (const r of rs) {
      const at = { moduleCode: r.moduleCode, resultId: r.id };
      const g = normalizeGrade(r.grade);
      if (!g) list.push({ ...at, kind: 'invalid-grade', severity: 'error', message: `Grade "${r.grade ?? ''}" is not a handbook grade.` });
      for (const f of ['marks', 'ca', 'esa']) {
        const v = r[f];
        if (v === null || v === undefined || v === '') continue;
        if (!Number.isFinite(Number(v)) || Number(v) < 0 || Number(v) > 100) list.push({ ...at, kind: 'marks-range', severity: 'error', message: `${f.toUpperCase()} ${v} is not between 0 and 100.` });
      }
      const sug = suggestGradeForMarks(r.marks);
      if (g && sug && gradeStep(g) >= 0 && Math.abs(gradeStep(g) - gradeStep(sug)) > 1) list.push({ ...at, kind: 'marks-grade', severity: 'warn', message: `Marks ${r.marks} usually give ${sug}, but the grade is ${g}. Moderators may change the ranges, so compare with the sheet.` });
      const dk = `${moduleKey(r.moduleCode)}|${Number(r.attempt) || 1}|${String(r.examType).toLowerCase()}`;
      if (seen.has(dk)) list.push({ ...at, kind: 'duplicate', severity: 'error', message: 'This module/exam/attempt appears twice. Delete one of the rows.' });
      seen.add(dk);
    }
    if (total >= 5) {
      for (const m of modules) {
        const cov = coverage.get(moduleKey(m.code));
        if (cov && cov.size >= Math.max(3, Math.ceil(total * 0.7)) && !cov.has(sk)) list.push({ moduleCode: m.code, resultId: null, kind: 'missing', severity: 'info', message: `${cov.size} of ${total} students have a result for ${m.code}; this student has none.` });
      }
    }
    if (list.length) out.set(sk, list);
  }
  return out;
}

/** Counts for the summary line: students with errors/warnings, and with only "missing" hints. */
export function summarizeResults(problemMap) {
  let bad = 0, hints = 0;
  for (const list of problemMap.values()) { if (list.some((p) => p.severity !== 'info')) bad++; else hints++; }
  return { students: bad, hintsOnly: hints };
}

/**
 * One student's results module by module, oldest year first, for manual correction.
 * rows: { module, results: [{ result, problems }], missing: problem | null, problems: [...] }
 */
export function studentSheet(db, classId, studentId, problemMap) {
  const sk = studentKey(studentId);
  const mine = problemMap ? problemMap.get(sk) || [] : analyzeResults(db, classId).get(sk) || [];
  const live = db.results.filter((r) => r.classId === classId && !r.deleted && studentKey(r.studentId) === sk);
  const modules = [...classModules(db, classId)].sort((a, b) => a.year - b.year || a.semester - b.semester || a.code.localeCompare(b.code));
  const rows = modules.map((m) => {
    const rs = live.filter((r) => moduleKey(r.moduleCode) === moduleKey(m.code));
    const problems = mine.filter((p) => moduleKey(p.moduleCode) === moduleKey(m.code));
    return {
      module: m,
      results: rs.map((r) => ({ result: r, problems: problems.filter((p) => p.resultId === r.id) })),
      missing: problems.find((p) => p.kind === 'missing') || null,
      problems,
    };
  });
  return { rows, problems: mine, errors: mine.filter((p) => p.severity !== 'info').length };
}
