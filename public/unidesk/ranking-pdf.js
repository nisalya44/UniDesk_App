/**
 * ranking-pdf.js
 * ---------------------------------------------------------------------------
 * Builds professional ranking / report PDFs with NO external library and NO network:
 * a small PDF writer (standard Helvetica fonts) plus the report builders.
 *
 *  - repeated table header on every page, "Page x of y" footer, generation date
 *  - your own row: tinted background, thick left bar and a "YOU" badge
 *  - long classes flow over as many pages as needed
 *  - landscape for wide tables, portrait otherwise
 *
 * Limitation: the standard PDF fonts only contain Latin characters. Letters outside that range
 * (for example Sinhala or Tamil names) are printed as "?". Everything else is exact.
 */
import { formatGpa } from './gpa-rules.js';

const W = { ' ': 278, '!': 278, '"': 355, '#': 556, $: 556, '%': 889, '&': 667, "'": 191, '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278, ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015, A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611, '[': 278, '\\': 278, ']': 278, '^': 469, _: 556, '`': 333, a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500, '{': 334, '|': 260, '}': 334, '~': 584 };
for (const d of '0123456789') W[d] = 556;

/** Width of text in points at a font size (bold is ~5% wider). */
export function textWidth(text, size, bold = false) {
  let w = 0;
  for (const ch of String(text)) w += W[ch] ?? (ch.charCodeAt(0) > 127 ? 556 : 556);
  return (w / 1000) * size * (bold ? 1.05 : 1);
}

/** Shorten text with "..." so it fits in `max` points. */
export function fit(text, size, max, bold = false) {
  let s = String(text ?? '');
  if (textWidth(s, size, bold) <= max) return s;
  while (s.length > 1 && textWidth(s + '...', size, bold) > max) s = s.slice(0, -1);
  return s + '...';
}

const latin = (s) => String(s ?? '').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[·•]/g, '-').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
const esc = (s) => latin(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const n2 = (v) => (Math.round(v * 100) / 100).toString();

const COLORS = {
  ink: [0.1, 0.12, 0.16], muted: [0.38, 0.42, 0.48], headBg: [0.13, 0.27, 0.45], headInk: [1, 1, 1], zebra: [0.96, 0.97, 0.98], line: [0.82, 0.85, 0.88],
  meBg: [1, 0.93, 0.62], meBar: [0.85, 0.45, 0.0], badge: [0.85, 0.45, 0.0],
};

/** Collects drawing commands for one page. */
class Page {
  constructor() { this.ops = []; }
  fill(c) { this.ops.push(`${c.map(n2).join(' ')} rg`); }
  stroke(c) { this.ops.push(`${c.map(n2).join(' ')} RG`); }
  rect(x, y, w, h, color) { this.fill(color); this.ops.push(`${n2(x)} ${n2(y)} ${n2(w)} ${n2(h)} re f`); }
  line(x1, y1, x2, y2, color, width = 0.5) { this.stroke(color); this.ops.push(`${width} w ${n2(x1)} ${n2(y1)} m ${n2(x2)} ${n2(y2)} l S`); }
  text(str, x, y, { size = 10, bold = false, color = COLORS.ink, align = 'left', width = 0 } = {}) {
    let px = x;
    const tw = textWidth(latin(str), size, bold);
    if (align === 'right') px = x + width - tw; else if (align === 'center') px = x + (width - tw) / 2;
    this.fill(color);
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${n2(px)} ${n2(y)} Td (${esc(str)}) Tj ET`);
  }
}

/**
 * Lay out a report and return the PDF bytes.
 * doc: { title, subtitle, meta:[[label,value],...], status:{text, provisional}, orientation:'landscape'|'portrait',
 *        sections:[{ heading?, note?, columns:[{key,label,weight,align}], rows:[{...cells, _me?:true}] }], generatedAt }
 */
