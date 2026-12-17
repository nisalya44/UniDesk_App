// Keeps one workspace the same on several devices through the person's own Google Drive.
// This file decides WHAT to copy. The merge rules are in sync-engine.js, and the two things it talks to
// are passed in, so it runs the same on Windows and Android and can be tested with fakes:
//   drive: { files(), download(id), upload({ name, props }, bytes, id?), remove(id) }
//   env:   { capture(), blobMeta(), readBlob(id), putBlob(id, blob), apply({ state, marks, removeIds }) }
import { mergeStates, mergeMap, mergeMarks, syncable, withLocalOnly, hasUserData, dedupeModules, same } from './sync-engine.js';
import { blobOwners } from './backup-sections.js';

export const FORMAT = 'unidesk-sync', VERSION = 1, APP = 'unidesk-sync';
export const MAX_FILE_BYTES = 150 * 1024 * 1024;   // bigger files stay on the device that has them
const MUTABLE = new Set(['app-bg', 'alarm-sound', 'notif-sound', 'timetable-pdf']);   // same id, new content

async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}
const retryable = message => Object.assign(new Error(message), { retry: true });

export function createSync({ drive, env, store, now = () => Date.now(), onProgress }) {
  let running = null, timer = null;
  // Pause and cancel only take effect BETWEEN files, never in the middle of one, so nothing is left half-written.
  let ctl = { paused: false, cancel: false, wake: null };
  let prog = {};
  const setProg = patch => { prog = { ...prog, ...patch }; try { onProgress && onProgress({ ...prog }); } catch { /* the screen is not allowed to break a sync */ } };
  const cancelled = () => Object.assign(new Error('Sync stopped.'), { cancelled: true });
  async function gate() {
    for (;;) {
      if (ctl.cancel) throw cancelled();
      if (!ctl.paused) return;
      setProg({ paused: true, pausing: false });
      await new Promise(resolve => { ctl.wake = resolve; });
      ctl.wake = null;
    }
  }

  async function localIndex(wanted, metas) {
    const cache = store.get('index') || {}, next = {}, out = {};
    for (const m of metas) {
      if (!wanted.has(m.id) || m.size > MAX_FILE_BYTES) continue;
      const hit = cache[m.id];
      let sha = hit && hit.size === m.size && !MUTABLE.has(m.id) ? hit.sha : null;
      if (!sha) {
        const blob = await env.readBlob(m.id);
        if (!blob) continue;
        sha = await sha256(new Uint8Array(await blob.arrayBuffer()));
      }
      out[m.id] = { sha, size: m.size, type: m.type || '' };
      next[m.id] = { size: m.size, sha };
    }
    store.set('index', next);
    return out;
  }

  async function once({ dry = false } = {}) {
    const files = await drive.files();
    const stateFile = files.filter(f => f.appProperties?.kind === 'state').sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)))[0];
    const remoteBlobs = {};
    for (const f of files) {
      const p = f.appProperties || {};
      if (p.kind !== 'blob' || !p.bid) continue;
      const prev = remoteBlobs[p.bid];
      if (!prev || String(f.modifiedTime) > String(prev.modifiedTime)) remoteBlobs[p.bid] = { id: f.id, sha: p.sha, size: Number(f.size), modifiedTime: f.modifiedTime };
    }
    let remote = null;
    if (stateFile) {
      remote = JSON.parse(new TextDecoder().decode(await drive.download(stateFile.id)));
      if (remote.format !== FORMAT || remote.v > VERSION) throw new Error('The synced copy was saved by a newer UniDesk. Update this app, then sync again.');
    }

    const local = env.capture(), base = store.get('base');
    const metas = await env.blobMeta();
    const localIdx = await localIndex(new Set(blobOwners(local.state).keys()), metas);
    let merged, marks, idx, adopted = false;
    if (!remote) {
      merged = syncable(local.state); marks = local.marks; idx = localIdx;
    } else if (!base && !hasUserData(local.state, local.marks)) {
      // A brand-new install joining an existing workspace: take it as it is.
      merged = syncable(remote.state); marks = remote.marks || []; idx = remote.blobs || {}; adopted = true;
    } else {
      // Compare when each side was last EDITED, not when it last synced.
      const newer = (store.get('dirtyAt') || 0) > (remote.editedAt || 0) ? 'local' : 'remote';
      merged = mergeStates(base?.state, local.state, remote.state, { newer });
      if (!base) merged = dedupeModules(merged);
      marks = mergeMarks(base?.marks, local.marks, remote.marks, { newer });
      idx = mergeMap(base?.blobs, localIdx, remote.blobs || {}, { newer });
    }
    // Only files something still points at.
    const keep = new Set(blobOwners(merged).keys());
    idx = Object.fromEntries(Object.entries(idx).filter(([id]) => keep.has(id)));

    const localSize = Object.fromEntries(metas.map(m => [m.id, m.size]));
    const have = id => localIdx[id]?.sha === idx[id].sha || (localSize[id] !== undefined && localSize[id] === idx[id].size && localIdx[id] === undefined);
    const down = Object.keys(idx).filter(id => !have(id) && remoteBlobs[id]?.sha === idx[id].sha);
    const up = Object.keys(idx).filter(id => localIdx[id]?.sha === idx[id].sha && remoteBlobs[id]?.sha !== idx[id].sha);
    const lost = Object.keys(idx).filter(id => !have(id) && remoteBlobs[id]?.sha !== idx[id].sha);
    for (const id of lost) delete idx[id];   // nobody has the bytes (for example a file over the size limit)
    const removeLocal = metas.map(m => m.id).filter(id => !(id in idx) && base?.blobs?.[id] && !keep.has(id));
    const removeRemote = Object.keys(remoteBlobs).filter(id => !(id in idx));

    const changedLocal = !same(syncable(local.state), merged) || !same(local.marks, marks) || removeLocal.length > 0;
    const changedRemote = !remote || !same({ s: merged, m: marks, b: idx }, { s: syncable(remote.state), m: remote.marks || [], b: remote.blobs || {} });
    if (dry) {
      // Nothing is written anywhere. Only counts what a real sync would move.
      const total = ids => ids.reduce((n, id) => n + (idx[id]?.size || 0), 0);
      return { dry: true, adopted, changedLocal, changedRemote, downloadFiles: down.length, uploadFiles: up.length, downloadBytes: total(down), uploadBytes: total(up),
        pending: changedLocal || changedRemote || down.length > 0 || up.length > 0 };
    }
    const size = id => idx[id]?.size || 0;
    const totalFiles = down.length + up.length, totalBytes = [...down, ...up].reduce((n, id) => n + size(id), 0);
    let doneFiles = 0, doneBytes = 0;
    const step = (phase, id) => setProg({ phase, file: doneFiles + 1, totalFiles, doneBytes, totalBytes, current: id });
    const finished = id => { doneFiles++; doneBytes += size(id); setProg({ file: doneFiles, doneBytes }); };
    await gate();
    // 1. Bring in files other devices added.
    for (const id of down) {
      await gate(); step('down', id);
      const bytes = await drive.download(remoteBlobs[id].id);
      if (await sha256(bytes) !== idx[id].sha) throw retryable(`A synced file arrived damaged (${id}). Trying again.`);
      await env.putBlob(id, new Blob([bytes], { type: idx[id].type || 'application/octet-stream' }));
      finished(id);
    }
    // 2. Change this device only if nothing was edited while we were busy.
    await gate();
    const edited = env.capture();
    if (!same(syncable(edited.state), syncable(local.state)) || !same(edited.marks, local.marks)) throw retryable('You changed something while syncing. Trying again.');
    if (changedLocal) await env.apply({ state: withLocalOnly(edited.state, merged), marks, removeIds: removeLocal });

    // 3. Send what is new here. Files first, then the list that points at them.
    for (const id of up) {
      await gate(); step('up', id);
      const blob = await env.readBlob(id);
      if (!blob) continue;
      await drive.upload({ name: `blob-${id}`, props: { app: APP, kind: 'blob', bid: id, sha: idx[id].sha } }, new Uint8Array(await blob.arrayBuffer()), remoteBlobs[id]?.id);
      finished(id);
    }
    await gate();   // last place to stop: from here the short final write is always completed
    setProg({ phase: 'finish' });
    if (changedRemote) {
      const latest = (await drive.files()).find(f => f.id === stateFile?.id);
      if (stateFile && latest?.version !== stateFile.version) throw retryable('Another device synced at the same moment. Trying again.');
      const doc = { format: FORMAT, v: VERSION, rev: (remote?.rev || 0) + 1, savedAt: new Date(now()).toISOString(), editedAt: Math.max(store.get('dirtyAt') || 0, remote?.editedAt || 0), state: merged, marks, blobs: idx };
      await drive.upload({ name: 'state.json', props: { app: APP, kind: 'state' } }, new TextEncoder().encode(JSON.stringify(doc)), stateFile?.id);
    }
    for (const id of removeRemote) await drive.remove(remoteBlobs[id].id).catch(() => {});
    store.set('base', { state: merged, marks, blobs: idx });
    return { adopted, changedLocal, changedRemote, downloaded: down.length, uploaded: up.length, removed: removeLocal.length, lost: lost.length };
  }

  /** What a sync would move right now, without doing it. */
  async function preview() {
    for (let attempt = 0; ; attempt++) {
      try { return await once({ dry: true }); }
      catch (error) { if (!error.retry || attempt >= 2) throw error; }
    }
  }

  async function run() {
    if (running) return running;
    ctl = { paused: false, cancel: false, wake: null };
    prog = { phase: 'prepare', file: 0, totalFiles: 0, doneBytes: 0, totalBytes: 0, paused: false, pausing: false, stopping: false };
    running = (async () => {
      try {
        let result;
        for (let attempt = 0; ; attempt++) {
          try { result = await once(); break; }
          catch (error) { if (!error.retry || attempt >= 2) throw error; }
        }
        store.set('last', { at: now(), ok: true, ...result });
        return result;
      } catch (error) {
        if (error.cancelled) return { cancelled: true };   // the person stopped it: not a failure, and not counted as a finished sync
        if (error.busy) { store.set('last', { at: now(), ok: true, busy: true }); api.request(15000); return { busy: true }; }   // screen is in use: try again shortly
        store.set('last', { at: now(), ok: false, error: error.message });
        throw error;
      } finally { running = null; }
    })();
    return running;
  }

  const api = {
    run, preview,
    /** Call after any local change. Only "as soon as I change something" mode syncs on its own from here. */
    touch() { store.set('dirtyAt', now()); if (store.get('mode') === 'auto' && !store.get('everyHours')) api.request(60000); },
    request(ms = 2000) {
      if (!store.get('enabled')) return;
      clearTimeout(timer);
      timer = setTimeout(() => run().catch(() => {}), ms);
      timer?.unref?.();
    },
    /** Stops after the file being moved right now. Resume continues where it left off. */
    pause() { if (!running || ctl.cancel) return; ctl.paused = true; setProg({ pausing: !prog.paused }); },
    resume() { if (!running) return; ctl.paused = false; setProg({ paused: false, pausing: false }); ctl.wake?.(); },
    /** Stops after the file being moved right now. Whatever already arrived is kept, and the next sync carries on from there. */
    cancel() { if (!running) return; ctl.cancel = true; ctl.paused = false; setProg({ stopping: true, paused: false, pausing: false }); ctl.wake?.(); },
    status: () => ({ enabled: !!store.get('enabled'), last: store.get('last') || null, running: !!running, progress: running ? { ...prog } : null }),
    enable() { store.set('enabled', true); },
    disable() { store.set('enabled', false); store.set('base', null); store.set('index', null); clearTimeout(timer); },
    /** Removes the synced copy from Drive. Files on this device are not touched. */
    async deleteCloudCopy() { for (const f of await drive.files()) await drive.remove(f.id); store.set('base', null); },
  };
  return api;
}
