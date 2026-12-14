// Class list: each student's CGPA and the class reached right now; additional modules stay out of the GPA.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../public/unidesk/results-db.js';

function build() {
  let d = R.emptyDb();
  d = R.ensureClass(d, { program: 'BICT' }).db;
  const cid = d.activeClassId;
  const sync = R.syncModules(d, cid, [
    { name: 'Maths', code: 'ISC 1013', year: 1, semester: 1 },
    { name: 'Communication Skills I (English)', code: 'ISC 1062', credits: 2, year: 1, semester: 1 },
    { name: 'Ethical Conduct', code: 'ISC 1071', year: 1, semester: 1, nonGpa: true },
    { name: 'Intensive English (FOT)', code: '', year: 1, semester: 1, additional: true },
    { name: 'Intensive Maths (FOT)', code: 'XXX 0000', year: 1, semester: 1, additional: true },
  ]);
  d = sync.db;
  d = R.adoptStudents(d, cid, [{ id: 'ICT/25/931', name: 'A' }, { id: 'ICT/25/100', name: 'B' }, { id: 'ICT/25/200', name: 'C' }]).db;
  const rows = [['ICT/25/931', 'ISC 1013', 'A'], ['ICT/25/931', 'ISC 1062', 'A-'], ['ICT/25/100', 'ISC 1013', 'C'], ['ICT/25/100', 'ISC 1062', 'C'], ['ICT/25/931', 'ISC 1071', 'A']];
  d = R.addResults(d, rows.map(([studentId, moduleCode, grade]) => ({ classId: cid, studentId, moduleCode, grade })), { onlyValid: true }).db;
  return { d, cid };
}

test('additional modules never enter the results database, non-GPA modules are created as non-GPA', () => {
  const { d } = build();
  assert.deepEqual(d.modules.map((m) => m.code).sort(), ['ISC 1013', 'ISC 1062', 'ISC 1071']);
  assert.equal(d.modules.find((m) => m.code === 'ISC 1071').gpa, false);
  assert.equal(d.modules.find((m) => m.code === 'ISC 1062').credits, 2);
});

test('classStandings gives CGPA and class per student, none for students without results', () => {
  const { d, cid } = build();
  const st = R.classStandings(d, cid);
  // (3*4.0 + 2*3.7) / 5 = 3.88
  assert.ok(Math.abs(st['ICT/25/931'].cgpa - 3.88) < 1e-9);
  assert.equal(st['ICT/25/931'].className, 'First Class');
  assert.equal(st['ICT/25/931'].complete, true);
  assert.equal(st['ICT/25/100'].className, 'Pass'); // 2.0
  assert.equal(st['ICT/25/200'].cgpa, null);
  assert.equal(st['ICT/25/200'].className, null);
});

test('studentSemester gives any classmate the same breakdown as the official sheet rules', () => {
  const { d, cid } = build();
  const a = R.studentSemester(d, cid, 'ict/25/931', 1, 1); // id matching ignores case and punctuation
  assert.equal(a.student.id, 'ICT/25/931');
  assert.ok(Math.abs(a.calc.sgpa - 3.88) < 1e-9); // (3*4.0 + 2*3.7) / 5
  assert.equal(a.calc.lines.find((l) => l.code === 'ISC 1071').status, 'non-gpa');
  const b = R.studentSemester(d, cid, 'ICT/25/100', 1, 1);
  assert.ok(Math.abs(b.calc.sgpa - 2) < 1e-9);
  assert.equal(R.studentSemester(d, cid, 'ICT/25/999', 1, 1), null);
});