export function buildPdf(doc) {
  const landscape = doc.orientation !== 'portrait';
  const PW = landscape ? 841.89 : 595.28, PH = landscape ? 595.28 : 841.89;
  const M = 40, rowH = 19, headH = 22, footerH = 30;
  const contentW = PW - 2 * M;
  const pages = [];
  let page, y;

  const runningHeader = (first) => {
    if (first) {
      page.rect(0, PH - 70, PW, 70, COLORS.headBg);
      page.text(doc.title, M, PH - 36, { size: 18, bold: true, color: [1, 1, 1] });
      if (doc.subtitle) page.text(doc.subtitle, M, PH - 56, { size: 10.5, color: [0.85, 0.9, 0.97] });
      y = PH - 70 - 18;
      const meta = doc.meta || [];
      const colW = contentW / Math.min(4, Math.max(1, meta.length));
      meta.forEach(([label, value], i) => {
        const cx = M + (i % 4) * colW, cy = y - Math.floor(i / 4) * 30;
        page.text(String(label).toUpperCase(), cx, cy, { size: 7.5, bold: true, color: COLORS.muted });
        page.text(fit(value, 11, colW - 10, true), cx, cy - 13, { size: 11, bold: true });
      });
      y -= Math.max(1, Math.ceil(meta.length / 4)) * 30 + 4;
      if (doc.status) {
        const c = doc.status.provisional ? [0.99, 0.93, 0.8] : [0.86, 0.95, 0.88];
        page.rect(M, y - 16, contentW, 20, c);
        page.text(fit(doc.status.text, 9.5, contentW - 16, true), M + 8, y - 10, { size: 9.5, bold: true, color: doc.status.provisional ? [0.6, 0.32, 0] : [0.1, 0.4, 0.2] });
        y -= 30;
      }
    } else {
      page.text(fit(`${doc.title}${doc.subtitle ? '  -  ' + doc.subtitle : ''}`, 9, contentW, true), M, PH - 28, { size: 9, bold: true, color: COLORS.muted });
      page.line(M, PH - 34, PW - M, PH - 34, COLORS.line);
      y = PH - 50;
    }
  };
  const newPage = (first = false) => { page = new Page(); pages.push(page); runningHeader(first); };

  const drawHead = (cols, xs) => {
    page.rect(M, y - headH + 4, contentW, headH, COLORS.headBg);
    cols.forEach((c, i) => page.text(fit(c.label, 8.5, xs[i].w - 8, true), M + xs[i].x + 4, y - 11, { size: 8.5, bold: true, color: COLORS.headInk, align: c.align || 'left', width: xs[i].w - 8 }));
    y -= headH;
  };

  newPage(true);
  for (const sec of doc.sections) {
    const cols = sec.columns;
    const total = cols.reduce((s, c) => s + (c.weight || 1), 0);
    let acc = 0;
    const xs = cols.map((c) => { const w = (contentW * (c.weight || 1)) / total; const o = { x: acc, w }; acc += w; return o; });
    const needFirst = 70 + (sec.heading ? 24 : 0) + (sec.note ? 18 : 0);
    if (y - needFirst < footerH + 10) newPage();
    if (sec.heading) { page.text(sec.heading, M, y - 10, { size: 12, bold: true }); y -= 22; }
    if (sec.note) { page.text(fit(sec.note, 9, contentW, false), M, y - 6, { size: 9, color: COLORS.muted }); y -= 18; }
    drawHead(cols, xs);
    let stripe = 0;
    for (const row of sec.rows) {
      if (y - rowH < footerH + 6) { newPage(); drawHead(cols, xs); stripe = 0; }
      const top = y;
      if (row._me) {
        page.rect(M, top - rowH + 4, contentW, rowH, COLORS.meBg);
        page.rect(M, top - rowH + 4, 4, rowH, COLORS.meBar);
      } else if (stripe % 2 === 1) page.rect(M, top - rowH + 4, contentW, rowH, COLORS.zebra);
      cols.forEach((c, i) => {
        let v = row[c.key];
        v = v === null || v === undefined || v === '' ? '-' : v;
        const badge = row._me && c.badge;
        const room = xs[i].w - 10 - (badge ? 36 : 0);
        page.text(fit(v, 9.5, room, !!row._me), M + xs[i].x + 4, top - 11, { size: 9.5, bold: !!row._me, align: c.align || 'left', width: xs[i].w - 8 - (badge ? 36 : 0) });
        if (badge) {
          const bx = M + xs[i].x + xs[i].w - 34;
          page.rect(bx, top - 13.5, 30, 12, COLORS.badge);
          page.text('YOU', bx, top - 10.5, { size: 7.5, bold: true, color: [1, 1, 1], align: 'center', width: 30 });
        }
      });
      page.line(M, top - rowH + 4, PW - M, top - rowH + 4, COLORS.line, 0.3);
      y -= rowH;
      stripe += 1;
    }
    y -= 16;
  }

  const total = pages.length;
  const stamp = doc.generatedAt || new Date().toISOString();
  pages.forEach((p, i) => {
    p.line(M, footerH, PW - M, footerH, COLORS.line);
    p.text(`Generated ${stamp.slice(0, 10)} ${stamp.slice(11, 16)} UTC  -  UniDesk  -  Confidential: personal academic data`, M, footerH - 13, { size: 8, color: COLORS.muted });
    p.text(`Page ${i + 1} of ${total}`, M, footerH - 13, { size: 8, color: COLORS.muted, align: 'right', width: contentW });
  });
  return assemble(pages, PW, PH);
}

