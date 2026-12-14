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
import { POLICY, formatGpa, normalizeGrade, suggestGradeForMarks, calculationSheet } from './gpa-rules.js';
import { personalPosition, explainRank } from './ranking-rules.js';
import * as R from './results-db.js';
import * as DC from './data-check.js';
import { parseCsv, rosterFromTable, resultsFromTable, readXlsx, buildReview, confirmedRows, detectModuleCode, resultsFromLinesOpen, rowsFromOcrCells } from './results-import.js';
import { ocrSheetPages, grayToCanvas } from './sheet-ocr.js';
import { semesterRankingPdf, moduleRankingPdf, studentReportPdf, historyPdf } from './ranking-pdf.js';

const KEY = 'unidesk.results.v1';
const TABS = [['dashboard', 'Dashboard'], ['calc', 'GPA calculation'], ['rankings', 'Rankings'], ['exams', 'Exams'], ['history', 'History'], ['class', 'Class list'], ['check', 'Data check'], ['rules', 'Rules & backup']];
const READER = '[reader v5]';
const YEARS = ['First Year', 'Second Year', 'Third Year', 'Fourth Year'];
const ui = { editStu: null, editMod: null, tab: 'dashboard', year: null, sem: null, modCode: null, review: null, editId: null, rosterPreview: null, problems: null, calcStudent: null, checkStudent: null, checkPattern: { prefix: '', min: '', max: '' }, checkTicked: new Set(), checkOnlyBad: false };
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

/** "0.1000 below Second Class (Upper)"-style hint for the next class up (cut-offs from the handbook). */
function nextClassHint(cgpa) {
  const up = [...POLICY.classes].reverse().find((c) => c.minCGPA > cgpa);
  return up ? `${formatGpa(up.minCGPA - cgpa)} below ${up.name}` : 'top class level';
}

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


// ---- offline OCR (scanned result sheets). All files come from the app's own vendor folder; nothing is downloaded.
let tesseractPromise = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  tesseractPromise ||= new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = new URL('./vendor/ocr/tesseract.min.js', import.meta.url).href;
    sc.onload = () => res(window.Tesseract); sc.onerror = () => { tesseractPromise = null; rej(new Error('the offline reader files are missing (vendor/ocr). Reinstall the update')); };
    document.head.append(sc);
  });
  return tesseractPromise;
}
function progressBox(text) {
  let el = document.getElementById('ocrProgress');
  if (!text) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'ocrProgress'; el.style.cssText = 'position:fixed;right:24px;bottom:24px;z-index:9999;background:#161a2b;color:#fff;border:1px solid #6366f1;border-radius:12px;padding:14px 18px;font-weight:600;box-shadow:0 8px 30px rgba(0,0,0,.45)'; document.body.append(el); }
  el.textContent = text;
}
function enlarge(page, times) {
  const src = document.createElement('canvas'); src.width = page.width; src.height = page.height;
  src.getContext('2d').putImageData(new ImageData(page.rgba, page.width, page.height), 0, 0);
  const c = document.createElement('canvas'); c.width = page.width * times; c.height = page.height * times;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  return { ...page, width: c.width, height: c.height, rgba: x.getImageData(0, 0, c.width, c.height).data };
}
async function ocrPdf(ctx, file, { moduleCode, selfIndex }) {
  const Tesseract = await loadTesseract();
  progressBox('Preparing pages for the offline reader…');
  try {
    // Small render + smooth enlarge: much cleaner letters from low-resolution scans than rendering large.
    const pages = (await ctx.renderPdfPages(file, { scale: 1.4 })).map((p) => enlarge(p, 2));
    const base = new URL('./vendor/ocr/', import.meta.url).href;
    const ocr = await ocrSheetPages(pages, {
      createWorker: Tesseract.createWorker,
      workerOptions: { workerPath: base + 'worker.min.js', corePath: base + 'tesseract-core-simd-lstm.wasm.js', langPath: base, gzip: true, cacheMethod: 'none', workerBlobURL: false },
      toImage: grayToCanvas,
      onProgress: (d, t, m) => progressBox(m),
    });
    if (ocr.cells.length) {
      const res = rowsFromOcrCells(ocr.cells, { moduleCode, selfIndex });
      // Pages with no table found (e.g. a last page with a single row) were read as text: keep those rows too.
      const have = new Set(res.rows.map((r) => r.studentId));
      res.rows.push(...resultsFromLinesOpen(ocr.fallbackLines, { moduleCode, selfIndex }).rows.filter((r) => !have.has(r.studentId)));
      return res;
    }
    return resultsFromLinesOpen(ocr.fallbackLines, { moduleCode, selfIndex });
  } finally { progressBox(''); }
}

// ------------------------------------------------------------ tabs

