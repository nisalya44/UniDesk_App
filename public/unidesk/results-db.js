/**
 * results-db.js
 * ---------------------------------------------------------------------------
 * The academic results database as plain data + pure functions.
 * Every function takes a db and returns a NEW db (or an error list) - nothing is changed in place,
 * so a failed bulk import leaves the stored data untouched (that is the "transaction").
 *
 * Tables (arrays/objects in one JSON document, all scoped by classId so several degrees/batches can coexist):
 *   classes     degree program + batch + year/semester structure
 *   students    unique student id (primary matching key), name, classId
 *   modules     code, name, credits, gpa flag, year, semester
 *   results     one row per student x module x attempt x exam type, with an edit history
 *   audit       every add / edit / delete / import
 *   snapshots   ranking history
 *   imports     imported documents (metadata only; original files are stored in IndexedDB, never in Git)
 *
 * No student or result data is ever hard-coded here.
 */
import { POLICY, normalizeGrade, moduleKey, creditsFromCode, calculateSgpa, calculateCgpa } from './gpa-rules.js';
import { indexResults, rankModule, rankSemester, makeSnapshot, snapshotChanged, withMovement } from './ranking-rules.js';

export const DB_VERSION = 1;
export const EXAM_TYPES = Object.freeze(['End-Semester (ESA)', 'Continuous Assessment (CA)', 'Repeat / Supplementary', 'Other']);

export function emptyDb() {
  return { version: DB_VERSION, seq: 0, activeClassId: null, selfStudentId: null, classes: [], students: [], modules: [], results: [], audit: [], snapshots: [], imports: [], exams: [], sheets: [], dismissed: [], selfIndex: '', settings: { tieRule: POLICY.unspecified.tieRule.value, repeatGradeCap: POLICY.unspecified.repeatGradeCap.value, repeatAttemptRule: POLICY.unspecified.repeatAttemptRule.value } };
}

