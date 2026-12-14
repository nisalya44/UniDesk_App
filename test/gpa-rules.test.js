// Official handbook rules: grade table, SGPA/CGPA formula, pass criteria, class cut-offs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculationSheet, POLICY, normalizeGrade, gradeInfo, creditsFromCode, parseModuleCode, suggestGradeForMarks, calculateSgpa, calculateCgpa, classForCgpa, roundValue, formatGpa, effectiveAttempt, componentStatus, moduleKey } from '../public/unidesk/gpa-rules.js';

const mods = [
  { code: 'ISC 1013', name: 'Maths', },       // 3 credits (last digit)
  { code: 'IIC 1053', name: 'Programming' }, // 3
  { code: 'ISC 1022', name: 'Statistics' },  // 2
  { code: 'ISC 1131', name: 'Personality' }, // 1
];
const res = (o) => Object.fromEntries(Object.entries(o).map(([c, g]) => [moduleKey(c), { grade: g }]));

test('grade table matches the handbook', () => {
  const expect = { 'A+': 4.0, A: 4.0, 'A-': 3.7, 'B+': 3.3, B: 3.0, 'B-': 2.7, 'C+': 2.3, C: 2.0, 'C-': 1.7, D: 1.3, E: 0.0 };
  for (const [g, p] of Object.entries(expect)) assert.equal(gradeInfo(g).point, p, g);
  assert.equal(POLICY.grades.length, 11);
});

test('grade spellings are normalised, junk is rejected', () => {
  assert.equal(normalizeGrade(' a + '), 'A+');
  assert.equal(normalizeGrade('b minus'), 'B-');
  assert.equal(normalizeGrade('c\u2212'), 'C-');
  assert.equal(normalizeGrade('e (ca & esa)'), 'E (CA & ESA)');
  assert.equal(normalizeGrade('F'), null);
  assert.equal(normalizeGrade(''), null);
});

test('credits come from the last digit of the module code', () => {
  assert.equal(creditsFromCode('ESC 1013'), 3);
  assert.equal(creditsFromCode('isc1022'), 2);
  assert.equal(creditsFromCode('IC1113'), null); // only two letters: not a handbook code
  assert.deepEqual(parseModuleCode('ESC 1013'), { code: 'ESC 1013', degree: 'E', department: 'S', specialization: 'C', academicYear: 1, serial: '01', credits: 3 });
});

test('SGPA = sum(Ci x GPi) / sum(Ci), worked example', () => {
  // A (4.0) x3 + B+ (3.3) x3 + C (2.0) x2 + A- (3.7) x1 = 12 + 9.9 + 4 + 3.7 = 29.6 ; credits 9
  const r = calculateSgpa(mods, res({ 'ISC 1013': 'A', 'IIC 1053': 'B+', 'ISC 1022': 'C', 'ISC 1131': 'A-' }));
  assert.equal(r.totalCredits, 9);
  assert.ok(Math.abs(r.totalWeightedPoints - 29.6) < 1e-9);
  assert.ok(Math.abs(r.sgpa - 29.6 / 9) < 1e-12);
  assert.equal(r.display, '3.2889');
  assert.equal(r.status, 'final');
  assert.equal(r.completedModules, 4);
});

test('incomplete semester is provisional, never final', () => {
  const r = calculateSgpa(mods, res({ 'ISC 1013': 'A', 'IIC 1053': 'B' }));
  assert.equal(r.status, 'provisional');
  assert.equal(r.pendingModules, 2);
  assert.equal(r.outcome.successful, null);
});

test('no results gives no GPA at all', () => {
  const r = calculateSgpa(mods, {});
  assert.equal(r.sgpa, null);
  assert.equal(r.status, 'no-results');
  assert.equal(r.display, '\u2014');
});

test('N (concession) and W (withdrawn) are excluded, E variants count as 0.0', () => {
  const r = calculateSgpa(mods, res({ 'ISC 1013': 'N', 'IIC 1053': 'W', 'ISC 1022': 'E (ESA)', 'ISC 1131': 'A' }));
  assert.equal(r.excludedModules, 2);
  assert.equal(r.totalCredits, 3); // 2 (E) + 1 (A)
  assert.ok(Math.abs(r.sgpa - (0 * 2 + 4 * 1) / 3) < 1e-12);
  assert.equal(r.status, 'final');
});

