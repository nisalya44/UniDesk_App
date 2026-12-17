import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeStates, mergeMap, mergeMarks, dedupeModules, hasUserData, syncable, withLocalOnly } from '../public/unidesk/sync-engine.js';
import { createSync } from '../public/unidesk/sync.js';

// ---------- merge rules
const S = (extra = {}) => ({ modules: [], assignments: [], notes: [], files: [], media: [], settings: {}, profile: { name: 'Sam' }, ...extra });
const A = (id, title, extra = {}) => ({ id, title, moduleId: 'm1', ...extra });

test('a change on one side wins, new items from both sides are kept', () => {
  const base = S({ assignments: [A('a1', 'One')] });
  const local = S({ assignments: [A('a1', 'One'), A('a2', 'Phone')] });
  const remote = S({ assignments: [A('a1', 'One edited'), A('a3', 'Laptop')] });
  const out = mergeStates(base, local, remote);
  assert.deepEqual(out.assignments.map(a => [a.id, a.title]).sort(), [['a1', 'One edited'], ['a2', 'Phone'], ['a3', 'Laptop']]);
});

test('a delete wins over an untouched item, but an edit beats a delete', () => {
  const base = S({ assignments: [A('a1', 'One'), A('a2', 'Two')] });
  const deletedHere = S({ assignments: [A('a2', 'Two')] });
  const editedThere = S({ assignments: [A('a1', 'One'), A('a2', 'Two edited')] });
  const out = mergeStates(base, deletedHere, editedThere);
  assert.deepEqual(out.assignments.map(a => [a.id, a.title]), [['a2', 'Two edited']]);
});

test('same item edited on both sides: the newer side wins', () => {
  const base = S({ assignments: [A('a1', 'One')] });
  const local = S({ assignments: [A('a1', 'Local')] }), remote = S({ assignments: [A('a1', 'Remote')] });
  assert.equal(mergeStates(base, local, remote, { newer: 'local' }).assignments[0].title, 'Local');
  assert.equal(mergeStates(base, local, remote, { newer: 'remote' }).assignments[0].title, 'Remote');
});

test('settings merge key by key, and device-only parts are never shared', () => {
  const base = S({ settings: { theme: 'dark', weekStartsMonday: true } });
  const local = S({ settings: { theme: 'light', weekStartsMonday: true, remFired: { x: 1 } } });
  const remote = S({ settings: { theme: 'dark', weekStartsMonday: false } });
  const out = mergeStates(base, local, remote);
  assert.deepEqual(out.settings, { theme: 'light', weekStartsMonday: false });
  assert.equal('workspaceView' in syncable({ workspaceView: { page: 'x' } }), false);
  const back = withLocalOnly({ workspaceView: { page: 'notes' }, settings: { remFired: { x: 1 } } }, out);
  assert.equal(back.workspaceView.page, 'notes');
  assert.deepEqual(back.settings.remFired, { x: 1 });
});

test('PDF marks and file index merge per entry', () => {
  const marks = mergeMarks([{ key: 'p1', items: [1] }], [{ key: 'p1', items: [1] }, { key: 'p2', items: [2] }], [{ key: 'p1', items: [1, 9] }]);
  assert.deepEqual(marks.map(m => m.key).sort(), ['p1', 'p2']);
  assert.deepEqual(marks.find(m => m.key === 'p1').items, [1, 9]);
  assert.deepEqual(mergeMap({ f1: { sha: 'a' } }, {}, { f1: { sha: 'a' }, f2: { sha: 'b' } }), { f2: { sha: 'b' } });
});

test('modules created on two devices with the same code become one', () => {
  const merged = dedupeModules(S({ modules: [{ id: 'r1', code: 'ISC 1062' }, { id: 'l1', code: 'ISC1062' }], assignments: [A('a1', 'x', { moduleId: 'l1' })] }));
  assert.equal(merged.modules.length, 1);
  assert.equal(merged.assignments[0].moduleId, 'r1');
  assert.equal(hasUserData(S({ modules: [{ id: 'seed' }] })), false);
  assert.equal(hasUserData(S({ notes: [{ id: 'n' }] })), true);
});

// ---------- two devices through a fake Drive
function fakeDrive() {
  const files = new Map(); let n = 0, t = 0;
  return {
    files: new Map(),
    api: {
      async files() { return [...files.values()].map(({ bytes, ...meta }) => ({ ...meta, size: String(bytes.length) })); },
      async download(id) { return new Uint8Array(files.get(id).bytes); },
      async upload({ name, props }, bytes, id) {
        const key = id || `d${++n}`, prev = files.get(key);
        files.set(key, { id: key, name, appProperties: props, bytes: new Uint8Array(bytes), createdTime: prev?.createdTime || String(1000 + ++t), modifiedTime: String(1000 + ++t), version: String((Number(prev?.version) || 0) + 1) });
        return { id: key };
      },
      async remove(id) { files.delete(id); },
    },
    raw: files,
  };
}

