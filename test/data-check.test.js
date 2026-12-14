// Data check: batch pattern, wrong IDs with suggested fixes, merge / bulk fix, messed-up marks, and the tab's buttons.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../public/unidesk/results-db.js';
import * as DC from '../public/unidesk/data-check.js';

const MODULES = [
  { name: 'Maths', code: 'ISC 1013', year: 1, semester: 1 },
  { name: 'Programming', code: 'ISC 1022', year: 1, semester: 1 },
  { name: 'Networks', code: 'ISC 1032', year: 1, semester: 2 },
];
const pad = (n) => `ICT/25/${n}`;
/** Names are letters only (the app's name matcher ignores digits). 801 -> "Pupil Aa", 802 -> "Pupil Ab" ... */
const nameOf = (n) => `Pupil ${String.fromCharCode(97 + (((n - 801) / 26) | 0))}${String.fromCharCode(97 + ((n - 801) % 26))}`;

/** 40 students 801-840 with names and results in every module, plus a few messed-up ones. */
function build({ extra = true } = {}) {
  let d = R.ensureClass(R.emptyDb(), { program: 'BICT' }).db;
  const cid = d.activeClassId;
  d = R.syncModules(d, cid, MODULES).db;
  const roster = [];
  for (let n = 801; n <= 840; n++) if (!(extra && n === 835)) roster.push({ id: pad(n), name: nameOf(n) }); // 835 is only known under its mis-read IDs
  if (extra) roster.push(
    { id: pad(635), name: 'Kamal Perera' },      // 835 mis-read: free slot -> rename
    { id: pad('83S'), name: 'Nimal Silva' },     // letter in the number -> format
    { id: '1CT/25/820', name: '' },              // prefix slip, 820 exists -> merge
    { id: pad(9031), name: 'Too Long' },         // 4 digits, no fix
    { id: pad(701), name: nameOf(805) }, // same name as ICT/25/805 -> merge by name
  );
  d = R.adoptStudents(d, cid, roster).db;
  const rows = [];
  for (let n = 801; n <= 840; n++) for (const m of MODULES) rows.push({ classId: cid, studentId: pad(n), moduleCode: m.code, grade: n % 2 ? 'B' : 'A', marks: n % 2 ? 62 : 78 });
  d = R.addResults(d, rows, { onlyValid: true }).db;
  if (extra) {
    d = R.addResults(d, [
      { classId: cid, studentId: pad(635), moduleCode: 'ISC 1013', grade: 'B+', marks: 66 },
      { classId: cid, studentId: pad(635), moduleCode: 'ISC 1022', grade: 'C', marks: 47 },
      { classId: cid, studentId: '1CT/25/820', moduleCode: 'ISC 1013', grade: 'A', marks: 78 }, // 820 already has this
      { classId: cid, studentId: '1CT/25/820', moduleCode: 'ISC 1032', grade: 'A', marks: 78 }, // 820 already has this too
    ], { onlyValid: true }).db;
  }
  return { d, cid };
}

test('the batch pattern is detected from the class itself', () => {
  const { d, cid } = build();
  const { pattern } = DC.analyzeIds(d, cid);
  assert.equal(pattern.prefix, 'ICT/25/');
  assert.equal(pattern.digits, 3);
  assert.deepEqual(pattern.ranges, [[801, 840]]);
  assert.equal(pattern.example, 'ICT/25/###');
});

test('too few students: no pattern, nothing flagged', () => {
  let d = R.ensureClass(R.emptyDb(), { program: 'X' }).db;
  d = R.adoptStudents(d, d.activeClassId, [{ id: 'ICT/25/801' }, { id: 'ICT/25/902' }]).db;
  const res = DC.analyzeIds(d, d.activeClassId);
  assert.equal(res.pattern, null);
  assert.deepEqual(res.issues, []);
});

test('a real second block of the batch is not flagged, a stray number is', () => {
  const p = DC.detectPattern([...Array(10).keys()].map((i) => pad(801 + i)).concat([...Array(8).keys()].map((i) => pad(901 + i)), [pad(635)]));
  assert.deepEqual(p.ranges, [[801, 810], [901, 908]]);
  assert.equal(DC.idFits(pad(905), p).inRange, true);
  assert.equal(DC.idFits(pad(635), p).inRange, false);
});

