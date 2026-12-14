/**
 * gpa-rules.js
 * ---------------------------------------------------------------------------
 * The GPA policy (DATA) and the GPA engine (PURE FUNCTIONS) for UniDesk.
 *
 * Source: Faculty of Technology student handbook pages supplied by the user
 * ("Academic Information", "Evaluation and Grading of Modules", "Grading System",
 * "Percentage marks ranges", "Pass/Fail Criteria", "Cut-off levels of CGPA").
 *
 * Everything in POLICY comes from those pages. Items the pages do NOT define are
 * marked `confirmed: false` so the UI can show them as "needs confirmation"
 * instead of pretending they are official. To change the grading policy, edit
 * POLICY (or pass another policy object into the functions) - no engine change.
 *
 * No DOM, no storage: the same input always gives the same output.
 */

export const POLICY = Object.freeze({
  id: 'fot-handbook-2022',
  title: 'Faculty of Technology grading policy',
  // "Award of Grades and Their Respective Grade Points" table.
  grades: Object.freeze([
    { grade: 'A+', point: 4.0, description: 'Excellent', min: 85 },
    { grade: 'A', point: 4.0, description: 'Excellent', min: 75 },
    { grade: 'A-', point: 3.7, description: 'Excellent', min: 70 },
    { grade: 'B+', point: 3.3, description: 'Good', min: 65 },
    { grade: 'B', point: 3.0, description: 'Good', min: 60 },
    { grade: 'B-', point: 2.7, description: 'Good', min: 55 },
    { grade: 'C+', point: 2.3, description: 'Pass', min: 50 },
    { grade: 'C', point: 2.0, description: 'Pass', min: 45 },
    { grade: 'C-', point: 1.7, description: 'Weak Pass', min: 40 },
    { grade: 'D', point: 1.3, description: 'Conditional Pass', min: 35 },
    { grade: 'E', point: 0.0, description: 'Fail', min: 0 },
  ]),
  // "References to indicate the status when a module is not completed".
  statusGrades: Object.freeze([
    { grade: 'E (CA & ESA)', point: 0.0, counts: true, description: 'Both CA and ESA marks are below the prescribed minimum' },
    { grade: 'E (CA)', point: 0.0, counts: true, description: 'CA mark is below the prescribed minimum' },
    { grade: 'E (ESA)', point: 0.0, counts: true, description: 'ESA mark is below the prescribed minimum' },
    { grade: 'N', point: null, counts: false, description: 'Academic concession (excluded from GPA)' },
    { grade: 'W', point: null, counts: false, description: 'Withdrawn (excluded from GPA)' },
  ]),
  // "Percentage marks ranges" - the page says these are guidelines for the Examiner and a
  // Moderator may change them per module, effective from the 2022/2023 batch onwards.
  // So marks -> grade is only a SUGGESTION; the awarded grade is always the official value.
  marksGuidelineIsAdvisory: true,
  marksGuidelineFromBatch: '2022/2023',
  // Pass/Fail criteria 1: CA pass mark = minimum mark of grade C-, ESA pass mark = minimum mark of grade D.
  passMarks: Object.freeze({ CA: 40, ESA: 35 }),
  // Pass/Fail criteria 2: grade D or above is required to earn the credits.
  creditEarnedFromGrade: 'D',
  // Pass/Fail criteria 6: a semester is completed successfully only if all three hold.
  semesterSuccess: Object.freeze({ minSGPA: 2.0, noEGrade: true, maxWeakGrades: 3, weakGrades: ['C-', 'D'] }),
  // "Cut-off levels of CGPA for awarding classes / pass". Highest first.
  classes: Object.freeze([
    { name: 'First Class', minCGPA: 3.7 },
    { name: 'Second Class (Upper)', minCGPA: 3.3 },
    { name: 'Second Class (Lower)', minCGPA: 3.0 },
    { name: 'Pass', minCGPA: 2.0 },
  ]),
  // Module code: three letters + four digits, last digit = number of credits ("ESC 1013" -> 3 credits).
  moduleCode: Object.freeze({ pattern: '^([A-Za-z]{3})\\s*(\\d)(\\d{2})(\\d)$', creditsFromLastDigit: true }),
  // Settings the handbook pages do not specify. Shown in the UI as "needs confirmation".
  unspecified: Object.freeze({
    // Full precision is kept for every calculation; only DISPLAY is rounded.
    // The official "GPA calculation" result sheet prints the GPA to 4 decimals (3.8000), so 4 is the display precision.
    // (This one is taken from the supplied sheet, so it is confirmed. Rounding mode is still not stated.)
    displayDecimals: { value: 4, confirmed: true },
    roundingMode: { value: 'half-up', confirmed: false },
    // Rule 5/7 talk about repeat attempts being improved "to a Grade C" but never say that the
    // grade is capped. null = no cap (use the grade the university awarded).
    repeatGradeCap: { value: null, confirmed: false },
    // Which attempt counts for a repeated module when more than one grade exists.
    repeatAttemptRule: { value: 'latest', confirmed: false },
    // Result sheets show "AB (ESA)" (absent). It is not in the handbook grade table: the handbook only says an absent
    // student must repeat the component (rule 4). So it is kept as INCOMPLETE: no grade point, semester stays provisional.
    absentHandling: { value: 'incomplete', confirmed: false },
    // How ties in a ranking are numbered (no official ranking policy was supplied).
    tieRule: { value: 'competition', confirmed: false }, // 1,2,2,4
    // Precision at which two GPAs count as tied.
    tiePrecision: { value: null, confirmed: false }, // null = exact value
  }),
});

