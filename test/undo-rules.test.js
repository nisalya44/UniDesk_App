// Undo / Redo: diffing saves into steps, applying them both ways, bounds, merging, blobs and keyboard rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { UNDO_MAX_STEPS, snapshotOf, diffSnapshots, applyChanges, labelFor, createUndoManager, shortcutAction, isEditableTarget, blobIdsOfItem } from '../public/unidesk/undo-rules.js';

const clone = x => JSON.parse(JSON.stringify(x));
const base = () => ({
  assignments: [{ id: 'a1', title: 'Lab report' }, { id: 'a2', title: 'Essay' }, { id: 'a3', title: 'Quiz' }],
  notes: [{ id: 'n1', title: 'Maths' }],
  files: [{ id: 'f1', name: 'slides.pdf', isUpload: true }],
  settings: { theme: 'dark' },
});
const step = (before, after, at = 1000) => { const changes = diffSnapshots(snapshotOf(before), snapshotOf(after)); return { label: labelFor(changes), changes, at }; };

test('add, edit and delete are detected; settings and untracked data are ignored', () => {
  const a = base(), b = clone(a);
  b.assignments.push({ id: 'a4', title: 'New' });
  b.assignments[0].title = 'Lab report v2';
  b.assignments.splice(1, 1);
  b.settings.theme = 'light';
  const kinds = diffSnapshots(snapshotOf(a), snapshotOf(b)).map(c => `${c.key}:${c.id}:${c.before == null ? 'add' : c.after == null ? 'del' : 'edit'}`).sort();
  assert.deepEqual(kinds, ['assignments:a1:edit', 'assignments:a2:del', 'assignments:a4:add']);
});

test('no change means no step', () => {
  const a = base();
  assert.deepEqual(diffSnapshots(snapshotOf(a), snapshotOf(clone(a))), []);
});

test('undo and redo of an edit', () => {
  const a = base(), b = clone(a); b.notes[0].title = 'Maths (revised)';
  const s = step(a, b), live = clone(b);
  applyChanges(live, s.changes, 'undo');
  assert.deepEqual(live, a);
  applyChanges(live, s.changes, 'redo');
  assert.deepEqual(live, b);
});

test('undo of a delete puts the item back in its original place, redo removes it again', () => {
  const a = base(), b = clone(a); b.assignments.splice(1, 1);
  const s = step(a, b), live = clone(b);
  applyChanges(live, s.changes, 'undo');
  assert.deepEqual(live.assignments.map(x => x.id), ['a1', 'a2', 'a3']);
  applyChanges(live, s.changes, 'redo');
  assert.deepEqual(live.assignments.map(x => x.id), ['a1', 'a3']);
});

test('deleting several items at once comes back in the right order', () => {
  const a = base(), b = clone(a); b.assignments = [b.assignments[1]];   // a1 and a3 removed
  const s = step(a, b), live = clone(b);
  applyChanges(live, s.changes, 'undo');
  assert.deepEqual(live.assignments.map(x => x.id), ['a1', 'a2', 'a3']);
});

test('undo of a create removes it, redo brings it back where it was', () => {
  const a = base(), b = clone(a); b.assignments.splice(1, 0, { id: 'a9', title: 'Inserted' });
  const s = step(a, b), live = clone(b);
  applyChanges(live, s.changes, 'undo');
  assert.deepEqual(live, a);
  applyChanges(live, s.changes, 'redo');
  assert.deepEqual(live.assignments.map(x => x.id), ['a1', 'a9', 'a2', 'a3']);
});

test('one step can span several collections (deleting a module and what belongs to it)', () => {
  const a = { modules: [{ id: 'm1', name: 'Databases' }], assignments: [{ id: 'a1', title: 'ER', moduleId: 'm1' }], notes: [{ id: 'n1', title: 'Keys', moduleId: 'm1' }] };
  const b = { modules: [], assignments: [], notes: [] };
  const s = step(a, b), live = clone(b);
  assert.match(s.label, /Delete module “Databases”/);
  applyChanges(live, s.changes, 'undo');
  assert.deepEqual(live, a);
});

