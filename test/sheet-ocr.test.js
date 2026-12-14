// Scanned result sheets: table detection, OCR pairing (fake engine), index repair, absent (AB) grades. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toGray, findTables, prepareColumn } from '../public/unidesk/sheet-grid.js';
import { ocrSheetPages } from '../public/unidesk/sheet-ocr.js';
import { repairIdSequence, rowsFromOcrCells, detectModuleCode } from '../public/unidesk/results-import.js';
import { normalizeGrade, gradeInfo, calculateSgpa, moduleKey } from '../public/unidesk/gpa-rules.js';

/** White page with two tables drawn as ruled boxes (header + n rows). */
function page(w = 900, h = 700, rows = 12) {
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const set = (x, y) => { const p = (y * w + x) * 4; rgba[p] = rgba[p + 1] = rgba[p + 2] = 0; };
  const hline = (y, x0, x1) => { for (let t = 0; t < 2; t++) for (let x = x0; x <= x1; x++) set(x, y + t); };
  const vline = (x, y0, y1) => { for (let t = 0; t < 2; t++) for (let y = y0; y <= y1; y++) set(x + t, y); };
  const tables = [[60, 150, 400], [480, 570, 820]];
  for (const [a, b, c] of tables) {
    for (let r = 0; r <= rows + 1; r++) hline(100 + r * 40, a, c);
    for (const x of [a, b, c]) vline(x, 100, 100 + (rows + 1) * 40);
  }
  return { w, h, rgba, rows };
}

test('two tables side by side are found, with their column lines and a shared height', () => {
  const p = page();
  const t = findTables(toGray(p.rgba, p.w, p.h), p.w, p.h);
  assert.equal(t.length, 2);
  assert.deepEqual(t.map((x) => x.xs.length), [3, 3]);
  assert.ok(Math.abs(t[0].xs[0] - 60) <= 3 && Math.abs(t[1].xs[2] - 820) <= 3);
  assert.equal(t[0].ys.length, 14);
  assert.equal(t[0].y0, t[1].y0);
});

test('a page without tables gives none', () => {
  const rgba = new Uint8ClampedArray(300 * 300 * 4).fill(255);
  assert.deepEqual(findTables(toGray(rgba, 300, 300), 300, 300), []);
});

test('ruling lines are wiped from a prepared column, text strokes stay', () => {
  const p = page(); const g = toGray(p.rgba, p.w, p.h);
  // put a small "glyph" blob inside the first data cell of table 1
  for (let y = 145; y < 160; y++) for (let x = 80; x < 84; x++) g[y * p.w + x] = 0;
  const col = prepareColumn(g, p.w, p.h, { x0: 60, x1: 150, y0: 100, y1: 600 });
  const dark = [...col.data].filter((v) => v === 0).length;
  assert.ok(dark > 0, 'glyph kept');
  assert.ok(dark < col.data.length * 0.01, 'ruling lines removed (only the glyph is left)');
});

test('OCR pairing: index and grade columns are matched by vertical position, a missing grade stays empty', async () => {
  const p = page();
  const fakeLines = (texts, ys) => ({ data: { lines: texts.map((t, i) => ({ text: t, bbox: { y0: ys[i] - 10, y1: ys[i] + 10 }, confidence: 90 })) } });
  const ids = fakeLines(['ICT/25/801', 'ICT/25/802', 'ICT/25/803'], [100, 200, 300]);
  const grades = fakeLines(['A', 'AB(ESA)'], [101, 199]); // third grade missing
  const createWorker = async () => {
    let chars = '';
    return { setParameters: async (o) => { chars = o.tessedit_char_whitelist; }, recognize: async () => (chars.startsWith('ICT') ? ids : grades), terminate: async () => {} };
  };
  const res = await ocrSheetPages([{ width: p.w, height: p.h, rgba: p.rgba }], { createWorker, toImage: (x) => x });
  const first = res.cells.filter((c) => c.page === 1).slice(0, 3);
  assert.deepEqual(first.map((c) => [c.id, c.grade]), [['ICT/25/801', 'A'], ['ICT/25/802', 'AB(ESA)'], ['ICT/25/803', '']]);
  assert.deepEqual(res.pagesWithoutTables, []);
});

test('a one-digit misread index is repaired from its neighbours, and flagged', () => {
  const rows = ['ICT/25/950', 'ICT/25/951', 'ICT/25/962', 'ICT/25/953', 'ICT/25/954'].map((studentId) => ({ studentId, grade: 'A' }));
  const r = repairIdSequence(rows);
  assert.equal(r.rows[2].studentId, 'ICT/25/952');
  assert.ok(r.rows[2].flags[0].includes('962'));
  assert.deepEqual(r.repaired, [{ from: 'ICT/25/962', to: 'ICT/25/952' }]);
});