test('635 is flagged and 835 suggested (6 looks like 8), as a free rename', () => {
  const { d, cid } = build();
  const i = DC.analyzeIds(d, cid).issues.find((x) => x.studentId === pad(635));
  assert.equal(i.kind, 'range');
  assert.equal(i.suggestion.to, pad(835));
  assert.equal(i.suggestion.action, 'rename');
  assert.equal(i.results, 2);
  assert.ok(i.candidates.some((c) => c.id === pad(835)));
});

test('a letter in the number (83S) is repaired to 835', () => {
  const { d, cid } = build();
  const i = DC.analyzeIds(d, cid).issues.find((x) => x.studentId === pad('83S'));
  assert.equal(i.kind, 'format');
  assert.equal(i.suggestion.to, pad(835));
});

test('a prefix slip (1CT) that points at an existing student is a merge', () => {
  const { d, cid } = build();
  const i = DC.analyzeIds(d, cid).issues.find((x) => x.studentId === '1CT/25/820');
  assert.equal(i.kind, 'format');
  assert.equal(i.suggestion.to, pad(820));
  assert.equal(i.suggestion.action, 'merge');
});

test('the same name on a well-formed ID beats look-alike digits', () => {
  const { d, cid } = build();
  const i = DC.analyzeIds(d, cid).issues.find((x) => x.studentId === pad(701));
  assert.equal(i.suggestion.to, pad(805));
  assert.equal(i.suggestion.action, 'merge');
  assert.equal(i.suggestion.confidence, 'high');
});

test('an ID with the wrong number of digits gets no invented fix', () => {
  const { d, cid } = build();
  const i = DC.analyzeIds(d, cid).issues.find((x) => x.studentId === pad(9031));
  assert.equal(i.kind, 'format');
  assert.equal(i.suggestion, null);
});

test('a clean class has no issues; an override pattern is respected', () => {
  const { d, cid } = build({ extra: false });
  assert.equal(DC.analyzeIds(d, cid).issues.length, 0);
  const o = DC.analyzeIds(d, cid, { prefix: '', min: '801', max: '820' });
  assert.equal(o.pattern.overridden, true);
  assert.equal(o.issues.length, 20); // 821-840 now fall outside
});

test('rename to the free, corrected ID keeps the results and the name', () => {
  const { d, cid } = build();
  const r = R.applyIdFixes(d, cid, [{ from: pad(635), to: pad(835) }]);
  assert.deepEqual(r.applied.map((x) => x.action), ['rename']);
  const stu = R.classStudents(r.db, cid).find((s) => s.id === pad(835));
  assert.equal(stu.name, 'Kamal Perera');
  assert.equal(R.classStudents(r.db, cid).some((s) => s.id === pad(635)), false);
  assert.equal(r.db.results.filter((x) => !x.deleted && x.studentId === pad(835)).length, 2);
  assert.equal(r.db.audit.at(-1).action, 'edit');
});

test('merge moves the results over and hides the ones the real student already has', () => {
  const { d, cid } = build();
  const r = R.applyIdFixes(d, cid, [{ from: '1CT/25/820', to: pad(820) }]);
  assert.equal(r.applied[0].action, 'merge');
  assert.equal(r.applied[0].conflicts, 2);
  assert.equal(r.applied[0].moved, 0);
  assert.equal(R.classStudents(r.db, cid).some((s) => s.id === '1CT/25/820'), false);
  const mine = r.db.results.filter((x) => !x.deleted && x.studentId === pad(820));
  assert.equal(mine.filter((x) => x.moduleCode === 'ISC 1013').length, 1, 'no duplicate result for the same module');
  assert.equal(r.db.audit.at(-1).action, 'merge');
  // a merge where the duplicate has a result the real student lacks: it moves
  const gone = d.results.find((q) => q.studentId === pad(805) && q.moduleCode === 'ISC 1032');
  const x = R.addResults(R.deleteResult(d, gone.id).db, [{ classId: cid, studentId: pad(701), moduleCode: 'ISC 1032', grade: 'B', marks: 61 }], { onlyValid: true }).db;
  const mv = R.mergeStudents(x, cid, pad(701), pad(805));
  assert.equal(mv.moved, 1);
  assert.equal(mv.db.results.some((q) => !q.deleted && q.studentId === pad(805) && q.history.some((h) => /merged into/.test(h.reason))), true);
});

