import test from 'node:test';
import assert from 'node:assert/strict';
import { viewOf, spreadStart, VIEWS } from '../public/unidesk/viewer/rules.js';
import { parsePdfDate, pageSizeLabel, formatBytes, permissionLabel, propRows } from '../public/unidesk/viewer/props.js';

test('view modes are validated', () => {
  assert.deepEqual(Object.keys(VIEWS), ['continuous', 'single', 'horizontal']);
  assert.equal(viewOf('single'), 'single'); assert.equal(viewOf('x'), 'continuous'); assert.equal(viewOf(undefined), 'continuous');
  assert.equal(viewOf('toString'), 'continuous');
});
test('spreads pair pages 1-2, 3-4 and a single page is itself', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(p => spreadStart(p, true)), [1, 1, 3, 3, 5]);
  assert.equal(spreadStart(4, false), 4);
});
test('PDF dates are read, bad ones are not', () => {
  assert.equal(parsePdfDate("D:20190115120000Z").toISOString(), '2019-01-15T12:00:00.000Z');
  assert.equal(parsePdfDate("D:20190115120000+05'30'").toISOString(), '2019-01-15T06:30:00.000Z');
  assert.equal(parsePdfDate('D:2019').getFullYear(), 2019);
  assert.equal(parsePdfDate('yesterday'), null); assert.equal(parsePdfDate('D:20191399'), null); assert.equal(parsePdfDate(''), null);
});
test('page size names the paper only when it matches', () => {
  assert.equal(pageSizeLabel(595.28, 841.89), '210 × 297 mm (A4), portrait');
  assert.equal(pageSizeLabel(792, 612), '279 × 216 mm (Letter), landscape');
  assert.equal(pageSizeLabel(300, 300), '106 × 106 mm, square');
});
test('sizes and permissions', () => {
  assert.equal(formatBytes(900), '900 B'); assert.equal(formatBytes(2048), '2 KB'); assert.equal(formatBytes(3 * 1048576), '3.0 MB');
  assert.equal(permissionLabel(null), 'No restrictions');
  assert.equal(permissionLabel([4, 8, 16, 32, 256, 512, 1024, 2048]), 'No restrictions');
  assert.equal(permissionLabel([4, 2048]), 'Not allowed: Editing, Copying text, Annotating, Filling forms, Accessibility copying, Page assembly');
});
test('missing metadata is never invented', () => {
  const rows = Object.fromEntries(propRows({ info: { Title: ' Notes ', CreationDate: 'D:20200102030405Z', Author: '' }, pages: 4, size: [595, 842], bytes: 5000, perms: null, attachments: 0, locked: false }));
  assert.equal(rows.Title, 'Notes'); assert.equal(rows.Author, 'Not available'); assert.equal(rows.Subject, 'Not available');
  assert.equal(rows.Modified, 'Not available'); assert.notEqual(rows.Created, 'Not available');
  assert.equal(rows.Pages, '4'); assert.equal(rows['Password to open'], 'Not required'); assert.equal(rows.Attachments, 'None');
  assert.equal(rows['Form fields'], 'Not available'); assert.equal(rows['Embedded fonts'], 'Not read in this version');
});
