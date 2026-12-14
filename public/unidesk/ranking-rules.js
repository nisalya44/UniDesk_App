/**
 * ranking-rules.js
 * ---------------------------------------------------------------------------
 * Pure ranking logic: module rankings, semester class ranking (by SGPA), rank movement,
 * "who is above / below me" and ranking snapshots. No DOM, no storage.
 *
 * The handbook pages supplied do NOT describe a ranking method or a tie policy, so:
 *  - ties follow `tieRule` (default "competition": 1, 2, 2, 4) - configurable and shown as unconfirmed;
 *  - a module is ranked on MARKS only when every ranked student has a mark, otherwise on the
 *    official GRADE order; students without a result are never ranked;
 *  - a semester ranking is FINAL only when every student on the roster has a complete semester,
 *    otherwise it is PROVISIONAL and compares students on the modules everybody has results for.
 */
import { POLICY, calculateSgpa, gradeInfo, gradeRank, moduleKey, effectiveAttempt, normalizeGrade } from './gpa-rules.js';

export const TIE_RULES = Object.freeze(['competition', 'dense', 'ordinal']);

/** Build { studentId: { moduleKey: { attempts: [...] } } } from flat result records (superseded rows are ignored). */
export function indexResults(records) {
  const out = {};
  for (const r of records || []) {
    if (!r || r.supersededBy || r.deleted) continue;
    const key = moduleKey(r.moduleCode || r.moduleKey);
    if (!r.studentId || !key) continue;
    const byModule = (out[r.studentId] ||= {});
    const slot = (byModule[key] ||= { attempts: [] });
    slot.attempts.push({ grade: r.grade, marks: r.marks, ca: r.ca, esa: r.esa, attempt: r.attempt || 1, date: r.date || r.examDate || '', id: r.id });
  }
  return out;
}

/**
 * Give every item a rank. `items` need a numeric `value` (higher = better); items with a null value are unranked.
 * Ties follow the rule. `precision` (decimals) makes values that agree at that precision tie.
 */
export function assignRanks(items, { tieRule = POLICY.unspecified.tieRule.value, precision = POLICY.unspecified.tiePrecision.value } = {}) {
  const norm = (v) => (precision === null || precision === undefined ? v : Number(v.toFixed(precision)));
  const ranked = items.filter((i) => i.value !== null && i.value !== undefined && Number.isFinite(i.value)).map((i) => ({ ...i, _cmp: norm(i.value) }));
  ranked.sort((a, b) => b._cmp - a._cmp || b.value - a.value || String(a.id).localeCompare(String(b.id)));
  let position = 0, dense = 0, last;
  const rows = ranked.map((item, idx) => {
    position = idx + 1;
    const tied = idx > 0 && item._cmp === last;
    if (!tied) dense += 1;
    let rank = position;
    if (tieRule === 'dense') rank = dense;
    else if (tieRule === 'competition') rank = tied ? rows_rank(idx) : position;
    last = item._cmp;
    item._rank = rank;
    return item;
  });
  function rows_rank(idx) { return ranked[idx - 1]._rank; }
  const counts = new Map();
  rows.forEach((r) => counts.set(r._cmp, (counts.get(r._cmp) || 0) + 1));
  const result = rows.map(({ _cmp, _rank, ...rest }) => ({ ...rest, rank: _rank, tied: counts.get(_cmp) > 1 }));
  const unranked = items.filter((i) => i.value === null || i.value === undefined || !Number.isFinite(i.value));
  return { ranked: result, unranked };
}

/**
 * Ranking for one module.
 * students: [{id,name}], index: output of indexResults, module: {code,name}
 */
export function rankModule(students, index, module, options = {}, policy = POLICY) {
  const key = moduleKey(module.code);
  const entries = students.map((s) => {
    const slot = index[s.id]?.[key];
    const chosen = slot ? effectiveAttempt(slot.attempts, options, policy) : null;
    const info = chosen ? gradeInfo(chosen.grade, policy) : null;
    const marks = chosen && chosen.marks !== '' && chosen.marks !== null && chosen.marks !== undefined && Number.isFinite(Number(chosen.marks)) ? Number(chosen.marks) : null;
    return { id: s.id, name: s.name, grade: info ? info.grade : null, gradePoint: info && info.counts ? info.point : null, marks, hasResult: !!info };
  });
  const rankable = entries.filter((e) => e.hasResult && e.gradePoint !== null);
  const everyHasMarks = rankable.length > 0 && rankable.every((e) => e.marks !== null);
  const basis = everyHasMarks ? 'marks' : 'grade';
  // Grade basis follows the order of the official grade table (A+ above A above A- ...), so A+ and A (both 4.0) are not tied.
  const order = policy.grades.length;
  const items = rankable.map((e) => ({ ...e, value: basis === 'marks' ? e.marks : order - gradeRank(e.grade) }));
  const { ranked } = assignRanks(items, { tieRule: options.tieRule, precision: null });
  const pendingStudents = entries.filter((e) => !e.hasResult);
  const excluded = entries.filter((e) => e.hasResult && e.gradePoint === null);
  return {
    module: { code: module.code, name: module.name || '' },
    basis,
    rows: ranked.map((r) => ({ rank: r.rank, tied: r.tied, id: r.id, name: r.name, marks: r.marks, grade: r.grade, gradePoint: r.gradePoint })),
    total: ranked.length,
    pending: pendingStudents.length,
    excluded: excluded.length,
    note: basis === 'grade' && rankable.length ? 'Ranked by grade order because not every student has a mark.' : '',
    status: rankable.length === 0 ? 'no-results' : pendingStudents.length === 0 ? 'final' : 'provisional',
  };
}