test('bulk fix applies the good ones and reports the bad one', () => {
  const { d, cid } = build();
  const r = R.applyIdFixes(d, cid, [{ from: pad('83S'), to: pad(835) }, { from: '1CT/25/820', to: pad(820) }, { from: 'NOPE/1/1', to: pad(801) }, { from: pad(9031), to: '' }]);
  assert.equal(r.applied.length, 2);
  assert.equal(r.failed.length, 2);
  const after = DC.analyzeIds(r.db, cid).issues.map((x) => x.studentId);
  assert.equal(after.includes(pad('83S')), false);
  assert.equal(after.includes('1CT/25/820'), false);
});

test('merging into yourself or an unknown student fails safely', () => {
  const { d, cid } = build();
  assert.equal(R.mergeStudents(d, cid, pad(801), pad(801)).ok, false);
  assert.equal(R.mergeStudents(d, cid, pad(801), pad(999)).ok, false);
  assert.equal(R.mergeStudents(d, cid, pad(998), pad(801)).ok, false);
});

test('merging my own duplicate row keeps my index number pointing at the real student', () => {
  let { d, cid } = build();
  d = R.setSelfIndex(d, pad(701)).db;
  const r = R.mergeStudents(d, cid, pad(701), pad(805));
  assert.equal(r.db.selfStudentId, pad(805));
  assert.equal(r.db.selfIndex, pad(805));
});

test('bulk delete hides the students but keeps their results', () => {
  const { d, cid } = build();
  const r = R.removeStudents(d, cid, [pad(9031), pad(701)]);
  assert.equal(r.removed.length, 2);
  assert.equal(R.classStudents(r.db, cid).some((s) => s.id === pad(9031)), false);
});

test('dismissing a finding hides it; restoring brings it back; backups keep it', () => {
  const { d, cid } = build();
  const key = DC.analyzeIds(d, cid).issues.find((x) => x.studentId === pad(9031)).key;
  const dis = R.setDismissed(d, [key]).db;
  const a = DC.analyzeIds(dis, cid);
  assert.equal(a.issues.some((x) => x.studentId === pad(9031)), false);
  assert.equal(a.dismissed, 1);
  const back = R.parseBackup(R.exportDb(dis));
  assert.equal(DC.analyzeIds(back.db, cid).dismissed, 1);
  assert.equal(DC.analyzeIds(R.setDismissed(dis, null).db, cid).issues.some((x) => x.studentId === pad(9031)), true);
  assert.deepEqual(R.parseBackup(R.exportDb(R.emptyDb())).db.dismissed, []);
});

// ---------------------------------------------------------------- results

function messy() {
  const { d, cid } = build({ extra: false });
  const x = structuredClone(d);
  const mine = (id, code) => x.results.find((r) => r.studentId === pad(id) && r.moduleCode === code);
  mine(802, 'ISC 1013').grade = 'Q';           // not a grade
  mine(803, 'ISC 1013').marks = 140;           // marks out of range
  mine(804, 'ISC 1022').grade = 'E';           // A-level marks, E grade
  mine(805, 'ISC 1022').grade = 'B-';          // only one step off (62 marks suggest B): fine, ranges are advisory
  mine(806, 'ISC 1032').deleted = true;        // missing result
  x.results.push({ ...mine(807, 'ISC 1013'), id: 'dup1' }); // same module/exam/attempt twice
  return { d: x, cid };
}

test('messed-up results are found: bad grade, marks out of range, grade far from marks, duplicates, missing', () => {
  const { d, cid } = messy();
  const map = DC.analyzeResults(d, cid);
  const kinds = (id) => (map.get(R.studentKey(pad(id))) || []).map((p) => p.kind);
  assert.deepEqual(kinds(802), ['invalid-grade']);
  assert.ok(kinds(803).includes('marks-range'));
  assert.deepEqual(kinds(804), ['marks-grade']);
  assert.deepEqual(kinds(805), [], 'a one-step difference is not flagged');
  assert.deepEqual(kinds(806), ['missing']);
  assert.deepEqual(kinds(807), ['duplicate']);
  assert.equal(map.has(R.studentKey(pad(801))), false);
  assert.deepEqual(DC.summarizeResults(map), { students: 4, hintsOnly: 1 });
});

test('missing is only a hint when most of the class has the module', () => {
  const { d, cid } = messy();
  const sev = DC.analyzeResults(d, cid).get(R.studentKey(pad(806)))[0].severity;
  assert.equal(sev, 'info');
});

