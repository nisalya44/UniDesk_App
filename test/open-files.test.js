import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import opener from '../open-files.cjs';
const { createOpener, safeName, canLaunch } = opener;

const setup = (result = '') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-')), calls = [];
  const shell = { openPath: async f => (calls.push(['open', f]), result), showItemInFolder: f => calls.push(['folder', f]) };
  return { dir, calls, api: createOpener({ dir, shell }) };
};
const data = new TextEncoder().encode('slides').buffer;

test('office files open in the default app, and opening twice works', async () => {
  const { calls, api } = setup();
  for (const name of ['a.pptx', 'b.docx', 'c.XLSX', 'old.ppt', 'a.pptx']) assert.equal(await api.open(name, data), 'opened');
  assert.equal(fs.readFileSync(calls[0][1], 'utf8'), 'slides');
});
test('programs and scripts are never launched', async () => {
  const { calls, api } = setup();
  for (const name of ['x.exe', 'x.bat', 'x.js', 'x.py', 'x.lnk', 'x.docm', 'x.pdf.exe', 'x.exe. ', 'noext']) assert.equal(await api.open(name, data), 'folder');
  assert.ok(calls.every(c => c[0] === 'folder'));
});
test('a file with no app for it is shown in its folder', async () => {
  const { api } = setup('No application is associated');
  assert.equal(await api.open('a.pptx', data), 'folder');
});
test('names cannot escape the folder or use reserved names', async () => {
  const { dir, calls, api } = setup();
  await api.open('..\\..\\evil.docx', data);
  assert.ok(calls[0][1].startsWith(dir + path.sep));
  assert.equal(path.basename(calls[0][1]), 'evil.docx');
  assert.equal(safeName('CON.txt'), '_CON.txt');
  assert.equal(safeName('a:b?.docx'), 'a_b_.docx');
  assert.ok(safeName('x'.repeat(300) + '.pptx').endsWith('.pptx'));
  assert.equal(canLaunch('notes.docx'), true);
});
test('bad input is refused and old copies are cleaned up', async () => {
  const { dir, api } = setup();
  await assert.rejects(api.open('a.docx', 'text'));
  await api.open('a.docx', data);
  await api.clean();
  assert.equal(fs.readdirSync(dir).length, 1);
  await api.clean(Date.now() + 8 * 24 * 60 * 60 * 1000);
  assert.equal(fs.readdirSync(dir).length, 0);
});