const GRADE_INDEX = new Map(POLICY.grades.map((g, i) => [g.grade, i])); // 0 = best

/** Normalise "a +", "B plus", " c- " ... to the handbook spelling ("A+", "B+", "C-"). */
export function normalizeGrade(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim().toUpperCase().replace(/\s+/g, ' ');
  if (!s) return null;
  s = s.replace(/\s*PLUS$/, '+').replace(/\s*MINUS$/, '-').replace(/\s+([+-])$/, '$1').replace(/[−–—]/g, '-');
  const status = s.replace(/\s*\(\s*/g, ' (').replace(/\s*\)/g, ')').replace(/\s*&\s*/g, ' & ');
  // "AB (ESA)", "E (CA) & AB (ESA)": an absence on the sheet. Kept as written, treated as incomplete.
  if (/^(E|AB)( \((CA|ESA|CA & ESA)\))?( & (E|AB) \((CA|ESA)\))?$/.test(status) && /\bAB\b/.test(status)) return status;
  for (const st of POLICY.statusGrades) if (st.grade.toUpperCase() === status) return st.grade;
  if (GRADE_INDEX.has(s)) return s;
  if (s === 'N' || s === 'W') return s;
  return null;
}

export function gradeInfo(grade, policy = POLICY) {
  const g = normalizeGrade(grade);
  if (!g) return null;
  const main = policy.grades.find((x) => x.grade === g);
  if (main) return { grade: g, point: main.point, counts: true, kind: g === 'E' ? 'fail' : 'grade' };
  if (/\bAB\b/.test(g)) return { grade: g, point: null, counts: false, kind: 'incomplete' };
  const st = policy.statusGrades.find((x) => x.grade === g);
  if (st) return { grade: g, point: st.point, counts: st.counts, kind: st.grade.startsWith('E') ? 'fail' : 'excluded' };
  return null;
}

/** Order of grades: smaller number = better. Status E variants rank with E; N/W are not comparable. */
export function gradeRank(grade) {
  const g = normalizeGrade(grade);
  if (!g) return null;
  if (/\bAB\b/.test(g)) return null;
  if (g.startsWith('E')) return GRADE_INDEX.get('E');
  return GRADE_INDEX.has(g) ? GRADE_INDEX.get(g) : null;
}

/** Credits come from the module code's last digit ("ISC 1013" = 3). Returns null if the code does not follow the pattern. */
export function creditsFromCode(code, policy = POLICY) {
  const m = new RegExp(policy.moduleCode.pattern).exec(String(code || '').trim());
  return m ? Number(m[4]) : null;
}