let clock = 1000;
function device(cloud, state) {
  const mem = {}, d = { state, marks: [], blobs: new Map(), onPut: null };
  d.env = {
    capture: () => ({ state: structuredClone(d.state), marks: structuredClone(d.marks) }),
    blobMeta: async () => [...d.blobs].map(([id, b]) => ({ id, size: b.size, type: b.type })),
    readBlob: async id => d.blobs.get(id),
    putBlob: async (id, blob) => { d.blobs.set(id, blob); if (d.onPut) { const f = d.onPut; d.onPut = null; f(); } },
    apply: async ({ state, marks, removeIds }) => { d.state = state; d.marks = marks; removeIds.forEach(id => d.blobs.delete(id)); },
  };
  d.store = { get: k => mem[k] ?? null, set: (k, v) => { mem[k] = v; } };
  d.sync = createSync({ drive: cloud.api, env: d.env, store: d.store, now: () => ++clock });
  d.sync.enable();
  d.edit = fn => { fn(d.state); d.sync.touch(); };
  return d;
}
const file = (text, type = 'text/plain') => new Blob([text], { type });
const text = async blob => blob.text();

test('a new device adopts the workspace, files included, and keeps its own screen state', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ welcomePending: false, modules: [{ id: 'm1', code: 'ICT 1', name: 'Intro' }], assignments: [A('a1', 'Lab report', { attachments: [{ id: 'b1', name: 'lab.pdf' }] })], files: [{ id: 'f1', name: 'notes.txt' }] }));
  laptop.blobs.set('b1', file('lab-bytes')); laptop.blobs.set('f1', file('notes-bytes'));
  laptop.marks = [{ key: 'pdf1', items: [{ p: 1 }] }];
  const phone = device(cloud, S({ welcomePending: true, workspaceView: { page: 'overview' }, modules: [{ id: 'seed', code: 'ISC 1062', name: 'English' }] }));
  await laptop.sync.run();
  const result = await phone.sync.run();
  assert.equal(result.adopted, true);
  assert.deepEqual(phone.state.assignments.map(a => a.title), ['Lab report']);
  assert.equal(await text(phone.blobs.get('b1')), 'lab-bytes');
  assert.equal(await text(phone.blobs.get('f1')), 'notes-bytes');
  assert.equal(phone.state.workspaceView.page, 'overview');
  assert.deepEqual(phone.marks, laptop.marks);
});

test('edits on both devices meet in the middle, and deletes travel with their files', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ modules: [{ id: 'm1', code: 'ICT 1' }], assignments: [A('a1', 'Keep'), A('a2', 'Remove', { attachments: [{ id: 'b2', name: 'x' }] })] }));
  laptop.blobs.set('b2', file('to-delete'));
  const phone = device(cloud, S());
  await laptop.sync.run(); await phone.sync.run();
  assert.equal(phone.blobs.has('b2'), true);

  laptop.edit(s => { s.assignments = s.assignments.filter(a => a.id !== 'a2'); }); laptop.blobs.delete('b2');
  phone.edit(s => { s.assignments.push(A('a3', 'From phone')); s.notes.push({ id: 'n1', title: 'Note' }); });
  await laptop.sync.run(); await phone.sync.run(); await laptop.sync.run();

  for (const dev of [laptop, phone]) {
    assert.deepEqual(dev.state.assignments.map(a => a.id).sort(), ['a1', 'a3']);
    assert.deepEqual(dev.state.notes.map(n => n.id), ['n1']);
  }
  assert.equal(phone.blobs.has('b2'), false);
  assert.equal([...cloud.raw.values()].some(f => f.name === 'blob-b2'), false);
});

test('the same item edited on both devices: the later edit wins everywhere', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ modules: [{ id: 'm1', code: 'ICT 1' }], assignments: [A('a1', 'Original')] }));
  const phone = device(cloud, S());
  await laptop.sync.run(); await phone.sync.run();
  laptop.edit(s => { s.assignments[0].title = 'Laptop edit'; });
  phone.edit(s => { s.assignments[0].title = 'Phone edit'; });   // later
  await laptop.sync.run();
  await phone.sync.run(); await laptop.sync.run();
  assert.equal(laptop.state.assignments[0].title, 'Phone edit');
  assert.equal(phone.state.assignments[0].title, 'Phone edit');
});

