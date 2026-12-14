// Importing rosters/results (CSV, xlsx, PDF text) and the ranking PDF. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, unzipSync, strToU8, strFromU8 } from '../public/unidesk/vendor/fflate.js';
import { parseCsv, rosterFromTable, resultsFromTable, readXlsx, resultsFromLines, buildReview, confirmedRows } from '../public/unidesk/results-import.js';
import { emptyDb, addClass, importStudents, upsertModule, addResults, computeSemester } from '../public/unidesk/results-db.js';
import { semesterRankingPdf, moduleRankingPdf, studentReportPdf, historyPdf, textWidth, fit } from '../public/unidesk/ranking-pdf.js';
import { calculateSgpa } from '../public/unidesk/gpa-rules.js';

function base(n = 4) {
  let db = addClass(emptyDb(), { program: 'Test Degree', batch: '2024' }).db;
  const classId = db.classes[0].id;
  db = importStudents(db, classId, Array.from({ length: n }, (_, i) => ({ id: `T/${String(i + 1).padStart(3, '0')}`, name: ['Nimal Perera', 'Kamal Silva', 'Saman Kumara', 'Anura Fernando', 'Ruwan Jayasinghe'][i] || `Person ${i}` }))).db;
  db = upsertModule(db, { classId, code: 'ISC 1013', name: 'Maths', year: 1, semester: 1 }).db;
  db = upsertModule(db, { classId, code: 'IIC 1053', name: 'Programming', year: 1, semester: 1 }).db;
  return { db, classId };
}
const pdfText = (bytes) => Buffer.from(bytes).toString('latin1');

test('CSV: quotes, delimiters and header detection', () => {
  const rows = parseCsv('Student ID;Name;Grade\r\nT/001;"Perera, Nimal";A+\r\nT/002;Silva;B\r\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[1][1], 'Perera, Nimal');
  const roster = rosterFromTable(rows);
  assert.deepEqual(roster.rows, [{ id: 'T/001', name: 'Perera, Nimal' }, { id: 'T/002', name: 'Silva' }]);
  assert.equal(rosterFromTable(parseCsv('A,B\n1,2')).rows.length, 0);
});

test('results table needs a grade column', () => {
  assert.equal(resultsFromTable(parseCsv('Student ID,Marks\nT/001,80')).rows.length, 0);
  const r = resultsFromTable(parseCsv('Student ID,Name,Module Code,Grade,Marks\nT/001,X,ISC 1013,A,80'));
  assert.equal(r.rows[0].grade, 'A');
  assert.equal(r.rows[0].marks, '80');
});

test('xlsx: reads shared strings, numbers and inline strings', () => {
  const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>T/009</t></is></c><c r="B2"><v>88</v></c></row></sheetData></worksheet>';
  const strings = '<sst><si><t>Student ID</t></si><si><t>Marks</t></si></sst>';
  const bytes = zipSync({ 'xl/worksheets/sheet1.xml': strToU8(sheet), 'xl/sharedStrings.xml': strToU8(strings) });
  assert.deepEqual(readXlsx(bytes, { unzipSync, strFromU8 }), [['Student ID', 'Marks'], ['T/009', '88']]);
});

test('PDF text lines: roster-driven extraction with module headings', () => {
  const { db, classId } = base(3);
  const roster = db.students.filter((s) => s.classId === classId);
  const lines = ['Examination Results', 'ISC 1013 Mathematics 01', 'T/001 Nimal Perera 78 A', 'T/002 Kamal Silva 62 B', 'Saman Kumara B+ 66', 'T/777 Unknown Person A'];
  const { rows } = resultsFromLines(lines, roster);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => [r.studentId, r.moduleCode, r.grade, r.marks]), [['T/001', 'ISC 1013', 'A', '78'], ['T/002', 'ISC 1013', 'B', '62'], ['T/003', 'ISC 1013', 'B+', '66']]);
  assert.equal(rows[2].matchedBy, 'name');
  assert.ok(rows[2].confidence < rows[0].confidence);
});

test('initials inside a name are not mistaken for grades', () => {
  const { db, classId } = base(1);
  let d = importStudents(db, classId, [{ id: 'T/050', name: 'A B Silva' }]).db;
  const roster = d.students.filter((s) => s.classId === classId);
  const { rows } = resultsFromLines(['ISC 1013', 'T/050 A B Silva 55 B-'], roster);
  assert.equal(rows[0].grade, 'B-');
  assert.equal(rows[0].flags.length, 0);
});