test('things that are no longer there are skipped, never duplicated or thrown', () => {
  const a = base(), b = clone(a); b.assignments.splice(0, 1);
  const s = step(a, b), live = clone(a);          // already has a1
  assert.doesNotThrow(() => applyChanges(live, s.changes, 'undo'));
  assert.equal(live.assignments.filter(x => x.id === 'a1').length, 1);
  const gone = { assignments: [] }, edit = step(base(), (() => { const x = base(); x.assignments[0].title = 'Z'; return x; })());
  assert.equal(applyChanges(gone, edit.changes, 'undo'), 0);
});

test('labels are short and readable', () => {
  const a = base();
  const add = clone(a); add.notes.push({ id: 'n2', title: 'Networks' });
  assert.equal(step(a, add).label, 'Add note “Networks”');
  const del = clone(a); del.assignments = [];
  assert.equal(step(a, del).label, 'Delete 3 assignments');
  const edit = clone(a); edit.files[0].name = 'x';
  assert.equal(step(a, edit).label, 'Edit resource “x”');
});

test('the stack keeps at most the allowed number of steps, newest first out', () => {
  const m = createUndoManager({ maxSteps: 5 });
  for (let i = 0; i < 12; i++) {
    const a = { notes: [{ id: `n${i}`, title: 'x' }] }, b = { notes: [] };
    m.record({ label: `d${i}`, changes: diffSnapshots(snapshotOf(a), snapshotOf(b)), at: i * 10000 });
  }
  assert.equal(m.undoCount, 5);
  assert.equal(m.undo().label, 'd11');
  assert.equal(UNDO_MAX_STEPS, 50);
});

test('the stack is bounded by size too, and a single huge step is not kept', () => {
  const m = createUndoManager({ maxSteps: 50, maxBytes: 1000 });
  const big = n => ({ notes: [{ id: `n${n}`, title: 'x', content: 'y'.repeat(400) }] });
  for (let i = 0; i < 6; i++) m.record({ label: `s${i}`, changes: diffSnapshots(snapshotOf(big(i)), snapshotOf({ notes: [] })), at: i * 10000 });
  assert.ok(m.bytes <= 1000 + 450);
  assert.ok(m.undoCount < 6);
  const huge = { notes: [{ id: 'h', title: 'x', content: 'z'.repeat(5000) }] };
  assert.equal(m.record({ label: 'huge', changes: diffSnapshots(snapshotOf(huge), snapshotOf({ notes: [] })), at: 99 }), false);
  assert.equal(m.undoCount, 0);
});

test('a new action clears redo; redo works after undo', () => {
  const m = createUndoManager();
  const mk = (id, at) => ({ label: id, changes: diffSnapshots(snapshotOf({ notes: [] }), snapshotOf({ notes: [{ id, title: id }] })), at });
  m.record(mk('a', 1000)); m.record(mk('b', 20000));
  assert.equal(m.undo().label, 'b');
  assert.equal(m.redoCount, 1);
  assert.equal(m.redo().label, 'b');
  m.undo();
  m.record(mk('c', 40000));
  assert.equal(m.redoCount, 0);
  assert.equal(m.redo(), null);
});

test('quick repeated edits of one item are a single step; edits far apart are not', () => {
  const m = createUndoManager({ mergeMs: 1500 });
  const v = (t) => ({ notes: [{ id: 'n1', title: t }] });
  const rec = (a, b, at) => m.record({ label: 'Edit note', changes: diffSnapshots(snapshotOf(v(a)), snapshotOf(v(b))), at });
  rec('A', 'B', 1000); rec('B', 'C', 1800);
  assert.equal(m.undoCount, 1);
  const live = v('C');
  applyChanges(live, m.undo().changes, 'undo');
  assert.equal(live.notes[0].title, 'A');
  rec('A', 'B', 10000); rec('B', 'C', 20000);
  assert.equal(m.undoCount, 2);
});