/** Student ids are matched ignoring case, spaces and punctuation: "ict/21/001" = "ICT 21 001". */
export function studentKey(id) { return String(id ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
export function cleanStudentId(id) { return String(id ?? '').trim().replace(/\s+/g, ' ').toUpperCase(); }
export const nameKey = (n) => String(n ?? '').toLowerCase().replace(/[^a-z\u0d80-\u0dff\u0b80-\u0bff ]/g, ' ').replace(/\s+/g, ' ').trim();

function clone(db) { return structuredClone(db); }
function nextId(db, prefix) { db.seq += 1; return `${prefix}${db.seq}`; }
function log(db, action, entity, entityId, before, after, note = '', at = new Date().toISOString()) {
  db.audit.push({ id: nextId(db, 'a'), at, action, entity, entityId, before: before ?? null, after: after ?? null, note });
}
const err = (field, message, code = 'invalid') => ({ field, message, code });

// ---------------------------------------------------------------- classes

export function addClass(db, { program, batch, university = '', faculty = '' }, at) {
  const d = clone(db);
  const name = String(program || '').trim(), b = String(batch || '').trim();
  if (!name || !b) return { ok: false, errors: [err('class', 'Degree program and batch are required.', 'required')] };
  if (d.classes.some((c) => c.program.toLowerCase() === name.toLowerCase() && c.batch.toLowerCase() === b.toLowerCase())) return { ok: false, errors: [err('class', 'This degree program and batch already exists.', 'duplicate')] };
  const cls = { id: nextId(d, 'c'), program: name, batch: b, university, faculty };
  d.classes.push(cls);
  d.activeClassId ||= cls.id;
  log(d, 'add', 'class', cls.id, null, cls, '', at);
  return { ok: true, db: d, id: cls.id };
}

// ---------------------------------------------------------------- students

export function addStudent(db, { classId, id, name }, at) {
  const d = clone(db);
  const sid = cleanStudentId(id), nm = String(name ?? '').trim();
  const errors = [];
  if (!d.classes.some((c) => c.id === classId)) errors.push(err('classId', 'Choose a class first.', 'required'));
  if (!sid) errors.push(err('id', 'Student ID is required.', 'required'));
  if (!nm) errors.push(err('name', 'Student name is required.', 'required'));
  if (sid && d.students.some((s) => s.classId === classId && studentKey(s.id) === studentKey(sid) && !s.removed)) errors.push(err('id', `Student ID ${sid} already exists in this class.`, 'duplicate'));
  if (errors.length) return { ok: false, errors };
  const stu = { id: sid, name: nm, classId, removed: false };
  d.students.push(stu);
  log(d, 'add', 'student', sid, null, stu, '', at);
  return { ok: true, db: d };
}

export function updateStudent(db, classId, id, changes, at) {
  const d = clone(db);
  const s = d.students.find((x) => x.classId === classId && studentKey(x.id) === studentKey(id) && !x.removed);
  if (!s) return { ok: false, errors: [err('id', 'Student not found.', 'not-found')] };
  const before = { ...s };
  const newId = changes.id !== undefined ? cleanStudentId(changes.id) : s.id;
  if (!newId) return { ok: false, errors: [err('id', 'Student ID is required.', 'required')] };
  if (studentKey(newId) !== studentKey(s.id) && d.students.some((x) => x !== s && x.classId === classId && studentKey(x.id) === studentKey(newId) && !x.removed)) return { ok: false, errors: [err('id', `Student ID ${newId} already exists.`, 'duplicate')] };
  if (changes.name !== undefined) { const n = String(changes.name).trim(); if (!n) return { ok: false, errors: [err('name', 'Student name is required.', 'required')] }; s.name = n; }
  if (newId !== s.id) {
    // keep results attached when the id is corrected
    d.results.forEach((r) => { if (r.classId === classId && studentKey(r.studentId) === studentKey(s.id)) r.studentId = newId; });
    if (d.selfStudentId && studentKey(d.selfStudentId) === studentKey(s.id)) d.selfStudentId = newId;
    s.id = newId;
  }
  log(d, 'edit', 'student', s.id, before, { ...s }, '', at);
  return { ok: true, db: d };
}

/** Removing keeps the student's results in the database (marked removed) so nothing is lost; rankings skip removed students. */
export function removeStudent(db, classId, id, at) {
  const d = clone(db);
  const s = d.students.find((x) => x.classId === classId && studentKey(x.id) === studentKey(id) && !x.removed);
  if (!s) return { ok: false, errors: [err('id', 'Student not found.', 'not-found')] };
  s.removed = true;
  if (d.selfStudentId && studentKey(d.selfStudentId) === studentKey(s.id)) d.selfStudentId = null;
  log(d, 'remove', 'student', s.id, { ...s, removed: false }, { ...s }, '', at);
  return { ok: true, db: d };
}

export function setSelf(db, classId, id, at) {
  const s = db.students.find((x) => x.classId === classId && studentKey(x.id) === studentKey(id) && !x.removed);
  if (!s) return { ok: false, errors: [err('id', 'Student not found.', 'not-found')] };
  const d = clone(db);
  const before = d.selfStudentId;
  d.selfStudentId = s.id;
  log(d, 'set-self', 'student', s.id, before, s.id, '', at);
  return { ok: true, db: d };
}

/** Add many students at once. Students whose ID already exists are skipped and reported (nothing is overwritten). */
export function importStudents(db, classId, rows, at) {
  let d = clone(db);
  const added = [], skipped = [], invalid = [];
  for (const r of rows) {
    const res = addStudent(d, { classId, id: r.id, name: r.name }, at);
    if (res.ok) { d = res.db; added.push(cleanStudentId(r.id)); }
    else if (res.errors.some((e) => e.code === 'duplicate')) skipped.push(cleanStudentId(r.id));
    else invalid.push({ row: r, errors: res.errors });
  }
  return { ok: true, db: d, added, skipped, invalid };
}

export function classStudents(db, classId) { return db.students.filter((s) => s.classId === classId && !s.removed); }

// ---------------------------------------------------------------- modules

export function upsertModule(db, { classId, code, name, credits, gpa = true, year, semester, exempt = false }, at) {
  const d = clone(db);
  const key = moduleKey(code);
  const errors = [];
  if (!key) errors.push(err('code', 'Module code is required.', 'required'));
  if (!d.classes.some((c) => c.id === classId)) errors.push(err('classId', 'Choose a class first.', 'required'));
  const fromCode = creditsFromCode(code);
  const cr = credits === '' || credits === null || credits === undefined ? fromCode : Number(credits);
  if (cr === null || !Number.isFinite(cr) || cr <= 0) errors.push(err('credits', 'Credits are required (the last digit of a code like ISC 1013 gives 3).', 'required'));
  if (!(Number(year) >= 1 && Number(year) <= 8)) errors.push(err('year', 'Academic year is required.', 'required'));
  if (![1, 2].includes(Number(semester))) errors.push(err('semester', 'Semester must be 1 or 2.', 'required'));
  if (errors.length) return { ok: false, errors };
  const row = { classId, code: String(code).trim().toUpperCase(), name: String(name || '').trim(), credits: cr, gpa: gpa !== false, exempt: !!exempt, year: Number(year), semester: Number(semester) };
  const i = d.modules.findIndex((m) => m.classId === classId && moduleKey(m.code) === key);
  if (i >= 0) { log(d, 'edit', 'module', row.code, d.modules[i], row, '', at); d.modules[i] = row; }
  else { d.modules.push(row); log(d, 'add', 'module', row.code, null, row, '', at); }
  return { ok: true, db: d };
}

export function classModules(db, classId, year, semester) {
  return db.modules.filter((m) => m.classId === classId && (year === undefined || m.year === year) && (semester === undefined || m.semester === semester));
}

// ---------------------------------------------------------------- results

const hasNum = (v) => v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v));
export function resultKey(r) { return [r.classId, studentKey(r.studentId), moduleKey(r.moduleCode), Number(r.attempt) || 1, String(r.examType || EXAM_TYPES[0]).toLowerCase()].join('|'); }