function viewDashboard(ctx, cls) {
  const { esc } = ctx;
  const sem = pickSemester(cls.id);
  if (!sem) return `<div class="panel"><div class="empty-state"><strong>Add your modules first</strong><p>Open the Exams tab and add a result sheet for a module. Modules need a module code (credits come from its last digit, ISC 1013 = 3 credits).</p></div></div>`;
  const d = load(), calc = R.computeSemester(d, cls.id, sem.year, sem.semester);
  const me = selfOf(cls.id);
  const ranking = R.rankingWithMovement(d, calc);
  const pos = me ? personalPosition(ranking, me.id) : null;
  const cg = me ? R.computeCgpa(d, cls.id, me.id) : null;
  const sg = calc.mySgpa;
  const sems = R.semestersOf(d, cls.id).map((s) => `<option value="${s.year}-${s.semester}" ${s.year === sem.year && s.semester === sem.semester ? 'selected' : ''}>Year ${s.year} · Semester ${s.semester}</option>`).join('');
  if (!me) return `<div class="filter-row"><select class="select-small" data-sem>${sems}</select></div><div class="panel"><div class="empty-state"><strong>Enter your index number</strong><p>Type it in the box at the top and press Save. Your row appears as soon as a result sheet that contains it has been added in the Exams tab.</p></div></div>`;
  const myRankText = pos && pos.ranked ? `${ordinal(pos.rank)} of ${pos.total}` : 'Pending';
  const hist = R.myHistory(d, cls.id, sem.year, sem.semester);
  const modRank = (code) => { const mr = calc.moduleRankings.find((m) => m.module.code === code); const row = mr && mr.rows.find((r) => r.id === me.id); return row ? `${ordinal(row.rank)} of ${mr.total}${mr.status === 'provisional' ? '*' : ''}` : '—'; };
  const lines = sg.lines.map((l) => `<tr><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td>${l.credits ?? '—'}</td><td><b>${l.grade || '—'}</b></td><td>${l.gradePoint === null ? '—' : l.gradePoint.toFixed(2)}</td><td>${l.weightedPoints === null ? '—' : l.weightedPoints.toFixed(2)}</td><td>${l.gpaEligible ? 'Yes' : 'No'}</td><td>${({ graded: pill('Counted', 'green'), pending: pill('Pending', 'orange'), incomplete: pill('Absent / repeat', 'orange'), excluded: pill('Excluded', 'gray'), 'non-gpa': pill('Non-GPA', 'gray'), exempt: pill('Exempt', 'gray'), 'no-credits': pill('Credits missing', 'red'), 'invalid-grade': pill('Invalid grade', 'red') })[l.status]}</td><td>${modRank(l.code)}</td></tr>`).join('');
  const neighbours = pos && pos.ranked ? `<div class="stack-list">${[...pos.above.map((r) => ['above', r]), ['me', pos.row], ...pos.below.map((r) => ['below', r])].map(([k, r]) => `<div class="list-row" style="${k === 'me' ? 'background:rgba(240,170,40,.16);border-radius:8px;padding:8px' : ''}"><div class="list-main"><strong>${r.rank}${r.tied ? ' (tied)' : ''} · ${esc(r.name)} ${k === 'me' ? '<span class="tag">YOU</span>' : ''}</strong><small>${esc(r.id)}</small></div><div class="list-trailing">${formatGpa(r.rankingGpa)}</div></div>`).join('')}</div><p class="form-help">${pos.gapToNext !== null ? `${formatGpa(pos.gapToNext)} GPA behind the next position.` : 'You are at the top of the table.'}${pos.leadOverNext !== null ? ` ${formatGpa(pos.leadOverNext)} ahead of the next student below.` : ''}</p>` : '<div class="empty-state"><p>Your position appears once you have a result.</p></div>';
  const moveNote = pos && pos.row && pos.row.movement ? `${pos.row.movement > 0 ? '▲ up' : '▼ down'} ${Math.abs(pos.row.movement)} since the previous update` : 'No earlier update to compare with';
  return `
  <div class="filter-row"><select class="select-small" data-sem>${sems}</select> ${statusPill(calc.ranking.status)}<span class="form-help">${esc(calc.ranking.basis)}</span></div>
  <div class="metrics-grid" style="grid-template-columns:repeat(auto-fit,minmax(190px,1fr))">
    <div class="metric-card"><div class="metric-top">SEMESTER GPA</div><div class="metric-value">${sg.sgpa === null ? '—' : formatGpa(sg.sgpa)}</div><div class="metric-foot">${sg.status === 'final' ? 'Final' : sg.status === 'provisional' ? 'Provisional: results missing' : 'No results yet'}</div></div>
    <div class="metric-card"><div class="metric-top">CLASS RANK</div><div class="metric-value">${myRankText}</div><div class="metric-foot">${esc(moveNote)}${pos && pos.tied ? ' · tied' : ''}</div></div>
    <div class="metric-card"><div class="metric-top">MODULES</div><div class="metric-value">${sg.completedModules}<small style="font-size:14px"> done</small></div><div class="metric-foot">${sg.pendingModules} pending · ${sg.totalCredits} credits counted</div></div>
    <div class="metric-card"><div class="metric-top">CGPA</div><div class="metric-value">${cg && cg.cgpa !== null ? formatGpa(cg.cgpa) : '—'}</div><div class="metric-foot">${cg ? (cg.status === 'final' ? `Final · ${cg.degreeClass || ''}` : cg.status === 'provisional' ? `Provisional · ${cg.semestersWithResults}/${cg.semestersTotal} semesters` : 'No results yet') : ''}</div></div>
    <div class="metric-card"><div class="metric-top">MY CLASS</div><div class="metric-value" style="font-size:${cg && cg.currentClass && cg.currentClass.length > 14 ? 22 : 30}px">${cg && cg.currentClass ? esc(cg.currentClass) : '—'}</div><div class="metric-foot">${cg && cg.currentClass ? (cg.status === 'final' ? 'Awarded class' : 'Class at the current CGPA (provisional)') : 'Appears with your first result'}${cg && cg.cgpa !== null ? ` · ${nextClassHint(cg.cgpa)}` : ''}</div></div>
  </div>
  <div class="dashboard-grid">
    <section class="panel"><div class="panel-head"><div><div class="panel-title">Module results</div><div class="panel-subtitle">${esc(sg.formula)}</div></div></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Code</th><th>Module</th><th>Credits</th><th>Grade</th><th>GP</th><th>Credits × GP</th><th>GPA module</th><th>Status</th><th>Module rank</th></tr></thead><tbody>${lines}</tbody></table></div>
      <p class="form-help">${sg.status === 'final' ? '' : 'Provisional: this GPA will change when the missing modules arrive. '}${esc(sg.outcome.label)}. * module ranking still provisional.</p></section>
    <section class="panel"><div class="panel-head"><div class="panel-title">My position</div></div>${neighbours}</section>
  </div>
  ${rankExplain(ctx, calc, ranking, me)}
  <div class="two-panels">
    <section class="panel"><div class="panel-head"><div class="panel-title">GPA progression</div></div>${lineChart(hist.map((h, i) => ({ value: h.gpa, label: h.trigger || `Update ${i + 1}`, short: `#${i + 1}` })), { min: 0, max: 4, fmt: (v) => v.toFixed(4) })}</section>
    <section class="panel"><div class="panel-head"><div class="panel-title">Class rank movement</div><div class="panel-subtitle">Higher on the chart = better position</div></div>${lineChart(hist.map((h, i) => ({ value: h.rank, label: h.trigger || `Update ${i + 1}`, short: `#${i + 1}` })), { invert: true, fmt: (v) => Math.round(v) })}</section>
  </div>`;
}

/** GPA calculation sheet: the same layout as the official "GPA calculation" result sheet, for every semester. */
function viewCalc(ctx, cls) {
  const { esc } = ctx;
  const d = load(), mine = selfOf(cls.id), roster = [...R.classStudents(d, cls.id)].sort((a, b) => a.id.localeCompare(b.id));
  const me = roster.find((x) => ui.calcStudent && R.studentKey(x.id) === R.studentKey(ui.calcStudent)) || mine || roster[0] || null;
  if (!me) return '<div class="panel"><div class="empty-state"><strong>No students yet</strong><p>Add a result sheet in the Exams tab (students are added from the sheets) or add students in the Class list tab. Then pick a student here.</p></div></div>';
  const sems = R.semestersOf(d, cls.id);
  if (!sems.length) return '<div class="panel"><div class="empty-state"><p>No modules with a code yet.</p></div></div>';
  const isMine = !!mine && R.studentKey(mine.id) === R.studentKey(me.id);
  const picker = `<div class="filter-row"><label class="form-help" for="calcStudent"><b>Student</b></label><select class="select-small" id="calcStudent" data-calc-student style="min-width:280px;max-width:100%">${roster.map((x) => `<option value="${esc(x.id)}" ${x.id === me.id ? 'selected' : ''}>${esc(x.id)}${x.name && x.name !== x.id ? ' · ' + esc(x.name) : ''}${mine && x.id === mine.id ? ' (me)' : ''}</option>`).join('')}</select>${isMine ? '' : mine ? '<button class="button button-quiet" data-act="calc-me">Back to me</button>' : ''}<span class="form-help">${roster.length} students. The breakdown uses the same rules for everybody.</span></div>`;
  const cg = R.computeCgpa(d, cls.id, me.id);
  const tables = sems.map((s) => {
    const calc = R.computeSemester(d, cls.id, s.year, s.semester);
    const sheetCalc = R.studentSemester(d, cls.id, me.id, s.year, s.semester).calc;
    const sh = calculationSheet(sheetCalc);
    const pos = personalPosition(R.rankingWithMovement(d, calc), me.id);
    const rankNote = pos && pos.ranked ? ` · class rank ${ordinal(pos.rank)} of ${pos.total}${pos.tied ? ' (tied)' : ''}${calc.ranking.status === 'final' ? '' : ' (provisional)'}` : '';
    const body = sh.rows.map((r) => `<tr><td>${esc(r.name)} <span class="form-help">${esc(r.code)}</span></td><td>${esc(r.creditsLabel)}</td><td><b>${esc(r.grade || '—')}</b></td><td>${r.gp === null ? '' : r.gp.toFixed(2)}</td><td>${r.qp === null ? (r.status === 'pending' ? '<span class="form-help">pending</span>' : '') : r.qp.toFixed(2)}</td></tr>`).join('');
    const eq = sh.totalCredits ? `GPA = ${sh.totalQp.toFixed(2)} ÷ ${sh.totalCredits} = <b>${formatGpa(sh.gpa)}</b>` : 'GPA needs at least one graded GPA module.';
    return `<section class="panel" style="margin-bottom:14px"><div class="panel-head"><div><div class="panel-title">Semester ${s.semester} (Year ${String(s.year).padStart(2, '0')})</div><div class="panel-subtitle">${statusPill(sh.status)} ${sh.pending ? `${sh.pending} module${sh.pending === 1 ? '' : 's'} still without a result` : ''}${rankNote}</div></div></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Module name</th><th>Credits</th><th>Grade</th><th>GP</th><th>Final QP</th></tr></thead><tbody>${body}
      <tr style="font-weight:700"><td>Total</td><td>${sh.totalCredits}</td><td></td><td></td><td>${sh.totalQp.toFixed(2)}</td></tr>
      <tr style="font-weight:800"><td>GPA</td><td></td><td></td><td></td><td>${formatGpa(sh.gpa)}</td></tr></tbody></table></div>
      <p class="form-help">${eq}. Credits come from the module code's last digit; (NGPA) modules are listed but not counted. Total credits = GPA modules that have a grade.</p></section>`;
  }).join('');
  const cgLine = cg.cgpa === null ? '' : `<section class="panel" style="margin-bottom:14px"><div class="panel-head"><div><div class="panel-title">CGPA and class</div><div class="panel-subtitle">${cg.status === 'final' ? 'Final' : 'Provisional'} · ${cg.credits} credits counted over ${cg.semestersWithResults} of ${cg.semestersTotal} semesters</div></div></div>
      <p style="font-size:18px;margin:6px 0"><b>CGPA ${formatGpa(cg.cgpa)}</b> · ${esc(cg.currentClass || '—')}${cg.status === 'final' ? '' : ' <span class="form-help">(class at the current CGPA; it can change when more results arrive)</span>'}</p>
      <p class="form-help">Class cut-offs (handbook): First Class 3.70 · Second Class (Upper) 3.30 · Second Class (Lower) 3.00 · Pass 2.00. ${nextClassHint(cg.cgpa)}.</p></section>`;
  return `${picker}<p class="form-help">${esc(me.id)}${me.name && me.name !== me.id ? ' · ' + esc(me.name) : ''} · calculated with the handbook rule SGPA = Σ(Ci × GPi) ÷ ΣCi, shown to 4 decimals like the official sheet.</p>${tables}${cgLine}`;
}

/** "How your rank is calculated": the exact modules, totals and counts behind the class rank on the Dashboard. */
function rankExplain(ctx, calc, ranking, me) {
  const { esc } = ctx;
  const x = explainRank(calc, ranking, me.id);
  if (!x.ranked) return `<section class="panel" style="margin-bottom:14px"><div class="panel-head"><div class="panel-title">How your rank is calculated</div></div><p class="form-help">${ranking.status === 'no-results' ? 'Your rank appears once result sheets are added.' : 'You are not ranked yet: the ranking only compares students who have a result for every module in the comparison (see the note under the filters above).'}</p></section>`;
  const rows = x.used.map((l) => `<tr><td>${esc(l.name)} <span class="form-help">${esc(l.code)}</span></td><td>${l.credits}</td><td><b>${esc(l.grade)}</b></td><td>${l.gp.toFixed(2)}</td><td>${l.qp.toFixed(2)}</td></tr>`).join('');
  const skipped = x.notCompared.length ? `<p class="form-help"><b>Not in this comparison yet:</b> ${x.notCompared.map((m) => `${esc(m.name)} (${esc(m.code)}, ${m.credits} cr${m.myGrade ? `, you have ${esc(m.myGrade)}` : ', you have no result'})`).join('; ')}. Fewer than half of the class have a result sheet for ${x.notCompared.length === 1 ? 'it' : 'them'}, so ${x.notCompared.length === 1 ? 'it is' : 'they are'} left out for everybody. Add ${x.notCompared.length === 1 ? 'its' : 'their'} result sheet in the Exams tab and the rank is recalculated on all modules (your semester GPA then matches the official sheet).</p>` : '';
  const tieNote = x.tied ? `${x.tied} other student${x.tied === 1 ? ' has' : 's have'} exactly the same GPA, so you share this rank (tie rule: equal GPA = equal rank, next rank skipped).` : 'Nobody else has exactly the same GPA.';
  return `<section class="panel" style="margin-bottom:14px"><div class="panel-head"><div><div class="panel-title">How your rank is calculated</div><div class="panel-subtitle">${x.status === 'final' ? 'Final: every student has all modules' : 'Provisional: compared on the modules most of the class has results for'}</div></div></div>
    <div class="table-wrap"><table class="data-table"><thead><tr><th>Module compared</th><th>Credits</th><th>Grade</th><th>GP</th><th>Credits × GP</th></tr></thead><tbody>${rows}
      <tr style="font-weight:700"><td>Total</td><td>${x.totalCredits}</td><td></td><td></td><td>${x.totalQp.toFixed(2)}</td></tr></tbody></table></div>
    <ol class="form-help" style="line-height:1.7;margin:10px 0 0 18px">
      <li>Ranking GPA = ${x.totalQp.toFixed(2)} ÷ ${x.totalCredits} = <b>${formatGpa(x.gpa)}</b> (only the modules above).</li>
      <li>Every ranked student gets their own ranking GPA on the same modules (${x.total} of ${x.rosterSize} students ranked; students missing one of these modules are not ranked yet).</li>
      <li><b>${x.higher}</b> student${x.higher === 1 ? ' has' : 's have'} a higher GPA than ${formatGpa(x.gpa)}. ${esc(tieNote)}</li>
      <li>Rank = ${x.higher} ahead + 1 = <b>${ordinal(x.rank)} of ${x.total}</b>.</li></ol>${skipped}</section>`;
}

