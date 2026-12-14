// Results database, automatic recalculation, module + semester rankings, history, backup. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDb, addClass, addStudent, updateStudent, removeStudent, setSelf, importStudents, upsertModule, addResults, editResult, deleteResult, computeSemester, computeCgpa, recalculate, rankingWithMovement, myHistory, exportDb, parseBackup, matchStudent } from '../public/unidesk/results-db.js';
import { assignRanks, personalPosition } from '../public/unidesk/ranking-rules.js';

const AT = (n) => `2026-0${n}-01T10:00:00.000Z`;

function setup(studentCount = 5) {
  let db = emptyDb();
  db = addClass(db, { program: 'Test Degree', batch: '2024' }).db;
  const classId = db.classes[0].id;
  const rows = Array.from({ length: studentCount }, (_, i) => ({ id: `T/${String(i + 1).padStart(3, '0')}`, name: `Student ${String.fromCharCode(65 + (i % 26))}${i}` }));
  db = importStudents(db, classId, rows).db;
  db = setSelf(db, classId, studentCount >= 3 ? 'T/003' : 'T/001').db;
  for (const [code, name] of [['ISC 1013', 'Maths'], ['IIC 1053', 'Programming'], ['ISC 1022', 'Statistics']]) db = upsertModule(db, { classId, code, name, year: 1, semester: 1 }).db;
  return { db, classId };
}
const g = (db, classId, studentId, moduleCode, grade, extra = {}) => addResults(db, [{ classId, studentId, moduleCode, grade, ...extra }], { at: AT(1) });

test('student ids are unique and matched ignoring case/punctuation', () => {
  const { db, classId } = setup(2);
  assert.equal(addStudent(db, { classId, id: 't/001', name: 'Dup' }).ok, false);
  assert.equal(addStudent(db, { classId, id: 'T 001', name: 'Dup' }).ok, false); // punctuation ignored
  assert.equal(addStudent(db, { classId, id: 'T/999', name: 'New' }).ok, true);
  assert.equal(matchStudent(db, classId, { id: 't/002', name: 'whatever' }).type, 'exact');
});

test('duplicate results are rejected, grade is required, marks never become a grade', () => {
  let { db, classId } = setup();
  db = g(db, classId, 'T/001', 'ISC 1013', 'A').db;
  const dup = g(db, classId, 'T/001', 'ISC 1013', 'B');
  assert.equal(dup.ok, false);
  assert.equal(dup.problems[0].errors[0].code, 'duplicate');
  const noGrade = addResults(db, [{ classId, studentId: 'T/002', moduleCode: 'ISC 1013', marks: 80 }]);
  assert.equal(noGrade.ok, false);
  assert.equal(noGrade.problems[0].errors[0].code, 'invalid-grade');
});

test('bulk save is all-or-nothing', () => {
  const { db, classId } = setup();
  const r = addResults(db, [
    { classId, studentId: 'T/001', moduleCode: 'ISC 1013', grade: 'A' },
    { classId, studentId: 'NOPE', moduleCode: 'ISC 1013', grade: 'A' },
  ]);
  assert.equal(r.ok, false);
  assert.equal(r.db.results.length, 0); // nothing saved
  assert.equal(db.results.length, 0);
});

test('editing keeps the original in history and in the audit log; deleting hides it', () => {
  let { db, classId } = setup();
  db = g(db, classId, 'T/001', 'ISC 1013', 'C').db;
  const id = db.results[0].id;
  db = editResult(db, id, { grade: 'B+' }, { at: AT(2), reason: 'typo' }).db;
  assert.equal(db.results[0].grade, 'B+');
  assert.equal(db.results[0].history[0].before.grade, 'C');
  assert.ok(db.audit.some((a) => a.action === 'edit' && a.entity === 'result' && a.before.grade === 'C' && a.after.grade === 'B+'));
  db = deleteResult(db, id, { at: AT(3) }).db;
  assert.equal(computeSemester(db, classId, 1, 1).index['T/001'], undefined);
  assert.equal(db.results.length, 1); // still stored
});

test('removing a student keeps their results but drops them from rankings', () => {
  let { db, classId } = setup();
  db = g(db, classId, 'T/001', 'ISC 1013', 'A').db;
  db = removeStudent(db, classId, 'T/001').db;
  assert.equal(db.results.length, 1);
  assert.equal(computeSemester(db, classId, 1, 1).ranking.rosterSize, 4);
});

