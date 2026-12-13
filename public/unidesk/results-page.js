/**
 * results-page.js
 * ---------------------------------------------------------------------------
 * The "Results & Rankings" screen. It only draws and wires events; every calculation lives in
 * gpa-rules.js / ranking-rules.js / results-db.js (all unit tested).
 *
 * PRIVACY: classmates' names, IDs and results are kept under their OWN storage key
 * (unidesk.results.v1) and original documents in their own IndexedDB. They are NOT part of the normal
 * UniDesk state, so cloud sync and the standard UniDesk backup never carry them. Use this page's
 * own Backup button when you want a copy.
 *
 * app.js calls: renderResultsPage(ctx) -> html string, then mountResultsPage(root, ctx).
 */
import { POLICY, formatGpa, normalizeGrade, suggestGradeForMarks } from './gpa-rules.js';
import { personalPosition } from './ranking-rules.js';
import * as R from './results-db.js';
import { parseCsv, rosterFromTable, resultsFromTable, readXlsx, resultsFromLines, buildReview, confirmedRows } from './results-import.js';
import { semesterRankingPdf, moduleRankingPdf, studentReportPdf, historyPdf } from './ranking-pdf.js';

const KEY = 'unidesk.results.v1';
const TABS = [['dashboard', 'Dashboard'], ['rankings', 'Rankings'], ['add', 'Add results'], ['import', 'Import'], ['class', 'Class & modules'], ['history', 'History'], ['rules', 'Rules & backup']];
const ui = { editStu: null, editMod: null, tab: 'dashboard', year: null, sem: null, modCode: null, review: null, editId: null, rosterPreview: null, problems: null };
let db = null;

// ------------------------------------------------------------ storage (own key, own IndexedDB for original documents)

