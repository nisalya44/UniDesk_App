// Connects sync.js to the real app: Settings card, the "X MB ready, sync?" box and the timer.
// app.js hands in what only it can reach (state, storage, rendering) through `d`.
import { createSync } from './sync.js';
import { nextAction, snoozeUntil, describePlan, formatSize, SCHEDULES, ASK_AGAIN_MS } from './sync-policy.js';

export function initSync(d) {
  const { $, esc, showModal, closeModal, toast, backupResult } = d;
  const PREFIX = 'unidesk-sync:';
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(PREFIX + k)); } catch { return null; } },
    set(k, v) { try { v === null || v === undefined ? localStorage.removeItem(PREFIX + k) : localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch { /* storage full: sync just forgets this note */ } },
  };

  // Android brings its own driver; on Windows the Drive bridge from preload.cjs does the same four things.
  const drive = () => {
    const android = window.parent.unideskSyncDrive;
    if (android) return android;
    const c = d.driveApi;
    return c && { status: () => c.status(), connect: () => c.connect(), disconnect: () => c.disconnect(), setup: t => c.setup(t), files: () => c.syncFiles(), download: id => c.download(id), upload: (m, b, id) => c.syncUpload(m, b, id), remove: id => c.syncRemove(id), account: () => c.account() };
  };

  let applying = false;
  const sync = createSync({
    drive: { files: () => drive().files(), download: id => drive().download(id), upload: (m, b, id) => drive().upload(m, b, id), remove: id => drive().remove(id) },
    env: {
      capture: () => ({ state: d.capture(), marks: d.collectMarks() }),
      blobMeta: async () => (await d.allBlobs()).map(r => ({ id: r.id, size: r.blob.size, type: r.blob.type })),
      readBlob: id => d.getBlob(id),
      putBlob: (id, blob) => d.putBlob(id, blob),
      apply: async change => {
        // Never rewrite the screen under someone who is typing or has a window open.
        if (d.isBusy()) throw Object.assign(new Error('The screen is in use.'), { busy: true });
        applying = true;
        try { await d.applyMerged(change); } finally { applying = false; }
      },
    },
    store,
    onProgress: p => paint(p),
  });

  // Live text inside the "Syncing…" box. Only touches the box while it is open.
  function paint(p) {
    const root = $('#modalRoot'), box = root && root.querySelector('[data-sync-progress]');
    if (!box) return;
    const say = (sel, html) => { const el = box.querySelector(sel); if (el) el.innerHTML = html; };
    const share = p.totalBytes ? p.doneBytes / p.totalBytes : (p.totalFiles ? (p.file || 0) / p.totalFiles : 0);
    const bar = box.querySelector('#syncBar');
    if (bar) bar.style.width = `${Math.max(3, Math.min(100, Math.round(share * 100)))}%`;
    let line = 'Checking what changed…';
    if (p.phase === 'down' || p.phase === 'up') line = `${p.phase === 'down' ? 'Receiving' : 'Sending'} file ${Math.min(p.file, p.totalFiles)} of ${p.totalFiles}${p.totalBytes >= 1024 ? ` · ${formatSize(p.doneBytes)} of ${formatSize(p.totalBytes)}` : ''}`;
    else if (p.phase === 'finish') line = 'Finishing up…';
    if (p.stopping) line = 'Stopping after the current file…';
    else if (p.paused) line = `Paused. Nothing is sent or received until you continue.${p.totalBytes >= 1024 ? ` (${formatSize(p.doneBytes)} of ${formatSize(p.totalBytes)} done)` : ''}`;
    else if (p.pausing) line = 'Pausing after the current file…';
    say('#syncLine', esc(line));
    const pause = box.querySelector('#syncPause');
    if (pause) { pause.textContent = p.paused || p.pausing ? 'Continue' : 'Pause'; pause.disabled = !!p.stopping || p.phase === 'finish'; }
    const cancel = box.querySelector('#syncCancel');
    if (cancel) cancel.disabled = !!p.stopping || p.phase === 'finish';
  }

  const enabled = () => !!store.get('enabled') && !d.inCloudMode();
  let asking = false;

  function confirmBox(plan, { first }) {
    return new Promise(resolve => {
      const p = describePlan(plan);
      const heavy = plan.downloadBytes + plan.uploadBytes >= 20 * 1024 * 1024;
      showModal(`<div class="modal bk-modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${first ? 'Ready to sync' : 'Sync with your other devices?'}</h2><button class="icon-btn" data-sync-no aria-label="Not now">×</button></div>
        <div class="modal-body"><p class="bk-intro">${p.textOnly ? '<strong style="font-size:1.2em">A few small changes</strong> (text only, no files) are' : `<strong style="font-size:1.4em">${esc(p.total)}</strong> of data is`} ready to sync.</p>
        ${p.parts.length ? `<ul class="bk-result">${p.parts.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${plan.adopted ? '<p class="form-help">This device is new to your workspace, so it will receive everything from your other device.</p>' : ''}
        ${heavy ? '<p class="form-help">That is a lot for mobile data. Connect to Wi-Fi if you can.</p>' : ''}
        <p class="form-help">Choose Not now and UniDesk will ask again in ${ASK_AGAIN_MS / 3600000} hours, including anything new by then. Nothing is sent or received unless you say yes.</p></div>
        <div class="modal-foot"><button class="button button-quiet" data-sync-no>Not now</button><button class="button button-primary" id="syncYes">Sync now</button></div></div>`);
      const root = $('#modalRoot');
      root.querySelectorAll('[data-sync-no]').forEach(b => { b.onclick = () => { closeModal(); resolve(false); }; });
      $('#syncYes', root).onclick = () => resolve(true);
    });
  }

  async function runNow() {
    showModal(`<div class="modal bk-modal" data-sync-progress role="alertdialog" aria-modal="true"><div class="modal-head"><h2>Syncing…</h2></div>
      <div class="modal-body"><p class="bk-intro" id="syncLine">Checking what changed…</p>
        <div style="height:8px;border-radius:99px;background:rgba(128,128,128,.25);overflow:hidden;margin:12px 0"><div id="syncBar" style="height:100%;width:3%;border-radius:99px;background:var(--accent,#4f8cff);transition:width .3s"></div></div>
        <p class="form-help">Please keep UniDesk open. You can pause or stop any time. It always stops between files, so nothing is left half-copied.</p></div>
      <div class="modal-foot"><button class="button button-quiet" id="syncCancel">Cancel</button><button class="button button-secondary" id="syncPause">Pause</button></div></div>`);
    const root = $('#modalRoot');
    $('#syncPause', root).onclick = () => { const s = sync.status().progress; (s && (s.paused || s.pausing)) ? sync.resume() : sync.pause(); };
    $('#syncCancel', root).onclick = () => sync.cancel();
    try {
      const r = await sync.run();
      closeModal();
      if (r?.cancelled) {
        // Stopping counts like "Not now": nothing starts again by itself for 10 hours.
        store.set('snoozeUntil', snoozeUntil(Date.now()));
        return toast('Sync stopped. Nothing was lost, and you can sync again any time.');
      }
      if (r?.busy) return toast('Sync will finish shortly');
      toast(r.downloaded || r.uploaded || r.changedLocal || r.changedRemote ? `Synced${r.downloaded ? ` · ${r.downloaded} file${r.downloaded === 1 ? '' : 's'} received` : ''}${r.uploaded ? ` · ${r.uploaded} sent` : ''}` : 'Everything is already in sync');
    } catch (error) {
      closeModal();
      backupResult(false, 'Sync problem', `${error.message} Your data on this device was not lost.`);
    }
  }

  /** Looks for changes and asks. manual = the person pressed "Sync now", so there is no 10-hour wait on Not now. */
  async function checkAndAsk({ manual = false, first = false } = {}) {
    if (asking) return;
    asking = true;
    try {
      store.set('lastCheckAt', Date.now());
      const plan = await sync.preview();
      if (!plan.pending) { if (manual) toast('Everything is already in sync'); return; }
      if (await confirmBox(plan, { first })) await runNow();
      else if (!manual) { store.set('snoozeUntil', snoozeUntil(Date.now())); }
    } catch (error) {
      if (manual) backupResult(false, 'Sync problem', error.message);
    } finally { asking = false; }
  }

  function tick() {
    if (!enabled() || asking) return;
    const last = store.get('last');
    const action = nextAction({ enabled: true, mode: store.get('mode') || 'ask', everyHours: store.get('everyHours') || 0, lastRunAt: last?.at || 0, lastCheckAt: store.get('lastCheckAt') || 0, snoozeUntil: store.get('snoozeUntil') || 0, now: Date.now() });
    // The very first sync always asks, even if automatic was picked before anything was sent.
    if (action === 'sync' && !store.get('base')) { if (!d.isBusy()) checkAndAsk(); }
    else if (action === 'sync') sync.run().catch(() => {});
    else if (action === 'ask') { if (d.isBusy()) return; checkAndAsk(); }
  }

  const when = t => d.when(t);
  let whoCache = null;   // { email, at }: the account name is looked up at most every 10 minutes
  async function whoAmI(api) {
    if (whoCache && Date.now() - whoCache.at < 600000) return whoCache.email;
    const email = await Promise.resolve(api.account && api.account()).then(a => a?.email || '', () => '');
    if (email) whoCache = { email, at: Date.now() };
    return email;
  }
  const accountLine = email => `<p class="form-help">Google account: <strong>${email ? esc(email) : 'connected'}</strong> · <a href="#" id="syncSwitch">Use a different account</a></p>`;

  /** Sign out of the current account and in to another one. This device keeps all its data. */
  async function switchAccount(api, email) {
    const shared = window.parent.unideskSyncDrive ? '' : '\n\nOn Windows this is the same sign-in as the Google Drive backup card, so backups will use the new account too.';
    if (!window.confirm(`Use a different Google account for sync?${email ? `\n\nNow: ${email}` : ''}\n\n• Everything on this device stays.\n• What is already in the old account's Drive stays there (use "Delete cloud copy" first if you want it removed).\n• Your other devices keep using the old account until you switch them too.\n• You pick the new account next, and UniDesk asks before sending anything.${shared}`)) return;
    try {
      sync.disable(); whoCache = null;
      store.set('last', null); store.set('snoozeUntil', 0); store.set('lastCheckAt', 0);
      if ((await api.status()).builtin) await api.disconnect();   // forget the old sign-in (kept if that would also lose a hand-made client file)
      toast('Finish signing in using your browser. Pick the account you want.');
      await api.connect();
      sync.enable();
      await bind();
      checkAndAsk({ manual: true, first: true });
    } catch (error) {
      await bind();
      backupResult(false, 'Google Drive problem', `${error.message} Sync is off on this device until you connect again. Nothing on this device was lost.`);
    }
  }
  function wireSwitch(api, email) { const a = $('#syncSwitch'); if (a) a.onclick = e => { e.preventDefault(); switchAccount(api, email); }; }

  async function bind() {
    const box = $('#syncBox'); if (!box) return;
    const api = drive();
    if (!api || d.inCloudMode()) { box.innerHTML = '<span class="form-help">Available in the installed Windows and Android apps.</span>'; return; }
    try {
      const s = await api.status();
      const btn = (id, label, kind = 'secondary') => `<button class="button button-${kind}" id="${id}">${label}</button>`;
      if (!s.configured) {
        box.innerHTML = `<span class="form-help">${window.parent.unideskSyncDrive ? 'This build of UniDesk has no Google sign-in set up, so it cannot sync.' : 'First set up Google Drive in the “Google Drive backup” card below. Sync uses the same sign-in.'}</span>`;
        return;
      }
      if (!s.connected) {
        box.innerHTML = `<div class="setting-actions">${btn('syncConnect', 'Connect Google Drive', 'primary')}</div>`;
        $('#syncConnect').onclick = async e => { e.target.disabled = true; try { toast('Finish signing in using your browser'); await api.connect(); await bind(); } catch (error) { backupResult(false, 'Google Drive problem', error.message); e.target.disabled = false; } };
        return;
      }
      const email = await whoAmI(api);
      if (!store.get('enabled')) {
        box.innerHTML = `${accountLine(email)}<p class="form-help">Google Drive is connected. Turning sync on does not send anything yet. UniDesk first tells you how much data would move and waits for your yes.</p><div class="setting-actions">${btn('syncOn', 'Turn on sync', 'primary')}</div>`;
        wireSwitch(api, email);
        $('#syncOn').onclick = async () => { sync.enable(); store.set('mode', 'ask'); store.set('snoozeUntil', 0); await bind(); checkAndAsk({ manual: true, first: true }); };
        return;
      }
      const mode = store.get('mode') || 'ask', every = store.get('everyHours') || 0, last = store.get('last');
      const line = !last ? 'Not synced yet.' : last.ok ? `Last synced ${when(last.at)}.` : `Last try ${when(last.at)} failed: ${esc(last.error || '')}`;
      const snooze = store.get('snoozeUntil') || 0;
      const row = 'display:flex;gap:10px;align-items:flex-start;margin:10px 0;cursor:pointer';
      box.innerHTML = `${accountLine(email)}<p class="form-help">${line}${snooze > Date.now() ? (mode === 'ask' ? ` You chose Not now, so UniDesk asks again around ${when(snooze)}.` : ` You stopped the last sync, so automatic sync waits until around ${when(snooze)}. Press Sync now to go sooner.`) : ''}</p>
        <label style="${row}"><input type="radio" name="syncMode" value="ask" ${mode === 'ask' ? 'checked' : ''}><span><strong>Ask me first</strong><br><small>UniDesk shows how many MB are ready and waits for a yes. If you say Not now, it asks again after 10 hours, with anything new.</small></span></label>
        <label style="${row}"><input type="radio" name="syncMode" value="auto" ${mode === 'auto' ? 'checked' : ''}><span><strong>Sync automatically</strong><br><small>No questions. UniDesk must be open. Big files use your data plan.</small><br>
          <select id="syncEvery" class="select-small" ${mode === 'auto' ? '' : 'disabled'}>${SCHEDULES.map(([h, label]) => `<option value="${h}" ${h === every ? 'selected' : ''}>${label}</option>`).join('')}</select></span></label>
        <div class="setting-actions">${btn('syncNow', 'Sync now', 'primary')}${btn('syncOff', 'Turn off sync')}${btn('syncWipe', 'Delete cloud copy')}</div>
        <p class="form-help">Included: modules, assignments, notes, files, media, timetable, exams, planner, reminders, PDF marks and settings. Not included: the Results page data (it has its own backup) and screen-position settings of each device.</p>`;
      wireSwitch(api, email);
      box.querySelectorAll('[name=syncMode]').forEach(r => { r.onchange = () => { store.set('mode', r.value); store.set('snoozeUntil', 0); bind(); if (r.value === 'auto') tick(); }; });
      $('#syncEvery').onchange = e => { store.set('everyHours', Number(e.target.value)); tick(); };
      $('#syncNow').onclick = () => checkAndAsk({ manual: true });
      $('#syncOff').onclick = async () => { sync.disable(); await bind(); toast('Sync is off. Your files stay on this device.'); };
      $('#syncWipe').onclick = async () => {
        if (!window.confirm('Delete the synced copy from your Google Drive? Other devices keep their own data, and sync turns off here.')) return;
        try { await sync.deleteCloudCopy(); sync.disable(); await bind(); toast('Cloud copy deleted'); } catch (error) { backupResult(false, 'Google Drive problem', error.message); }
      };
    } catch (error) { box.innerHTML = `<span class="form-help">${esc(error.message)}</span>`; }
  }

  return {
    bind,
    /** Call from save(). Ignores the saves sync makes itself. */
    touch() { if (!applying && enabled()) sync.touch(); },
    start() {
      setTimeout(tick, 6000);
      setInterval(tick, 60000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(tick, 1500); });
    },
    sync, formatSize,
  };
}