test('an edit that is quickly put back leaves nothing to undo', () => {
  const m = createUndoManager();
  const v = t => ({ notes: [{ id: 'n1', title: t }] });
  m.record({ label: 'e', changes: diffSnapshots(snapshotOf(v('A')), snapshotOf(v('B'))), at: 1000 });
  m.record({ label: 'e', changes: diffSnapshots(snapshotOf(v('B')), snapshotOf(v('A'))), at: 1500 });
  assert.equal(m.undoCount, 0);
});

test('attachments and uploaded files are tracked so deleted data can be kept', () => {
  assert.deepEqual(blobIdsOfItem('files', { id: 'f1' }), ['f1']);
  assert.deepEqual(blobIdsOfItem('assignments', { id: 'a1', attachments: [{ id: 'b1' }, { id: 'b2' }] }), ['b1', 'b2']);
  const a = { assignments: [{ id: 'a1', title: 'x', attachments: [{ id: 'b1', name: 'p.pdf' }] }] };
  const s = diffSnapshots(snapshotOf(a), snapshotOf({ assignments: [] }));
  assert.deepEqual(s[0].blobs, ['b1']);
  assert.ok(snapshotOf(a).blobs.has('b1'));
  const m = createUndoManager();
  m.record({ label: 'd', changes: s, at: 1 });
  assert.ok(m.blobIds().has('b1'));
  m.clear();
  assert.equal(m.blobIds().size, 0);
});

test('round trip: many random changes undone one by one restore the start, redone restore the end', () => {
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const start = base(); const states = [clone(start)]; const m = createUndoManager({ maxSteps: 100 });
  let cur = clone(start), id = 100;
  for (let i = 0; i < 40; i++) {
    const next = clone(cur), list = next.assignments, op = rnd(3);
    if (op === 0 || !list.length) list.splice(rnd(list.length + 1), 0, { id: `r${id++}`, title: `t${i}` });
    else if (op === 1) list.splice(rnd(list.length), 1);
    else list[rnd(list.length)].title = `edited${i}`;
    m.record({ label: 'x', changes: diffSnapshots(snapshotOf(cur), snapshotOf(next)), at: i * 10000 });
    states.push(clone(next)); cur = next;
  }
  const end = clone(cur);
  for (let i = 39; i >= 0; i--) { applyChanges(cur, m.undo().changes, 'undo'); assert.deepEqual(cur, states[i]); }
  for (let i = 1; i <= 40; i++) { applyChanges(cur, m.redo().changes, 'redo'); assert.deepEqual(cur, states[i]); }
  assert.deepEqual(cur, end);
});

test('Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z are recognised; typing keys are not', () => {
  assert.equal(shortcutAction({ key: 'z', ctrlKey: true }), 'undo');
  assert.equal(shortcutAction({ key: 'Z', metaKey: true }), 'undo');
  assert.equal(shortcutAction({ key: 'y', ctrlKey: true }), 'redo');
  assert.equal(shortcutAction({ key: 'Z', ctrlKey: true, shiftKey: true }), 'redo');
  assert.equal(shortcutAction({ key: 'z' }), null);
  assert.equal(shortcutAction({ key: 'y', ctrlKey: true, shiftKey: true }), null);
  assert.equal(shortcutAction({ key: 'z', ctrlKey: true, altKey: true }), null);
  assert.equal(shortcutAction({ key: 'a', ctrlKey: true }), null);
  assert.equal(shortcutAction(null), null);
});

test('inputs, text areas, selects and editable text are left alone', () => {
  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true);
  assert.equal(isEditableTarget({ tagName: 'textarea' }), true);
  assert.equal(isEditableTarget({ tagName: 'SELECT' }), true);
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false }), false);
  assert.equal(isEditableTarget({ tagName: 'BODY' }), false);
  assert.equal(isEditableTarget(null), false);
});