test('non-GPA and exempt modules are shown but not counted', () => {
  const m = [{ code: 'ISC 1013', name: 'A' }, { code: 'ISC 1022', name: 'Noncount', gpa: false }, { code: 'ISC 1131', name: 'Ex', exempt: true }];
  const r = calculateSgpa(m, res({ 'ISC 1013': 'B', 'ISC 1022': 'A', 'ISC 1131': 'A' }));
  assert.equal(r.totalCredits, 3);
  assert.equal(r.sgpa, 3.0);
  assert.deepEqual(r.lines.map((l) => l.status), ['graded', 'non-gpa', 'exempt']);
  assert.equal(r.status, 'final');
});

test('module with no credit information is flagged, not guessed', () => {
  const r = calculateSgpa([{ code: 'IC1113', name: 'Bad code' }], res({ IC1113: 'A' }));
  assert.equal(r.lines[0].status, 'no-credits');
  assert.equal(r.sgpa, null);
});

test('explicit credits override the code digit', () => {
  const r = calculateSgpa([{ code: 'IC1113', name: 'x', credits: 3 }], res({ IC1113: 'B' }));
  assert.equal(r.sgpa, 3.0);
});

test('semester success criteria: SGPA >= 2.00, no E, at most three C-/D', () => {
  const six = [1, 2, 3, 4, 5, 6].map((i) => ({ code: `ISC 100${i === 6 ? 1 : 2}`.replace('100', `10${i}`), name: `m${i}`, credits: 2 }));
  const codes = six.map((m) => m.code);
  const good = calculateSgpa(six, res(Object.fromEntries(codes.map((c, i) => [c, i < 3 ? 'C-' : 'B']))));
  assert.equal(good.outcome.successful, true);
  const tooWeak = calculateSgpa(six, res(Object.fromEntries(codes.map((c, i) => [c, i < 4 ? 'D' : 'A']))));
  assert.equal(tooWeak.outcome.checks.weakGrades, false);
  assert.equal(tooWeak.outcome.successful, false);
  const withE = calculateSgpa(six, res(Object.fromEntries(codes.map((c, i) => [c, i === 0 ? 'E' : 'A']))));
  assert.equal(withE.outcome.successful, false); // decided even though SGPA is high
  const lowGpa = calculateSgpa(six, res(Object.fromEntries(codes.map((c) => [c, 'C-']))));
  assert.equal(lowGpa.outcome.checks.sgpa, false); // 1.7 < 2.0
});

test('CGPA weights every module by credits and class cut-offs follow the handbook', () => {
  const s1 = calculateSgpa(mods, res({ 'ISC 1013': 'A', 'IIC 1053': 'A', 'ISC 1022': 'A', 'ISC 1131': 'A' }));
  const s2 = calculateSgpa([{ code: 'ISC 2013', name: 'x' }], res({ 'ISC 2013': 'C' }));
  const c = calculateCgpa([s1, s2]);
  assert.ok(Math.abs(c.cgpa - (9 * 4 + 3 * 2) / 12) < 1e-12);
  assert.equal(c.status, 'final');
  assert.equal(classForCgpa(3.7), 'First Class');
  assert.equal(classForCgpa(3.699), 'Second Class (Upper)');
  assert.equal(classForCgpa(3.3), 'Second Class (Upper)');
  assert.equal(classForCgpa(3.29), 'Second Class (Lower)');
  assert.equal(classForCgpa(3.0), 'Second Class (Lower)');
  assert.equal(classForCgpa(2.0), 'Pass');
  assert.equal(classForCgpa(1.99), 'Below pass level');
});

test('CGPA is provisional while any semester is provisional', () => {
  const s1 = calculateSgpa(mods, res({ 'ISC 1013': 'A' }));
  assert.equal(calculateCgpa([s1]).status, 'provisional');
  assert.equal(calculateCgpa([s1]).degreeClass, null);
});

test('marks table is only a suggestion and uses the handbook ranges', () => {
  const pairs = [[85, 'A+'], [84.9, 'A'], [75, 'A'], [70, 'A-'], [65, 'B+'], [60, 'B'], [55, 'B-'], [50, 'C+'], [45, 'C'], [40, 'C-'], [35, 'D'], [34, 'E'], [0, 'E']];
  for (const [m, g] of pairs) assert.equal(suggestGradeForMarks(m), g, String(m));
  assert.equal(suggestGradeForMarks(''), null);
  assert.equal(suggestGradeForMarks(101), null);
  assert.equal(POLICY.marksGuidelineIsAdvisory, true);
});

test('CA pass mark is 40 (C-), ESA pass mark is 35 (D)', () => {
  assert.deepEqual(componentStatus({ ca: 40, esa: 35 }), { ca: true, esa: true, passes: true });
  assert.equal(componentStatus({ ca: 39.9, esa: 80 }).passes, false);
  assert.equal(componentStatus({ ca: 80, esa: 34 }).passes, false);
  assert.equal(componentStatus({ ca: 80 }).passes, null);
});