/** Validate one result row against the db. Returns a list of problems (empty = fine). */
export function validateResult(db, r, { ignoreId } = {}) {
  const errors = [];
  const stu = db.students.find((s) => s.classId === r.classId && studentKey(s.id) === studentKey(r.studentId) && !s.removed);
  if (!stu) errors.push(err('studentId', `Student ${cleanStudentId(r.studentId) || '(none)'} is not in this class.`, 'unknown-student'));
  const mod = db.modules.find((m) => m.classId === r.classId && moduleKey(m.code) === moduleKey(r.moduleCode));
  if (!mod) errors.push(err('moduleCode', `Module ${r.moduleCode || '(none)'} is not set up for this class.`, 'unknown-module'));
  const grade = normalizeGrade(r.grade);
  if (!grade) errors.push(err('grade', r.grade ? `"${r.grade}" is not a grade in the handbook.` : 'A grade is required: marks alone are never turned into a final grade automatically.', 'invalid-grade'));
  for (const f of ['marks', 'ca', 'esa']) {
    if (r[f] !== '' && r[f] !== null && r[f] !== undefined) {
      if (!hasNum(r[f]) || Number(r[f]) < 0 || Number(r[f]) > 100) errors.push(err(f, `${f.toUpperCase()} must be a number from 0 to 100.`, 'invalid-marks'));
    }
  }
  if (r.date && !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) errors.push(err('date', 'Use the date format YYYY-MM-DD.', 'invalid-date'));
  const key = resultKey(r);
  if (db.results.some((x) => !x.deleted && x.id !== ignoreId && resultKey(x) === key)) errors.push(err('duplicate', 'A result for this student, module, attempt and exam type already exists. Edit it instead.', 'duplicate'));
  return errors;
}

function buildResult(d, r, at, source) {
  const mod = d.modules.find((m) => m.classId === r.classId && moduleKey(m.code) === moduleKey(r.moduleCode));
  const stu = d.students.find((s) => s.classId === r.classId && studentKey(s.id) === studentKey(r.studentId));
  return {
    id: nextId(d, 'r'), classId: r.classId, studentId: stu.id, moduleCode: mod.code,
    year: mod.year, semester: mod.semester,
    examType: r.examType || EXAM_TYPES[0], examName: r.examName || '', date: r.date || '', attempt: Number(r.attempt) || 1,
    grade: normalizeGrade(r.grade), marks: hasNum(r.marks) ? Number(r.marks) : null, ca: hasNum(r.ca) ? Number(r.ca) : null, esa: hasNum(r.esa) ? Number(r.esa) : null,
    source: source || r.source || 'manual', importId: r.importId || null, createdAt: at || new Date().toISOString(), history: [], deleted: false,
  };
}

/**
 * Save several results as ONE transaction: if any row is invalid, nothing is saved and every problem is returned.
 * Use `onlyValid: true` to save the valid rows and report the rest (used by the import review screen after the user confirmed).
 */
export function addResults(db, rows, { source = 'manual', at, onlyValid = false, note = '' } = {}) {
  const d = clone(db);
  const problems = [];
  const saved = [];
  rows.forEach((r, index) => {
    const errors = validateResult(d, r);
    if (errors.length) { problems.push({ index, row: r, errors }); return; }
    const rec = buildResult(d, r, at, source);
    d.results.push(rec);
    saved.push(rec);
    log(d, 'add', 'result', rec.id, null, rec, note || source, at);
  });
  if (problems.length && !onlyValid) return { ok: false, problems, db };
  return { ok: true, db: d, saved, problems };
}