test('two devices that already hold data merge without duplicating a module', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ modules: [{ id: 'L', code: 'ISC 1062', name: 'English' }], notes: [{ id: 'n1', title: 'Laptop note' }] }));
  const phone = device(cloud, S({ modules: [{ id: 'P', code: 'ISC 1062', name: 'English' }], notes: [{ id: 'n2', title: 'Phone note' }], assignments: [A('a1', 'On phone', { moduleId: 'P' })] }));
  await laptop.sync.run(); await phone.sync.run(); await laptop.sync.run();
  for (const dev of [laptop, phone]) {
    assert.equal(dev.state.modules.length, 1);
    assert.deepEqual(dev.state.notes.map(n => n.id).sort(), ['n1', 'n2']);
    assert.equal(dev.state.assignments[0].moduleId, dev.state.modules[0].id);
  }
});

test('an edit made while a sync is running is not overwritten', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ modules: [{ id: 'm1', code: 'ICT 1' }], files: [{ id: 'f9', name: 'big.bin' }] }));
  laptop.blobs.set('f9', file('payload'));
  const phone = device(cloud, S());
  await laptop.sync.run();
  phone.onPut = () => phone.state.notes.push({ id: 'typed', title: 'typed during sync' });
  await phone.sync.run();
  assert.equal(phone.state.notes.some(n => n.id === 'typed'), true);
  await phone.sync.run(); await laptop.sync.run();
  assert.equal(laptop.state.notes.some(n => n.id === 'typed'), true);
});

test('a damaged download is refused and sync stops with an error', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ modules: [{ id: 'm1', code: 'ICT 1' }], files: [{ id: 'f1', name: 'a.txt' }] }));
  laptop.blobs.set('f1', file('good'));
  await laptop.sync.run();
  const blobFile = [...cloud.raw.values()].find(f => f.name === 'blob-f1');
  blobFile.bytes = new TextEncoder().encode('evil');
  const phone = device(cloud, S());
  await assert.rejects(phone.sync.run(), /damaged/);
  assert.equal(phone.state.files.length, 0);
});

test('turning sync off forgets the agreed copy, and the cloud copy can be deleted', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ notes: [{ id: 'n1', title: 'x' }] }));
  await laptop.sync.run();
  assert.ok(cloud.raw.size > 0);
  await laptop.sync.deleteCloudCopy();
  assert.equal(cloud.raw.size, 0);
  laptop.sync.disable();
  assert.equal(laptop.store.get('base'), null);
  assert.equal(laptop.sync.status().enabled, false);
});

test('preview counts what would move and changes nothing', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ modules: [{ id: 'm1', code: 'ICT 1' }], files: [{ id: 'f1', name: 'a.bin' }, { id: 'f2', name: 'b.bin' }] }));
  laptop.blobs.set('f1', file('x'.repeat(1000))); laptop.blobs.set('f2', file('y'.repeat(500)));
  const before = cloud.raw.size;
  const first = await laptop.sync.preview();
  assert.deepEqual([first.dry, first.pending, first.uploadFiles, first.uploadBytes, first.downloadFiles], [true, true, 2, 1500, 0]);
  assert.equal(cloud.raw.size, before);            // nothing was written
  await laptop.sync.run();
  assert.equal((await laptop.sync.preview()).pending, false);

  const phone = device(cloud, S());
  const joining = await phone.sync.preview();
  assert.deepEqual([joining.downloadFiles, joining.downloadBytes, joining.adopted], [2, 1500, true]);
  assert.equal(phone.state.files.length, 0);       // the phone is untouched until the person agrees
  assert.equal(phone.blobs.size, 0);

  laptop.edit(s => { s.files.push({ id: 'f3', name: 'c.bin' }); }); laptop.blobs.set('f3', file('z'.repeat(2000)));
  await laptop.sync.run();
  await phone.sync.run();
  laptop.edit(s => { s.files.push({ id: 'f4', name: 'd.bin' }); }); laptop.blobs.set('f4', file('w'.repeat(300)));
  await laptop.sync.run();
  const later = await phone.sync.preview();
  assert.deepEqual([later.downloadFiles, later.downloadBytes], [1, 300]);   // only what is new
});

test('only the "as soon as I change something" mode syncs by itself after an edit', async () => {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ modules: [{ id: 'm1', code: 'ICT 1' }] }));
  laptop.edit(s => s.notes.push({ id: 'n1' }));
  await new Promise(r => setTimeout(r, 20));
  assert.equal(cloud.raw.size, 0);                  // ask mode: nothing moved
});