/** Split a module code into its meaningful parts (degree, department, specialization, year, serial, credits). */
export function parseModuleCode(code, policy = POLICY) {
  const m = new RegExp(policy.moduleCode.pattern).exec(String(code || '').trim());
  if (!m) return null;
  const letters = m[1].toUpperCase();
  return { code: `${letters} ${m[2]}${m[3]}${m[4]}`, degree: letters[0], department: letters[1], specialization: letters[2], academicYear: Number(m[2]), serial: m[3], credits: Number(m[4]) };
}

/** Canonical key for matching module codes: "isc1013", "ISC 1013" and "ISC-1013" are the same module. */
export function moduleKey(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Suggested grade for a percentage (guideline only - see POLICY.marksGuidelineIsAdvisory). */
export function suggestGradeForMarks(marks, policy = POLICY) {
  const n = Number(marks);
  if (marks === '' || marks === null || marks === undefined || !Number.isFinite(n) || n < 0 || n > 100) return null;
  const hit = policy.grades.find((g) => n >= g.min);
  return hit ? hit.grade : null;
}

/**
 * Does the CA / ESA component pass? A component without a mark is "unknown".
 * Returns { ca, esa, passes } where passes is true/false/null (null = not enough information).
 */
export function componentStatus({ ca, esa } = {}, policy = POLICY) {
  const has = (v) => v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v));
  const caOk = has(ca) ? Number(ca) >= policy.passMarks.CA : null;
  const esaOk = has(esa) ? Number(esa) >= policy.passMarks.ESA : null;
  const passes = caOk === false || esaOk === false ? false : caOk === true && esaOk === true ? true : null;
  return { ca: caOk, esa: esaOk, passes };
}

/**
 * Pick the attempt that counts for a module that was taken more than once.
 * attempts: [{ grade, attempt (1,2,..), date }]. Default rule = latest attempt.
 * An optional cap (POLICY.unspecified.repeatGradeCap) limits a repeat-attempt grade.
 */
export function effectiveAttempt(attempts, options = {}, policy = POLICY) {
  const rule = options.repeatAttemptRule || policy.unspecified.repeatAttemptRule.value;
  const cap = options.repeatGradeCap !== undefined ? options.repeatGradeCap : policy.unspecified.repeatGradeCap.value;
  const list = (attempts || [])
    .map((a, i) => ({ ...a, _i: i, _n: Number(a.attempt) || i + 1, _g: normalizeGrade(a.grade) }))
    .filter((a) => a._g)
    .sort((a, b) => a._n - b._n || String(a.date || '').localeCompare(String(b.date || '')) || a._i - b._i);
  if (!list.length) return null;
  const apply = (a) => {
    let grade = a._g;
    if (cap && a._n > 1) {
      const gr = gradeRank(grade), cr = gradeRank(cap);
      if (gr !== null && cr !== null && gr < cr) grade = normalizeGrade(cap);
    }
    return { ...a, grade, capped: grade !== a._g, awardedGrade: a._g };
  };
  const mapped = list.map(apply);
  if (rule === 'best') {
    const usable = mapped.filter((a) => gradeInfo(a.grade)?.counts);
    const pool = usable.length ? usable : mapped;
    return pool.reduce((best, a) => ((gradeInfo(a.grade)?.point ?? -1) > (gradeInfo(best.grade)?.point ?? -1) ? a : best));
  }
  return mapped[mapped.length - 1];
}

/**
 * One module's GPA line.
 * module: { code, name, credits?, gpa (false = non-GPA module), exempt }
 * result: { grade } | { attempts:[...] } | null/undefined when no result yet
 */