/** Edit a result. The previous values stay in `history` and in the audit log. */
export function editResult(db, id, changes, { at, reason = '' } = {}) {
  const d = clone(db);
  const r = d.results.find((x) => x.id === id && !x.deleted);
  if (!r) return { ok: false, errors: [err('id', 'Result not found.', 'not-found')] };
  const merged = { ...r, ...changes };
  const errors = validateResult(d, merged, { ignoreId: id });
  if (errors.length) return { ok: false, errors };
  const before = { grade: r.grade, marks: r.marks, ca: r.ca, esa: r.esa, date: r.date, examType: r.examType, examName: r.examName, attempt: r.attempt };
  r.history.push({ at: at || new Date().toISOString(), before, reason });
  r.grade = normalizeGrade(merged.grade);
  for (const f of ['marks', 'ca', 'esa']) r[f] = hasNum(merged[f]) ? Number(merged[f]) : null;
  for (const f of ['date', 'examType', 'examName']) r[f] = merged[f] ?? r[f];
  r.attempt = Number(merged.attempt) || 1;
  log(d, 'edit', 'result', id, before, { grade: r.grade, marks: r.marks, ca: r.ca, esa: r.esa, date: r.date, examType: r.examType, examName: r.examName, attempt: r.attempt }, reason, at);
  return { ok: true, db: d };
}

/** Deleting hides the row from every calculation but keeps it in the database for the audit trail. */
export function deleteResult(db, id, { at, reason = '' } = {}) {
  const d = clone(db);
  const r = d.results.find((x) => x.id === id && !x.deleted);
  if (!r) return { ok: false, errors: [err('id', 'Result not found.', 'not-found')] };
  r.deleted = true;
  log(d, 'delete', 'result', id, { grade: r.grade, marks: r.marks }, null, reason, at);
  return { ok: true, db: d };
}

// ---------------------------------------------------------------- student matching (for imports)

/**
 * Match an extracted { id, name } with the class roster. ID is the primary key; a name is only a hint.
 *   exact   same student ID
 *   name    no ID found / unknown ID, but the name matches exactly one student  -> needs the user's confirmation
 *   none    nothing usable
 */
export function matchStudent(db, classId, { id, name }) {
  const roster = classStudents(db, classId);
  const k = studentKey(id);
  if (k) {
    const hit = roster.find((s) => studentKey(s.id) === k);
    if (hit) return { type: 'exact', student: hit, confidence: 1 };
  }
  const nk = nameKey(name);
  if (nk) {
    const same = roster.filter((s) => nameKey(s.name) === nk);
    if (same.length === 1) return { type: 'name', student: same[0], confidence: k ? 0.4 : 0.6, note: k ? 'ID not on the roster; matched by name only.' : 'No ID found; matched by name only.' };
    const parts = nk.split(' ').filter((p) => p.length > 1);
    if (parts.length >= 2) {
      const loose = roster.filter((s) => { const sn = nameKey(s.name); return parts.every((p) => sn.includes(p)); });
      if (loose.length === 1) return { type: 'name', student: loose[0], confidence: 0.3, note: 'Partial name match only. Please confirm.' };
    }
  }
  return { type: 'none', student: null, confidence: 0 };
}

// ---------------------------------------------------------------- calculation + history

function rankingOptions(db) { return { tieRule: db.settings.tieRule, repeatGradeCap: db.settings.repeatGradeCap, repeatAttemptRule: db.settings.repeatAttemptRule }; }

/** Everything the dashboard shows for one semester: ranking, module rankings, my SGPA. */
export function computeSemester(db, classId, year, semester) {
  const students = classStudents(db, classId);
  const modules = classModules(db, classId, year, semester);
  const index = indexResults(db.results.filter((r) => r.classId === classId && !r.deleted && students.some((s) => studentKey(s.id) === studentKey(r.studentId))));
  const options = rankingOptions(db);
  const ranking = rankSemester(students, modules, index, options);
  const moduleRankings = modules.map((m) => rankModule(students, index, m, options));
  const me = db.selfStudentId ? students.find((s) => studentKey(s.id) === studentKey(db.selfStudentId)) : null;
  const mySgpa = me ? calculateSgpa(modules, index[me.id] || {}, options) : null;
  return { classId, year, semester, modules, ranking, moduleRankings, me, mySgpa, index };
}

export function semestersOf(db, classId) {
  const set = new Map();
  classModules(db, classId).forEach((m) => set.set(`${m.year}-${m.semester}`, { year: m.year, semester: m.semester }));
  return [...set.values()].sort((a, b) => a.year - b.year || a.semester - b.semester);
}

export function computeCgpa(db, classId, studentId) {
  const options = rankingOptions(db);
  const students = classStudents(db, classId);
  const index = indexResults(db.results.filter((r) => r.classId === classId && !r.deleted));
  const sems = semestersOf(db, classId).map((s) => calculateSgpa(classModules(db, classId, s.year, s.semester), index[studentId] || {}, options));
  const withResults = sems.filter((s) => s.completedModules > 0);
  const all = calculateCgpa(withResults);
  // The CGPA is final only when EVERY semester of the programme has results and is complete.
  return { ...all, semestersWithResults: withResults.length, semestersTotal: sems.length, status: all.status === 'final' && withResults.length === sems.length ? 'final' : all.cgpa === null ? 'no-results' : 'provisional', degreeClass: all.status === 'final' && withResults.length === sems.length ? all.degreeClass : null, studentsInClass: students.length };
}

