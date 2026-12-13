import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackup, readBackup, validateState } from '../public/unidesk/backup.js';
import { SECTION_IDS, pickSections, selectRecords, mergeSections, availableSections } from '../public/unidesk/backup-sections.js';

const blob = text => new Blob([text], { type: 'text/plain' });
const sample = (p, mod) => ({
  version: 1, futureKey: p, profile: { name: p },
  modules: [{ id: mod, code: 'ICT1', name: 'M' }],
  assignments: [{ id: `${p}a`, title: p, moduleId: mod, attachments: [{ id: `${p}att`, name: 'a' }] }],
  notes: [{ id: `${p}n`, moduleId: mod }],
  files: [{ id: `${p}file`, isUpload: true, name: 'f' }],
  events: [], exams: [], sessions: [], countdowns: [], alarms: [],
  settings: { theme: p, gradeScale: { A: 4 }, futureSetting: p },
});
const records = p => [{ id: `${p}att`, blob: blob('att') }, { id: `${p}file`, blob: blob('file') }, { id: 'app-bg', blob: blob('bg') }];
const read = async b => readBackup(await b.arrayBuffer());

test('picking every section keeps all data, including unknown keys', () => {
  assert.deepEqual(pickSections(sample('x', 'm'), SECTION_IDS), sample('x', 'm'));
});

test('full backup stays version 2 format', async () => {
  const out = await read(await createBackup(sample('x', 'm'), records('x')));
  assert.equal(out.sections, null);
  assert.equal(out.records.length, 3);
  assert.deepEqual(out.state, sample('x', 'm'));
});

test('partial backup holds only the chosen sections and their files', async () => {
  const full = sample('x', 'm'), ids = ['assignments'];
  const out = await read(await createBackup(pickSections(full, ids), selectRecords(full, records('x'), ids), { sections: ids }));
  assert.deepEqual(out.sections, ids);
  assert.deepEqual(out.records.map(r => r.id), ['xatt']);
  assert.equal(out.state.notes, undefined);
  assert.deepEqual(availableSections(out.state, out.sections), ids);
});

test('partial restore leaves other sections untouched and relinks modules', () => {
  const current = sample('mine', 'new-id'), incoming = sample('old', 'old-id');
  const { state, deleteIds, unlinked } = mergeSections(current, incoming, ['assignments']);
  assert.equal(state.assignments[0].id, 'olda');
  assert.equal(state.assignments[0].moduleId, 'new-id');
  assert.deepEqual(state.notes, current.notes);
  assert.deepEqual(state.files, current.files);
  assert.deepEqual(state.settings, current.settings);
  assert.deepEqual(deleteIds, ['mineatt']);
  assert.equal(unlinked, 0);
  assert.equal(current.assignments[0].id, 'minea', 'input is not mutated');
});

test('restoring only modules reconnects the items you keep', () => {
  const { state } = mergeSections(sample('mine', 'new-id'), sample('old', 'old-id'), ['modules']);
  assert.equal(state.notes[0].moduleId, 'old-id');
});

test('damaged or invalid data is rejected', async () => {
  await assert.rejects(() => readBackup(new TextEncoder().encode('nope').buffer));
  assert.throws(() => validateState({ modules: [], assignments: 'x' }), /does not look|invalid/);
  assert.throws(() => validateState({ notes: [null] }, ['notes']), /invalid/);
  const missing = sample('x', 'm');
  await assert.rejects(async () => read(await createBackup(pickSections(missing, ['files']), [], { sections: ['files'] })), /Missing attachment/);
});