test('ranking updates for EVERYONE when new results arrive, and history snapshots are stored', () => {
  let { db, classId } = setup(4);
  // after module 1: me (T/003) is 2nd
  db = addResults(db, [
    { classId, studentId: 'T/001', moduleCode: 'ISC 1013', grade: 'A' },
    { classId, studentId: 'T/002', moduleCode: 'ISC 1013', grade: 'B' },
    { classId, studentId: 'T/003', moduleCode: 'ISC 1013', grade: 'A-' },
    { classId, studentId: 'T/004', moduleCode: 'ISC 1013', grade: 'C' },
  ], { at: AT(1) }).db;
  db = recalculate(db, classId, { trigger: 'ISC 1013 results', at: AT(1) }).db;
  let calc = computeSemester(db, classId, 1, 1);
  assert.equal(calc.ranking.status, 'provisional');
  assert.deepEqual(calc.ranking.rows.map((r) => [r.id, r.rank]), [['T/001', 1], ['T/003', 2], ['T/002', 3], ['T/004', 4]]);
  assert.equal(personalPosition(calc.ranking, 'T/003').rank, 2);

  // module 2 arrives: T/002 overtakes me
  db = addResults(db, [
    { classId, studentId: 'T/001', moduleCode: 'IIC 1053', grade: 'A' },
    { classId, studentId: 'T/002', moduleCode: 'IIC 1053', grade: 'A+' },
    { classId, studentId: 'T/003', moduleCode: 'IIC 1053', grade: 'B' },
    { classId, studentId: 'T/004', moduleCode: 'IIC 1053', grade: 'C' },
  ], { at: AT(2) }).db;
  db = recalculate(db, classId, { trigger: 'IIC 1053 results', at: AT(2) }).db;
  calc = computeSemester(db, classId, 1, 1);
  const moved = rankingWithMovement(db, calc);
  const byId = Object.fromEntries(moved.rows.map((r) => [r.id, r]));
  assert.equal(byId['T/003'].rank, 3);
  assert.equal(byId['T/003'].movement, -1); // dropped one place (was 2nd... now 3rd)
  assert.equal(byId['T/002'].movement, 1);
  const hist = myHistory(db, classId, 1, 1);
  assert.equal(hist.length, 2);
  assert.deepEqual(hist.map((h) => h.rank), [2, 3]);
  assert.equal(hist.every((h) => h.status === 'provisional'), true);
});

test('provisional ranking compares only modules most of the class has; final needs everyone complete', () => {
  let { db, classId } = setup(3);
  db = addResults(db, [
    { classId, studentId: 'T/001', moduleCode: 'ISC 1013', grade: 'B' },
    { classId, studentId: 'T/002', moduleCode: 'ISC 1013', grade: 'B' },
    { classId, studentId: 'T/003', moduleCode: 'ISC 1013', grade: 'B' },
    // only T/001 has a second module so far: it must not give them an unfair edge
    { classId, studentId: 'T/001', moduleCode: 'IIC 1053', grade: 'A' },
  ]).db;
  let calc = computeSemester(db, classId, 1, 1);
  assert.equal(calc.ranking.status, 'provisional');
  assert.deepEqual(calc.ranking.commonModules, ['ISC 1013']);
  assert.deepEqual(calc.ranking.rows.map((r) => r.rank), [1, 1, 1]);
  // complete everybody
  const rest = [];
  for (const s of ['T/001', 'T/002', 'T/003']) rest.push({ classId, studentId: s, moduleCode: 'ISC 1022', grade: 'B' });
  for (const s of ['T/002', 'T/003']) rest.push({ classId, studentId: s, moduleCode: 'IIC 1053', grade: 'B' });
  db = addResults(db, rest).db;
  calc = computeSemester(db, classId, 1, 1);
  assert.equal(calc.ranking.status, 'final');
  assert.equal(calc.ranking.rows[0].id, 'T/001');
});

test('a student missing a published module is listed but not ranked yet', () => {
  let { db, classId } = setup(4);
  db = addResults(db, [
    ...['T/001', 'T/002', 'T/003'].map((s, i) => ({ classId, studentId: s, moduleCode: 'ISC 1013', grade: ['A', 'B', 'C'][i] })),
    ...['T/001', 'T/002', 'T/003', 'T/004'].map((s) => ({ classId, studentId: s, moduleCode: 'IIC 1053', grade: 'B' })),
  ]).db;
  const r = computeSemester(db, classId, 1, 1).ranking;
  assert.deepEqual(r.commonModules, ['ISC 1013', 'IIC 1053']);
  const t4 = r.rows.find((x) => x.id === 'T/004');
  assert.equal(t4.ranked, false);
  assert.deepEqual(t4.missingModules, ['ISC 1013']);
  assert.equal(r.total, 3);
});