// ---------- pause and cancel
function threeFiles() {
  const cloud = fakeDrive();
  const laptop = device(cloud, S({ modules: [{ id: 'm1', code: 'ICT 1' }], files: [{ id: 'f1', name: 'a' }, { id: 'f2', name: 'b' }, { id: 'f3', name: 'c' }] }));
  laptop.blobs.set('f1', file('one')); laptop.blobs.set('f2', file('two')); laptop.blobs.set('f3', file('three'));
  return { cloud, laptop };
}

test('cancel stops between files, keeps what arrived, and the next sync finishes the job', async () => {
  const { cloud, laptop } = threeFiles();
  await laptop.sync.run();
  const phone = device(cloud, S());
  const real = cloud.api.download; let downloads = 0;
  cloud.api.download = async id => { const bytes = await real(id); if (cloud.raw.get(id).name.startsWith('blob-') && ++downloads === 1) phone.sync.cancel(); return bytes; };
  const result = await phone.sync.run();
  cloud.api.download = real;
  assert.equal(result.cancelled, true);
  assert.equal(phone.blobs.size, 1);                  // the file already received stays
  assert.equal(phone.state.files.length, 0);          // the workspace itself was not touched yet
  assert.equal(phone.sync.status().last, null);       // a stopped sync is not recorded as a finished one
  assert.equal(phone.sync.status().running, false);
  const again = await phone.sync.run();               // later: carries on and completes
  assert.equal(again.cancelled, undefined);
  assert.equal(phone.state.files.length, 3);
  assert.equal(phone.blobs.size, 3);
});

test('cancel while sending leaves Drive consistent: the file list is only written at the very end', async () => {
  const { cloud, laptop } = threeFiles();
  const real = cloud.api.upload; let sent = 0;
  cloud.api.upload = async (meta, bytes, id) => { const r = await real(meta, bytes, id); if (meta.props.kind === 'blob' && ++sent === 1) laptop.sync.cancel(); return r; };
  const result = await laptop.sync.run();
  cloud.api.upload = real;
  assert.equal(result.cancelled, true);
  assert.equal([...cloud.raw.values()].some(f => f.appProperties.kind === 'state'), false);   // nobody can see a half-finished copy
  await laptop.sync.run();
  const phone = device(cloud, S());
  await phone.sync.run();
  assert.equal(phone.blobs.size, 3);
});

test('pause holds still until resumed, then carries on with the same sync', async () => {
  const { cloud, laptop } = threeFiles();
  await laptop.sync.run();
  const phone = device(cloud, S());
  const seen = [];
  const real = cloud.api.download; let downloads = 0;
  cloud.api.download = async id => { const bytes = await real(id); if (cloud.raw.get(id).name.startsWith('blob-') && ++downloads === 1) phone.sync.pause(); return bytes; };
  const running = phone.sync.run();
  await new Promise(r => setTimeout(r, 50));
  const mid = phone.sync.status();
  assert.equal(mid.running, true);
  assert.equal(mid.progress.paused, true);
  assert.equal(phone.blobs.size, 1);                  // stopped after the first file
  await new Promise(r => setTimeout(r, 50));
  assert.equal(phone.blobs.size, 1);                  // still nothing moves while paused
  phone.sync.resume();
  const result = await running;
  cloud.api.download = real;
  assert.equal(result.cancelled, undefined);
  assert.equal(phone.blobs.size, 3);
  assert.equal(phone.state.files.length, 3);
});

test('cancelling while paused ends the sync at once, and cancel with nothing running does nothing', async () => {
  const { cloud, laptop } = threeFiles();
  laptop.sync.cancel(); laptop.sync.pause(); laptop.sync.resume();    // no sync running: harmless
  await laptop.sync.run();
  const phone = device(cloud, S());
  const real = cloud.api.download; let downloads = 0;
  cloud.api.download = async id => { const bytes = await real(id); if (cloud.raw.get(id).name.startsWith('blob-') && ++downloads === 1) phone.sync.pause(); return bytes; };
  const running = phone.sync.run();
  await new Promise(r => setTimeout(r, 30));
  phone.sync.cancel();
  assert.equal((await running).cancelled, true);
  cloud.api.download = real;
  assert.equal(phone.sync.status().running, false);
});

test('progress reports which file and how many bytes', async () => {
  const { cloud, laptop } = threeFiles();
  const events = [];
  laptop.sync = createSync({ drive: cloud.api, env: laptop.env, store: laptop.store, now: () => ++clock, onProgress: p => events.push(p) });
  await laptop.sync.run();
  const up = events.filter(e => e.phase === 'up');
  assert.ok(up.length >= 3);
  assert.equal(up.at(-1).totalFiles, 3);
  assert.equal(events.at(-1).phase, 'finish');
  assert.equal(events.at(-1).doneBytes, 'one'.length + 'two'.length + 'three'.length);
});
