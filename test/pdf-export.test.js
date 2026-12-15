import test from 'node:test';
import assert from 'node:assert/strict';
import { exportPdf, exportName, pdfBox, arrowHead } from '../public/unidesk/viewer/annot-export.js';
import { PDFDocument, PDFName } from '../public/unidesk/vendor/pdf-lib.min.js';

const blank = async () => { const d = await PDFDocument.create(); d.addPage([300, 400]); d.addPage([300, 400]); return d.save(); };
const base = { color: 'red', page: 1, rot: 0 };
const marks = [
  { ...base, id: '1', kind: 'highlight', rects: [[10, 10, 100, 30]] },
  { ...base, id: '2', kind: 'underline', rects: [[10, 40, 100, 60]] },
  ...['pen', 'line', 'arrow', 'box', 'ellipse'].map((kind, i) => ({ ...base, id: kind, kind, width: 3, points: [[20, 100 + i * 40], [90, 130 + i * 40]] })),
  { ...base, id: 'n', kind: 'note', page: 2, text: 'විභාගය exam ✔', points: [[50, 50]] },
  { ...base, id: 'gone', kind: 'line', page: 9, width: 3, points: [[0, 0], [1, 1]] },
];

test('every kind of mark is written and the source is left alone', async () => {
  const source = await blank(), before = Buffer.from(source).toString('base64');
  const out = await exportPdf(source, marks);
  assert.ok(out.length > source.length);
  assert.equal(Buffer.from(source).toString('base64'), before);
  const doc = await PDFDocument.load(out);
  assert.equal(doc.getPageCount(), 2);
  const notes = doc.getPage(1).node.Annots();
  assert.equal(notes.size(), 1);
  assert.equal(notes.lookup(0).get(PDFName.of('Contents')).decodeText(), 'විභාගය exam ✔');
});
test('underline sits under the text for every page turn', () => {
  const r = [0, 0, 100, 100];
  assert.deepEqual(pdfBox(r, 'underline', 0), { x: 0, y: 0, width: 100, height: 8 });
  assert.deepEqual(pdfBox(r, 'underline', 90), { x: 92, y: 0, width: 8, height: 100 });
  assert.deepEqual(pdfBox(r, 'underline', 180), { x: 0, y: 92, width: 100, height: 8 });
  assert.deepEqual(pdfBox(r, 'underline', 270), { x: 0, y: 0, width: 8, height: 100 });
});
test('arrow wings point back from the tip', () => assert.ok(arrowHead([0, 0], [100, 0], 3).every(([x]) => x < 100)));
test('the copy gets its own name and junk is refused politely', async () => {
  assert.equal(exportName('Lecture 2.PDF'), 'Lecture 2 (with marks).pdf');
  await assert.rejects(exportPdf(new Uint8Array([1, 2, 3]), marks), /could not be rewritten/);
});