/**
 * Recalculate EVERY semester and module ranking of a class and store a snapshot wherever something changed.
 * Called after any result is added, edited, deleted or imported (including back-dated results),
 * so all students' positions are refreshed, not only mine.
 */
export function recalculate(db, classId, { trigger = '', at = new Date().toISOString() } = {}) {
  const d = clone(db);
  const created = [];
  const lastOf = (scopeKey, kind, moduleCode) => [...d.snapshots].reverse().find((s) => s.scopeKey === scopeKey && s.kind === kind && (s.moduleCode || null) === (moduleCode || null));
  for (const sem of semestersOf(d, classId)) {
    const calc = computeSemester(d, classId, sem.year, sem.semester);
    const scopeKey = `${classId}|${sem.year}-${sem.semester}`;
    if (calc.ranking.status !== 'no-results') {
      const snap = makeSnapshot({ scopeKey, label: `Year ${sem.year} · Semester ${sem.semester}`, kind: 'semester', ranking: calc.ranking, selfId: d.selfStudentId, at, trigger });
      snap.completedModules = calc.mySgpa ? calc.mySgpa.completedModules : null;
      snap.commonModules = calc.ranking.commonModules;
      if (snapshotChanged(lastOf(scopeKey, 'semester'), snap)) { d.snapshots.push(snap); created.push(snap.id); }
    }
    for (const mr of calc.moduleRankings) {
      if (mr.status === 'no-results') continue;
      const snap = makeSnapshot({ scopeKey, label: mr.module.code, kind: 'module', moduleCode: mr.module.code, ranking: { rows: mr.rows.map((r) => ({ ...r, ranked: true })), status: mr.status, total: mr.total }, selfId: d.selfStudentId, at, trigger });
      if (snapshotChanged(lastOf(scopeKey, 'module', mr.module.code), snap)) { d.snapshots.push(snap); created.push(snap.id); }
    }
  }
  return { db: d, created };
}

/** The most recent snapshot BEFORE the latest one (what the movement arrows compare against). */
export function previousSnapshot(db, scopeKey, kind, moduleCode = null) {
  const list = db.snapshots.filter((s) => s.scopeKey === scopeKey && s.kind === kind && (s.moduleCode || null) === moduleCode);
  return list.length >= 2 ? list[list.length - 2] : null;
}

export function rankingWithMovement(db, calc) {
  const scopeKey = `${calc.classId}|${calc.year}-${calc.semester}`;
  return withMovement(calc.ranking, previousSnapshot(db, scopeKey, 'semester'));
}

export function myHistory(db, classId, year, semester) {
  const scopeKey = `${classId}|${year}-${semester}`;
  return db.snapshots.filter((s) => s.scopeKey === scopeKey && s.kind === 'semester').map((s) => ({ at: s.at, trigger: s.trigger, status: s.status, total: s.total, rank: s.self?.rank ?? null, gpa: s.self?.gpa ?? null, sgpa: s.self?.sgpa ?? null, completedModules: s.self?.completedModules ?? null }));
}

// ---------------------------------------------------------------- backup / restore

export function exportDb(db) { return JSON.stringify({ app: 'unidesk-results', exportedAt: new Date().toISOString(), db }, null, 1); }

export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, error: 'This file is not valid JSON.' }; }
  const db = data && data.app === 'unidesk-results' ? data.db : null;
  if (!db || typeof db !== 'object') return { ok: false, error: 'This is not a UniDesk results backup.' };
  for (const t of ['classes', 'students', 'modules', 'results', 'audit', 'snapshots', 'imports']) if (!Array.isArray(db[t])) return { ok: false, error: `The backup is missing the "${t}" table.` };
  if (Number(db.version) > DB_VERSION) return { ok: false, error: 'This backup was made by a newer version of UniDesk.' };
  return { ok: true, db: { ...emptyDb(), ...db, exams: db.exams || [], sheets: db.sheets || [], dismissed: db.dismissed || [], settings: { ...emptyDb().settings, ...(db.settings || {}) } } };
}

// ---------------------------------------------------------------- v2: no class list needed, exams, result sheets, per-tab clearing

