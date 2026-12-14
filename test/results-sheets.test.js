// Result sheets without a class list, exams per semester, per-tab clearing. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../public/unidesk/results-db.js';
import { detectModuleCode, resultsFromLinesOpen, buildReview, confirmedRows } from '../public/unidesk/results-import.js';

const start = () => {
  let db = R.ensureClass(R.emptyDb(), { program: 'BICT' }).db;
  const classId = db.classes[0].id;
  const sy = R.syncModules(db, classId, [
    { id: 'a', name: 'Computer Organization', code: 'IIC 1082', year: 1, semester: 1 },
    { id: 'b', name: 'No code yet', code: '', year: 1, semester: 1 },
    { id: 'c', name: 'Odd code', code: 'IC1113', year: 1, semester: 2 },
  ]);
  return { db: sy.db, classId, unusable: sy.unusable };
};

test('class is created automatically and only modules with a usable code are synced', () => {
  const { db, unusable } = start();
  assert.equal(db.classes.length, 1);
  assert.deepEqual(db.modules.map((m) => [m.code, m.credits]), [['IIC 1082', 2]]);
  assert.equal(unusable.length, 2);
  assert.equal(R.ensureClass(db, { program: 'X' }).db, db); // never creates a second one
});

test('module code is read from the file name or the sheet, and conflicts are reported', () => {
  assert.equal(detectModuleCode('IIC1082 Compter Organization And Architecture.pdf').code, 'IIC 1082');
  assert.equal(detectModuleCode('results.pdf', ['Faculty of Technology', 'Module: ISC 1013']).code, 'ISC 1013');
  assert.equal(detectModuleCode('results.pdf', ['nothing here']).code, '');
  const c = detectModuleCode('IIC1082.pdf', ['ISC 1013']);
  assert.equal(c.conflict, true);
});

test('sheet rows are read without any class list; serial numbers are not marks', () => {
  const { rows } = resultsFromLinesOpen(['Index No Grade', '1 TEC/21/0001 A+', '2 TEC/21/0002 Nimal Perera 78 B', '3 22010456 C-', 'Page 1 of 3'], { moduleCode: 'IIC 1082' });
  assert.deepEqual(rows.map((r) => [r.studentId, r.grade, r.marks]), [['TEC/21/0001', 'A+', ''], ['TEC/21/0002', 'B', '78'], ['22010456', 'C-', '']]);
  assert.equal(rows[1].studentName, 'Nimal Perera');
});

test('my own index is always recognised and flagged as me', () => {
  const { rows } = resultsFromLinesOpen(['x ABC123 B', 'y ZZZ999 A'], { selfIndex: 'zzz 999' });
  assert.equal(rows.find((r) => r.studentId === 'ZZZ999').isSelf, true);
});

test('importing a sheet creates the students, saves results once, and re-import is blocked', () => {
  let { db, classId } = start();
  db = R.setSelfIndex(db, 'TEC/21/0003').db;
  const lines = ['1 TEC/21/0001 A', '2 TEC/21/0002 B+', '3 TEC/21/0003 A-'];
  const extracted = resultsFromLinesOpen(lines, { moduleCode: 'IIC 1082' }).rows.map((r) => ({ ...r, examType: R.defaultExamName(1) }));
  const review = buildReview(db, classId, extracted, { moduleCode: 'IIC 1082', allowNew: true });
  assert.deepEqual(review.map((r) => r.status), ['new', 'new', 'new']);
  const picked = confirmedRows(review, [0, 1, 2]);
  assert.equal(picked.length, 3);
  db = R.adoptStudents(db, classId, review.map((r) => ({ id: r.matchedStudentId, name: r.studentName }))).db;
  const res = R.addResults(db, picked.map((r) => ({ ...r, classId, examType: R.defaultExamName(1) })), { source: 'import' });
  assert.equal(res.ok, true);
  db = R.addSheet(res.db, { classId, moduleCode: 'IIC 1082', examName: R.defaultExamName(1), year: 1, semester: 1, fileName: 'a.pdf', rows: 3 }).db;
  assert.equal(R.classStudents(db, classId).length, 3);
  assert.equal(R.sheetsFor(db, classId, 'iic1082').length, 1);
  const again = buildReview(db, classId, extracted, { moduleCode: 'IIC 1082', allowNew: true });
  assert.deepEqual(again.map((r) => r.status), ['duplicate', 'duplicate', 'duplicate']);
  const calc = R.computeSemester(db, classId, 1, 1);
  assert.equal(calc.me.id, 'TEC/21/0003');
  assert.equal(calc.ranking.rows.find((r) => r.id === 'TEC/21/0003').rank, 2);
});

test('each semester has an End Semester Exam; more exams can be added once', () => {
  const { db, classId } = start();
  assert.equal(R.examsFor(db, classId, 1, 2)[0].name, 'End Semester Exam Semester 2');
  const r = R.addExam(db, { classId, year: 1, semester: 2, name: 'Repeat Exam Semester 2' });
  assert.equal(R.examsFor(r.db, classId, 1, 2).length, 2);
  assert.equal(R.addExam(r.db, { classId, year: 1, semester: 2, name: 'repeat exam semester 2' }).ok, false);
});

test('clearing one tab leaves the others alone', () => {
  let { db, classId } = start();
  db = R.adoptStudents(db, classId, [{ id: 'S1' }, { id: 'S2' }]).db;
  db = R.addResults(db, [{ classId, studentId: 'S1', moduleCode: 'IIC 1082', grade: 'A' }, { classId, studentId: 'S2', moduleCode: 'IIC 1082', grade: 'B' }]).db;
  db = R.recalculate(db, classId, { trigger: 't' }).db;
  const hist = db.snapshots.length;
  assert.ok(hist > 0);
  let d2 = R.clearTab(db, classId, 'history').db;
  assert.equal(d2.snapshots.length, 0);
  assert.equal(d2.results.filter((r) => !r.deleted).length, 2); // results untouched
  d2 = R.clearTab(db, classId, 'exams').db;
  assert.equal(d2.results.filter((r) => !r.deleted).length, 0);
  assert.equal(d2.results.length, 2);                            // still in the database for the audit trail
  assert.equal(d2.snapshots.length, hist);                       // history untouched
  assert.equal(R.classStudents(d2, classId).length, 2);          // students untouched
  d2 = R.clearTab(db, classId, 'class').db;
  assert.equal(R.classStudents(d2, classId).length, 0);
  const s = R.setSelfIndex(db, 'S1').db;
  assert.equal(R.clearTab(s, classId, 'dashboard').db.selfIndex, '');
  const changed = { ...db, settings: { ...db.settings, tieRule: 'dense' } };
  assert.equal(R.clearTab(changed, classId, 'rules').db.settings.tieRule, 'competition');
});

test('clearing one module or semester only affects that scope', () => {
  let { db, classId } = start();
  db = R.upsertModule(db, { classId, code: 'ISC 1013', name: 'Maths', year: 1, semester: 1 }).db;
  db = R.adoptStudents(db, classId, [{ id: 'S1' }]).db;
  db = R.addResults(db, [{ classId, studentId: 'S1', moduleCode: 'IIC 1082', grade: 'A' }, { classId, studentId: 'S1', moduleCode: 'ISC 1013', grade: 'B' }]).db;
  db = R.clearResults(db, classId, { moduleCode: 'IIC 1082' }).db;
  assert.deepEqual(db.results.filter((r) => !r.deleted).map((r) => r.moduleCode), ['ISC 1013']);
});