/**
 * Semester class ranking.
 * students: roster rows; modules: the semester's modules; index: indexResults(...)
 * Returns rows for everybody (ranked first) plus a status:
 *   final        every student on the roster has a complete semester
 *   provisional  some results are missing; ranking compares only the modules everyone with results has covered
 *   no-results   nobody has a graded module
 */
export function rankSemester(students, modules, index, options = {}, policy = POLICY) {
  const full = students.map((s) => ({ student: s, calc: calculateSgpa(modules, index[s.id] || {}, options, policy) }));
  const withResults = full.filter((f) => f.calc.completedModules > 0 || f.calc.excludedModules > 0);
  const gpaModules = modules.filter((m) => m.gpa !== false && !m.exempt);
  // A module is "published" when at least `minCoverage` (default 50%) of the students who have any result in this
  // semester have a result (graded or N/W) for it. Provisional rankings compare students on the published modules
  // only; a student missing one of them is listed but not ranked yet.
  const covered = (f, m) => {
    const line = f.calc.lines.find((l) => moduleKey(l.code) === moduleKey(m.code));
    return !!line && (line.status === 'graded' || line.status === 'excluded');
  };
  const minCoverage = options.minCoverage ?? 0.5;
  const common = withResults.length ? gpaModules.filter((m) => withResults.filter((f) => covered(f, m)).length / withResults.length >= minCoverage && withResults.some((f) => covered(f, m))) : [];
  const allComplete = full.length > 0 && full.every((f) => f.calc.status === 'final');
  const status = !withResults.length ? 'no-results' : allComplete ? 'final' : 'provisional';

  const rowsIn = full.map((f) => {
    const own = f.calc;
    // Ranking GPA: own SGPA when final, otherwise the SGPA over the common modules only (fair comparison).
    const cmp = status === 'final' ? own : calculateSgpa(common, index[f.student.id] || {}, options, policy);
    const missing = common.filter((m) => !covered(f, m)).map((m) => m.code);
    const eligible = status === 'final' ? own.status === 'final' : withResults.includes(f) && common.length > 0 && missing.length === 0 && cmp.completedModules > 0;
    return {
      id: f.student.id, name: f.student.name,
      sgpa: own.sgpa, completedModules: own.completedModules, pendingModules: own.pendingModules, credits: own.totalCredits,
      rankingGpa: eligible ? cmp.sgpa : null,
      rankingCredits: cmp.totalCredits,
      status: own.status,
      missingModules: missing,
      value: eligible ? cmp.sgpa : null,
    };
  });
  const { ranked, unranked } = assignRanks(rowsIn.map((r) => ({ ...r })), { tieRule: options.tieRule, precision: options.tiePrecision });
  const rows = [
    ...ranked.map((r) => ({ ...r, ranked: true })),
    ...unranked.map((r) => ({ ...r, rank: null, tied: false, ranked: false })),
  ].map(({ value, ...rest }) => rest);
  return {
    status,
    total: ranked.length,
    rosterSize: students.length,
    rows,
    basis: status === 'final' ? 'All GPA modules (every student complete).' : common.length ? `Provisional: compared on the ${common.length} module${common.length === 1 ? '' : 's'} most of the class has results for (${common.map((m) => m.code).join(', ')}). Students missing one of them are not ranked yet.` : 'No module has enough results yet.',
    commonModules: common.map((m) => m.code),
  };
}

/** Where one student stands: rank, neighbours, gap to the next position. */
export function personalPosition(ranking, studentId) {
  const rows = ranking.rows.filter((r) => r.ranked);
  const idx = rows.findIndex((r) => r.id === studentId);
  if (idx === -1) {
    const row = ranking.rows.find((r) => r.id === studentId);
    return { found: !!row, ranked: false, total: ranking.total, row: row || null };
  }
  const me = rows[idx];
  const above = rows.slice(Math.max(0, idx - 2), idx);
  const below = rows.slice(idx + 1, idx + 3);
  // "Next position" = the closest student with a strictly better GPA (skip those tied with me).
  const betterRow = [...rows.slice(0, idx)].reverse().find((r) => r.rankingGpa > me.rankingGpa) || null;
  const worseRow = rows.slice(idx + 1).find((r) => r.rankingGpa < me.rankingGpa) || null;
  return {
    found: true, ranked: true, row: me, rank: me.rank, total: ranking.total, tied: me.tied,
    above, below,
    gapToNext: betterRow ? betterRow.rankingGpa - me.rankingGpa : null,
    leadOverNext: worseRow ? me.rankingGpa - worseRow.rankingGpa : null,
    status: ranking.status,
  };
}