/** Create the class automatically the first time results are used. */
export function ensureClass(db, { program, batch = '', university = '', faculty = '' }, at) {
  if (db.classes.length) return { ok: true, db, id: db.activeClassId || db.classes[0].id };
  const d = clone(db);
  const cls = { id: nextId(d, 'c'), program: String(program || 'My degree').trim(), batch: String(batch || 'Current batch').trim(), university, faculty };
  d.classes.push(cls); d.activeClassId = cls.id;
  log(d, 'add', 'class', cls.id, null, cls, 'auto', at);
  return { ok: true, db: d, id: cls.id };
}

/** Store my own index number. It does not have to be on a class list yet: result sheets create the students. */
export function setSelfIndex(db, id, at) {
  const d = clone(db);
  const clean = cleanStudentId(id);
  const before = d.selfIndex;
  d.selfIndex = clean;
  d.selfStudentId = clean || null;
  log(d, 'set-self', 'student', clean || '(cleared)', before, clean, '', at);
  return { ok: true, db: d };
}

/** Add students found in result sheets (index number, optional name). Existing ids are left alone. */
export function adoptStudents(db, classId, rows, at) {
  const d = clone(db);
  const added = [];
  for (const r of rows) {
    const sid = cleanStudentId(r.id);
    if (!sid || d.students.some((s) => s.classId === classId && studentKey(s.id) === studentKey(sid))) {
      // a previously removed student comes back when a sheet mentions them again
      const old = d.students.find((s) => s.classId === classId && studentKey(s.id) === studentKey(sid) && s.removed);
      if (old) { old.removed = false; added.push(old.id); }
      const cur = d.students.find((s) => s.classId === classId && studentKey(s.id) === studentKey(sid));
      if (cur && r.name && (!cur.name || cur.name === cur.id)) cur.name = String(r.name).trim();
      continue;
    }
    const stu = { id: sid, name: String(r.name || '').trim() || sid, classId, removed: false };
    d.students.push(stu); added.push(sid);
    log(d, 'add', 'student', sid, null, stu, 'from result sheet', at);
  }
  return { ok: true, db: d, added };
}

/** Keep the results modules in step with the modules in the main app. Only modules with a usable code are added. */
export function syncModules(db, classId, appModules, at) {
  let d = db;
  const unusable = [];
  for (const m of appModules) {
    // Additional modules (e.g. the pre-university Intensive English / Maths) are not part of the degree GPA at all.
    if (m.additional) continue;
    const code = String(m.code || '').trim();
    if (!moduleKey(code) || creditsFromCode(code) === null && !(Number(m.credits) > 0)) { unusable.push(m); continue; }
    const have = d.modules.find((x) => x.classId === classId && moduleKey(x.code) === moduleKey(code));
    if (have && have.name === m.name && have.year === m.year && have.semester === m.semester) continue;
    const r = upsertModule(d, { classId, code, name: m.name, year: m.year, semester: m.semester, credits: have ? have.credits : m.credits, gpa: have ? have.gpa : m.nonGpa ? false : true, exempt: have ? have.exempt : false }, at);
    if (r.ok) d = r.db;
  }
  return { db: d, unusable };
}

export const defaultExamName = (semester) => `End Semester Exam Semester ${semester}`;

/** Exams of a semester: the built-in End Semester exam plus any the user added. */
export function examsFor(db, classId, year, semester) {
  const custom = db.exams.filter((e) => e.classId === classId && e.year === year && e.semester === semester && !e.removed);
  return [{ id: `default-${year}-${semester}`, name: defaultExamName(semester), year, semester, builtIn: true, attempt: 1 }, ...custom];
}

export function addExam(db, { classId, year, semester, name, attempt = 2 }, at) {
  const nm = String(name || '').trim();
  if (!nm) return { ok: false, errors: [err('name', 'Exam name is required.', 'required')] };
  if (examsFor(db, classId, year, semester).some((e) => e.name.toLowerCase() === nm.toLowerCase())) return { ok: false, errors: [err('name', 'This exam already exists in this semester.', 'duplicate')] };
  const d = clone(db);
  const ex = { id: nextId(d, 'x'), classId, year, semester, name: nm, attempt: Number(attempt) || 2 };
  d.exams.push(ex); log(d, 'add', 'exam', ex.id, null, ex, '', at);
  return { ok: true, db: d, exam: ex };
}

/** Result sheets are stored once. The Exams tab and the module's own Exam tab both read this same list. */
export function addSheet(db, { classId, moduleCode, examName, year, semester, fileName, docId, rows }, at) {
  const d = clone(db);
  const sh = { id: nextId(d, 's'), classId, moduleCode: String(moduleCode).toUpperCase(), examName, year, semester, fileName, docId: docId || null, rows: rows || 0, at: at || new Date().toISOString(), removed: false };
  d.sheets.push(sh); d.imports.push({ id: sh.id, name: fileName, at: sh.at, rows: sh.rows, classId });
  log(d, 'add', 'sheet', sh.id, null, { moduleCode: sh.moduleCode, fileName, rows: sh.rows }, '', at);
  return { ok: true, db: d, sheet: sh };
}
export const sheetsFor = (db, classId, moduleCode, examName) => db.sheets.filter((s) => s.classId === classId && !s.removed && moduleKey(s.moduleCode) === moduleKey(moduleCode) && (examName === undefined || s.examName === examName));