/** Write the PDF file structure (objects, cross-reference table). */
function assemble(pages, PW, PH) {
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add('');
  const pagesObj = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const kids = [];
  for (const p of pages) {
    const stream = p.ops.join('\n');
    const c = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${n2(PW)} ${n2(PH)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  // Every character is single-byte (latin1), so offsets above are byte offsets.
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
  return bytes;
}

// ---------------------------------------------------------------- report builders

const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const statusText = (st, what) => st === 'final' ? `FINAL ${what}: every student has complete results.` : st === 'provisional' ? `PROVISIONAL ${what}: some results are still missing. Positions may change.` : `No ${what.toLowerCase()} yet: no results have been entered.`;

/** Full semester class ranking. `calc` = results-db.computeSemester(...), `meta` = { program, batch, university }. */
export function semesterRankingPdf(calc, ranking, meta = {}, selfId = null, generatedAt) {
  const rows = ranking.rows.map((r) => ({
    rank: r.ranked ? (r.tied ? `=${r.rank}` : String(r.rank)) : '-', id: r.id, name: r.name,
    sgpa: formatGpa(r.sgpa), rgpa: r.ranked ? formatGpa(r.rankingGpa) : '-', done: `${r.completedModules}/${r.completedModules + r.pendingModules}`, credits: String(r.credits || 0),
    state: r.status === 'final' ? 'Final' : r.ranked ? 'Provisional' : 'Pending', move: r.movement ? (r.movement > 0 ? `+${r.movement}` : String(r.movement)) : '',
    _me: selfId !== null && r.id === selfId,
  }));
  const me = rows.find((r) => r._me);
  return buildPdf({
    title: 'Semester Class Ranking', subtitle: `${meta.university || ''}${meta.university ? '  -  ' : ''}${meta.program || ''}`.trim(), generatedAt, orientation: 'landscape',
    meta: [['Degree program', meta.program || '-'], ['Batch', meta.batch || '-'], ['Academic year', `Year ${calc.year}`], ['Semester', `Semester ${calc.semester}`], ['Students ranked', `${ranking.total} of ${ranking.rosterSize}`], ['Modules', String(calc.modules.length)], ['My position', me ? `${me.rank} of ${ranking.total}` : '-'], ['Tie rule', 'Equal GPA = equal rank']],
    status: { text: `${statusText(ranking.status, 'ranking')} ${ranking.status === 'provisional' ? ranking.basis : ''}`.trim(), provisional: ranking.status !== 'final' },
    sections: [{ columns: [{ key: 'rank', label: 'Rank', weight: 0.7, align: 'center' }, { key: 'id', label: 'Student ID', weight: 1.5 }, { key: 'name', label: 'Name', weight: 3.4, badge: true }, { key: 'sgpa', label: 'Semester GPA', weight: 1.1, align: 'right' }, { key: 'rgpa', label: 'Ranking GPA', weight: 1.1, align: 'right' }, { key: 'done', label: 'Modules', weight: 0.9, align: 'center' }, { key: 'credits', label: 'Credits', weight: 0.8, align: 'right' }, { key: 'state', label: 'Status', weight: 1.1 }, { key: 'move', label: 'Move', weight: 0.7, align: 'center' }], rows }],
  });
}

/** One module's ranking. */
export function moduleRankingPdf(calc, moduleRanking, meta = {}, selfId = null, generatedAt) {
  const rows = moduleRanking.rows.map((r) => ({ rank: r.tied ? `=${r.rank}` : String(r.rank), id: r.id, name: r.name, marks: r.marks === null ? '-' : String(r.marks), grade: r.grade, gp: r.gradePoint === null ? '-' : r.gradePoint.toFixed(2), _me: selfId !== null && r.id === selfId }));
  const me = rows.find((r) => r._me);
  return buildPdf({
    title: `Module Ranking: ${moduleRanking.module.code}`, subtitle: moduleRanking.module.name, generatedAt, orientation: 'portrait',
    meta: [['Degree program', meta.program || '-'], ['Batch', meta.batch || '-'], ['Year / Semester', `Y${calc.year} S${calc.semester}`], ['My position', me ? `${me.rank} of ${moduleRanking.total}` : '-']],
    status: { text: `${statusText(moduleRanking.status, 'ranking')} Ranked by ${moduleRanking.basis === 'marks' ? 'marks' : 'grade order'}.`, provisional: moduleRanking.status !== 'final' },
    sections: [{ columns: [{ key: 'rank', label: 'Rank', weight: 0.8, align: 'center' }, { key: 'id', label: 'Student ID', weight: 1.6 }, { key: 'name', label: 'Name', weight: 3.6, badge: true }, { key: 'marks', label: 'Marks', weight: 0.9, align: 'right' }, { key: 'grade', label: 'Grade', weight: 0.8, align: 'center' }, { key: 'gp', label: 'Grade point', weight: 1, align: 'right' }], rows }],
  });
}

/** My academic report: every semester's modules with grades and the SGPA breakdown. */
export function studentReportPdf({ student, program, batch, semesters, cgpa }, generatedAt) {
  const sections = semesters.map((s) => ({
    heading: `Year ${s.year}  -  Semester ${s.semester}   (SGPA ${formatGpa(s.calc.sgpa)}, ${s.calc.status === 'final' ? 'final' : s.calc.status === 'provisional' ? 'provisional' : 'no results'})`,
    note: s.calc.formula + (s.rank ? `   |   Class position: ${s.rank}` : ''),
    columns: [{ key: 'code', label: 'Code', weight: 1.1 }, { key: 'name', label: 'Module', weight: 3.4 }, { key: 'credits', label: 'Credits', weight: 0.8, align: 'right' }, { key: 'grade', label: 'Grade', weight: 0.8, align: 'center' }, { key: 'gp', label: 'Grade point', weight: 1, align: 'right' }, { key: 'w', label: 'Credits x GP', weight: 1.1, align: 'right' }, { key: 'status', label: 'Status', weight: 1.5 }],
    rows: s.calc.lines.map((l) => ({ code: l.code, name: l.name, credits: l.credits ?? '-', grade: l.grade, gp: l.gradePoint === null ? '-' : l.gradePoint.toFixed(2), w: l.weightedPoints === null ? '-' : l.weightedPoints.toFixed(2), status: ({ graded: 'Counted', pending: 'Pending', incomplete: 'Absent / repeat', excluded: 'Excluded', 'non-gpa': 'Non-GPA', exempt: 'Exempt', 'no-credits': 'Credits missing', 'invalid-grade': 'Invalid grade' })[l.status] || l.status })),
  }));
  return buildPdf({
    title: 'Academic Report', subtitle: `${student.name}  -  ${student.id}`, generatedAt, orientation: 'portrait',
    meta: [['Degree program', program || '-'], ['Batch', batch || '-'], ['Student ID', student.id], ['CGPA', formatGpa(cgpa.cgpa)]],
    status: { text: cgpa.status === 'final' ? 'FINAL CGPA: all semesters complete.' : 'PROVISIONAL: the CGPA covers only the results entered so far.', provisional: cgpa.status !== 'final' },
    sections,
  });
}

/** How my position changed after each update. */
export function historyPdf({ title, history, program, batch }, generatedAt) {
  return buildPdf({
    title: 'Ranking History', subtitle: title, generatedAt, orientation: 'portrait',
    meta: [['Degree program', program || '-'], ['Batch', batch || '-'], ['Updates', String(history.length)]],
    sections: [{ columns: [{ key: 'when', label: 'Date', weight: 1.3 }, { key: 'what', label: 'Update', weight: 2.4 }, { key: 'done', label: 'Modules', weight: 0.9, align: 'center' }, { key: 'gpa', label: 'GPA', weight: 0.9, align: 'right' }, { key: 'rank', label: 'Class rank', weight: 1.3, align: 'right' }, { key: 'state', label: 'Status', weight: 1.1 }], rows: history.map((h) => ({ when: h.at.slice(0, 16).replace('T', ' '), what: h.trigger || 'Results updated', done: h.completedModules ?? '-', gpa: h.gpa === null || h.gpa === undefined ? 'Pending' : formatGpa(h.gpa), rank: h.rank ? `${ordinal(h.rank)} of ${h.total}` : 'Pending', state: h.status === 'final' ? 'Final' : 'Provisional' })) }],
  });
}