/**
 * Explain a student's semester rank step by step (for the Dashboard).
 * calc: computeSemester() result, ranking: rankSemester()/rankingWithMovement() result, studentId: the student.
 * Returns the modules the ranking GPA was built from, the totals, how many students are ahead / tied, and which
 * modules were NOT compared yet. Pure and testable; the numbers are exactly the ones the ranking itself used.
 */
export function explainRank(calc, ranking, studentId) {
  const rows = ranking.rows.filter((r) => r.ranked);
  const mine = rows.find((r) => r.id === studentId) || null;
  const mySgpa = calc.mySgpa;
  if (!mine || !mySgpa) return { ranked: false };
  const common = new Set((ranking.commonModules || []).map((c) => moduleKey(c)));
  const final = ranking.status === 'final';
  const lines = mySgpa.lines;
  const used = lines.filter((l) => l.status === 'graded' && (final || common.has(moduleKey(l.code))));
  const totalCredits = used.reduce((a, l) => a + l.credits, 0);
  const totalQp = used.reduce((a, l) => a + l.weightedPoints, 0);
  const notCompared = final ? [] : lines.filter((l) => l.gpaEligible && !['non-gpa', 'exempt', 'no-credits'].includes(l.status) && !common.has(moduleKey(l.code)))
    .map((l) => ({ code: l.code, name: l.name, credits: l.credits, myGrade: l.grade || null }));
  const higher = rows.filter((r) => r.rankingGpa > mine.rankingGpa).length;
  const tied = rows.filter((r) => r.id !== studentId && r.rankingGpa === mine.rankingGpa).length;
  return {
    ranked: true, status: ranking.status, rank: mine.rank, total: ranking.total, rosterSize: ranking.rosterSize,
    gpa: totalCredits ? totalQp / totalCredits : null, totalCredits, totalQp,
    used: used.map((l) => ({ code: l.code, name: l.name, credits: l.credits, grade: l.grade, gp: l.gradePoint, qp: l.weightedPoints })),
    notCompared, higher, tied, tieRule: 'competition',
  };
}

/** Compare a ranking against an earlier snapshot. Positive movement = moved UP the table. */
export function withMovement(ranking, snapshot) {
  const prev = new Map((snapshot?.rows || []).map((r) => [r.id, r.rank]));
  return {
    ...ranking,
    rows: ranking.rows.map((r) => {
      if (!r.ranked) return { ...r, movement: null };
      if (!snapshot) return { ...r, movement: null };
      const before = prev.get(r.id);
      return { ...r, previousRank: before ?? null, movement: before === undefined || before === null ? null : before - r.rank };
    }),
  };
}

/** Compact record of one ranking, for ranking history. */
export function makeSnapshot({ scopeKey, label, kind = 'semester', moduleCode = null, ranking, selfId, at = new Date().toISOString(), trigger = '' }) {
  const me = ranking.rows.find((r) => r.id === selfId) || null;
  return {
    id: `snap_${at.replace(/\D/g, '')}_${Math.abs(hash(scopeKey + label + kind + (moduleCode || '')))}`,
    scopeKey, label, kind, moduleCode, at, trigger,
    status: ranking.status,
    total: ranking.total,
    rows: ranking.rows.filter((r) => r.ranked).map((r) => ({ id: r.id, rank: r.rank, gpa: kind === 'semester' ? r.rankingGpa : r.gradePoint ?? null })),
    self: me ? { rank: me.ranked ? me.rank : null, gpa: kind === 'semester' ? me.rankingGpa ?? null : me.gradePoint ?? null, sgpa: me.sgpa ?? null, completedModules: me.completedModules ?? null } : null,
  };
}

function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; return h; }

/**
 * Should a new snapshot be stored? Only when the ranking really changed (different status,
 * module coverage or any rank/GPA), so re-opening the page never fills history with duplicates.
 */
export function snapshotChanged(previous, next) {
  if (!previous) return true;
  if (previous.status !== next.status || previous.total !== next.total) return true;
  if (previous.rows.length !== next.rows.length) return true;
  const prev = new Map(previous.rows.map((r) => [r.id, r]));
  return next.rows.some((r) => {
    const p = prev.get(r.id);
    return !p || p.rank !== r.rank || Math.abs((p.gpa ?? -1) - (r.gpa ?? -1)) > 1e-9;
  });
}

export { normalizeGrade, gradeRank };