test('studentSheet lists every module with the problems attached', () => {
  const { d, cid } = messy();
  const sheet = DC.studentSheet(d, cid, pad(806));
  assert.equal(sheet.rows.length, 3);
  assert.equal(sheet.rows.find((r) => r.module.code === 'ISC 1032').missing.kind, 'missing');
  assert.equal(sheet.errors, 0);
  const bad = DC.studentSheet(d, cid, pad(802));
  assert.equal(bad.rows.find((r) => r.module.code === 'ISC 1013').results[0].problems[0].kind, 'invalid-grade');
});

// ---------------------------------------------------------------- the tab's buttons (stubbed DOM)

async function mountTab(d) {
  const store = new Map([['unidesk.results.v1', JSON.stringify(d)]]);
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.window = { confirm: () => true, open() {} };
  const page = await import(`../public/unidesk/results-page.js?t=${Math.random()}`);
  const toasts = [];
  const ctx = {
    esc: (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]),
    toast: (m, k) => toasts.push([m, k]), renderHeading: () => '', profile: { degree: 'BICT' }, zip: {},
    modules: () => MODULES.map((m, i) => ({ id: `m${i}`, ...m, credits: '' })),
    rerender: () => { html = page.renderResultsPage(ctx); }, goResults() {},
  };
  let html = '';
  page._test.setTab('check');
  html = page.renderResultsPage(ctx);
  const root = { onclick: null, onchange: null, querySelector: () => null, querySelectorAll: () => [] };
  page.mountResultsPage(root, ctx);
  const saved = () => JSON.parse(store.get('unidesk.results.v1'));
  const click = (act, tr, extra = {}) => root.onclick({ target: { closest: (s) => (s === '[data-tab]' ? null : { dataset: { act, ...extra }, closest: () => tr }) } });
  return { html: () => html, saved, click, toasts, root };
}

test('the Data check tab shows the pattern, the wrong IDs and their suggestions', async () => {
  const { d } = build();
  const t = await mountTab(d);
  const h = t.html();
  assert.match(h, /ICT\/25\/###/);
  assert.match(h, /Student IDs that do not fit/);
  assert.match(h, /ICT\/25\/635/);
  assert.match(h, /ICT\/25\/835 · /);
  assert.match(h, /Check and correct one student/);
});

test('Fix button renames/merges and Delete button removes (stubbed click)', async () => {
  const { d, cid } = build();
  const t = await mountTab(d);
  const row = (sid, to) => ({ dataset: { sid, ckRow: `${R.studentKey(sid)}:x` }, querySelector: (s) => (s === '[data-ck-custom]' ? { value: to } : s === '[data-ck-pick]' ? null : null) });
  await t.click('ck-fix', row(pad(635), pad(850)));
  let s = t.saved();
  assert.equal(s.students.some((x) => x.id === pad(635)), false, 'the old ID is gone after the rename');
  assert.ok(s.students.some((x) => x.id === pad(850)));
  assert.equal(s.results.filter((r) => !r.deleted && r.studentId === pad(850)).length, 2);
  await t.click('ck-del', row(pad(9031), ''));
  s = t.saved();
  assert.equal(s.students.find((x) => x.id === pad(9031)).removed, true);
  assert.equal(cid, s.activeClassId);
});

test('saving a corrected grade/marks and adding a missing result work from the tab', async () => {
  const { d } = messy();
  const t = await mountTab(d);
  const field = (v) => ({ value: v });
  const tr = (vals) => ({ querySelector: (s) => { const m = /data-e="(\w+)"/.exec(s); return m && m[1] in vals ? field(vals[m[1]]) : null; } });
  const id = t.saved().results.find((r) => r.studentId === pad(802) && r.moduleCode === 'ISC 1013').id;
  await t.click('ck-save-result', tr({ grade: 'A', marks: '80', ca: '', esa: '', reason: 'sheet says A' }), { id });
  const fixed = t.saved().results.find((r) => r.id === id);
  assert.equal(fixed.grade, 'A');
  assert.equal(fixed.marks, 80);
  assert.equal(fixed.history.at(-1).reason, 'sheet says A');
  t.root.querySelector = (s) => (s === '#ckStudent' ? { value: pad(806) } : null);
  await t.click('ck-add-result', tr({ grade: 'B', marks: '61', ca: '', esa: '' }), { code: 'ISC 1032' });
  const added = t.saved().results.filter((r) => !r.deleted && r.studentId === pad(806) && r.moduleCode === 'ISC 1032');
  assert.equal(added.length, 1);
  assert.equal(added[0].grade, 'B');
});