function viewRankings(ctx, cls) {
  const { esc } = ctx;
  // Every year and semester of the degree is listed, also the ones without modules yet.
  const sem = ui.year ? { year: ui.year, semester: ui.sem } : pickSemester(cls.id) || { year: 1, semester: 1 };
  const semOptions = [1, 2, 3, 4].flatMap((y) => [1, 2].map((s) => `<option value="${y}-${s}" ${y === sem.year && s === sem.semester ? 'selected' : ''}>Year ${y} · Semester ${s}</option>`)).join('');
  if (!R.classModules(load(), cls.id, sem.year, sem.semester).length) return `<div class="filter-row"><select class="select-small" data-sem>${semOptions}</select></div><div class="panel"><div class="empty-state"><p>No modules in this semester yet. Add them with their module codes, then add result sheets.</p></div></div>`;
  const d = load(), calc = R.computeSemester(d, cls.id, sem.year, sem.semester), ranking = R.rankingWithMovement(d, calc);
  const me = selfOf(cls.id);
  const mod = calc.moduleRankings.find((m) => m.module.code === ui.modCode) || calc.moduleRankings[0];
  ui.modCode = mod ? mod.module.code : null;
  const mv = (m) => (m === null || m === undefined ? '' : m > 0 ? `<span style="color:var(--green)">▲${m}</span>` : m < 0 ? `<span style="color:var(--red)">▼${-m}</span>` : '–');
  const rowStyle = (id) => (me && id === me.id ? 'style="background:rgba(240,170,40,.18);font-weight:700"' : '');
  const youTag = (id) => (me && id === me.id ? ' <span class="tag">YOU</span>' : '');
  const semRows = ranking.rows.map((r) => `<tr ${rowStyle(r.id)}><td>${r.ranked ? (r.tied ? '=' : '') + r.rank : '—'}</td><td>${esc(r.id)}</td><td>${esc(r.name)}${youTag(r.id)}</td><td>${formatGpa(r.sgpa)}</td><td>${r.ranked ? formatGpa(r.rankingGpa) : '—'}</td><td>${r.completedModules}/${r.completedModules + r.pendingModules}</td><td>${r.credits || 0}</td><td>${r.status === 'final' ? pill('Final', 'green') : r.ranked ? pill('Provisional', 'orange') : pill('Pending', 'gray')}</td><td>${mv(r.movement)}</td></tr>`).join('');
  const modRows = mod ? mod.rows.map((r) => `<tr ${rowStyle(r.id)}><td>${r.tied ? '=' : ''}${r.rank}</td><td>${esc(r.id)}</td><td>${esc(r.name)}${youTag(r.id)}</td><td>${r.marks ?? '—'}</td><td>${r.grade}</td><td>${r.gradePoint.toFixed(2)}</td></tr>`).join('') : '';
  const myMod = mod && me ? mod.rows.find((r) => r.id === me.id) : null;
  return `
  <div class="filter-row"><select class="select-small" data-sem>${semOptions}</select> ${statusPill(ranking.status)} <button class="button button-primary" data-act="pdf-sem">Export class ranking PDF</button><button class="button button-secondary" data-act="print-sem">Print</button></div>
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
  if (!sems.length) return '<div class="panel"><div class="empty-state"><strong>No modules with a code yet</strong><p>Add a result sheet in the Exams tab (the code is read from it), or type the module code there.</p></div></div>';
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


// ---- exams tree, result sheets, review (shared by the Exams tab and every module's own Exam tab)

const semCache = new Map();
function semCalc(d, cid, y, s) { const k = `${y}-${s}-${d.results.length}-${d.audit.length}`; if (!semCache.has(k)) { if (semCache.size > 12) semCache.clear(); semCache.set(k, R.computeSemester(d, cid, y, s)); } return semCache.get(k); }

function myLine(d, cid, m, exam) {
  const code = m.code; if (!code || !d.selfStudentId) return '<span class="form-help">—</span>';
  const r = d.results.find((x) => x.classId === cid && !x.deleted && R.studentKey(x.studentId) === R.studentKey(d.selfStudentId) && moduleMatches(x.moduleCode, code) && x.examType === exam.name);
  if (!r) return '<span class="form-help">not in a sheet yet</span>';
  const mr = semCalc(d, cid, m.year, m.semester).moduleRankings.find((x) => moduleMatches(x.module.code, code));
  const row = mr && mr.rows.find((x) => R.studentKey(x.id) === R.studentKey(d.selfStudentId));
  return `<b>${r.grade}</b>${row ? ` · ${ordinal(row.rank)} of ${mr.total}${mr.status === 'provisional' ? '*' : ''}` : ''}`;
}

function moduleExamRow(ctx, cls, m, exam) {
  const { esc } = ctx, d = load();
  const sheets = m.code ? R.sheetsFor(d, cls.id, m.code, exam.name) : [];
  const codeCell = m.code ? `<b>${esc(m.code)}</b>` : `<input class="filter-input" style="min-width:110px;width:120px" placeholder="e.g. IIC 1082" data-code-input="${esc(m.id)}"><button class="button button-quiet" data-act="set-code" data-mid="${esc(m.id)}">Save code</button>`;
  const sheetCell = sheets.length ? sheets.map((sh) => `<div class="form-help">📄 ${esc(sh.fileName)} · ${sh.rows} rows · ${esc(sh.at.slice(0, 10))} <button class="button button-quiet" data-act="sheet-remove" data-sheet="${sh.id}" data-mid="${esc(m.id)}" data-exam="${esc(exam.name)}" title="Remove this sheet and its results">✕</button></div>`).join('') : '<span class="form-help">No result sheet yet</span>';
  const saved = m.code ? R.classModules(d, cls.id).find((x) => moduleMatches(x.code, m.code)) : null;
  const gpaBox = saved ? `<label class="form-help" style="display:block;cursor:pointer;margin-top:4px"><input type="checkbox" data-gpa="${esc(m.code)}" ${saved.gpa !== false ? 'checked' : ''}> Counts for GPA</label>` : '';
  return `<tr><td>${codeCell}</td><td>${esc(m.name)}${gpaBox}</td><td>${sheetCell}</td><td>${myLine(d, cls.id, m, exam)}</td><td><label class="button button-secondary" style="cursor:pointer">＋ Add result sheet<input type="file" hidden accept=".pdf,.csv,.txt,.xlsx,image/*" data-sheet-file data-mid="${esc(m.id)}" data-exam="${esc(exam.name)}"></label></td></tr>`;
}

const tickable = (rv) => rv.rows.filter((r) => !['unmatched', 'invalid', 'duplicate', 'missing'].includes(r.status));

function reviewPanel(ctx, cls) {
  const { esc } = ctx, rv = ui.review;
  if (!rv) return '';
  const d = load();
  const sid = R.studentKey(d.selfIndex);
  const tone = { ok: 'green', new: 'green', check: 'orange', unmatched: 'red', missing: 'red', duplicate: 'gray', invalid: 'red' };
  const rows = rv.rows.map((r) => {
    const blocked = ['unmatched', 'invalid', 'duplicate', 'missing'].includes(r.status);
    const mine = sid && R.studentKey(r.studentId) === sid;
    return `<tr ${mine ? 'style="background:rgba(240,170,40,.18)"' : ''}><td><input type="checkbox" data-pick="${r.index}" ${rv.picked.has(r.index) && !blocked ? 'checked' : ''} ${blocked ? 'disabled' : ''}></td><td>${pill(r.status, tone[r.status])}</td>
      <td><input class="filter-input" style="min-width:120px;width:140px" data-f="studentId" data-i="${r.index}" value="${esc(r.studentId || '')}"> ${mine ? '<span class="tag">YOU</span>' : ''}<div class="form-help">${esc(r.studentName || '')}</div></td>
      <td><input class="filter-input" style="min-width:56px;width:64px" data-f="grade" data-i="${r.index}" value="${esc(r.grade || '')}"></td>
      <td><input class="filter-input" style="min-width:56px;width:64px" data-f="marks" data-i="${r.index}" value="${esc(r.marks ?? '')}"></td>
      <td>${r.confidence !== undefined ? Math.round(r.confidence * 100) + '%' : ''}</td>
      <td class="form-help">${esc(r.sourceText || '')}${r.flags.length ? '<br>' + r.flags.map((f) => '⚠ ' + esc(f)).join('<br>') : ''}</td></tr>`;
  }).join('');
  const c = (st) => rv.rows.filter((r) => r.status === st).length;
  return `<div class="panel" style="margin:14px 0;border-color:var(--blue)"><div class="panel-head"><div><div class="panel-title">Review: ${esc(rv.fileName)}</div><div class="panel-subtitle">${esc(rv.moduleName)} · ${esc(rv.examName)} · ${rv.rows.length} rows: ${c('ok') + c('new')} ready, ${c('check')} to check, ${c('duplicate')} already saved, ${c('missing') + c('invalid') + c('unmatched')} incomplete</div></div>
    <div class="filter-row" style="margin:0"><button class="button button-secondary" data-act="import-tick-all">${tickable(rv).every((r) => rv.picked.has(r.index)) ? 'Untick all' : `Tick all (${tickable(rv).length})`}</button><button class="button button-secondary" data-act="open-original">Open original</button><button class="button button-primary" data-act="import-save">Save ticked rows</button><button class="button button-quiet" data-act="import-cancel">Discard</button></div></div>
    <div class="form-grid"><div class="form-field"><label>Module code for this sheet</label><input id="rvCode" value="${esc(rv.moduleCode)}" placeholder="e.g. IIC 1082"><span class="form-help">${esc(rv.codeNote || '')}</span></div></div>
    ${rv.warn ? `<p style="color:var(--red)"><b>⚠ ${esc(rv.warn)}</b></p>` : ''}
    ${(rv.notes || []).map((n) => `<p class="form-help">ℹ ${esc(n)}</p>`).join('')}
    <p class="form-help">Index numbers not seen before are added to the class automatically. Fix anything wrong in the boxes; each row is re-checked when you leave a box. Nothing is saved until you press "Save ticked rows".</p>
    <div class="table-wrap" style="max-height:420px"><table class="data-table"><thead><tr><th></th><th>Status</th><th>Index number</th><th>Grade</th><th>Marks</th><th>Conf.</th><th>Original text / notes</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function viewExams(ctx, cls) {
  const { esc } = ctx, d = load(), mods = ctx.modules().filter((m) => !m.additional); // additional (pre-university) modules have no result sheets
  const none = !mods.length ? '<div class="panel"><div class="empty-state"><strong>No modules yet</strong><p>Add your modules in the academic years on the left menu, then come back here.</p></div></div>' : '';
  const years = YEARS.map((label, i) => {
    const y = i + 1, ym = mods.filter((m) => m.year === y);
    if (!ym.length) return '';
    const sems = [1, 2].map((sNo) => {
      const sm = ym.filter((m) => m.semester === sNo);
      const exams = R.examsFor(d, cls.id, y, sNo);
      const blocks = exams.map((ex) => `<div class="panel" style="margin:10px 0"><div class="panel-head"><div class="panel-title">${esc(ex.name)}</div>${ex.builtIn ? '' : `<span class="tag">attempt ${ex.attempt}</span>`}</div>
        <div class="table-wrap"><table class="data-table"><thead><tr><th>Module code</th><th>Module</th><th>Result sheet</th><th>My result</th><th></th></tr></thead><tbody>${sm.map((m) => moduleExamRow(ctx, cls, m, ex)).join('') || '<tr><td colspan="5">No modules in this semester.</td></tr>'}</tbody></table></div></div>`).join('');
      return `<details ${sm.length ? 'open' : ''} style="margin:8px 0 8px 14px"><summary style="cursor:pointer;font-weight:700;padding:6px 0">Semester ${sNo} <span class="form-help">· ${sm.length} modules</span></summary>${blocks}
        <div class="filter-row"><input class="filter-input" id="exName-${y}-${sNo}" placeholder="Add another exam, e.g. Repeat Exam Semester ${sNo}"><button class="button button-quiet" data-act="exam-add" data-y="${y}" data-s="${sNo}">＋ Add exam</button><button class="button button-quiet" data-act="clear-sem" data-y="${y}" data-s="${sNo}">Clear semester ${sNo} results</button></div></details>`;
    }).join('');
    return `<details open style="margin:10px 0"><summary style="cursor:pointer;font-size:17px;font-weight:800;padding:8px 0">${label}</summary>${sems}</details>`;
  }).join('');
  return `${reviewPanel(ctx, cls)}${none}<p class="form-help">Add a result sheet (PDF, CSV or Excel) for each module. The module code is read from the sheet or its file name; if it cannot be found you can type it. A sheet added here also appears in that module's own <b>Exam</b> tab, and the other way round.</p>${years}
  <details style="margin-top:16px"><summary style="cursor:pointer;font-weight:700">Enter results by hand (bulk or back-dated)</summary>${viewAdd(ctx, cls)}</details>
  <div class="filter-row" style="margin-top:14px"><button class="button button-danger" data-act="clear-tab" data-name="exams">Clear this tab: all sheets and results</button></div>`;
}

/** The "Exam" tab inside one module's page. Same stored sheets as the Exams tab. */
export function renderModuleExam(ctx, m) {
  load(); prepare(ctx);
  const cls = clsOf(), d = load();
  if (!cls) return '';
  const exams = R.examsFor(d, cls.id, m.year, m.semester);
  const mm = ctx.modules().find((x) => x.id === m.id) || m;
  if (mm.additional) return `<div class="panel"><div class="panel-title">Additional module</div><p class="form-help">${ctx.esc(m.name)} is an additional (pre-university) module. It is not part of the degree GPA, so it has no module code, result sheet or ranking.</p></div>`;
  return `${ui.review && ui.review.moduleId === m.id ? reviewPanel(ctx, cls) : ''}
  <div class="panel"><div class="panel-head"><div><div class="panel-title">Exam results · ${ctx.esc(m.name)}</div><div class="panel-subtitle">Year ${m.year} · Semester ${m.semester}. Result sheets added here also show in Results &amp; Rankings → Exams.</div></div></div>
  ${selfBar(ctx, d)}
  ${exams.map((ex) => `<div class="table-wrap" style="margin-bottom:10px"><table class="data-table"><thead><tr><th colspan="5">${ctx.esc(ex.name)}</th></tr><tr><th>Module code</th><th>Module</th><th>Result sheet</th><th>My result</th><th></th></tr></thead><tbody>${moduleExamRow(ctx, cls, mm, ex)}</tbody></table></div>`).join('')}
  <div class="filter-row"><button class="button button-quiet" data-act="clear-module" data-mid="${ctx.esc(m.id)}">Clear this module's sheets and results</button><button class="button button-secondary" data-act="go-results">Open Results &amp; Rankings</button></div></div>`;
}
export function mountModuleExam(root, ctx) { bind(root, ctx); }

function selfBar(ctx, d) {
  const me = selfOf(d.activeClassId);
  return `<div class="filter-row"><label class="form-help" for="selfIndex"><b>My index number</b></label><input class="filter-input" id="selfIndex" style="min-width:170px" value="${ctx.esc(d.selfIndex || '')}" placeholder="as printed on the result sheet"><button class="button button-secondary" data-act="self-save">Save</button>${d.selfIndex ? (me ? `<span class="tag">found: ${ctx.esc(me.name)}</span>` : '<span class="form-help">not seen in a result sheet yet</span>') : '<span class="form-help">Enter it so your row is highlighted and ranked</span>'}</div>`;
}

function viewClass(ctx, cls) {
  const { esc } = ctx;
  const d = load(), students = R.classStudents(d, cls.id), me = selfOf(cls.id);
  const st = R.classStandings(d, cls.id);
  const classCell = (id) => { const x = st[id]; if (!x || x.cgpa === null) return '<td>—</td><td>—</td>'; return `<td><b>${formatGpa(x.cgpa)}</b></td><td>${esc(x.className || '—')}${x.complete ? '' : ' <span class="form-help">(provisional)</span>'}</td>`; };
  const stuRows = students.map((s) => `<tr ${me && s.id === me.id ? 'style="background:rgba(240,170,40,.16)"' : ''}><td>${esc(s.id)}</td><td>${esc(s.name)} ${me && s.id === me.id ? '<span class="tag">YOU</span>' : ''}</td>${classCell(s.id)}<td class="row-actions"><button data-act="me" data-id="${esc(s.id)}" title="This is me">⭐</button><button data-act="stu-edit" data-id="${esc(s.id)}" title="Edit">✎</button><button data-act="stu-del" data-id="${esc(s.id)}" title="Remove (results are kept)">🗑</button></td></tr>`).join('');
  return `<p class="form-help">${esc(cls.program)}${cls.batch ? ' · ' + esc(cls.batch) : ''}. Students are added automatically from the result sheets you add (by index number). <b>Class now</b> is the class each student's current CGPA reaches (First ≥ 3.70, Second Upper ≥ 3.30, Second Lower ≥ 3.00, Pass ≥ 2.00); it stays provisional until all their module results are in. You can also add, fix or import them here. Module codes and credits come from your modules in the academic years menu.</p>
  <section class="panel"><div class="panel-head"><div class="panel-title">Class list · ${students.length} students</div></div>
    <div class="form-grid"><div class="form-field"><label>Index number</label><input id="sId"></div><div class="form-field"><label>Name (optional on sheets, shown if known)</label><input id="sName"></div></div>
    <div class="filter-row" style="margin-top:10px"><button class="button button-primary" data-act="stu-add">${ui.editStu ? 'Save student' : 'Add student'}</button>${ui.editStu ? '<button class="button button-quiet" data-act="stu-cancel">Cancel</button>' : ''}</div>
    <div class="form-field" style="margin-top:12px"><label>Optional: import a class list (CSV or Excel with "Student ID" and "Name" columns)</label><input id="rosterFile" type="file" accept=".csv,.txt,.xlsx"></div>
    ${ui.rosterPreview ? `<div class="panel" style="margin-top:10px"><b>${ui.rosterPreview.rows.length} students found</b>${ui.rosterPreview.problems.length ? `<ul>${ui.rosterPreview.problems.slice(0, 8).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}<div class="filter-row"><button class="button button-primary" data-act="roster-save">Import these students</button><button class="button button-quiet" data-act="roster-cancel">Cancel</button></div><p class="form-help">Existing IDs are skipped, never overwritten.</p></div>` : ''}
    <div class="table-wrap" style="margin-top:12px;max-height:420px"><table class="data-table"><thead><tr><th>Index number</th><th>Name</th><th>CGPA now</th><th>Class now</th><th></th></tr></thead><tbody>${stuRows || '<tr><td colspan="5">No students yet. Add a result sheet in the Exams tab.</td></tr>'}</tbody></table></div></section>`;
}

// ------------------------------------------------------------ data check: wrong IDs and messed-up marks

const SEVERITY_TONE = { error: 'red', warn: 'orange', info: 'gray' };
const CONFIDENCE = { high: ['Sure', 'green'], medium: ['Likely', 'orange'], low: ['Unsure', 'gray'] };

function viewCheck(ctx, cls) {
  const { esc } = ctx;
  const d = load(), ov = ui.checkPattern;
  const hasOv = !!(ov.prefix.trim() || ov.min.trim() || ov.max.trim());
  const ids = DC.analyzeIds(d, cls.id, hasOv ? ov : null);
  const problemMap = DC.analyzeResults(d, cls.id);
  const sum = DC.summarizeResults(problemMap);
  const students = [...R.classStudents(d, cls.id)].sort((a, b) => a.id.localeCompare(b.id));
  const pat = ids.pattern;
  const spans = pat ? pat.ranges.map(([a, b]) => `${String(a).padStart(pat.digits, '0')}–${String(b).padStart(pat.digits, '0')}`).join(', ') : '';
  ui.checkTicked = new Set([...ui.checkTicked].filter((k) => ids.issues.some((i) => i.key === k)));
  const tickedIssues = ids.issues.filter((i) => ui.checkTicked.has(i.key));
  const suggestable = ids.issues.filter((i) => i.suggestion);

  const patternPanel = `<section class="panel" style="margin-bottom:14px"><div class="panel-head"><div><div class="panel-title">Batch pattern</div><div class="panel-subtitle">${pat ? `<b>${esc(pat.example)}</b> · numbers ${spans} · ${pat.fitting} of ${pat.total} IDs fit ${pat.overridden ? '(your pattern)' : '(detected from your class list)'}` : 'Add a few students first, then the pattern is detected here.'}</div></div></div>
    <div class="filter-row"><input class="filter-input" id="ckPrefix" style="min-width:150px" placeholder="${pat ? esc(pat.prefix) : 'Prefix, e.g. ICT/25/'}" value="${esc(ov.prefix)}"><input class="filter-input" id="ckMin" style="min-width:90px;width:100px" placeholder="from" value="${esc(ov.min)}"><input class="filter-input" id="ckMax" style="min-width:90px;width:100px" placeholder="to" value="${esc(ov.max)}"><button class="button button-secondary" data-act="ck-pattern">Use this pattern</button>${hasOv ? '<button class="button button-quiet" data-act="ck-auto">Auto-detect again</button>' : ''}</div>
    <p class="form-help">Wrong detection? Type the real prefix and the first and last index number of your batch. Leave a box empty to keep what was detected.</p></section>`;

  const idRows = ids.issues.map((i) => {
    const sg = i.suggestion, conf = sg ? CONFIDENCE[sg.confidence] : null;
    const pick = i.candidates.length ? `<select class="select-small" data-ck-pick style="min-width:230px">${i.candidates.map((c) => `<option value="${esc(c.id)}">${esc(c.id)} · ${c.taken ? 'merge into ' + (c.takenName ? esc(c.takenName) : 'existing student') : 'free'} · ${esc(c.why)}</option>`).join('')}</select>` : '<span class="form-help">No automatic suggestion</span>';
    return `<tr data-ck-row="${esc(i.key)}" data-sid="${esc(i.studentId)}"><td><input type="checkbox" data-ck-tick="${esc(i.key)}" ${ui.checkTicked.has(i.key) ? 'checked' : ''}></td>
      <td><b>${esc(i.studentId)}</b></td><td>${esc(i.name && i.name !== i.studentId ? i.name : '—')}</td><td>${i.results}</td>
      <td>${pill(i.kind === 'format' ? 'Wrong format' : 'Out of range', SEVERITY_TONE[i.severity])} <span class="form-help">${esc(i.message)}</span></td>
      <td>${conf ? pill(conf[0], conf[1]) : ''} ${pick}<br><input class="filter-input" data-ck-custom style="min-width:150px;margin-top:4px" placeholder="or type the right ID"></td>
      <td class="row-actions"><button class="button button-primary" data-act="ck-fix" title="Rename, or merge if that ID already exists">Fix</button><button data-act="ck-dismiss" title="This ID is correct, stop flagging it">✓</button><button data-act="ck-del" title="Remove this student (results are kept, hidden)">🗑</button></td></tr>`;
  }).join('');

  const idPanel = `<section class="panel" style="margin-bottom:14px"><div class="panel-head"><div><div class="panel-title">Student IDs that do not fit · ${ids.issues.length}</div><div class="panel-subtitle">${ids.issues.length ? 'A fix renames the student and keeps all their results. If the corrected ID already exists, the two are merged.' : pat ? 'Every index number fits the batch pattern 🎉' : ''}${ids.dismissed ? ` ${ids.dismissed} marked as fine. <button class="text-link" data-act="ck-restore">Show them again</button>` : ''}</div></div></div>
    ${ids.issues.length ? `<div class="filter-row"><button class="button button-secondary" data-act="ck-tick-all">${tickedIssues.length === suggestable.length && suggestable.length ? 'Untick all' : `Tick all with a suggestion (${suggestable.length})`}</button><button class="button button-primary" data-act="ck-apply-ticked" ${tickedIssues.length ? '' : 'disabled'}>Apply fix to ticked (${tickedIssues.length})</button><button class="button button-danger" data-act="ck-del-ticked" ${tickedIssues.length ? '' : 'disabled'}>Delete ticked (${tickedIssues.length})</button></div>
    <div class="table-wrap" style="margin-top:10px;max-height:520px"><table class="data-table"><thead><tr><th></th><th>Index number</th><th>Name</th><th>Results</th><th>What is wrong</th><th>Correct ID</th><th></th></tr></thead><tbody>${idRows}</tbody></table></div>` : ''}</section>`;

  // ---- one student's marks
  const shown = ui.checkOnlyBad ? students.filter((x) => (problemMap.get(R.studentKey(x.id)) || []).some((p) => p.severity !== 'info')) : students;
  const firstBad = students.find((x) => (problemMap.get(R.studentKey(x.id)) || []).some((p) => p.severity !== 'info'));
  const cur = students.find((x) => ui.checkStudent && R.studentKey(x.id) === R.studentKey(ui.checkStudent)) || firstBad || students[0] || null;
  const mark = (x) => { const n = (problemMap.get(R.studentKey(x.id)) || []).filter((p) => p.severity !== 'info').length; return n ? `⚠ ${n} · ` : ''; };
  const list = shown.some((x) => cur && x.id === cur.id) || !cur ? shown : [cur, ...shown];
  const picker = `<div class="filter-row"><label class="form-help" for="ckStudent"><b>Student</b></label><select class="select-small" id="ckStudent" data-ck-student style="min-width:300px;max-width:100%">${list.map((x) => `<option value="${esc(x.id)}" ${cur && x.id === cur.id ? 'selected' : ''}>${mark(x)}${esc(x.id)}${x.name && x.name !== x.id ? ' · ' + esc(x.name) : ''}</option>`).join('')}</select><label class="form-help"><input type="checkbox" data-ck-onlybad ${ui.checkOnlyBad ? 'checked' : ''}> only students with problems</label></div>`;
  let sheetHtml = '<div class="empty-state"><p>No students yet.</p></div>';
  if (cur) {
    const sheet = DC.studentSheet(d, cls.id, cur.id, problemMap);
    const num = (v) => (v === null || v === undefined ? '' : v);
    const issueTags = (list2) => list2.map((x) => `<div>${pill(x.kind === 'missing' ? 'Missing?' : x.kind === 'marks-grade' ? 'Marks vs grade' : 'Wrong', SEVERITY_TONE[x.severity])} <span class="form-help">${esc(x.message)}</span></div>`).join('');
    const rows = sheet.rows.map(({ module: m, results, missing }) => {
      const head = `<td><b>${esc(m.code)}</b><br><span class="form-help">${esc(m.name)} · Y${m.year} S${m.semester}</span></td>`;
      const resRows = results.map(({ result: r, problems }) => `<tr data-ck-result="${esc(r.id)}" ${problems.some((x) => x.severity !== 'info') ? 'style="background:rgba(230,90,70,.10)"' : ''}>${head}<td><span class="form-help">${esc(r.examType)}${r.attempt > 1 ? ' · attempt ' + r.attempt : ''}</span></td>
        <td><select class="select-small" data-e="grade">${gradeOptions(r.grade)}</select></td>
        <td><input class="filter-input" style="min-width:64px;width:70px" data-e="marks" value="${num(r.marks)}"></td><td><input class="filter-input" style="min-width:64px;width:70px" data-e="ca" value="${num(r.ca)}"></td><td><input class="filter-input" style="min-width:64px;width:70px" data-e="esa" value="${num(r.esa)}"></td>
        <td>${issueTags(problems) || '<span class="form-help">looks fine</span>'}${r.history.length ? `<div class="form-help">edited ${r.history.length}×</div>` : ''}</td>
        <td class="row-actions"><input class="filter-input" style="min-width:110px" data-e="reason" placeholder="Reason (optional)"><button class="button button-primary" data-act="ck-save-result" data-id="${esc(r.id)}">Save</button><button data-act="ck-del-result" data-id="${esc(r.id)}" title="Delete (kept in audit log)">🗑</button></td></tr>`).join('');
      if (resRows) return resRows;
      return `<tr data-ck-missing="${esc(m.code)}" ${missing ? 'style="background:rgba(240,170,40,.10)"' : ''}>${head}<td><span class="form-help">no result</span></td>
        <td><select class="select-small" data-e="grade">${gradeOptions('')}</select></td>
        <td><input class="filter-input" style="min-width:64px;width:70px" data-e="marks"></td><td><input class="filter-input" style="min-width:64px;width:70px" data-e="ca"></td><td><input class="filter-input" style="min-width:64px;width:70px" data-e="esa"></td>
        <td>${missing ? issueTags([missing]) : '<span class="form-help">—</span>'}</td>
        <td class="row-actions"><button class="button button-secondary" data-act="ck-add-result" data-code="${esc(m.code)}">Add result</button></td></tr>`;
    }).join('');
    const probs = sheet.problems.filter((x) => x.severity !== 'info').length, hints = sheet.problems.length - probs;
    sheetHtml = `<p class="form-help">${esc(cur.id)}${cur.name && cur.name !== cur.id ? ' · ' + esc(cur.name) : ''} · ${probs ? `<b>${probs} problem${probs === 1 ? '' : 's'}</b>` : 'no problems found'}${hints ? ` · ${hints} possible missing result${hints === 1 ? '' : 's'}` : ''}. Grades are always the university's awarded grade; marks only help you spot slips.</p>
      <div class="table-wrap" style="max-height:560px"><table class="data-table"><thead><tr><th>Module</th><th>Exam</th><th>Grade</th><th>Marks</th><th>CA</th><th>ESA</th><th>Check</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="8">No modules yet.</td></tr>'}</tbody></table></div>`;
  }
  const badList = students.filter((x) => (problemMap.get(R.studentKey(x.id)) || []).some((p) => p.severity !== 'info'));
  const badChips = badList.length ? `<div class="filter-row" style="flex-wrap:wrap">${badList.slice(0, 40).map((x) => `<button class="button ${cur && x.id === cur.id ? 'button-primary' : 'button-quiet'}" data-act="ck-open" data-id="${esc(x.id)}">${esc(x.id)} · ${(problemMap.get(R.studentKey(x.id)) || []).filter((p) => p.severity !== 'info').length}</button>`).join('')}${badList.length > 40 ? `<span class="form-help">+${badList.length - 40} more, use the list</span>` : ''}</div>` : '';
  const marksPanel = `<section class="panel"><div class="panel-head"><div><div class="panel-title">Check and correct one student's results</div><div class="panel-subtitle">${sum.students ? `${sum.students} student${sum.students === 1 ? '' : 's'} with messed-up results (red rows)` : 'No wrong grades or marks found'}${sum.hintsOnly ? ` · ${sum.hintsOnly} with possible missing results` : ''}</div></div></div>${badChips}${picker}${sheetHtml}</section>`;
  return `<p class="form-help">Finds index numbers that do not fit the batch (a scanned 835 read as 635), and results that look wrong. Nothing changes until you press Fix, Apply or Save, and every change is saved in the audit log.</p>${patternPanel}${idPanel}${marksPanel}`;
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
    <div class="table-wrap" style="margin-top:10px"><table class="data-table"><thead><tr><th>Grade</th><th>Grade point</th><th>Marks guideline</th><th>Description</th></tr></thead><tbody>${POLICY.grades.map((g, i) => `<tr><td><b>${g.grade}</b></td><td>${g.point.toFixed(2)}</td><td>${g.min}${i === 0 ? ' and above' : i === POLICY.grades.length - 1 ? ' to 34' : '+'}</td><td>${g.description}</td></tr>`).join('')}</tbody></table></div>
    <p class="form-help">SGPA = Σ(Ci × GPi) / ΣCi over registered GPA modules. N (concession) and W (withdrawn) are excluded; E (CA &amp; ESA / CA / ESA) count as 0.0. Pass marks: CA ≥ ${POLICY.passMarks.CA} (grade C-), ESA ≥ ${POLICY.passMarks.ESA} (grade D). Marks ranges are examiner guidelines only; the awarded grade is always what you enter.</p>
    <p class="form-help">Semester completed successfully only with SGPA ≥ 2.00, no E grade, and at most three grades at C- or D. Classes (CGPA): First ≥ 3.70, Second Upper ≥ 3.30, Second Lower ≥ 3.00, Pass ≥ 2.00.</p></section>
  <section class="panel"><div class="panel-title">Not defined in the handbook pages</div><p class="form-help">These were not in the pages you supplied, so they are configurable and marked as needing your confirmation.</p>
    <div class="form-grid" style="margin-top:8px">
      <div class="form-field"><label>Ties in a ranking ${pill('unconfirmed', 'orange')}</label><select data-set="tieRule">${['competition', 'dense'].map((v) => `<option value="${v}" ${d.settings.tieRule === v ? 'selected' : ''}>${v === 'competition' ? 'Equal rank, next rank skipped (1, 2, 2, 4)' : 'Equal rank, no skipping (1, 2, 2, 3)'}</option>`).join('')}</select></div>
      <div class="form-field"><label>Repeated module: which attempt counts ${pill('unconfirmed', 'orange')}</label><select data-set="repeatAttemptRule"><option value="latest" ${d.settings.repeatAttemptRule === 'latest' ? 'selected' : ''}>Latest attempt</option><option value="best" ${d.settings.repeatAttemptRule === 'best' ? 'selected' : ''}>Best attempt</option></select></div>
      <div class="form-field"><label>Repeat attempt grade cap ${pill('unconfirmed', 'orange')}</label><select data-set="repeatGradeCap"><option value="" ${!d.settings.repeatGradeCap ? 'selected' : ''}>No cap (use the awarded grade)</option><option value="C" ${d.settings.repeatGradeCap === 'C' ? 'selected' : ''}>Cap at C</option></select></div>
      <div class="form-field"><label>Displayed decimals</label><input disabled value="${u.displayDecimals.value} decimals, as printed on the official GPA sheet (full precision kept; rounding half-up for display)"></div></div></section></div>
  <section class="panel" style="margin-top:14px"><div class="panel-title">Backup &amp; restore</div><p class="form-help">This data is kept separate from the normal UniDesk backup and from cloud sync. Keep backups private; they contain classmates' names, IDs and results. Do not put them in Git.</p>
    <div class="filter-row"><button class="button button-secondary" data-act="backup">Download results backup</button><label class="button button-quiet" style="cursor:pointer">Restore from backup<input id="restoreFile" type="file" accept=".json" hidden></label></div></section>
  <section class="panel" style="margin-top:14px"><div class="panel-title">Audit log (latest 40)</div><div class="table-wrap" style="margin-top:8px;max-height:320px"><table class="data-table"><thead><tr><th>When</th><th>Action</th><th>Type</th><th>Item</th><th>Note</th></tr></thead><tbody>${audit || '<tr><td colspan="5">Nothing yet.</td></tr>'}</tbody></table></div></section>`;
}

// ------------------------------------------------------------ public API

const CLEAR = {
  dashboard: ['Reset my index number', 'Forget my index number on this tab? Results stay saved.'],
  rankings: ['Reset ranking history of this semester', 'Delete the saved ranking history of the selected semester? Results stay saved and current rankings are recalculated.'],
  history: ['Clear all ranking history', 'Delete ALL saved ranking history? Results stay saved.'],
  class: ['Clear the class list', 'Remove every student from the class list and hide their results? This also hides your own results until the sheets are added again.'],
  rules: ['Reset settings to defaults', 'Reset tie, repeat and cap settings to their defaults?'],
};

/** Create the class automatically and keep the results modules in step with the app's modules. */
function prepare(ctx) {
  let d = load();
  if (!d.classes.length) { const r = R.ensureClass(d, { program: ctx.profile?.degree, university: ctx.profile?.university, faculty: ctx.profile?.faculty }, new Date().toISOString()); d = r.db; }
  const cid = d.activeClassId || d.classes[0].id;
  const sy = R.syncModules(d, cid, ctx.modules(), new Date().toISOString());
  if (sy.db !== d || d !== db) { db = sy.db; persist(ctx); }
}

export function renderResultsPage(ctx) {
  load(); prepare(ctx);
  const cls = clsOf(), d = load();
  if (ui.tab === 'add' || ui.tab === 'import') ui.tab = 'exams';
  const view = { dashboard: viewDashboard, calc: viewCalc, rankings: viewRankings, exams: viewExams, class: viewClass, check: viewCheck, history: viewHistory, rules: (c) => viewRules(c) }[ui.tab];
  const clear = CLEAR[ui.tab] ? `<div class="filter-row" style="margin-top:18px"><button class="button button-danger" data-act="clear-tab" data-name="${ui.tab}">${CLEAR[ui.tab][0]}</button></div>` : '';
  const tabs = `<div class="tabs">${TABS.map(([k, l]) => `<button class="tab-btn ${ui.tab === k ? 'active' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>`;
  return `${ctx.renderHeading('ACADEMICS', 'Results &amp; Rankings', 'Official GPA, module ranks and your class position, recalculated automatically.', '')}${selfBar(ctx, d)}${tabs}<div id="resultsBody">${view(ctx, cls)}${clear}</div>`;
}

export function mountResultsPage(root, ctx) { bind(root, ctx); }

function bind(root, ctx) {
  const { toast } = ctx;
  const $ = (s) => root.querySelector(s);
  const val = (id) => ($(id) ? $(id).value : '');
  const reload = () => ctx.rerender();
  const now = () => new Date().toISOString();
  const cid = () => load().activeClassId;
  const appMod = (id) => ctx.modules().find((m) => m.id === id);

  /** Keep the tick buttons in step with the ticked rows WITHOUT redrawing, so chosen suggestions and typed IDs are not lost. */
  function syncTicks() {
    const n = ui.checkTicked.size, rows = [...root.querySelectorAll('[data-ck-row]')], sg = rows.filter((tr) => tr.querySelector('[data-ck-pick]'));
    const a = $('[data-act="ck-apply-ticked"]'), x = $('[data-act="ck-del-ticked"]'), all = $('[data-act="ck-tick-all"]');
    if (a) { a.textContent = `Apply fix to ticked (${n})`; a.disabled = !n; }
    if (x) { x.textContent = `Delete ticked (${n})`; x.disabled = !n; }
    if (all) all.textContent = sg.length && sg.every((tr) => ui.checkTicked.has(tr.dataset.ckRow)) ? 'Untick all' : `Tick all with a suggestion (${sg.length})`;
  }

  /** The database as the review screen should see it: with this sheet's module present, even before anything is saved. */
  function dbForReview(rv) {
    const m = appMod(rv.moduleId);
    if (!m || !rv.moduleCode) return load();
    let d = load();
    // Adding the same file again replaces its old results, instead of calling every row "already saved".
    if (replaces(d, rv)) d = R.clearResults(d, cid(), { moduleCode: rv.moduleCode, examName: rv.examName }, now()).db;
    const have = R.classModules(d, cid()).find((x) => moduleMatches(x.code, rv.moduleCode));
    const r = R.upsertModule(d, { classId: cid(), code: rv.moduleCode, name: m.name, year: m.year, semester: m.semester, gpa: have ? have.gpa : true, exempt: have ? have.exempt : false }, now());
    return r.ok ? r.db : d;
  }
  const replaces = (d, rv) => R.sheetsFor(d, cid(), rv.moduleCode, rv.examName).some((s) => s.fileName === rv.fileName);
  function rebuild(rv) {
    rv.rows = buildReview(dbForReview(rv), cid(), rv.extracted.map((r) => ({ ...r, moduleCode: rv.moduleCode, examType: rv.examName, attempt: rv.attempt })), { moduleCode: rv.moduleCode, allowNew: true });
    const keep = new Set([...rv.picked].filter((i) => rv.rows[i] && !['unmatched', 'invalid', 'duplicate', 'missing'].includes(rv.rows[i].status)));
    rv.rows.forEach((r) => { if (r.status === 'ok' || r.status === 'new') keep.add(r.index); });
    rv.picked = keep;
  }

  async function startSheet(file, mid, examName) {
    const m = appMod(mid), d = load();
    if (!m) return toast('Module not found.', 'error');
    const exam = R.examsFor(d, cid(), m.year, m.semester).find((e) => e.name === examName) || R.examsFor(d, cid(), m.year, m.semester)[0];
    const ext = file.name.toLowerCase().split('.').pop();
    if (file.type.startsWith('image/')) return toast('Photos are not supported yet. Please use the PDF (scanned PDFs are read offline), CSV or Excel result sheet.', 'error');
    try {
      let lines = [], res;
      const detected0 = detectModuleCode(file.name, []);
      if (ext === 'pdf') lines = await ctx.readPdfLines(file);
      const det = detectModuleCode(file.name, lines);
      const code = m.code || det.code;
      let scanned = false;
      if (ext === 'pdf') {
        res = resultsFromLinesOpen(lines, { moduleCode: code, selfIndex: d.selfIndex });
        if (!res.rows.length) { // pictures of tables: read them with the offline OCR
          toast('This PDF holds pictures of tables, not text. Reading it with the offline reader (about 20 seconds)…');
          res = await ocrPdf(ctx, file, { moduleCode: code, selfIndex: d.selfIndex }); scanned = true;
        }
      }
      else if (ext === 'xlsx') res = resultsFromTable(readXlsx(new Uint8Array(await file.arrayBuffer()), ctx.zip), { moduleCode: code });
      else res = resultsFromTable(parseCsv(await file.text()), { moduleCode: code });
      if (!res.rows.length) return toast(`${scanned ? 'The offline reader ran, but found no Index / Grade table in this PDF.' : (res.problems[0] || 'No results found in this file.')} ${READER}`, 'error');
      const notes = [];
      if (scanned) notes.push(`Read from a scanned image: ${res.rows.length} rows. Check each flagged row against the original.`);
      if (res.repaired && res.repaired.length) notes.push(`${res.repaired.length} index number(s) were repaired from the numbering sequence: ${res.repaired.map((r) => `${r.from || '?'} → ${r.to}`).join(', ')}.`);
      if (res.gaps && res.gaps.length) notes.push(`Index numbers that may be missing from the sheet: ${res.gaps.join(', ')}.`);
      const rv = { moduleId: m.id, moduleName: m.name, moduleCode: code, examName: exam.name, attempt: exam.attempt || 1, file, fileName: file.name, extracted: res.rows, rows: [], picked: new Set(), notes, warn: '', codeNote: m.code ? 'Taken from the module.' : det.code ? `Detected from the ${det.fromName ? 'file name' : 'sheet'}. Change it if wrong.` : 'No code found in the file or its name. Type it here.' };
      if (replaces(d, rv)) notes.push('This file was added before. Saving replaces its old results.');
      if (m.code && det.code && R.studentKey(det.code) !== R.studentKey(m.code)) rv.warn = `This sheet looks like ${det.code} but the module is ${m.code}. Check you chose the right module.`;
      if (det.conflict) rv.warn = `The file name says ${det.fromName} but the sheet says ${det.fromText}. Check the module code.`;
      void detected0;
      rebuild(rv); ui.review = rv; ui.tab = ui.tab === 'class' ? 'exams' : ui.tab; reload();
    } catch (err) { console.warn(err); toast(`Could not read this file: ${err && err.message ? err.message : err}. ${READER}`, 'error'); }
  }

  async function startRoster(file) {
    try {
      const ext = file.name.toLowerCase().split('.').pop();
      const rows = ext === 'xlsx' ? readXlsx(new Uint8Array(await file.arrayBuffer()), ctx.zip) : parseCsv(await file.text());
      ui.rosterPreview = rosterFromTable(rows); reload();
    } catch (err) { console.warn(err); toast('Could not read this file.', 'error'); }
  }

  root.onchange = async (e) => {
    const t = e.target, d = load();
    if (t.matches('[data-calc-student]')) { ui.calcStudent = t.value; return reload(); }
    if (t.matches('[data-ck-student]')) { ui.checkStudent = t.value; return reload(); }
    if (t.matches('[data-ck-onlybad]')) { ui.checkOnlyBad = t.checked; return reload(); }
    if (t.matches('[data-ck-tick]')) { if (t.checked) ui.checkTicked.add(t.dataset.ckTick); else ui.checkTicked.delete(t.dataset.ckTick); syncTicks(); return undefined; }
    if (t.matches('[data-sem]')) { const [y, s] = t.value.split('-').map(Number); ui.year = y; ui.sem = s; ui.modCode = null; ui.problems = null; return reload(); }
    if (t.matches('[data-mod]')) { ui.modCode = t.value; ui.editId = null; ui.problems = null; return reload(); }
    if (t.matches('[data-set]')) { const key = t.dataset.set; db = { ...d, settings: { ...d.settings, [key]: t.value || null } }; return commit(ctx, db, 'Setting changed: ' + key, cid()); }
    if (t.id === 'rMarks' && $('#rGuide')) { const g = suggestGradeForMarks(t.value); $('#rGuide').textContent = g ? `Examiner guideline for ${t.value}%: ${g}. Choose the grade the university awarded.` : 'Marks never become a grade automatically.'; return undefined; }
    if (t.matches('[data-sheet-file]') && t.files[0]) { const f = t.files[0], mid = t.dataset.mid, ex = t.dataset.exam; t.value = ''; return startSheet(f, mid, ex); }
    if (t.id === 'rosterFile' && t.files[0]) return startRoster(t.files[0]);
    if (t.id === 'restoreFile' && t.files[0]) {
      const p = R.parseBackup(await t.files[0].text());
      if (!p.ok) return toast(p.error, 'error');
      if (!window.confirm('Restoring replaces ALL results data currently stored in UniDesk. Continue?')) return undefined;
      db = p.db; persist(ctx); toast('Results backup restored'); return reload();
    }
    if (t.matches('[data-gpa]')) {
      const d = load(), id = d.activeClassId;
      const saved = R.classModules(d, id).find((x) => moduleMatches(x.code, t.dataset.gpa));
      if (!saved) return undefined;
      const r = R.upsertModule(d, { ...saved, gpa: t.checked }, new Date().toISOString());
      if (!r.ok) return toast(r.errors[0].message, 'error');
      return commit(ctx, r.db, `${saved.code} ${t.checked ? 'counts' : 'does not count'} for GPA`, id);
    }
    if (t.matches('[data-pick]')) { const i = Number(t.dataset.pick); if (t.checked) ui.review.picked.add(i); else ui.review.picked.delete(i); return undefined; }
    if (t.id === 'rvCode') { ui.review.moduleCode = t.value.trim().toUpperCase(); ui.review.warn = ''; rebuild(ui.review); return reload(); }
    if (t.matches('[data-f]')) {
      const rv = ui.review, i = Number(t.dataset.i), f = t.dataset.f, row = rv.extracted[i];
      row[f] = t.value.trim(); row.confidence = 1; row.flags = []; if (f === 'studentId') row.studentName = row.studentName || '';
      rebuild(rv); return reload();
    }
    return undefined;
  };

  root.onclick = async (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) { ui.tab = tab.dataset.tab; ui.problems = null; ui.editId = null; return reload(); }
    const b = e.target.closest('[data-act]');
    if (!b) return undefined;
    const act = b.dataset.act, d = load(), cls = clsOf();
    const sem = cls ? pickSemester(cls.id) : null;

    // ---- data check
    if (act === 'ck-pattern') { ui.checkPattern = { prefix: val('#ckPrefix'), min: val('#ckMin'), max: val('#ckMax') }; ui.checkTicked.clear(); return reload(); }
    if (act === 'ck-auto') { ui.checkPattern = { prefix: '', min: '', max: '' }; ui.checkTicked.clear(); return reload(); }
    if (act === 'ck-restore') return commit(ctx, R.setDismissed(d, null, now()).db, '', null);
    if (act === 'ck-tick-all') {
      const sg = [...root.querySelectorAll('[data-ck-row]')].filter((tr) => tr.querySelector('[data-ck-pick]')), all = sg.length && sg.every((tr) => ui.checkTicked.has(tr.dataset.ckRow));
      sg.forEach((tr) => { const box = tr.querySelector('[data-ck-tick]'); if (all) { ui.checkTicked.delete(tr.dataset.ckRow); box.checked = false; } else { ui.checkTicked.add(tr.dataset.ckRow); box.checked = true; } });
      return syncTicks();
    }
    if (act === 'ck-open') { ui.checkStudent = b.dataset.id; return reload(); }
    if (act === 'ck-apply-ticked' || act === 'ck-del-ticked' || act === 'ck-fix' || act === 'ck-dismiss' || act === 'ck-del') {
      const ov = ui.checkPattern, hasOv = !!(ov.prefix.trim() || ov.min.trim() || ov.max.trim());
      const found = DC.analyzeIds(d, cls.id, hasOv ? ov : null).issues;
      const chosen = (tr) => { const custom = tr.querySelector('[data-ck-custom]'), pickEl = tr.querySelector('[data-ck-pick]'); return (custom && custom.value.trim()) || (pickEl ? pickEl.value : ''); };
      if (act === 'ck-apply-ticked') {
        const fixes = [...root.querySelectorAll('[data-ck-row]')].filter((tr) => ui.checkTicked.has(tr.dataset.ckRow)).map((tr) => ({ from: tr.dataset.sid, to: chosen(tr) })).filter((f) => f.to);
        if (!fixes.length) return toast('Tick rows that have a suggestion or type the correct ID first.', 'error');
        if (!window.confirm(`Apply ${fixes.length} correction${fixes.length === 1 ? '' : 's'}?\n\n${fixes.slice(0, 12).map((f) => `${f.from}  →  ${f.to}`).join('\n')}${fixes.length > 12 ? '\n…' : ''}\n\nIf a corrected ID already exists, the two students are merged. Everything is kept in the audit log.`)) return undefined;
        const r = R.applyIdFixes(d, cls.id, fixes, now());
        ui.checkTicked.clear();
        const merged = r.applied.filter((x) => x.action === 'merge').length;
        toast(`${r.applied.length} fixed${merged ? ` (${merged} merged)` : ''}${r.failed.length ? `, ${r.failed.length} could not be applied: ${r.failed[0].error}` : ''}`, r.failed.length ? 'error' : undefined);
        return commit(ctx, r.db, `Data check: ${r.applied.length} student ID${r.applied.length === 1 ? '' : 's'} corrected`, cls.id);
      }
      if (act === 'ck-del-ticked') {
        const rows = found.filter((i) => ui.checkTicked.has(i.key));
        if (!rows.length) return undefined;
        if (!window.confirm(`Remove ${rows.length} student${rows.length === 1 ? '' : 's'} from the class list?\n\n${rows.slice(0, 12).map((i) => i.studentId).join(', ')}${rows.length > 12 ? ', …' : ''}\n\nTheir results stay in the database but are hidden and no longer ranked.`)) return undefined;
        const r = R.removeStudents(d, cls.id, rows.map((i) => i.studentId), now());
        ui.checkTicked.clear(); toast(`${r.removed.length} removed`);
        return commit(ctx, r.db, `Data check: ${r.removed.length} student${r.removed.length === 1 ? '' : 's'} removed`, cls.id);
      }
      const tr = b.closest('tr'), sid = tr ? tr.dataset.sid : '';
      if (act === 'ck-fix') {
        const to = chosen(tr);
        if (!to) return toast('Pick a suggestion or type the correct ID first.', 'error');
        const exists = d.students.some((x) => x.classId === cls.id && R.studentKey(x.id) === R.studentKey(to) && !x.removed);
        if (exists && !window.confirm(`${to} already exists. Merge ${sid} into ${to}? Their results move over and ${sid} is removed.`)) return undefined;
        const r = R.applyIdFixes(d, cls.id, [{ from: sid, to }], now());
        if (r.failed.length) return toast(r.failed[0].error, 'error');
        const a = r.applied[0];
        toast(a.action === 'merge' ? `Merged into ${a.to}${a.conflicts ? ` (${a.conflicts} duplicate result${a.conflicts === 1 ? '' : 's'} hidden)` : ''}` : `Renamed to ${a.to}`);
        return commit(ctx, r.db, `Data check: ${sid} → ${a.to}`, cls.id);
      }
      if (act === 'ck-dismiss') { const key = tr ? tr.dataset.ckRow : ''; return commit(ctx, R.setDismissed(d, [key], now()).db, '', null); }
      if (act === 'ck-del') {
        if (!window.confirm(`Remove ${sid} from the class list? Their saved results are kept but hidden and no longer ranked.`)) return undefined;
        const r = R.removeStudent(d, cls.id, sid, now());
        return r.ok ? commit(ctx, r.db, 'Data check: student removed', cls.id) : toast(r.errors[0].message, 'error');
      }
    }
    if (act === 'ck-save-result' || act === 'ck-del-result' || act === 'ck-add-result') {
      const tr = b.closest('tr'), pick = (f) => (tr.querySelector(`[data-e="${f}"]`) || {}).value ?? '';
      if (act === 'ck-del-result') {
        if (!window.confirm('Delete this result? It disappears from calculations but stays in the audit log.')) return undefined;
        const r = R.deleteResult(d, b.dataset.id, { at: now(), reason: 'data check' });
        return r.ok ? commit(ctx, r.db, 'Data check: result deleted', cls.id) : toast(r.errors[0].message, 'error');
      }
      if (act === 'ck-save-result') {
        const r = R.editResult(d, b.dataset.id, { grade: pick('grade'), marks: pick('marks'), ca: pick('ca'), esa: pick('esa') }, { at: now(), reason: pick('reason') || 'data check' });
        if (!r.ok) return toast(r.errors[0].message, 'error');
        toast('Result corrected. The old values are kept in its history.'); return commit(ctx, r.db, 'Data check: result corrected', cls.id);
      }
      const mod = R.classModules(d, cls.id).find((m) => moduleMatches(m.code, b.dataset.code));
      const who = val('#ckStudent') || ui.checkStudent;
      if (!mod || !who) return toast('Choose a student first.', 'error');
      const row = { classId: cls.id, studentId: who, moduleCode: mod.code, grade: pick('grade'), marks: pick('marks'), ca: pick('ca'), esa: pick('esa'), examType: R.defaultExamName(mod.semester), attempt: 1 };
      const r = R.addResults(d, [row], { source: 'manual', at: now(), note: 'data check' });
      if (!r.ok) return toast(r.problems[0].errors[0].message, 'error');
      toast('Result added. Rankings updated.'); return commit(ctx, r.db, `Data check: ${mod.code} result added`, cls.id);
    }

    if (act === 'self-save') { const r = R.setSelfIndex(d, val('#selfIndex'), now()); return commit(ctx, r.db, 'My index number set', cid()); }
    if (act === 'go-results') { ui.tab = 'exams'; return ctx.goResults(); }
    if (act === 'set-code') {
      const inp = root.querySelector(`[data-code-input="${b.dataset.mid}"]`), code = (inp ? inp.value : '').trim().toUpperCase();
      const m = appMod(b.dataset.mid);
      if (!m) return undefined;
      if (!/^[A-Z]{3}\s?\d{4}$/.test(code)) return toast('A module code is three letters and four digits, like IIC 1082.', 'error');
      ctx.setModuleCode(m.id, code.replace(/^([A-Z]{3})\s?(\d{4})$/, '$1 $2')); toast('Module code saved'); return reload();
    }
    if (act === 'import-tick-all') {
      const list = tickable(ui.review), all = list.every((r) => ui.review.picked.has(r.index));
      list.forEach((r) => (all ? ui.review.picked.delete(r.index) : ui.review.picked.add(r.index)));
      return reload();
    }
    if (act === 'exam-add') {
      const y = Number(b.dataset.y), s = Number(b.dataset.s), name = val(`#exName-${y}-${s}`);
      const r = R.addExam(d, { classId: cid(), year: y, semester: s, name }, now());
      return r.ok ? commit(ctx, r.db, 'Exam added', null) : toast(r.errors[0].message, 'error');
    }
    if (act === 'sheet-remove') {
      if (!window.confirm('Remove this result sheet and the results that came from it for this module? (kept in the audit log)')) return undefined;
      const m = appMod(b.dataset.mid);
      const r = R.clearResults(d, cid(), { sheetId: b.dataset.sheet, moduleCode: m ? m.code : '', examName: b.dataset.exam }, now());
      return commit(ctx, r.db, 'Result sheet removed', cid());
    }
    if (act === 'clear-module') {
      if (!window.confirm('Remove all result sheets and results of this module? (kept in the audit log)')) return undefined;
      const m = appMod(b.dataset.mid); if (!m || !m.code) return undefined;
      return commit(ctx, R.clearResults(d, cid(), { moduleCode: m.code }, now()).db, 'Module results cleared', cid());
    }
    if (act === 'clear-sem') {
      if (!window.confirm('Remove all result sheets and results of this semester? (kept in the audit log)')) return undefined;
      return commit(ctx, R.clearResults(d, cid(), { year: Number(b.dataset.y), semester: Number(b.dataset.s) }, now()).db, 'Semester results cleared', cid());
    }
    if (act === 'clear-tab') {
      const name = b.dataset.name;
      const msg = name === 'exams' ? 'Remove ALL result sheets and results? (kept in the audit log; ranking history is not touched)' : CLEAR[name][1];
      if (!window.confirm(msg)) return undefined;
      const r = R.clearTab(d, cid(), name, name === 'rankings' && sem ? { year: sem.year, semester: sem.semester } : {}, now());
      if (!r.ok) return toast(r.errors[0].message, 'error');
      toast('Cleared'); return commit(ctx, r.db, name === 'exams' || name === 'class' ? 'Data cleared' : '', name === 'exams' || name === 'class' ? cid() : null);
    }
    if (act === 'stu-add') {
      const r = ui.editStu ? R.updateStudent(d, cls.id, ui.editStu, { id: val('#sId'), name: val('#sName') }, now()) : R.addStudent(d, { classId: cls.id, id: val('#sId'), name: val('#sName') }, now());
      if (!r.ok) return toast(r.errors[0].message, 'error');
      ui.editStu = null; return commit(ctx, r.db, 'Class list changed', cls.id);
    }
    if (act === 'stu-edit') { const s = d.students.find((x) => R.studentKey(x.id) === R.studentKey(b.dataset.id) && x.classId === cls.id); ui.editStu = s.id; reload(); $('#sId').value = s.id; $('#sName').value = s.name; return undefined; }
    if (act === 'stu-cancel') { ui.editStu = null; return reload(); }
    if (act === 'stu-del') { if (!window.confirm('Remove this student from the class list? Their saved results are kept but no longer ranked.')) return undefined; const r = R.removeStudent(d, cls.id, b.dataset.id, now()); return r.ok ? commit(ctx, r.db, 'Student removed', cls.id) : toast(r.errors[0].message, 'error'); }
    if (act === 'calc-me') { ui.calcStudent = null; return reload(); }
    if (act === 'me') { const r = R.setSelfIndex(d, b.dataset.id, now()); return commit(ctx, r.db, 'My index number set', cls.id); }
    if (act === 'roster-cancel') { ui.rosterPreview = null; return reload(); }
    if (act === 'roster-save') { const r = R.importStudents(d, cls.id, ui.rosterPreview.rows, now()); ui.rosterPreview = null; toast(`${r.added.length} added, ${r.skipped.length} already existed${r.invalid.length ? `, ${r.invalid.length} invalid` : ''}`); return commit(ctx, r.db, 'Class list imported', cls.id); }
    if (act === 'add-one' || act === 'add-bulk') {
      const base = { classId: cls.id, moduleCode: ui.modCode, examType: val('#rExamType'), examName: val('#rExamName'), date: val('#rDate'), attempt: val('#rAttempt') };
      let rows;
      if (act === 'add-one') rows = [{ ...base, studentId: val('#rStudent'), grade: val('#rGrade'), marks: val('#rMarks'), ca: val('#rCa'), esa: val('#rEsa') }];
      else rows = val('#bulk').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const [studentId, grade, marks] = l.split(/[,;\t]/).map((x) => x.trim()); return { ...base, studentId, grade, marks: marks || '' }; });
      if (!rows.length) return toast('Nothing to save.', 'error');
      const adopt = R.adoptStudents(d, cls.id, rows.map((r) => ({ id: r.studentId })).filter((r) => r.id), now());
      const r = R.addResults(adopt.db, rows, { source: act === 'add-one' ? 'manual' : 'bulk', at: now() });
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
      const rv = ui.review;
      if (!rv.moduleCode || !/^[A-Za-z]{3}\s?\d{4}$/.test(rv.moduleCode)) return toast('Enter the module code first (three letters and four digits).', 'error');
      if (rv.warn && !window.confirm(`${rv.warn}\n\nSave anyway?`)) return undefined;
      const m = appMod(rv.moduleId);
      const picked = confirmedRows(rv.rows, [...rv.picked]);
      if (!picked.length) return toast('Tick at least one valid row first.', 'error');
      if (!m.code) ctx.setModuleCode(m.id, rv.moduleCode.replace(/^([A-Za-z]{3})\s?(\d{4})$/, (x, a, n) => `${a.toUpperCase()} ${n}`));
      let nd = dbForReview(rv);
      nd = R.adoptStudents(nd, cid(), rv.rows.filter((r) => rv.picked.has(r.index) && r.matchedStudentId).map((r) => ({ id: r.matchedStudentId, name: r.studentName }))).db;
      const res = R.addResults(nd, picked.map((r) => ({ ...r, classId: cid(), examType: rv.examName, attempt: rv.attempt })), { source: 'import', at: now(), onlyValid: true, note: `Imported from ${rv.fileName}` });
      if (!res.saved.length) return toast('Nothing could be saved. Check the highlighted rows.', 'error');
      const docId = `doc_${Date.now()}`;
      try { await keepDoc(docId, rv.file); } catch (err) { console.warn('Original not stored', err); }
      const sh = R.addSheet(res.db, { classId: cid(), moduleCode: rv.moduleCode, examName: rv.examName, year: m.year, semester: m.semester, fileName: rv.fileName, docId, rows: res.saved.length }, now());
      const skipped = picked.length - res.saved.length;
      ui.review = null; toast(`${res.saved.length} results saved${skipped ? `, ${skipped} skipped` : ''}. Rankings updated.`);
      return commit(ctx, sh.db, `${rv.moduleCode} ${rv.examName}: ${res.saved.length} results imported`, cid());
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
      if (!me) return toast('Enter your index number first (top of this page).', 'error');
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

export const _test = { KEY, setTab: (t) => { ui.tab = t; } };