/** Soft-delete results (kept in the audit trail). scope: { year, semester, moduleCode, sheetId } - all optional. */
export function clearResults(db, classId, scope = {}, at) {
  const d = clone(db);
  let n = 0;
  for (const r of d.results) {
    if (r.classId !== classId || r.deleted) continue;
    if (scope.year !== undefined && r.year !== scope.year) continue;
    if (scope.semester !== undefined && r.semester !== scope.semester) continue;
    if (scope.moduleCode && moduleKey(r.moduleCode) !== moduleKey(scope.moduleCode)) continue;
    if (scope.examName && r.examType !== scope.examName) continue;
    r.deleted = true; n++;
  }
  for (const sh of d.sheets) {
    if (sh.classId !== classId || sh.removed) continue;
    if (scope.sheetId && sh.id !== scope.sheetId) continue;
    if (scope.year !== undefined && sh.year !== scope.year) continue;
    if (scope.semester !== undefined && sh.semester !== scope.semester) continue;
    if (scope.moduleCode && moduleKey(sh.moduleCode) !== moduleKey(scope.moduleCode)) continue;
    if (scope.examName && sh.examName !== scope.examName) continue;
    sh.removed = true;
  }
  log(d, 'clear', 'results', JSON.stringify(scope), { count: n }, null, 'cleared by user', at);
  return { ok: true, db: d, count: n };
}

/**
 * Clear or reset ONE tab's data without touching the others.
 *   exams     all result sheets and results of the class (soft-deleted, kept in audit)
 *   class     student list (their results are hidden too)
 *   history   ranking snapshots
 *   rankings  ranking snapshots of one semester (scope.year/semester) or all
 *   dashboard my index number
 *   rules     settings back to defaults
 */
export function clearTab(db, classId, tab, scope = {}, at) {
  let d = clone(db);
  if (tab === 'exams') d = clearResults(d, classId, {}, at).db;
  else if (tab === 'class') {
    d.students.forEach((s) => { if (s.classId === classId) s.removed = true; });
    d = clearResults(d, classId, {}, at).db;
    d.selfStudentId = null;
    log(d, 'clear', 'students', classId, null, null, 'class list cleared', at);
  } else if (tab === 'history' || tab === 'rankings') {
    const prefix = scope.year !== undefined && tab === 'rankings' ? `${classId}|${scope.year}-${scope.semester}` : `${classId}|`;
    const before = d.snapshots.length;
    d.snapshots = d.snapshots.filter((s) => !s.scopeKey.startsWith(prefix));
    log(d, 'clear', 'snapshots', prefix, { count: before - d.snapshots.length }, null, '', at);
  } else if (tab === 'dashboard') { d.selfIndex = ''; d.selfStudentId = null; log(d, 'clear', 'self', '', null, null, '', at); }
  else if (tab === 'rules') { d.settings = emptyDb().settings; log(d, 'reset', 'settings', '', null, d.settings, '', at); }
  else return { ok: false, errors: [err('tab', 'Unknown tab.', 'invalid')] };
  return { ok: true, db: d };
}


/**
 * Every student's CGPA and the class it reaches right now (First Class, Second Upper ...), for the Class list tab.
 * One pass over the results, so a class of 200 students stays instant.
 * `complete` is false while the student still lacks a result for a GPA module (then the class is only provisional).
 */
export function classStandings(db, classId) {
  const options = rankingOptions(db);
  const students = classStudents(db, classId);
  const index = indexResults(db.results.filter((r) => r.classId === classId && !r.deleted));
  const sems = semestersOf(db, classId).map((s) => classModules(db, classId, s.year, s.semester));
  const out = {};
  for (const s of students) {
    const calcs = sems.map((mods) => calculateSgpa(mods, index[s.id] || {}, options));
    const withResults = calcs.filter((c) => c.completedModules > 0);
    const cg = calculateCgpa(withResults);
    out[s.id] = { cgpa: cg.cgpa, credits: cg.credits, className: cg.currentClass, complete: withResults.length > 0 && withResults.every((c) => c.status === 'final') };
  }
  return out;
}