function load() {
  if (db) return db;
  try { const raw = localStorage.getItem(KEY); const p = raw ? R.parseBackup(JSON.stringify({ app: 'unidesk-results', db: JSON.parse(raw) })) : null; db = p && p.ok ? p.db : R.emptyDb(); } catch { db = R.emptyDb(); }
  return db;
}
function persist(ctx) {
  try { localStorage.setItem(KEY, JSON.stringify(db)); return true; } catch { ctx.toast('Browser storage is full. Download a results backup and remove old data.', 'error'); return false; }
}
function openDocs() { return new Promise((res, rej) => { const q = indexedDB.open('unidesk-results-docs', 1); q.onupgradeneeded = () => q.result.createObjectStore('docs', { keyPath: 'id' }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function keepDoc(id, file) { const d = await openDocs(); await new Promise((res, rej) => { const tx = d.transaction('docs', 'readwrite'); tx.objectStore('docs').put({ id, name: file.name, type: file.type, at: new Date().toISOString(), blob: file }); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
async function readDoc(id) { const d = await openDocs(); return new Promise((res, rej) => { const q = d.transaction('docs').objectStore('docs').get(id); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }

/** Save a changed database and refresh every ranking. `trigger` is written into ranking history. */
function commit(ctx, next, trigger, classId) {
  let d = next;
  if (classId) d = R.recalculate(d, classId, { trigger }).db;
  db = d;
  if (persist(ctx)) ctx.rerender();
}

// ------------------------------------------------------------ small helpers

const clsOf = () => load().classes.find((c) => c.id === load().activeClassId) || null;
const selfOf = (cid) => load().students.find((s) => s.classId === cid && R.studentKey(s.id) === R.studentKey(load().selfStudentId) && !s.removed) || null;
const gradeOptions = (sel = '') => ['<option value="">Grade</option>', ...POLICY.grades.map((g) => g.grade), ...POLICY.statusGrades.map((g) => g.grade)].map((g, i) => (i === 0 ? g : `<option ${g === sel ? 'selected' : ''}>${g}</option>`)).join('');
const pill = (text, tone = 'gray') => `<span class="status-pill ${tone}">${text}</span>`;
const statusPill = (st) => (st === 'final' ? pill('Final', 'green') : st === 'provisional' ? pill('Provisional', 'orange') : pill('No results', 'gray'));
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

function pickSemester(cid) {
  const sems = R.semestersOf(load(), cid);
  if (!sems.length) return null;
  const hit = sems.find((s) => s.year === ui.year && s.semester === ui.sem) || sems.find((s) => R.computeSemester(load(), cid, s.year, s.semester).ranking.status !== 'no-results') || sems[0];
  ui.year = hit.year; ui.sem = hit.semester;
  return hit;
}

function lineChart(points, { min, max, invert = false, fmt = (v) => v }) {
  const data = points.filter((p) => p.value !== null && p.value !== undefined);
  if (data.length < 1) return '<div class="empty-state"><p>Not enough updates yet. The chart appears after your first results.</p></div>';
  const w = 520, h = 170, pl = 38, pr = 14, pt = 14, pb = 30;
  const lo = min ?? Math.min(...data.map((d) => d.value)), hi = max ?? Math.max(...data.map((d) => d.value));
  const span = hi - lo || 1;
  const x = (i) => pl + (data.length === 1 ? (w - pl - pr) / 2 : (i * (w - pl - pr)) / (data.length - 1));
  const y = (v) => { const t = (v - lo) / span; return pt + (invert ? t : 1 - t) * (h - pt - pb); };
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(d.value).toFixed(1)}`).join(' ');
  const ticks = [lo, (lo + hi) / 2, hi].map((v) => `<line x1="${pl}" x2="${w - pr}" y1="${y(v)}" y2="${y(v)}" stroke="currentColor" opacity=".12"/><text x="${pl - 6}" y="${y(v) + 4}" text-anchor="end" font-size="10" fill="currentColor" opacity=".7">${fmt(v)}</text>`).join('');
  const dots = data.map((d, i) => `<circle cx="${x(i)}" cy="${y(d.value)}" r="4" fill="var(--blue)"><title>${d.label}: ${fmt(d.value)}</title></circle><text x="${x(i)}" y="${h - 10}" text-anchor="middle" font-size="9.5" fill="currentColor" opacity=".7">${d.short}</text>`).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" style="max-height:200px;color:var(--soft)">${ticks}<path d="${path}" fill="none" stroke="var(--blue)" stroke-width="2.2" stroke-linejoin="round"/>${dots}</svg>`;
}

function download(name, bytes, type = 'application/pdf') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function openBlob(bytes, type = 'application/pdf') { const url = URL.createObjectURL(new Blob([bytes], { type })); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60000); }

// ------------------------------------------------------------ tabs

function viewDashboard(ctx, cls) {
  const { esc } = ctx;
  const sem = pickSemester(cls.id);
  if (!sem) return `<div class="panel"><div class="empty-state"><strong>Add your modules first</strong><p>Open "Class &amp; modules" and add the modules of each semester. Credits come from the last digit of the code (ISC 1013 = 3 credits).</p></div></div>`;
  const d = load(), calc = R.computeSemester(d, cls.id, sem.year, sem.semester);
  const me = selfOf(cls.id);
  const ranking = R.rankingWithMovement(d, calc);
  const pos = me ? personalPosition(ranking, me.id) : null;
  const cg = me ? R.computeCgpa(d, cls.id, me.id) : null;
  const sg = calc.mySgpa;
  const sems = R.semestersOf(d, cls.id).map((s) => `<option value="${s.year}-${s.semester}" ${s.year === sem.year && s.semester === sem.semester ? 'selected' : ''}>Year ${s.year} · Semester ${s.semester}</option>`).join('');
  if (!me) return `<div class="filter-row"><select class="select-small" data-sem>${sems}</select></div><div class="panel"><div class="empty-state"><strong>Choose which student is you</strong><p>Open "Class &amp; modules", find yourself in the class list and press "This is me". Your position is highlighted everywhere after that.</p></div></div>`;
  const myRankText = pos && pos.ranked ? `${ordinal(pos.rank)} of ${pos.total}` : 'Pending';
  const hist = R.myHistory(d, cls.id, sem.year, sem.semester);
  const modRank = (code) => { const mr = calc.moduleRankings.find((m) => m.module.code === code); const row = mr && mr.rows.find((r) => r.id === me.id); return row ? `${ordinal(row.rank)} of ${mr.total}${mr.status === 'provisional' ? '*' : ''}` : '—'; };
  const lines = sg.lines.map((l) => `<tr><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td>${l.credits ?? '—'}</td><td><b>${l.grade || '—'}</b></td><td>${l.gradePoint === null ? '—' : l.gradePoint.toFixed(1)}</td><td>${l.weightedPoints === null ? '—' : l.weightedPoints.toFixed(1)}</td><td>${l.gpaEligible ? 'Yes' : 'No'}</td><td>${({ graded: pill('Counted', 'green'), pending: pill('Pending', 'orange'), excluded: pill('Excluded', 'gray'), 'non-gpa': pill('Non-GPA', 'gray'), exempt: pill('Exempt', 'gray'), 'no-credits': pill('Credits missing', 'red'), 'invalid-grade': pill('Invalid grade', 'red') })[l.status]}</td><td>${modRank(l.code)}</td></tr>`).join('');
  const neighbours = pos && pos.ranked ? `<div class="stack-list">${[...pos.above.map((r) => ['above', r]), ['me', pos.row], ...pos.below.map((r) => ['below', r])].map(([k, r]) => `<div class="list-row" style="${k === 'me' ? 'background:rgba(240,170,40,.16);border-radius:8px;padding:8px' : ''}"><div class="list-main"><strong>${r.rank}${r.tied ? ' (tied)' : ''} · ${esc(r.name)} ${k === 'me' ? '<span class="tag">YOU</span>' : ''}</strong><small>${esc(r.id)}</small></div><div class="list-trailing">${formatGpa(r.rankingGpa)}</div></div>`).join('')}</div><p class="form-help">${pos.gapToNext !== null ? `${formatGpa(pos.gapToNext)} GPA behind the next position.` : 'You are at the top of the table.'}${pos.leadOverNext !== null ? ` ${formatGpa(pos.leadOverNext)} ahead of the next student below.` : ''}</p>` : '<div class="empty-state"><p>Your position appears once you have a result.</p></div>';
  const moveNote = pos && pos.row && pos.row.movement ? `${pos.row.movement > 0 ? '▲ up' : '▼ down'} ${Math.abs(pos.row.movement)} since the previous update` : 'No earlier update to compare with';
  return `
  <div class="filter-row"><select class="select-small" data-sem>${sems}</select> ${statusPill(calc.ranking.status)}<span class="form-help">${esc(calc.ranking.basis)}</span></div>
  <div class="metrics-grid">
    <div class="metric-card"><div class="metric-top">SEMESTER GPA</div><div class="metric-value">${sg.sgpa === null ? '—' : formatGpa(sg.sgpa)}</div><div class="metric-foot">${sg.status === 'final' ? 'Final' : sg.status === 'provisional' ? 'Provisional: results missing' : 'No results yet'}</div></div>
    <div class="metric-card"><div class="metric-top">CLASS RANK</div><div class="metric-value">${myRankText}</div><div class="metric-foot">${esc(moveNote)}${pos && pos.tied ? ' · tied' : ''}</div></div>
    <div class="metric-card"><div class="metric-top">MODULES</div><div class="metric-value">${sg.completedModules}<small style="font-size:14px"> done</small></div><div class="metric-foot">${sg.pendingModules} pending · ${sg.totalCredits} credits counted</div></div>
    <div class="metric-card"><div class="metric-top">CGPA</div><div class="metric-value">${cg && cg.cgpa !== null ? formatGpa(cg.cgpa) : '—'}</div><div class="metric-foot">${cg ? (cg.status === 'final' ? `Final · ${cg.degreeClass || ''}` : cg.status === 'provisional' ? `Provisional · ${cg.semestersWithResults}/${cg.semestersTotal} semesters` : 'No results yet') : ''}</div></div>
  </div>
  <div class="dashboard-grid">
    <section class="panel"><div class="panel-head"><div><div class="panel-title">Module results</div><div class="panel-subtitle">${esc(sg.formula)}</div></div></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Code</th><th>Module</th><th>Credits</th><th>Grade</th><th>GP</th><th>Credits × GP</th><th>GPA module</th><th>Status</th><th>Module rank</th></tr></thead><tbody>${lines}</tbody></table></div>
      <p class="form-help">${sg.status === 'final' ? '' : 'Provisional: this GPA will change when the missing modules arrive. '}${esc(sg.outcome.label)}. * module ranking still provisional.</p></section>
    <section class="panel"><div class="panel-head"><div class="panel-title">My position</div></div>${neighbours}</section>
  </div>
  <div class="two-panels">
    <section class="panel"><div class="panel-head"><div class="panel-title">GPA progression</div></div>${lineChart(hist.map((h, i) => ({ value: h.gpa, label: h.trigger || `Update ${i + 1}`, short: `#${i + 1}` })), { min: 0, max: 4, fmt: (v) => v.toFixed(2) })}</section>
    <section class="panel"><div class="panel-head"><div class="panel-title">Class rank movement</div><div class="panel-subtitle">Higher on the chart = better position</div></div>${lineChart(hist.map((h, i) => ({ value: h.rank, label: h.trigger || `Update ${i + 1}`, short: `#${i + 1}` })), { invert: true, fmt: (v) => Math.round(v) })}</section>
  </div>`;
}

function viewRankings(ctx, cls) {
  const { esc } = ctx;
  const sem = pickSemester(cls.id);
  if (!sem) return '<div class="panel"><div class="empty-state"><p>No modules yet.</p></div></div>';
  const d = load(), calc = R.computeSemester(d, cls.id, sem.year, sem.semester), ranking = R.rankingWithMovement(d, calc);
  const me = selfOf(cls.id);
  const mod = calc.moduleRankings.find((m) => m.module.code === ui.modCode) || calc.moduleRankings[0];
  ui.modCode = mod ? mod.module.code : null;
  const sems = R.semestersOf(d, cls.id).map((s) => `<option value="${s.year}-${s.semester}" ${s.year === sem.year && s.semester === sem.semester ? 'selected' : ''}>Year ${s.year} · Semester ${s.semester}</option>`).join('');
  const mv = (m) => (m === null || m === undefined ? '' : m > 0 ? `<span style="color:var(--green)">▲${m}</span>` : m < 0 ? `<span style="color:var(--red)">▼${-m}</span>` : '–');
  const rowStyle = (id) => (me && id === me.id ? 'style="background:rgba(240,170,40,.18);font-weight:700"' : '');
  const youTag = (id) => (me && id === me.id ? ' <span class="tag">YOU</span>' : '');
  const semRows = ranking.rows.map((r) => `<tr ${rowStyle(r.id)}><td>${r.ranked ? (r.tied ? '=' : '') + r.rank : '—'}</td><td>${esc(r.id)}</td><td>${esc(r.name)}${youTag(r.id)}</td><td>${formatGpa(r.sgpa)}</td><td>${r.ranked ? formatGpa(r.rankingGpa) : '—'}</td><td>${r.completedModules}/${r.completedModules + r.pendingModules}</td><td>${r.credits || 0}</td><td>${r.status === 'final' ? pill('Final', 'green') : r.ranked ? pill('Provisional', 'orange') : pill('Pending', 'gray')}</td><td>${mv(r.movement)}</td></tr>`).join('');
  const modRows = mod ? mod.rows.map((r) => `<tr ${rowStyle(r.id)}><td>${r.tied ? '=' : ''}${r.rank}</td><td>${esc(r.id)}</td><td>${esc(r.name)}${youTag(r.id)}</td><td>${r.marks ?? '—'}</td><td>${r.grade}</td><td>${r.gradePoint.toFixed(1)}</td></tr>`).join('') : '';
  const myMod = mod && me ? mod.rows.find((r) => r.id === me.id) : null;
  return `
  <div class="filter-row"><select class="select-small" data-sem>${sems}</select> ${statusPill(ranking.status)} <button class="button button-primary" data-act="pdf-sem">Export class ranking PDF</button><button class="button button-secondary" data-act="print-sem">Print</button></div>
  <p class="form-help">${esc(ranking.basis)} Ranking GPA = the GPA used to order students (same as Semester GPA once everyone is complete). Ties: equal GPA = equal rank (not confirmed by the handbook, change under Rules).</p>
  <div class="table-wrap"><table class="data-table"><thead><tr><th>Rank</th><th>Student ID</th><th>Name</th><th>Semester GPA</th><th>Ranking GPA</th><th>Modules</th><th>Credits</th><th>Status</th><th>Move</th></tr></thead><tbody>${semRows || '<tr><td colspan="9">No students yet.</td></tr>'}</tbody></table></div>
  <div class="panel-head" style="margin-top:22px"><div><div class="panel-title">Module ranking</div><div class="panel-subtitle">${mod ? `Ranked by ${mod.basis === 'marks' ? 'marks' : 'grade order'} · ${mod.total} ranked · ${mod.pending} without a result${mod.note ? ' · ' + esc(mod.note) : ''}` : ''}</div></div>
    <div class="filter-row" style="margin:0"><select class="select-small" data-mod>${calc.moduleRankings.map((m) => `<option ${m.module.code === ui.modCode ? 'selected' : ''} value="${esc(m.module.code)}">${esc(m.module.code)} · ${esc(m.module.name)}</option>`).join('')}</select><button class="button button-secondary" data-act="pdf-mod">Export module PDF</button></div></div>
  ${myMod ? `<p><b>My module ranking: ${ordinal(myMod.rank)} out of ${mod.total} students.</b> ${mod.status === 'provisional' ? '(provisional)' : ''}</p>` : '<p class="form-help">You have no ranked result in this module yet.</p>'}
  <div class="table-wrap"><table class="data-table"><thead><tr><th>Rank</th><th>Student ID</th><th>Name</th><th>Marks</th><th>Grade</th><th>Grade point</th></tr></thead><tbody>${modRows || '<tr><td colspan="6">No results for this module yet.</td></tr>'}</tbody></table></div>
  <div class="filter-row" style="margin-top:16px"><button class="button button-secondary" data-act="pdf-me">Export my academic report</button></div>`;
}

function viewAdd(ctx, cls) {
  const { esc } = ctx;
  const d = load(), sems = R.semestersOf(d, cls.id);
  if (!sems.length) return '<div class="panel"><div class="empty-state"><strong>Add modules first</strong><p>Results are entered against a module. Open "Class &amp; modules".</p></div></div>';
  const sem = pickSemester(cls.id);
  const mods = R.classModules(d, cls.id, sem.year, sem.semester);
  if (!mods.some((m) => m.code === ui.modCode)) ui.modCode = mods[0].code;
  const students = R.classStudents(d, cls.id);
  const semOpts = sems.map((s) => `<option value="${s.year}-${s.semester}" ${s.year === sem.year && s.semester === sem.semester ? 'selected' : ''}>Year ${s.year} · Semester ${s.semester}${s.year < Math.max(...sems.map((x) => x.year)) ? ' (earlier)' : ''}</option>`).join('');
  const saved = d.results.filter((r) => r.classId === cls.id && !r.deleted && moduleMatches(r.moduleCode, ui.modCode)).sort((a, b) => a.studentId.localeCompare(b.studentId));
  const nameOf = (id) => students.find((s) => R.studentKey(s.id) === R.studentKey(id))?.name || '';
  const problems = ui.problems ? `<div class="panel" style="border-color:var(--red)"><b>Nothing was saved.</b><ul>${ui.problems.map((p) => `<li>Row ${p.index + 1}${p.row.studentId ? ` (${esc(p.row.studentId)})` : ''}: ${p.errors.map((e) => esc(e.message)).join(' ')}</li>`).join('')}</ul></div>` : '';
  const rows = saved.map((r) => (ui.editId === r.id ? `<tr><td>${esc(r.studentId)}</td><td>${esc(nameOf(r.studentId))}</td><td><select class="select-small" data-e="grade">${gradeOptions(r.grade)}</select></td><td><input class="filter-input" style="min-width:70px;width:80px" data-e="marks" value="${r.marks ?? ''}"></td><td><input class="filter-input" style="min-width:140px" data-e="reason" placeholder="Reason for change"></td><td class="row-actions"><button class="button button-primary" data-act="edit-save" data-id="${r.id}">Save</button><button class="button button-quiet" data-act="edit-cancel">Cancel</button></td></tr>`
    : `<tr><td>${esc(r.studentId)}</td><td>${esc(nameOf(r.studentId))}</td><td><b>${r.grade}</b></td><td>${r.marks ?? '—'}</td><td>${esc(r.examType)} · attempt ${r.attempt}${r.date ? ' · ' + r.date : ''}${r.history.length ? ` · ${pill('edited ' + r.history.length + '×', 'gray')}` : ''}</td><td class="row-actions"><button data-act="edit" data-id="${r.id}" title="Edit">✎</button><button data-act="del" data-id="${r.id}" title="Delete (kept in audit log)">🗑</button></td></tr>`)).join('');
  return `${problems}
  <div class="panel"><div class="panel-head"><div><div class="panel-title">Add examination results</div><div class="panel-subtitle">Pick an earlier semester to add historical results. Rankings and GPA update automatically for everyone.</div></div></div>
    <div class="form-grid">
      <div class="form-field"><label>Semester</label><select data-sem>${semOpts}</select></div>
      <div class="form-field"><label>Module</label><select data-mod>${mods.map((m) => `<option value="${esc(m.code)}" ${m.code === ui.modCode ? 'selected' : ''}>${esc(m.code)} · ${esc(m.name)} (${m.credits} cr${m.gpa === false ? ', non-GPA' : ''})</option>`).join('')}</select></div>
      <div class="form-field"><label>Examination type</label><select id="rExamType">${R.EXAM_TYPES.map((t) => `<option>${t}</option>`).join('')}</select></div>
      <div class="form-field"><label>Examination name (optional)</label><input id="rExamName" placeholder="e.g. End semester, Repeat 2025"></div>
      <div class="form-field"><label>Examination date</label><input id="rDate" type="date"></div>
      <div class="form-field"><label>Attempt</label><input id="rAttempt" type="number" min="1" max="9" value="1"></div>
      <div class="form-field"><label>Student</label><select id="rStudent">${students.map((s) => `<option value="${esc(s.id)}" ${selfOf(cls.id) && s.id === selfOf(cls.id).id ? 'selected' : ''}>${esc(s.id)} · ${esc(s.name)}</option>`).join('')}</select></div>
      <div class="form-field"><label>Grade (required)</label><select id="rGrade">${gradeOptions()}</select></div>
      <div class="form-field"><label>Final marks (optional)</label><input id="rMarks" type="number" min="0" max="100" step="0.01"><span class="form-help" id="rGuide">Marks never become a grade automatically.</span></div>
      <div class="form-field"><label>CA marks (optional)</label><input id="rCa" type="number" min="0" max="100" step="0.01"></div>
      <div class="form-field"><label>ESA marks (optional)</label><input id="rEsa" type="number" min="0" max="100" step="0.01"></div>
    </div>
    <div class="filter-row" style="margin-top:12px"><button class="button button-primary" data-act="add-one">Save result</button></div></div>
  <div class="panel" style="margin-top:14px"><div class="panel-head"><div><div class="panel-title">Bulk entry for this module</div><div class="panel-subtitle">One student per line: <code>student id, grade, marks(optional)</code>. Uses the module, exam type, date and attempt above. If any line is wrong, nothing is saved.</div></div></div>
    <textarea id="bulk" class="filter-input" style="width:100%;min-height:110px;padding:10px" placeholder="T/001, A, 78&#10;T/002, B+"></textarea>
    <div class="filter-row" style="margin-top:10px"><button class="button button-primary" data-act="add-bulk">Save all lines</button></div></div>
  <div class="panel" style="margin-top:14px"><div class="panel-head"><div class="panel-title">Saved results · ${esc(ui.modCode)}</div></div>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>ID</th><th>Name</th><th>Grade</th><th>Marks</th><th>Details</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6">No results for this module yet.</td></tr>'}</tbody></table></div></div>`;
}
const moduleMatches = (a, b) => String(a || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === String(b || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function viewImport(ctx, cls) {
  const { esc } = ctx;
  const d = load(), sem = pickSemester(cls.id);
  const mods = d.modules.filter((m) => m.classId === cls.id);
  const rv = ui.review;
  const head = `<div class="panel"><div class="panel-head"><div><div class="panel-title">Import results from a document</div><div class="panel-subtitle">PDF (text), CSV or Excel (.xlsx). Everything is read on this computer. Nothing is saved until you confirm below.</div></div></div>
    <div class="form-grid"><div class="form-field"><label>Module in this document (used when a row has no module code)</label><select id="impModule"><option value="">Detect from the document</option>${mods.map((m) => `<option value="${esc(m.code)}" ${rv && rv.moduleCode === m.code ? 'selected' : ''}>${esc(m.code)} · ${esc(m.name)}</option>`).join('')}</select></div>
    <div class="form-field"><label>File</label><input id="impFile" type="file" accept=".pdf,.csv,.txt,.xlsx,image/*"></div></div>
    <p class="form-help">Photos and scanned images need OCR, which is not included in this version. Use the PDF/CSV/Excel version of the result sheet, or enter the results by hand.</p></div>`;
  if (!rv) return head;
  const students = R.classStudents(d, cls.id);
  const rows = rv.rows.map((r) => {
    const tone = { ok: 'green', check: 'orange', unmatched: 'red', missing: 'red', duplicate: 'gray', invalid: 'red' }[r.status];
    const blocked = ['unmatched', 'invalid', 'duplicate', 'missing'].includes(r.status);
    return `<tr data-i="${r.index}"><td><input type="checkbox" data-pick="${r.index}" ${rv.picked.has(r.index) && !blocked ? 'checked' : ''} ${blocked ? 'disabled' : ''}></td>
      <td>${pill(r.status, tone)}</td>
      <td><select class="select-small" data-f="matchedStudentId" data-i="${r.index}"><option value="">— no student —</option>${students.map((s) => `<option value="${esc(s.id)}" ${s.id === r.matchedStudentId ? 'selected' : ''}>${esc(s.id)} · ${esc(s.name)}</option>`).join('')}</select><div class="form-help">${esc(r.studentId || '')} ${esc(r.studentName || '')}</div></td>
      <td><input class="filter-input" style="min-width:90px;width:100px" data-f="moduleCode" data-i="${r.index}" value="${esc(r.moduleCode || '')}"></td>
      <td><input class="filter-input" style="min-width:56px;width:64px" data-f="grade" data-i="${r.index}" value="${esc(r.grade || '')}"></td>
      <td><input class="filter-input" style="min-width:56px;width:64px" data-f="marks" data-i="${r.index}" value="${esc(r.marks ?? '')}"></td>
      <td>${r.confidence !== undefined ? Math.round(r.confidence * 100) + '%' : ''}</td>
      <td class="form-help">${esc(r.sourceText || '')}${r.flags.length ? '<br>' + r.flags.map((f) => '⚠ ' + esc(f)).join('<br>') : ''}</td></tr>`;
  }).join('');
  const count = (s) => rv.rows.filter((r) => r.status === s).length;
  return `${head}<div class="panel" style="margin-top:14px"><div class="panel-head"><div><div class="panel-title">Review: ${esc(rv.fileName)}</div><div class="panel-subtitle">${rv.rows.length} rows · ${count('ok')} ready · ${count('check')} to check · ${count('unmatched')} unmatched · ${count('missing') + count('invalid')} incomplete · ${count('duplicate')} duplicates</div></div>
    <div class="filter-row" style="margin:0"><button class="button button-secondary" data-act="open-original">Open original document</button><button class="button button-primary" data-act="import-save">Save confirmed rows</button><button class="button button-quiet" data-act="import-cancel">Discard</button></div></div>
    <p class="form-help">Fix the student, module, grade or marks in the boxes (the row is re-checked when you leave a box). Only ticked rows are saved. Unmatched, incomplete and duplicate rows cannot be ticked.</p>
    <div class="table-wrap"><table class="data-table"><thead><tr><th></th><th>Status</th><th>Student (matched by ID)</th><th>Module</th><th>Grade</th><th>Marks</th><th>Conf.</th><th>Original text / notes</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function viewClass(ctx, cls) {
  const { esc } = ctx;
  const d = load(), students = R.classStudents(d, cls.id), me = selfOf(cls.id), mods = d.modules.filter((m) => m.classId === cls.id).sort((a, b) => a.year - b.year || a.semester - b.semester || a.code.localeCompare(b.code));
  const stuRows = students.map((s) => `<tr ${me && s.id === me.id ? 'style="background:rgba(240,170,40,.16)"' : ''}><td>${esc(s.id)}</td><td>${esc(s.name)} ${me && s.id === me.id ? '<span class="tag">YOU</span>' : ''}</td><td class="row-actions"><button data-act="me" data-id="${esc(s.id)}" title="This is me">⭐</button><button data-act="stu-edit" data-id="${esc(s.id)}" title="Edit">✎</button><button data-act="stu-del" data-id="${esc(s.id)}" title="Remove (results are kept)">🗑</button></td></tr>`).join('');
  const modRows = mods.map((m) => `<tr><td>Y${m.year} S${m.semester}</td><td>${esc(m.code)}</td><td>${esc(m.name)}</td><td>${m.credits}</td><td>${m.exempt ? 'Exempt' : m.gpa === false ? 'No' : 'Yes'}</td><td class="row-actions"><button data-act="mod-edit" data-code="${esc(m.code)}" title="Edit">✎</button></td></tr>`).join('');
  const others = d.classes.length > 1 ? `<select class="select-small" data-class>${d.classes.map((c) => `<option value="${c.id}" ${c.id === cls.id ? 'selected' : ''}>${esc(c.program)} · ${esc(c.batch)}</option>`).join('')}</select>` : '';
  return `
  <div class="filter-row"><b>${esc(cls.program)} · batch ${esc(cls.batch)}</b> ${others}<button class="button button-quiet" data-act="new-class">＋ New degree / batch</button></div>
  <div class="two-panels">
  <section class="panel"><div class="panel-head"><div class="panel-title">Class list · ${students.length} students</div></div>
    <div class="form-grid"><div class="form-field"><label>Student ID</label><input id="sId"></div><div class="form-field"><label>Name</label><input id="sName"></div></div>
    <div class="filter-row" style="margin-top:10px"><button class="button button-primary" data-act="stu-add">${ui.editStu ? 'Save student' : 'Add student'}</button>${ui.editStu ? '<button class="button button-quiet" data-act="stu-cancel">Cancel</button>' : ''}</div>
    <div class="form-field" style="margin-top:12px"><label>Import class list (CSV or Excel with "Student ID" and "Name" columns)</label><input id="rosterFile" type="file" accept=".csv,.txt,.xlsx"></div>
    ${ui.rosterPreview ? `<div class="panel" style="margin-top:10px"><b>${ui.rosterPreview.rows.length} students found</b>${ui.rosterPreview.problems.length ? `<ul>${ui.rosterPreview.problems.slice(0, 8).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}<div class="filter-row"><button class="button button-primary" data-act="roster-save">Import these students</button><button class="button button-quiet" data-act="roster-cancel">Cancel</button></div><p class="form-help">Existing IDs are skipped, never overwritten.</p></div>` : ''}
    <div class="table-wrap" style="margin-top:12px;max-height:380px"><table class="data-table"><thead><tr><th>ID</th><th>Name</th><th></th></tr></thead><tbody>${stuRows || '<tr><td colspan="3">No students yet.</td></tr>'}</tbody></table></div></section>
  <section class="panel"><div class="panel-head"><div class="panel-title">Modules · ${mods.length}</div></div>
    <div class="form-grid"><div class="form-field"><label>Module code</label><input id="mCode" placeholder="ISC 1013" value="${esc(ui.editMod?.code || '')}"></div><div class="form-field"><label>Name</label><input id="mName" value="${esc(ui.editMod?.name || '')}"></div>
    <div class="form-field"><label>Year</label><select id="mYear">${[1, 2, 3, 4].map((y) => `<option ${ui.editMod?.year === y ? 'selected' : ''}>${y}</option>`).join('')}</select></div><div class="form-field"><label>Semester</label><select id="mSem"><option ${ui.editMod?.semester === 1 ? 'selected' : ''}>1</option><option ${ui.editMod?.semester === 2 ? 'selected' : ''}>2</option></select></div>
    <div class="form-field"><label>Credits (blank = last digit of code)</label><input id="mCredits" type="number" min="1" max="9" value="${ui.editMod?.credits ?? ''}"></div>
    <div class="form-field"><label>Counts in GPA?</label><select id="mGpa"><option value="yes" ${ui.editMod?.gpa === false ? '' : 'selected'}>Yes (GPA module)</option><option value="no" ${ui.editMod?.gpa === false ? 'selected' : ''}>No (non-GPA module)</option><option value="exempt" ${ui.editMod?.exempt ? 'selected' : ''}>Exempted</option></select></div></div>
    <div class="filter-row" style="margin-top:10px"><button class="button button-primary" data-act="mod-save">${ui.editMod ? 'Save module' : 'Add module'}</button></div>
    <div class="table-wrap" style="margin-top:12px;max-height:380px"><table class="data-table"><thead><tr><th>Sem</th><th>Code</th><th>Name</th><th>Cr</th><th>GPA</th><th></th></tr></thead><tbody>${modRows || '<tr><td colspan="6">No modules yet.</td></tr>'}</tbody></table></div></section></div>`;
}

function viewHistory(ctx, cls) {
  const { esc } = ctx;
  const sem = pickSemester(cls.id);
  if (!sem) return '<div class="panel"><div class="empty-state"><p>No modules yet.</p></div></div>';
  const d = load(), hist = R.myHistory(d, cls.id, sem.year, sem.semester);
  const sems = R.semestersOf(d, cls.id).map((s) => `<option value="${s.year}-${s.semester}" ${s.year === sem.year && s.semester === sem.semester ? 'selected' : ''}>Year ${s.year} · Semester ${s.semester}</option>`).join('');
  const rows = hist.map((h) => `<tr><td>${esc(h.at.slice(0, 16).replace('T', ' '))}</td><td>${esc(h.trigger || 'Results updated')}</td><td>${h.completedModules ?? '—'}</td><td>${h.gpa === null || h.gpa === undefined ? 'Pending' : formatGpa(h.gpa)}</td><td>${h.rank ? `${ordinal(h.rank)} of ${h.total}` : 'Pending'}</td><td>${statusPill(h.status)}</td></tr>`).join('');
  return `<div class="filter-row"><select class="select-small" data-sem>${sems}</select><button class="button button-secondary" data-act="pdf-hist">Export history PDF</button></div>
  <div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Update</th><th>Modules</th><th>GPA</th><th>Class rank</th><th>Status</th></tr></thead><tbody>${rows || '<tr><td colspan="6">History starts after your first saved result. Values here come only from real records.</td></tr>'}</tbody></table></div>`;
}

function viewRules(ctx) {
  const { esc } = ctx;
  const d = load(), u = POLICY.unspecified;
  const audit = [...d.audit].reverse().slice(0, 40).map((a) => `<tr><td>${esc(a.at.slice(0, 16).replace('T', ' '))}</td><td>${esc(a.action)}</td><td>${esc(a.entity)}</td><td>${esc(String(a.entityId))}</td><td class="form-help">${esc(a.note || '')}</td></tr>`).join('');
  return `<div class="two-panels">
  <section class="panel"><div class="panel-title">Official grading rules (handbook)</div>
    <div class="table-wrap" style="margin-top:10px"><table class="data-table"><thead><tr><th>Grade</th><th>Grade point</th><th>Marks guideline</th><th>Description</th></tr></thead><tbody>${POLICY.grades.map((g, i) => `<tr><td><b>${g.grade}</b></td><td>${g.point.toFixed(1)}</td><td>${g.min}${i === 0 ? ' and above' : i === POLICY.grades.length - 1 ? ' to 34' : '+'}</td><td>${g.description}</td></tr>`).join('')}</tbody></table></div>
    <p class="form-help">SGPA = Σ(Ci × GPi) / ΣCi over registered GPA modules. N (concession) and W (withdrawn) are excluded; E (CA &amp; ESA / CA / ESA) count as 0.0. Pass marks: CA ≥ ${POLICY.passMarks.CA} (grade C-), ESA ≥ ${POLICY.passMarks.ESA} (grade D). Marks ranges are examiner guidelines only; the awarded grade is always what you enter.</p>
    <p class="form-help">Semester completed successfully only with SGPA ≥ 2.00, no E grade, and at most three grades at C- or D. Classes (CGPA): First ≥ 3.70, Second Upper ≥ 3.30, Second Lower ≥ 3.00, Pass ≥ 2.00.</p></section>
  <section class="panel"><div class="panel-title">Not defined in the handbook pages</div><p class="form-help">These were not in the pages you supplied, so they are configurable and marked as needing your confirmation.</p>
    <div class="form-grid" style="margin-top:8px">
      <div class="form-field"><label>Ties in a ranking ${pill('unconfirmed', 'orange')}</label><select data-set="tieRule">${['competition', 'dense'].map((v) => `<option value="${v}" ${d.settings.tieRule === v ? 'selected' : ''}>${v === 'competition' ? 'Equal rank, next rank skipped (1, 2, 2, 4)' : 'Equal rank, no skipping (1, 2, 2, 3)'}</option>`).join('')}</select></div>
      <div class="form-field"><label>Repeated module: which attempt counts ${pill('unconfirmed', 'orange')}</label><select data-set="repeatAttemptRule"><option value="latest" ${d.settings.repeatAttemptRule === 'latest' ? 'selected' : ''}>Latest attempt</option><option value="best" ${d.settings.repeatAttemptRule === 'best' ? 'selected' : ''}>Best attempt</option></select></div>
      <div class="form-field"><label>Repeat attempt grade cap ${pill('unconfirmed', 'orange')}</label><select data-set="repeatGradeCap"><option value="" ${!d.settings.repeatGradeCap ? 'selected' : ''}>No cap (use the awarded grade)</option><option value="C" ${d.settings.repeatGradeCap === 'C' ? 'selected' : ''}>Cap at C</option></select></div>
      <div class="form-field"><label>Displayed decimals</label><input disabled value="${u.displayDecimals.value} (full precision kept; rounding half-up for display)"></div></div></section></div>
  <section class="panel" style="margin-top:14px"><div class="panel-title">Backup &amp; restore</div><p class="form-help">This data is kept separate from the normal UniDesk backup and from cloud sync. Keep backups private; they contain classmates' names, IDs and results. Do not put them in Git.</p>
    <div class="filter-row"><button class="button button-secondary" data-act="backup">Download results backup</button><label class="button button-quiet" style="cursor:pointer">Restore from backup<input id="restoreFile" type="file" accept=".json" hidden></label></div></section>
  <section class="panel" style="margin-top:14px"><div class="panel-title">Audit log (latest 40)</div><div class="table-wrap" style="margin-top:8px;max-height:320px"><table class="data-table"><thead><tr><th>When</th><th>Action</th><th>Type</th><th>Item</th><th>Note</th></tr></thead><tbody>${audit || '<tr><td colspan="5">Nothing yet.</td></tr>'}</tbody></table></div></section>`;
}

function viewSetup(ctx) {
  const { esc } = ctx;
  return `<div class="panel"><div class="panel-head"><div><div class="panel-title">Set up your class</div><div class="panel-subtitle">One degree program and batch to start. You can add more later.</div></div></div>
  <div class="form-grid"><div class="form-field"><label>Degree program</label><input id="cProgram" value="${esc(ctx.profile?.degree || '')}"></div><div class="form-field"><label>Academic batch</label><input id="cBatch" placeholder="e.g. 2023/2024"></div>
  <div class="form-field"><label>University (optional)</label><input id="cUni" value="${esc(ctx.profile?.university || '')}"></div><div class="form-field"><label>Faculty (optional)</label><input id="cFac" value="${esc(ctx.profile?.faculty || '')}"></div></div>
  <div class="filter-row" style="margin-top:12px"><button class="button button-primary" data-act="class-save">Create class</button></div>
  <p class="form-help">Next: add your modules, import the class list, then mark which student is you. No student or result data is built into UniDesk.</p></div>`;
}

// ------------------------------------------------------------ public API

export function renderResultsPage(ctx) {
  load();
  const cls = clsOf();
  const body = !cls ? viewSetup(ctx) : { dashboard: viewDashboard, rankings: viewRankings, add: viewAdd, import: viewImport, class: viewClass, history: viewHistory, rules: (c) => viewRules(c) }[ui.tab](ctx, cls);
  const tabs = cls ? `<div class="tabs">${TABS.map(([k, l]) => `<button class="tab-btn ${ui.tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>` : '';
  return `${ctx.renderHeading('ACADEMICS', 'Results &amp; Rankings', 'Official GPA, module ranks and your class position, recalculated automatically.', '')}${tabs}<div id="resultsBody">${body}</div>`;
}

export function mountResultsPage(root, ctx) {
  const { toast } = ctx;
  const cls = clsOf();
  const $ = (s) => root.querySelector(s);
  const val = (id) => ($(id) ? $(id).value : '');
  const reload = () => ctx.rerender();
  const now = () => new Date().toISOString();

  root.onchange = async (e) => {
    const t = e.target;
    if (t.matches('[data-sem]')) { const [y, s] = t.value.split('-').map(Number); ui.year = y; ui.sem = s; ui.modCode = null; ui.problems = null; return reload(); }
    if (t.matches('[data-mod]')) { ui.modCode = t.value; ui.editId = null; ui.problems = null; return reload(); }
    if (t.matches('[data-class]')) { db = { ...load(), activeClassId: t.value }; persist(ctx); ui.year = ui.sem = ui.modCode = null; return reload(); }
    if (t.matches('[data-set]')) { const key = t.dataset.set; db = { ...load(), settings: { ...load().settings, [key]: t.value || null } }; persist(ctx); return commit(ctx, load(), 'Setting changed: ' + key, cls?.id); }
    if (t.id === 'rMarks' && $('#rGuide')) { const g = suggestGradeForMarks(t.value); $('#rGuide').textContent = g ? `Examiner guideline for ${t.value}%: ${g}. Choose the grade the university awarded.` : 'Marks never become a grade automatically.'; return undefined; }
    if (t.id === 'impFile' && t.files[0]) return startImport(t.files[0]);
    if (t.id === 'rosterFile' && t.files[0]) return startRoster(t.files[0]);
    if (t.id === 'restoreFile' && t.files[0]) {
      const p = R.parseBackup(await t.files[0].text());
      if (!p.ok) return toast(p.error, 'error');
      if (!window.confirm('Restoring replaces ALL results data currently stored in UniDesk. Continue?')) return undefined;
      db = p.db; persist(ctx); toast('Results backup restored'); return reload();
    }
    if (t.matches('[data-pick]')) { const i = Number(t.dataset.pick); if (t.checked) ui.review.picked.add(i); else ui.review.picked.delete(i); return undefined; }
    if (t.matches('[data-f]')) { // user corrected an extracted value: re-check the row
      const rv = ui.review, i = Number(t.dataset.i), f = t.dataset.f, row = rv.extracted[i];
      if (f === 'matchedStudentId') { row.studentId = t.value; row.studentName = ''; row.confidence = 1; row.flags = []; } else row[f] = t.value.trim();
      row.confidence = 1; row.flags = [];
      rv.rows = buildReview(load(), cls.id, rv.extracted, { moduleCode: rv.moduleCode });
      rv.rows.forEach((r) => { if (r.status === 'ok' || r.status === 'check') rv.picked.add(r.index); });
      return reload();
    }
    return undefined;
  };

  async function startImport(file) {
    const rv = { fileName: file.name, file, moduleCode: val('#impModule'), picked: new Set(), extracted: [], rows: [] };
    try {
      const ext = file.name.toLowerCase().split('.').pop();
      const roster = R.classStudents(load(), cls.id);
      if (!roster.length) return toast('Add the class list first so students can be matched by ID.', 'error');
      let res;
      if (file.type.startsWith('image/')) return toast('Images need OCR, which is not part of this version. Use a PDF/CSV/Excel result sheet or enter the results by hand.', 'error');
      if (ext === 'pdf') res = resultsFromLines(await ctx.readPdfLines(file), roster, { moduleCode: rv.moduleCode });
      else if (ext === 'xlsx') res = resultsFromTable(readXlsx(new Uint8Array(await file.arrayBuffer()), ctx.zip), { moduleCode: rv.moduleCode });
      else res = resultsFromTable(parseCsv(await file.text()), { moduleCode: rv.moduleCode });
      if (res.problems.length) toast(res.problems[0], 'error');
      if (!res.rows.length) return undefined;
      rv.extracted = res.rows;
      rv.rows = buildReview(load(), cls.id, rv.extracted, { moduleCode: rv.moduleCode });
      rv.rows.forEach((r) => { if (r.status === 'ok') rv.picked.add(r.index); });
      ui.review = rv; return reload();
    } catch (err) { console.warn(err); return toast('Could not read this file. If it is a scanned PDF it has no text to read (needs OCR).', 'error'); }
  }

  async function startRoster(file) {
    try {
      const ext = file.name.toLowerCase().split('.').pop();
      const rows = ext === 'xlsx' ? readXlsx(new Uint8Array(await file.arrayBuffer()), ctx.zip) : parseCsv(await file.text());
      ui.rosterPreview = rosterFromTable(rows); reload();
    } catch (err) { console.warn(err); toast('Could not read this file.', 'error'); }
  }

  root.onclick = async (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { ui.tab = tab.dataset.tab; ui.problems = null; ui.editId = null; return reload(); }
    const b = e.target.closest('[data-act]');
    if (!b) return undefined;
    const act = b.dataset.act, d = load();
    const sem = cls ? pickSemester(cls.id) : null;

    if (act === 'class-save') {
      const r = R.addClass(d, { program: val('#cProgram'), batch: val('#cBatch'), university: val('#cUni'), faculty: val('#cFac') }, now());
      return r.ok ? commit(ctx, r.db, 'Class created', null) : toast(r.errors[0].message, 'error');
    }
    if (act === 'new-class') {
      const program = window.prompt('Degree program', cls.program); if (!program) return undefined;
      const batch = window.prompt('Academic batch (e.g. 2024/2025)'); if (!batch) return undefined;
      const r = R.addClass(d, { program, batch }, now());
      if (!r.ok) return toast(r.errors[0].message, 'error');
      r.db.activeClassId = r.id; return commit(ctx, r.db, 'Class created', null);
    }
    if (act === 'stu-add') {
      const r = ui.editStu ? R.updateStudent(d, cls.id, ui.editStu, { id: val('#sId'), name: val('#sName') }, now()) : R.addStudent(d, { classId: cls.id, id: val('#sId'), name: val('#sName') }, now());
      if (!r.ok) return toast(r.errors[0].message, 'error');
      ui.editStu = null; return commit(ctx, r.db, 'Class list changed', cls.id);
    }
    if (act === 'stu-edit') { const s = d.students.find((x) => R.studentKey(x.id) === R.studentKey(b.dataset.id) && x.classId === cls.id); ui.editStu = s.id; reload(); $('#sId').value = s.id; $('#sName').value = s.name; return undefined; }
    if (act === 'stu-cancel') { ui.editStu = null; return reload(); }
    if (act === 'stu-del') { if (!window.confirm('Remove this student from the class list? Their saved results are kept but no longer ranked.')) return undefined; const r = R.removeStudent(d, cls.id, b.dataset.id, now()); return r.ok ? commit(ctx, r.db, 'Student removed', cls.id) : toast(r.errors[0].message, 'error'); }
    if (act === 'me') { const r = R.setSelf(d, cls.id, b.dataset.id, now()); return r.ok ? commit(ctx, r.db, 'My student record set', cls.id) : toast(r.errors[0].message, 'error'); }
    if (act === 'roster-cancel') { ui.rosterPreview = null; return reload(); }
    if (act === 'roster-save') { const r = R.importStudents(d, cls.id, ui.rosterPreview.rows, now()); ui.rosterPreview = null; toast(`${r.added.length} added, ${r.skipped.length} already existed${r.invalid.length ? `, ${r.invalid.length} invalid` : ''}`); return commit(ctx, r.db, 'Class list imported', cls.id); }
    if (act === 'mod-edit') { ui.editMod = d.modules.find((m) => m.classId === cls.id && m.code === b.dataset.code); return reload(); }
    if (act === 'mod-save') {
      const g = val('#mGpa');
      const r = R.upsertModule(d, { classId: cls.id, code: val('#mCode'), name: val('#mName'), year: Number(val('#mYear')), semester: Number(val('#mSem')), credits: val('#mCredits'), gpa: g !== 'no', exempt: g === 'exempt' }, now());
      if (!r.ok) return toast(r.errors[0].message, 'error');
      ui.editMod = null; return commit(ctx, r.db, 'Module changed', cls.id);
    }
    if (act === 'add-one' || act === 'add-bulk') {
      const base = { classId: cls.id, moduleCode: ui.modCode, examType: val('#rExamType'), examName: val('#rExamName'), date: val('#rDate'), attempt: val('#rAttempt') };
      let rows;
      if (act === 'add-one') rows = [{ ...base, studentId: val('#rStudent'), grade: val('#rGrade'), marks: val('#rMarks'), ca: val('#rCa'), esa: val('#rEsa') }];
      else rows = val('#bulk').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const [studentId, grade, marks] = l.split(/[,;\t]/).map((x) => x.trim()); return { ...base, studentId, grade, marks: marks || '' }; });
      if (!rows.length) return toast('Nothing to save.', 'error');
      const r = R.addResults(d, rows, { source: act === 'add-one' ? 'manual' : 'bulk', at: now() });
      if (!r.ok) { ui.problems = r.problems; return reload(); }
      ui.problems = null; toast(`${r.saved.length} result${r.saved.length === 1 ? '' : 's'} saved. Rankings updated.`);
      return commit(ctx, r.db, `${ui.modCode}: ${r.saved.length} result${r.saved.length === 1 ? '' : 's'} added${rows[0].date ? ' (exam ' + rows[0].date + ')' : ''}`, cls.id);
    }
    if (act === 'edit') { ui.editId = b.dataset.id; return reload(); }
    if (act === 'edit-cancel') { ui.editId = null; return reload(); }
    if (act === 'edit-save') {
      const row = b.closest('tr'), pick = (f) => row.querySelector(`[data-e="${f}"]`).value;
      const r = R.editResult(d, b.dataset.id, { grade: pick('grade'), marks: pick('marks') }, { at: now(), reason: pick('reason') });
      if (!r.ok) return toast(r.errors[0].message, 'error');
      ui.editId = null; toast('Result updated. The original value is kept in history.'); return commit(ctx, r.db, `${ui.modCode}: result corrected`, cls.id);
    }
    if (act === 'del') { if (!window.confirm('Delete this result? It disappears from calculations but stays in the audit log.')) return undefined; const r = R.deleteResult(d, b.dataset.id, { at: now() }); return r.ok ? commit(ctx, r.db, `${ui.modCode}: result deleted`, cls.id) : toast(r.errors[0].message, 'error'); }

    if (act === 'open-original') { const f = ui.review?.file; if (f) { const url = URL.createObjectURL(f); window.open(url, '_blank'); setTimeout(() => URL.revokeObjectURL(url), 60000); } return undefined; }
    if (act === 'import-cancel') { ui.review = null; return reload(); }
    if (act === 'import-save') {
      const rv = ui.review, rows = confirmedRows(rv.rows, [...rv.picked]).map((r) => ({ ...r, classId: cls.id }));
      if (!rows.length) return toast('Tick at least one valid row first.', 'error');
      const res = R.addResults(d, rows, { source: 'import', at: now(), onlyValid: true, note: `Imported from ${rv.fileName}` });
      if (!res.saved.length) return toast('Nothing could be saved. Check the highlighted rows.', 'error');
      const docId = `doc_${Date.now()}`;
      try { await keepDoc(docId, rv.file); } catch (err) { console.warn('Original not stored', err); }
      res.db.imports.push({ id: docId, name: rv.fileName, at: now(), rows: res.saved.length, classId: cls.id });
      const skipped = rows.length - res.saved.length;
      ui.review = null; toast(`${res.saved.length} results saved${skipped ? `, ${skipped} skipped` : ''}. Rankings updated.`);
      return commit(ctx, res.db, `Imported ${res.saved.length} results from ${rv.fileName}`, cls.id);
    }

    const stamp = now();
    const meta = { program: cls?.program, batch: cls?.batch, university: cls?.university };
    const me = cls ? selfOf(cls.id) : null;
    if (act === 'pdf-sem' || act === 'print-sem') {
      const calc = R.computeSemester(d, cls.id, sem.year, sem.semester);
      const bytes = semesterRankingPdf(calc, R.rankingWithMovement(d, calc), meta, me ? me.id : null, stamp);
      return act === 'pdf-sem' ? download(`ranking-Y${sem.year}S${sem.semester}.pdf`, bytes) : openBlob(bytes);
    }
    if (act === 'pdf-mod') {
      const calc = R.computeSemester(d, cls.id, sem.year, sem.semester), mr = calc.moduleRankings.find((m) => m.module.code === ui.modCode);
      if (!mr || !mr.rows.length) return toast('No ranked results in this module yet.', 'error');
      return download(`module-${ui.modCode.replace(/\W+/g, '')}.pdf`, moduleRankingPdf(calc, mr, meta, me ? me.id : null, stamp));
    }
    if (act === 'pdf-me') {
      if (!me) return toast('Choose which student is you first (Class & modules).', 'error');
      const semesters = R.semestersOf(d, cls.id).map((s) => { const calc = R.computeSemester(d, cls.id, s.year, s.semester); const pos = personalPosition(calc.ranking, me.id); return { ...s, calc: calc.mySgpa, rank: pos.ranked ? `${pos.rank} of ${pos.total}` : '' }; });
      return download('my-academic-report.pdf', studentReportPdf({ student: me, program: cls.program, batch: cls.batch, semesters, cgpa: R.computeCgpa(d, cls.id, me.id) }, stamp));
    }
    if (act === 'pdf-hist') {
      const hist = R.myHistory(d, cls.id, sem.year, sem.semester);
      if (!hist.length) return toast('No history yet.', 'error');
      return download('ranking-history.pdf', historyPdf({ title: `Year ${sem.year} · Semester ${sem.semester}`, history: hist, program: cls.program, batch: cls.batch }, stamp));
    }
    if (act === 'backup') return download(`unidesk-results-backup-${stamp.slice(0, 10)}.json`, R.exportDb(d), 'application/json');
    return undefined;
  };
}

export const _test = { KEY };