export function moduleGpaLine(module, result, options = {}, policy = POLICY) {
  const credits = Number.isFinite(Number(module.credits)) && module.credits !== '' && module.credits !== null ? Number(module.credits) : creditsFromCode(module.code, policy);
  const base = { code: module.code, name: module.name || '', credits, gpaEligible: module.gpa !== false && !module.exempt, grade: null, gradePoint: null, weightedPoints: null, status: 'pending', note: '' };
  if (credits === null || credits <= 0) return { ...base, status: 'no-credits', note: 'Credit value is missing. Add credits or use a module code that ends with the credit digit.' };
  if (module.exempt) return { ...base, status: 'exempt', note: 'Exempted module: not part of the GPA.' };
  if (module.gpa === false) return { ...base, status: 'non-gpa', note: 'Non-GPA module: shown but not counted.' };

  const attempts = result && Array.isArray(result.attempts) ? result.attempts : result && result.grade ? [{ grade: result.grade, attempt: 1 }] : [];
  if (!attempts.length) return base;
  const chosen = effectiveAttempt(attempts, options, policy);
  if (!chosen) return { ...base, status: 'invalid-grade', note: 'The stored grade is not a recognised grade.' };
  const info = gradeInfo(chosen.grade, policy);
  if (!info) return { ...base, status: 'invalid-grade', note: `Unknown grade "${chosen.grade}".` };
  if (info.kind === 'incomplete') return { ...base, grade: info.grade, status: 'incomplete', note: 'Absent: the component must be repeated. Not counted until a grade exists.' };
  if (!info.counts) return { ...base, grade: info.grade, status: 'excluded', note: info.grade === 'N' ? 'Academic concession: excluded from GPA.' : 'Withdrawn: excluded from GPA.' };
  return {
    ...base,
    grade: info.grade,
    gradePoint: info.point,
    weightedPoints: credits * info.point,
    status: 'graded',
    attempt: chosen._n,
    capped: !!chosen.capped,
    note: chosen.capped ? `Repeat attempt capped at ${options.repeatGradeCap ?? policy.unspecified.repeatGradeCap.value} (awarded ${chosen.awardedGrade}).` : '',
  };
}

/** Round for DISPLAY only. Calculations keep full precision. */
export function roundValue(value, decimals = POLICY.unspecified.displayDecimals.value, mode = POLICY.unspecified.roundingMode.value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const f = 10 ** decimals;
  const x = Number((value * f).toPrecision(12)); // removes binary noise such as 2.675 * 100 = 267.49999999999994
  return (mode === 'truncate' ? Math.trunc(x) : Math.round(x)) / f;
}

export function formatGpa(value, options = {}) {
  const r = roundValue(value, options.decimals, options.mode);
  return r === null ? '—' : r.toFixed(options.decimals ?? POLICY.unspecified.displayDecimals.value);
}

/** Σ(Ci × GPi) / ΣCi over the GPA modules. Returns null when there is nothing to divide by. */
export function weightedAverage(lines) {
  const used = lines.filter((l) => l.status === 'graded');
  const credits = used.reduce((s, l) => s + l.credits, 0);
  if (!credits) return null;
  return used.reduce((s, l) => s + l.credits * l.gradePoint, 0) / credits;
}

/**
 * Semester GPA with a full breakdown.
 * modules: the semester's module list. results: { [moduleKey]: result }.
 * A semester is FINAL only when every GPA-eligible module has a counted grade; otherwise it is PROVISIONAL.
 */
export function calculateSgpa(modules, results = {}, options = {}, policy = POLICY) {
  const lines = (modules || []).map((m) => moduleGpaLine(m, results[moduleKey(m.code)], options, policy));
  const graded = lines.filter((l) => l.status === 'graded');
  const eligible = lines.filter((l) => l.gpaEligible && !['no-credits', 'exempt', 'non-gpa'].includes(l.status));
  const pending = eligible.filter((l) => l.status === 'pending' || l.status === 'invalid-grade' || l.status === 'incomplete');
  const excluded = lines.filter((l) => l.status === 'excluded');
  const problems = lines.filter((l) => l.status === 'no-credits' || l.status === 'invalid-grade');
  const totalCredits = graded.reduce((s, l) => s + l.credits, 0);
  const totalPoints = graded.reduce((s, l) => s + l.weightedPoints, 0);
  const sgpa = totalCredits ? totalPoints / totalCredits : null;
  const complete = eligible.length > 0 && pending.length === 0 && problems.length === 0;
  return {
    sgpa,
    display: formatGpa(sgpa),
    totalCredits,
    totalWeightedPoints: totalPoints,
    completedModules: graded.length,
    pendingModules: pending.length,
    excludedModules: excluded.length,
    status: sgpa === null ? 'no-results' : complete ? 'final' : 'provisional',
    lines,
    formula: totalCredits ? `SGPA = Σ(Ci × GPi) / ΣCi = ${totalPoints.toFixed(2)} / ${totalCredits}` : 'SGPA needs at least one graded GPA module.',
    outcome: semesterOutcome(lines, sgpa, complete, policy),
  };
}