/** One student's semester calculation (any student of the class), using the same rules and the same module list as the dashboard. */
export function studentSemester(db, classId, studentId, year, semester) {
  const students = classStudents(db, classId);
  const stu = students.find((x) => studentKey(x.id) === studentKey(studentId));
  if (!stu) return null;
  const modules = classModules(db, classId, year, semester);
  const index = indexResults(db.results.filter((r) => r.classId === classId && !r.deleted && studentKey(r.studentId) === studentKey(stu.id)));
  return { student: stu, calc: calculateSgpa(modules, index[stu.id] || {}, rankingOptions(db)) };
}


// ---------------------------------------------------------------- data check: merge, bulk fix, bulk delete, dismiss

/**
 * Merge a duplicate student (usually a mis-read ID) into the real one.
 * Their results move over. If both already have a result for the same module/exam/attempt, the real student's row
 * is kept and the duplicate's row is hidden (it stays in the audit log). The duplicate is removed from the class list.
 */
export function mergeStudents(db, classId, fromId, intoId, at) {
  const d = clone(db);
  const from = d.students.find((x) => x.classId === classId && studentKey(x.id) === studentKey(fromId) && !x.removed);
  const into = d.students.find((x) => x.classId === classId && studentKey(x.id) === studentKey(intoId));
  if (!from) return { ok: false, errors: [err('id', 'Student not found.', 'not-found')] };
  if (!into) return { ok: false, errors: [err('id', `Student ${cleanStudentId(intoId)} is not in this class.`, 'not-found')] };
  if (from === into) return { ok: false, errors: [err('id', 'Choose a different student to merge into.', 'invalid')] };
  const stamp = at || new Date().toISOString();
  if (into.removed) into.removed = false;
  let moved = 0, conflicts = 0;
  for (const r of d.results) {
    if (r.classId !== classId || r.deleted || studentKey(r.studentId) !== studentKey(from.id)) continue;
    const clash = d.results.some((x) => x !== r && x.classId === classId && !x.deleted && studentKey(x.studentId) === studentKey(into.id) && resultKey({ ...x, studentId: into.id }) === resultKey({ ...r, studentId: into.id }));
    if (clash) { r.deleted = true; r.history.push({ at: stamp, before: { studentId: from.id }, reason: `merged into ${into.id}; ${into.id} already had this result` }); conflicts++; }
    else { r.history.push({ at: stamp, before: { studentId: from.id }, reason: `student merged into ${into.id}` }); r.studentId = into.id; moved++; }
  }
  if (from.name && from.name !== from.id && (!into.name || into.name === into.id)) into.name = from.name;
  const before = { ...from };
  from.removed = true;
  if (d.selfStudentId && studentKey(d.selfStudentId) === studentKey(from.id)) { d.selfStudentId = into.id; d.selfIndex = into.id; }
  log(d, 'merge', 'student', from.id, before, { into: into.id, moved, conflicts }, '', stamp);
  return { ok: true, db: d, moved, conflicts };
}

/**
 * Apply several ID corrections in one go. Each fix is { from, to }. When `to` already belongs to a student the two are
 * merged, otherwise the ID is simply renamed (results follow). A fix that cannot be applied is reported and skipped;
 * the others still go through.
 */
export function applyIdFixes(db, classId, fixes, at) {
  let d = db;
  const applied = [], failed = [];
  for (const f of fixes) {
    const to = cleanStudentId(f.to);
    if (!to) { failed.push({ ...f, error: 'No corrected ID given.' }); continue; }
    const exists = d.students.some((x) => x.classId === classId && studentKey(x.id) === studentKey(to));
    const res = exists ? mergeStudents(d, classId, f.from, to, at) : updateStudent(d, classId, f.from, { id: to }, at);
    if (res.ok) { d = res.db; applied.push({ from: f.from, to, action: exists ? 'merge' : 'rename', moved: res.moved || 0, conflicts: res.conflicts || 0 }); }
    else failed.push({ ...f, error: res.errors[0].message });
  }
  return { ok: true, db: d, applied, failed };
}

/** Remove several students at once (their results stay in the database, hidden, like the single remove). */
export function removeStudents(db, classId, ids, at) {
  let d = db;
  const removed = [], failed = [];
  for (const id of ids) {
    const r = removeStudent(d, classId, id, at);
    if (r.ok) { d = r.db; removed.push(id); } else failed.push(id);
  }
  return { ok: true, db: d, removed, failed };
}

/** Mark data-check findings as "this is fine" (keys come from analyzeIds), or bring them all back with keys = null. */
export function setDismissed(db, keys, at) {
  const d = clone(db);
  d.dismissed = keys === null ? [] : [...new Set([...(d.dismissed || []), ...keys])];
  log(d, keys === null ? 'restore' : 'dismiss', 'data-check', String(keys === null ? 'all' : keys.length), null, null, '', at);
  return { ok: true, db: d };
}