test('index numbers that are NOT in sequence are never rewritten; gaps are reported, not filled', () => {
  const unordered = repairIdSequence(['ICT/25/801', 'ICT/25/850', 'ICT/25/803'].map((studentId) => ({ studentId })));
  assert.equal(unordered.rows[1].studentId, 'ICT/25/850');
  const gap = repairIdSequence(['ICT/25/801', 'ICT/25/802', 'ICT/25/805'].map((studentId) => ({ studentId })));
  assert.equal(gap.rows.length, 3);
  assert.deepEqual(gap.gaps, ['ICT/25/803–804']);
});

test('header rows are dropped and unreadable grades are flagged for review', () => {
  const r = rowsFromOcrCells([{ id: 'I', grade: 'C', row: 0 }, { id: 'ICT/25/801', grade: 'C+', row: 1, idConf: 90, gradeConf: 80 }, { id: 'ICT/25/802', grade: 'QQ', row: 2 }], { moduleCode: 'IIC 1082', selfIndex: 'ict 25 801' });
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].isSelf, true);
  assert.equal(r.rows[1].grade, '');
  assert.ok(r.rows[1].flags.some((f) => f.includes('Could not read the grade')));
});

test('module code is found in titles such as "IIC-1082 Computer Organization"', () => {
  assert.equal(detectModuleCode('x.pdf', ['IIC-1082 Computer Organization and Architecture']).code, 'IIC 1082');
});

test('absent (AB) grades are kept as written and treated as incomplete, never as a grade point', () => {
  assert.equal(normalizeGrade('AB(ESA)'), 'AB (ESA)');
  assert.equal(normalizeGrade('E(CA) & AB(ESA)'), 'E (CA) & AB (ESA)');
  assert.equal(normalizeGrade('E(ESA)'), 'E (ESA)');
  assert.equal(gradeInfo('AB (ESA)').kind, 'incomplete');
  const mods = [{ code: 'ISC 1013' }, { code: 'IIC 1082' }];
  const r = calculateSgpa(mods, { [moduleKey('ISC 1013')]: { grade: 'A' }, [moduleKey('IIC 1082')]: { grade: 'AB(ESA)' } });
  assert.equal(r.status, 'provisional');
  assert.equal(r.pendingModules, 1);
  assert.equal(r.totalCredits, 3);                 // the absent module adds no credits and no points
  assert.equal(r.lines[1].status, 'incomplete');
});

test('rows that are separate boxes (broken column lines) are still found as tables', () => {
  const w = 900, h = 1200, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const set = (x, y) => { const p = (y * w + x) * 4; rgba[p] = rgba[p + 1] = rgba[p + 2] = 0; };
  for (let r = 0; r < 12; r++) {
    const top = 100 + r * 45, bottom = top + 40; // 5px gap before the next box
    for (let x = 60; x <= 400; x++) { set(x, top); set(x, bottom); }
    for (const x of [60, 150, 400]) for (let y = top; y <= bottom; y++) set(x, y);
  }
  const t = findTables(toGray(rgba, w, h), w, h);
  assert.equal(t.length, 1);
  assert.equal(t[0].xs.length, 3);
});

test('index numbers with a lost or misread slash are repaired, header junk is dropped', () => {
  const { rows } = rowsFromOcrCells([{ row: 0, id: 'I0', grade: 'C' }, { row: 1, id: 'ICTI25829', grade: 'C' }, { row: 2, id: 'ICT25/830', grade: 'B-' }]);
  assert.deepEqual(rows.map((r) => r.studentId), ['ICT/25/829', 'ICT/25/830']);
});

test('index numbers that disagree with the sheet order are taken from the sequence, other batches are kept', async () => {
  const { alignToSequence } = await import('../public/unidesk/results-import.js');
  const ids = ['ICT/24/839', 'ICT/25/801', 'ICT/25/802', 'ICT/25/603', 'ICT5804', 'ICT/25/805', 'ICT/25/806', 'ICT/25/807'];
  const out = alignToSequence(ids.map((id, pos) => ({ id, pos, table: '1-0' })));
  assert.deepEqual(out.map((c) => c.id), ['ICT/24/839', 'ICT/25/801', 'ICT/25/802', 'ICT/25/803', 'ICT/25/804', 'ICT/25/805', 'ICT/25/806', 'ICT/25/807']);
});

test('a + or - sign is read from the ink next to the letter', async () => {
  const { signFromInk } = await import('../public/unidesk/sheet-ocr.js');
  const make = (boxes) => {
    const img = { width: 300, height: 100, data: new Uint8Array(30000).fill(255) };
    for (const [x0, x1, y0, y1] of boxes) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) img.data[y * 300 + x] = 0;
    return img;
  };
  const letter = [20, 99, 5, 90];
  assert.equal(signFromInk(make([letter, [120, 154, 42, 57]]), 5, 90), '-');
  assert.equal(signFromInk(make([letter, [120, 175, 20, 77]]), 5, 90), '+');
  assert.equal(signFromInk(make([letter]), 5, 90), null);
});