test('ties follow the configured rule', () => {
  const items = [{ id: 'a', value: 4 }, { id: 'b', value: 3.5 }, { id: 'c', value: 3.5 }, { id: 'd', value: 3 }];
  assert.deepEqual(assignRanks(items, { tieRule: 'competition' }).ranked.map((r) => r.rank), [1, 2, 2, 4]);
  assert.deepEqual(assignRanks(items, { tieRule: 'dense' }).ranked.map((r) => r.rank), [1, 2, 2, 3]);
  assert.equal(assignRanks(items, { tieRule: 'competition' }).ranked[1].tied, true);
  assert.deepEqual(assignRanks([{ id: 'a', value: 3.004 }, { id: 'b', value: 3.001 }], { precision: 2 }).ranked.map((r) => r.rank), [1, 1]);
});

test('module ranking uses marks only when every ranked student has marks, otherwise grade order', () => {
  let { db, classId } = setup(3);
  db = addResults(db, [
    { classId, studentId: 'T/001', moduleCode: 'ISC 1013', grade: 'A', marks: 78 },
    { classId, studentId: 'T/002', moduleCode: 'ISC 1013', grade: 'A+', marks: 90 },
    { classId, studentId: 'T/003', moduleCode: 'ISC 1013', grade: 'A', marks: 78 },
  ]).db;
  let mr = computeSemester(db, classId, 1, 1).moduleRankings.find((m) => m.module.code === 'ISC 1013');
  assert.equal(mr.basis, 'marks');
  assert.deepEqual(mr.rows.map((r) => [r.id, r.rank]), [['T/002', 1], ['T/001', 2], ['T/003', 2]]);
  db = addResults(db, [{ classId, studentId: 'T/001', moduleCode: 'IIC 1053', grade: 'B', marks: 61 }, { classId, studentId: 'T/002', moduleCode: 'IIC 1053', grade: 'A' }]).db;
  mr = computeSemester(db, classId, 1, 1).moduleRankings.find((m) => m.module.code === 'IIC 1053');
  assert.equal(mr.basis, 'grade');
  assert.deepEqual(mr.rows.map((r) => r.id), ['T/002', 'T/001']);
  assert.equal(mr.pending, 1); // T/003 has no result: not ranked
  assert.equal(mr.total, 2);
});

test('back-dated results from an earlier semester are recalculated into history and CGPA', () => {
  let { db, classId } = setup(3);
  db = upsertModule(db, { classId, code: 'ISC 2013', name: 'Year 2 module', year: 2, semester: 1 }).db;
  db = addResults(db, ['T/001', 'T/002', 'T/003'].map((s, i) => ({ classId, studentId: s, moduleCode: 'ISC 2013', grade: ['A', 'B', 'C'][i], date: '2026-05-01' })), { at: AT(1) }).db;
  db = recalculate(db, classId, { trigger: 'Year 2', at: AT(1) }).db;
  // an OLD semester-1 result arrives later
  db = addResults(db, ['T/001', 'T/002', 'T/003'].map((s, i) => ({ classId, studentId: s, moduleCode: 'ISC 1013', grade: ['C', 'A', 'B'][i], date: '2024-12-01' })), { at: AT(2) }).db;
  db = recalculate(db, classId, { trigger: 'Back-dated ISC 1013', at: AT(2) }).db;
  assert.ok(db.snapshots.some((s) => s.scopeKey === `${classId}|1-1`));
  const cg = computeCgpa(db, classId, 'T/001');
  assert.ok(Math.abs(cg.cgpa - (3 * 2.0 + 3 * 4.0) / 6) < 1e-12);
  assert.equal(cg.status, 'provisional'); // semester 1 still has pending modules
  assert.equal(db.results.filter((r) => r.date === '2024-12-01').length, 3); // nothing overwritten
});

test('recalculate does not duplicate snapshots when nothing changed', () => {
  let { db, classId } = setup(2);
  db = g(db, classId, 'T/001', 'ISC 1013', 'A').db;
  db = recalculate(db, classId, { at: AT(1) }).db;
  const n = db.snapshots.length;
  db = recalculate(db, classId, { at: AT(2) }).db;
  assert.equal(db.snapshots.length, n);
});

test('personal position: neighbours and GPA gap', () => {
  let { db, classId } = setup(5);
  const gr = ['A', 'A-', 'B+', 'B', 'C'];
  db = addResults(db, gr.map((x, i) => ({ classId, studentId: `T/00${i + 1}`, moduleCode: 'ISC 1013', grade: x }))).db;
  const pos = personalPosition(computeSemester(db, classId, 1, 1).ranking, 'T/003');
  assert.equal(pos.rank, 3);
  assert.equal(pos.above.at(-1).id, 'T/002');
  assert.equal(pos.below[0].id, 'T/004');
  assert.ok(Math.abs(pos.gapToNext - 0.4) < 1e-9);
});

