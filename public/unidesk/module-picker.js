// The module dropdown used across the app: modules grouped by year and semester.
// Values: '' or `all` = everything, 'year:1' = a year, 'sem:1:2' = a semester, otherwise a module id.
const YEARS = ['First Year', 'Second Year', 'Third Year', 'Fourth Year'];
const PAD = ' ';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const yearName = y => YEARS[y - 1] || (y ? `Year ${y}` : 'Other');

export const isScope = value => /^(year|sem):/.test(value || '');

export function inScope(value, moduleId, modules) {
  if (!value || value === 'all') return true;
  if (!isScope(value)) return moduleId === value;
  const [kind, year, semester] = value.split(':');
  const m = modules.find(x => x.id === moduleId);
  return !!m && Number(m.year) === Number(year) && (kind === 'year' || Number(m.semester) === Number(semester));
}

/** Drops a choice whose module, year or semester no longer has anything in it. */
export const validScope = (value, modules) => (value && modules.some(m => inScope(value, m.id, modules)) ? value : '');

/** <option> list. `scopes` adds "all of a year / semester" choices, for filters. */
export function moduleOptions(modules, selected, { first = [], scopes = false, label = m => m.name } = {}) {
  const option = (value, text) => `<option value="${esc(value)}" ${String(value) === String(selected ?? '') ? 'selected' : ''}>${esc(text)}</option>`;
  const group = (name, rows) => `<optgroup label="${esc(name)}">${rows}</optgroup>`;
  const sorted = key => list => [...new Set(list.map(m => Number(m[key]) || 0))].sort((a, b) => (a || 99) - (b || 99));
  let html = first.map(([v, t]) => option(v, t)).join('');
  for (const year of sorted('year')(modules)) {
    const inYear = modules.filter(m => (Number(m.year) || 0) === year);
    const semesters = sorted('semester')(inYear).map(semester => [semester, inYear.filter(m => (Number(m.semester) || 0) === semester)]);
    if (!scopes) {
      html += semesters.map(([s, list]) => group(s ? `${yearName(year)} · Semester ${s}` : yearName(year), list.map(m => option(m.id, label(m))).join(''))).join('');
      continue;
    }
    html += group(yearName(year), (year ? option(`year:${year}`, `All of ${yearName(year)}`) : '') + semesters.map(([s, list]) =>
      (year && s ? option(`sem:${year}:${s}`, `${yearName(year)} · All of Semester ${s}`) : '') + list.map(m => option(m.id, PAD + label(m))).join('')).join(''));
  }
  return html;
}