test('review screen flags unmatched, duplicates, name-only matches and unknown grades; nothing saved automatically', () => {
  const { db, classId } = base(3);
  const extracted = [
    { line: 1, studentId: 'T/001', studentName: 'Nimal Perera', moduleCode: 'ISC 1013', grade: 'A', marks: '90', confidence: 0.9 },
    { line: 2, studentId: 'T/001', studentName: 'Nimal Perera', moduleCode: 'ISC 1013', grade: 'B', marks: '', confidence: 0.9 },
    { line: 3, studentId: 'T/404', studentName: 'Ghost', moduleCode: 'ISC 1013', grade: 'A', marks: '', confidence: 0.9 },
    { line: 4, studentId: '', studentName: 'Kamal Silva', moduleCode: 'ISC 1013', grade: 'B', marks: '', confidence: 0.6 },
    { line: 5, studentId: 'T/003', studentName: 'Saman Kumara', moduleCode: 'ISC 1013', grade: 'Z', marks: '', confidence: 0.9 },
    { line: 6, studentId: 'T/003', studentName: 'Saman Kumara', moduleCode: '', grade: 'B', marks: '', confidence: 0.9 },
  ];
  const review = buildReview(db, classId, extracted);
  assert.deepEqual(review.map((r) => r.status), ['ok', 'duplicate', 'unmatched', 'check', 'invalid', 'missing']);
  assert.ok(review[0].flags.some((f) => /suggest A\+/.test(f))); // 90 marks vs grade A is only flagged, never changed
  assert.equal(review[0].grade, 'A');
  assert.equal(db.results.length, 0);
  // only confirmed + non-blocked rows are saved
  const rows = confirmedRows(review, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(rows.map((r) => r.studentId), ['T/001', 'T/002']);
  const saved = addResults(db, rows.map((r) => ({ ...r, classId })), { source: 'import', onlyValid: true });
  assert.equal(saved.ok, true);
  assert.equal(saved.db.results.length, 2);
  // importing the same document again is caught as duplicate
  const again = buildReview(saved.db, classId, [extracted[0]]);
  assert.equal(again[0].status, 'duplicate');
});

test('ranking PDF: valid structure, YOU badge, repeated header, page numbers for a long class', () => {
  const { db, classId } = base(4);
  let big = db;
  big = importStudents(big, classId, Array.from({ length: 120 }, (_, i) => ({ id: `X/${i}`, name: `Extra Student ${i}` }))).db;
  const rows = big.students.filter((s) => s.classId === classId).map((s, i) => ({ classId, studentId: s.id, moduleCode: 'ISC 1013', grade: ['A', 'B', 'C', 'A-', 'B+'][i % 5] }));
  big = addResults(big, rows).db;
  big = { ...big, selfStudentId: 'T/002' };
  const calc = computeSemester(big, classId, 1, 1);
  const bytes = semesterRankingPdf(calc, calc.ranking, { program: 'Test Degree', batch: '2024', university: 'Test University' }, 'T/002', '2026-12-13T10:00:00.000Z');
  const txt = pdfText(bytes);
  assert.ok(txt.startsWith('%PDF-1.4'));
  assert.ok(txt.trimEnd().endsWith('%%EOF'));
  const pages = (txt.match(/\/Type \/Page /g) || []).length;
  assert.ok(pages >= 4, `pages=${pages}`);
  assert.equal((txt.match(/\(YOU\) Tj/g) || []).length, 1);                  // exactly one highlighted row
  assert.equal((txt.match(/\(Student ID\) Tj/g) || []).length, pages);        // header repeated on every page
  for (let i = 1; i <= pages; i++) assert.ok(txt.includes(`(Page ${i} of ${pages}) Tj`));
  assert.ok(txt.includes('PROVISIONAL'));                                    // 124 students, only one module: provisional
  // xref offsets point at "N 0 obj"
  const xrefAt = Number(/startxref\n(\d+)/.exec(txt)[1]);
  const entries = txt.slice(xrefAt).split('\n').slice(3).filter((l) => /^\d{10} 00000 n/.test(l));
  entries.forEach((l, i) => assert.ok(txt.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`)));
});

test('other reports build too; non-Latin letters degrade to "?" instead of breaking the file', () => {
  const { db, classId } = base(3);
  const data = addResults(db, [{ classId, studentId: 'T/001', moduleCode: 'ISC 1013', grade: 'A' }, { classId, studentId: 'T/002', moduleCode: 'ISC 1013', grade: 'B' }]).db;
  data.students.find((s) => s.id === 'T/003').name = '\u0DC3\u0DB8\u0DB1\u0DCA Kumara';
  const calc = computeSemester({ ...data, selfStudentId: 'T/001' }, classId, 1, 1);
  const mr = calc.moduleRankings[0];
  assert.ok(pdfText(moduleRankingPdf(calc, mr, { program: 'P' }, 'T/001')).includes('%%EOF'));
  const sem = { year: 1, semester: 1, calc: calculateSgpa(calc.modules, calc.index['T/001']), rank: '1 of 2' };
  assert.ok(pdfText(studentReportPdf({ student: { id: 'T/001', name: 'Nimal' }, program: 'P', batch: 'B', semesters: [sem], cgpa: { cgpa: 4, status: 'provisional' } })).includes('Academic Report'));
  assert.ok(pdfText(historyPdf({ title: 'Y1 S1', history: [{ at: '2026-01-01T10:00:00Z', trigger: 'ISC 1013', rank: 2, total: 5, gpa: 3.5, status: 'provisional', completedModules: 1 }] })).includes('2nd of 5'));
  const withSinhala = pdfText(semesterRankingPdf(calc, calc.ranking, {}, null));
  assert.ok(withSinhala.includes('? Kumara'));
});

test('text measuring and truncation', () => {
  assert.ok(textWidth('Hello', 10) > 20 && textWidth('Hello', 10) < 35);
  const f = fit('A very long student name that cannot fit', 9.5, 80);
  assert.ok(f.endsWith('...') && textWidth(f, 9.5) <= 80);
  assert.equal(fit('Short', 9.5, 200), 'Short');
});

test('two students on one line (side by side tables) each keep their own grade', async () => {
  const { resultsFromLinesOpen } = await import('../public/unidesk/results-import.js');
  const { rows } = resultsFromLinesOpen(['ICT/25/801 B ICT/25/825 A+'], { selfIndex: 'ICT/25/825' });
  assert.deepEqual(rows.map((r) => [r.studentId, r.grade]), [['ICT/25/801', 'B'], ['ICT/25/825', 'A+']]);
});