test('rounding: full precision kept, display rounded half-up, no float noise', () => {
  assert.equal(roundValue(2.675, 2), 2.68);
  assert.equal(roundValue(3.81333333), 3.8133); // default display precision is 4 decimals (official sheet)
  assert.equal(roundValue(3.285, 2), 3.29);
  assert.equal(roundValue(3.289, 2, 'truncate'), 3.28);
  assert.equal(formatGpa(3.0), '3.0000');
  assert.equal(formatGpa(null), '\u2014');
});

test('repeat attempts: latest attempt counts by default, a cap is optional', () => {
  const attempts = [{ grade: 'E', attempt: 1 }, { grade: 'B+', attempt: 2 }];
  assert.equal(effectiveAttempt(attempts).grade, 'B+');
  assert.equal(effectiveAttempt(attempts, { repeatGradeCap: 'C' }).grade, 'C');
  assert.equal(effectiveAttempt(attempts, { repeatGradeCap: 'C' }).capped, true);
  assert.equal(effectiveAttempt([{ grade: 'A', attempt: 1 }, { grade: 'D', attempt: 2 }], { repeatAttemptRule: 'best' }).grade, 'A');
});

test('same input always gives the same output', () => {
  const input = res({ 'ISC 1013': 'A', 'IIC 1053': 'B+', 'ISC 1022': 'C', 'ISC 1131': 'A-' });
  assert.deepEqual(calculateSgpa(mods, input), calculateSgpa(mods, input));
});

test('unspecified settings are marked as needing confirmation', () => {
  for (const [k, v] of Object.entries(POLICY.unspecified)) assert.equal(v.confirmed, k === 'displayDecimals', k); // 4 decimals comes from the official sheet
});

// ---- the official semester-1 GPA calculation sheet for ICT/25/931 (supplied PDF): 64.60 / 17 = 3.8000
const sem1 = [
  { code: 'ISC 1013', name: 'Mathematics 01' }, { code: 'ISC 1033', name: 'Physics for Technology' }, { code: 'IIC 1053', name: 'Fundamentals of Programming' },
  { code: 'IIC 1082', name: 'Computer Organization and Architecture' }, { code: 'ISC 1062', name: 'Communication Skills I' }, { code: 'ISC 1022', name: 'Statistics' },
  { code: 'IIC 1042', name: 'Software Engineering' }, { code: 'ISC 1071', name: 'Ethical Conduct of Learners', gpa: false },
];
const sem1Grades = res({ 'ISC 1013': 'A', 'ISC 1033': 'A', 'IIC 1053': 'A+', 'IIC 1082': 'A', 'ISC 1062': 'A-', 'ISC 1022': 'B+', 'IIC 1042': 'B+', 'ISC 1071': 'A' });

test('official sheet: semester 1 of ICT/25/931 is 64.60 / 17 = 3.8000', () => {
  const r = calculateSgpa(sem1, sem1Grades);
  assert.equal(r.totalCredits, 17);
  assert.ok(Math.abs(r.totalWeightedPoints - 64.6) < 1e-9);
  assert.equal(r.display, '3.8000');
  assert.equal(r.status, 'final');
});

test('the same sheet without Communication Skills I gives the wrong 3.8133 (what the app showed before)', () => {
  const r = calculateSgpa(sem1.filter((m) => m.code !== 'ISC 1062'), sem1Grades);
  assert.equal(r.display, '3.8133');
});

test('calculationSheet lists NGPA modules and matches the printed totals', () => {
  const sh = calculationSheet(calculateSgpa(sem1, sem1Grades));
  assert.equal(sh.totalCredits, 17);
  assert.equal(sh.totalQp.toFixed(2), '64.60');
  assert.equal(formatGpa(sh.gpa), '3.8000');
  const eth = sh.rows.find((r) => r.code === 'ISC 1071');
  assert.equal(eth.creditsLabel, '1(NGPA)');
  assert.equal(eth.qp, null);
  assert.equal(sh.rows.find((r) => r.code === 'ISC 1062').qp.toFixed(2), '7.40');
});

test('the class reached right now is reported even while provisional', () => {
  const sg = calculateSgpa(sem1, sem1Grades);
  const cg = calculateCgpa([sg]);
  assert.equal(cg.currentClass, 'First Class'); // 3.8000 >= 3.70
  assert.equal(classForCgpa(3.6999), 'Second Class (Upper)');
  assert.equal(classForCgpa(3.3), 'Second Class (Upper)');
  assert.equal(classForCgpa(3.0), 'Second Class (Lower)');
  assert.equal(classForCgpa(2.0), 'Pass');
});