test('backup round-trips and rejects foreign files', () => {
  const { db } = setup(2);
  const back = parseBackup(exportDb(db));
  assert.equal(back.ok, true);
  assert.deepEqual(back.db.students, db.students);
  assert.equal(parseBackup('{"a":1}').ok, false);
  assert.equal(parseBackup('nope').ok, false);
});

test('student id correction keeps results attached', () => {
  let { db, classId } = setup(2);
  db = g(db, classId, 'T/001', 'ISC 1013', 'A').db;
  db = updateStudent(db, classId, 'T/001', { id: 'T/101' }).db;
  assert.equal(db.results[0].studentId, 'T/101');
});

test('large class (500 students x 8 modules) recalculates quickly', () => {
  let db = emptyDb();
  db = addClass(db, { program: 'Big', batch: '1' }).db;
  const classId = db.classes[0].id;
  db = importStudents(db, classId, Array.from({ length: 500 }, (_, i) => ({ id: `B${i}`, name: `Person ${i}` }))).db;
  const mods = Array.from({ length: 8 }, (_, i) => `ISC 10${i}3`);
  mods.forEach((c) => { db = upsertModule(db, { classId, code: c, name: c, year: 1, semester: 1 }).db; });
  const grades = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D'];
  const rows = [];
  for (let s = 0; s < 500; s++) for (let m = 0; m < 8; m++) rows.push({ classId, studentId: `B${s}`, moduleCode: mods[m], grade: grades[(s * 7 + m * 3) % grades.length] });
  const t0 = performance.now();
  const saved = addResults(db, rows);
  assert.equal(saved.ok, true);
  const calc = computeSemester(saved.db, classId, 1, 1);
  const elapsed = performance.now() - t0;
  assert.equal(calc.ranking.total, 500);
  assert.equal(calc.ranking.status, 'final');
  assert.ok(elapsed < 8000, `took ${elapsed}ms`);
});

// ---- explainRank: the Dashboard's "How your rank is calculated"
import { explainRank } from '../public/unidesk/ranking-rules.js';
import * as RDB from '../public/unidesk/results-db.js';

test('explainRank shows the modules, totals, students ahead and the modules not compared yet', () => {
  let d = RDB.emptyDb(); d = RDB.ensureClass(d, { program: 'BICT' }).db; const cid = d.activeClassId;
  d = RDB.syncModules(d, cid, [{ name: 'A', code: 'ISC 1013', year: 1, semester: 1 }, { name: 'B', code: 'ISC 1022', year: 1, semester: 1 }, { name: 'English', code: 'ISC 1062', year: 1, semester: 1 }]).db;
  d = RDB.adoptStudents(d, cid, ['S1', 'S2', 'S3', 'S4'].map((id) => ({ id, name: id }))).db;
  d = RDB.setSelfIndex(d, 'S3').db;
  const g = { S1: ['A', 'A'], S2: ['A', 'A'], S3: ['B+', 'A'], S4: ['C', 'C'] };
  const rows = Object.entries(g).flatMap(([studentId, [a, b]]) => [{ classId: cid, studentId, moduleCode: 'ISC 1013', grade: a }, { classId: cid, studentId, moduleCode: 'ISC 1022', grade: b }]);
  rows.push({ classId: cid, studentId: 'S3', moduleCode: 'ISC 1062', grade: 'A-' }); // only me has English: fewer than half the class
  d = RDB.addResults(d, rows, { onlyValid: true }).db;
  const calc = RDB.computeSemester(d, cid, 1, 1), ranking = RDB.rankingWithMovement(d, calc);
  const x = explainRank(calc, ranking, 'S3');
  assert.equal(x.ranked, true);
  assert.deepEqual(x.used.map((u) => u.code).sort(), ['ISC 1013', 'ISC 1022']);
  assert.equal(x.totalCredits, 5);
  assert.ok(Math.abs(x.totalQp - (3 * 3.3 + 2 * 4)) < 1e-9);
  assert.equal(x.higher, 2); assert.equal(x.tied, 0); assert.equal(x.rank, 3); // two students (S1, S2) are ahead: 2 + 1
  assert.deepEqual(x.notCompared.map((m) => m.code), ['ISC 1062']);
  assert.equal(x.notCompared[0].myGrade, 'A-');
  assert.equal(explainRank(calc, ranking, 'nobody').ranked, false);
});