/** Pass/fail criteria 6. Only decided when the semester is complete; otherwise "undecided" with what is known so far. */
export function semesterOutcome(lines, sgpa, complete, policy = POLICY) {
  const rule = policy.semesterSuccess;
  const graded = lines.filter((l) => l.status === 'graded');
  const hasE = graded.some((l) => l.grade === 'E');
  const weak = graded.filter((l) => rule.weakGrades.includes(l.grade)).length;
  const checks = {
    sgpa: sgpa === null ? null : sgpa >= rule.minSGPA,
    noE: rule.noEGrade ? !hasE : true,
    weakGrades: weak <= rule.maxWeakGrades,
  };
  const failedAlready = checks.sgpa === false || checks.noE === false || checks.weakGrades === false;
  // A missing result can still lower SGPA, so SGPA >= 2.00 is only trusted when the semester is complete.
  const decided = complete || checks.noE === false || checks.weakGrades === false;
  const successful = decided ? !failedAlready : null;
  return { successful, decided, checks, weakGradeCount: weak, label: successful === null ? 'Undecided (results pending)' : successful ? 'Semester completed successfully' : 'Semester not completed successfully' };
}

/** CGPA over every graded GPA module across the supplied semesters (each semester's lines). */
export function calculateCgpa(semesterCalcs) {
  const lines = (semesterCalcs || []).flatMap((s) => s.lines || []);
  const value = weightedAverage(lines);
  const credits = lines.filter((l) => l.status === 'graded').reduce((s, l) => s + l.credits, 0);
  const allFinal = (semesterCalcs || []).length > 0 && semesterCalcs.every((s) => s.status === 'final');
  // degreeClass = the class AWARDED (only when every semester is final). currentClass = the class the CGPA reaches right now.
  return { cgpa: value, display: formatGpa(value), credits, status: value === null ? 'no-results' : allFinal ? 'final' : 'provisional', degreeClass: allFinal ? classForCgpa(value) : null, currentClass: classForCgpa(value) };
}

/** Class for a CGPA (First, Second Upper, ...). Compared at full precision. */
export function classForCgpa(cgpa, policy = POLICY) {
  if (cgpa === null || cgpa === undefined || !Number.isFinite(cgpa)) return null;
  const hit = policy.classes.find((c) => cgpa >= c.minCGPA);
  return hit ? hit.name : 'Below pass level';
}

/**
 * The "GPA calculation" sheet for one semester, laid out like the official result sheet:
 * Module | Credits | Grade | GP | Final QP, then Total (GPA credits, total QP) and GPA.
 * Non-GPA modules are listed as "1 (NGPA)" and add nothing to the totals. Modules without a result are shown as pending.
 */
export function calculationSheet(sgpaCalc) {
  const lines = (sgpaCalc && sgpaCalc.lines) || [];
  const rows = lines.map((l) => ({
    code: l.code, name: l.name,
    credits: l.credits,
    creditsLabel: l.credits === null || l.credits === undefined ? '' : l.status === 'non-gpa' || l.status === 'exempt' || l.gpaEligible === false ? `${l.credits}(NGPA)` : String(l.credits),
    grade: l.grade || '', gp: l.gradePoint, qp: l.weightedPoints, status: l.status,
    counted: l.status === 'graded',
  }));
  const counted = rows.filter((r) => r.counted);
  const totalCredits = counted.reduce((s, r) => s + r.credits, 0);
  const totalQp = counted.reduce((s, r) => s + r.qp, 0);
  return { rows, totalCredits, totalQp, gpa: totalCredits ? totalQp / totalCredits : null, status: sgpaCalc ? sgpaCalc.status : 'no-results', pending: rows.filter((r) => r.status === 'pending' || r.status === 'incomplete').length };
}
