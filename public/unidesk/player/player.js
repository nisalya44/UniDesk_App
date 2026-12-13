// UniDesk media player. openPlayer() puts it over the app; close() releases
// the file, decoder, audio chain, timers and listeners.

import * as R from './rules.js';
import { parseSubtitles, decodeSubtitle, textAt, MAX_SUBTITLE_BYTES } from './subtitles.js';
import { probeMedia } from './probe.js';
import { createAudioChain, flatAudio, isFlat, EQ_PRESETS } from './audio.js';
import { TABS, renderPanel, esc } from './panels.js';

const STORE = { settings: 'unidesk-player', items: 'unidesk-player-items', history: 'unidesk-player-history', list: 'unidesk-player-list' };
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } };

const svg = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  play: svg('<path d="M7 4l13 8-13 8z" fill="currentColor"/>'), pause: svg('<path d="M8 5v14M16 5v14" stroke-width="3.5"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor"/>'),
  previous: svg('<path d="M18 5L8 12l10 7z" fill="currentColor"/><path d="M6 5v14"/>'), next: svg('<path d="M6 5l10 7-10 7z" fill="currentColor"/><path d="M18 5v14"/>'),
  back: svg('<path d="M11 6l-7 6 7 6zM20 6l-7 6 7 6z"/>'), fwd: svg('<path d="M13 6l7 6-7 6zM4 6l7 6-7 6z"/>'),
  sound: svg('<path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12"/>'), muted: svg('<path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6"/>'),
  repeat: svg('<path d="M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3"/>'),
  bookmark: svg('<path d="M6 3h12v18l-6-4-6 4z"/>'), camera: svg('<path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13" r="3.5"/>'),
  pip: svg('<rect x="3" y="5" width="18" height="14" rx="1"/><rect x="12" y="12" width="7" height="5" fill="currentColor"/>'),
  mini: svg('<path d="M4 4h16v16H4zM12 13h6v5h-6z"/>'), theater: svg('<rect x="2" y="7" width="20" height="10" rx="1"/>'),
  full: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'), unfull: svg('<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>'),
  list: svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'), gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>'),
};
const freshView = fit => ({ fit, zoom: 1, panX: 0, panY: 0, rotate: 0, flipH: false, flipV: false, brightness: 100, contrast: 100, saturation: 100, gamma: 1, filter: 'none' });

let current = null;

/**
 * items: playlist entries { id, title, type, source, ... }.  id: the one to open.
 * loadSource(item) -> { url, blob?, revoke?, online? }.  desktop: Electron bridge or null.
 */
export function openPlayer({ items, id, loadSource, desktop = null }) {
  current?.close();
  current = createPlayer({ items, id, loadSource, desktop });
  return current;
}

function createPlayer({ items, id, loadSource, desktop }) {
  let settings = R.mergeSettings(read(STORE.settings, {}));
  const saved = read(STORE.list, {});
  const known = new Map(items.map(m => [m.id, m]));
  const removed = new Set((saved.removed || []).filter(x => x !== id));
  const savedIds = (saved.ids || []).filter(x => known.has(x) && !removed.has(x));
  const list = [...savedIds, ...items.map(m => m.id).filter(x => !savedIds.includes(x) && !removed.has(x))].map(x => known.get(x));

  const s = {
    list, index: -1, shuffle: !!saved.shuffle, repeat: R.REPEATS.includes(saved.repeat) ? saved.repeat : 'off', played: new Set(),
    speed: settings.defaultSpeed, view: freshView(settings.fit), audio: flatAudio(), audioTracks: [], devices: [], device: '',
    tracks: [], track: -1, subDelay: 0, bookmarks: [], chapters: [], a: null, b: null, sleep: 0, info: {},
    history: read(STORE.history, []), mode: 'window', fullscreen: false, pip: false, onTop: false, isVideo: true, canProcess: false, capturing: null, desktop: !!desktop, settings,
  };

  const root = document.createElement('div');
  root.className = 'xp';
  root.tabIndex = -1;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Media player');
  root.innerHTML = `<div class="xp-window">
    <svg class="xp-defs" aria-hidden="true"><filter id="xp-gamma" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR type="gamma"/><feFuncG type="gamma"/><feFuncB type="gamma"/></feComponentTransfer></filter></svg>
    <div class="xp-stage"><div class="xp-art" aria-hidden="true">♪</div></div>
    <div class="xp-subs" aria-live="off"></div>
    <div class="xp-osd" role="status"></div>
    <div class="xp-center" hidden></div>
    <button type="button" class="xp-skip" data-act="skip" hidden></button>
    <header class="xp-top"><strong class="xp-title"></strong><span class="xp-gap"></span>
      <button type="button" class="xp-btn xp-exit" data-act="fullscreen" hidden>${ICON.unfull}<span>Exit full screen</span></button>
      <button type="button" class="xp-btn" data-act="panel" data-arg="playlist" data-tip="Playlist">${ICON.list}</button>
      <button type="button" class="xp-btn" data-act="panel" data-arg="playback" data-tip="Settings" data-cmd="settings">${ICON.gear}</button>
      <button type="button" class="xp-btn xp-close" data-act="close" data-tip="Close player" aria-label="Close player">×</button></header>
    <footer class="xp-bottom">
      <div class="xp-timeline"><div class="xp-preview" hidden><canvas width="160" height="90"></canvas><span></span></div><div class="xp-marks"></div>
        <input type="range" class="xp-seek" min="0" max="10000" step="1" value="0" aria-label="Seek" disabled></div>
      <div class="xp-row"></div>
    </footer>
    <aside class="xp-panel" hidden><nav>${TABS.map(([k, l]) => `<button type="button" data-act="panel" data-arg="${k}">${l}</button>`).join('')}<button type="button" data-act="closePanel" aria-label="Close panel">×</button></nav><div class="xp-body"></div></aside>
    <input type="file" class="xp-subfile" accept=".srt,.vtt,.ass,.ssa" hidden><input type="file" class="xp-mediafile" accept="video/*,audio/*" multiple hidden>
  </div>`;
  document.body.append(root);

  const q = sel => root.querySelector(sel);
  const stage = q('.xp-stage'), seek = q('.xp-seek'), subsBox = q('.xp-subs'), osd = q('.xp-osd'), center = q('.xp-center'), panel = q('.xp-panel'), body = q('.xp-body'), bar = q('.xp-row'), preview = q('.xp-preview');
  const abort = new AbortController(), signal = abort.signal;
  const on = (node, name, fn, opts = {}) => node.addEventListener(name, fn, { signal, ...opts });
  const opened = document.activeElement;

  let media = null, source = null, chain = null, thumb = null, thumbAt = null, nativeTrack = null;
  let token = 0, tab = 'playback', closed = false, raf = 0, idleTimer = 0, osdTimer = 0, sleepTimer = 0, clickTimer = 0;
  let scrubbing = false, fixingDuration = false, savedAt = 0, measuredFps = 0, drag = null, forcedHidden = false, lastPointer = 'mouse';

  const item = () => s.list[s.index];
  const length = () => (media && Number.isFinite(media.duration) ? media.duration : 0);
  const fps = () => settings.frameRate || s.info.frameRate || measuredFps || 30;
  const say = text => { osd.textContent = text; osd.classList.add('show'); clearTimeout(osdTimer); osdTimer = setTimeout(() => osd.classList.remove('show'), Math.max(1400, text.length * 55)); };
  const saveSettings = () => write(STORE.settings, settings);
  const saveList = () => write(STORE.list, { ids: s.list.map(m => m.id).filter(x => !String(x).startsWith('file:')), removed: [...removed], current: item()?.id, shuffle: s.shuffle, repeat: s.repeat });
  function saveItem() {
    if (!item()) return;
    const all = read(STORE.items, {}), before = all[item().id] || {};
    const position = media && media.readyState && !fixingDuration ? R.resumePoint(media.currentTime, length()) : before.position || 0;
    const subs = s.tracks.filter(t => t.text.length < 400000).slice(0, 3).map(t => ({ name: t.name, text: t.text }));
    all[item().id] = { position, bookmarks: s.bookmarks, chapters: s.chapters, subs, track: s.track, subDelay: s.subDelay, at: Date.now() };
    const keep = Object.entries(all).sort((x, y) => (y[1].at || 0) - (x[1].at || 0)).slice(0, 200);
    write(STORE.items, Object.fromEntries(keep));
  }

  /* ---------- drawing ---------- */

  function paintBar() {
    const b = settings.buttons, keys = R.keyMap(settings);
    const btn = (act, label, icon, cmd = act, onState = false, arg = '') => `<button type="button" class="xp-btn ${onState ? 'on' : ''}" data-act="${act}" ${arg === '' ? '' : `data-arg="${arg}"`} data-cmd="${cmd}" data-tip="${label}" aria-label="${label}" aria-pressed="${onState}">${icon}</button>`;
    const paused = !media || media.paused, quiet = !media || media.muted || media.volume === 0;
    bar.innerHTML = `${b.previous ? btn('previous', 'Previous', ICON.previous) : ''}${b.skip ? btn('back10', `Back ${settings.seekMedium}s`, ICON.back) : ''}
      ${btn('toggle', paused ? 'Play' : 'Pause', paused ? ICON.play : ICON.pause)}${b.stop ? btn('stop', 'Stop', ICON.stop) : ''}
      ${b.skip ? btn('fwd10', `Forward ${settings.seekMedium}s`, ICON.fwd) : ''}${b.previous ? btn('next', 'Next', ICON.next) : ''}
      ${b.frame && s.isVideo ? btn('prevFrame', 'Previous frame', '◂|') + btn('nextFrame', 'Next frame', '|▸') : ''}
      ${btn('mute', quiet ? 'Unmute' : 'Mute', quiet ? ICON.muted : ICON.sound)}<input type="range" class="xp-volume" min="0" max="1" step="0.05" aria-label="Volume" value="${quiet ? 0 : media.volume}">
      <button type="button" class="xp-time" data-act="remaining" data-tip="Elapsed / remaining"></button><span class="xp-gap"></span>
      ${b.speed ? `<button type="button" class="xp-btn ${s.speed !== 1 ? 'on' : ''}" data-act="panel" data-arg="playback" data-cmd="faster" data-tip="Speed">${s.speed}×</button>` : ''}
      ${b.loop ? btn('repeat', `Repeat: ${s.repeat}`, ICON.repeat + (s.repeat === 'one' ? '<sup>1</sup>' : ''), 'repeat', s.repeat !== 'off') + `<button type="button" class="xp-btn ${s.a != null ? 'on' : ''}" data-act="ab" data-tip="A-B repeat">${s.a != null && s.b == null ? 'A–' : 'A–B'}</button>` : ''}
      ${b.bookmark ? btn('bookmark', 'Add bookmark', ICON.bookmark) : ''}${b.screenshot && s.isVideo ? btn('screenshot', 'Screenshot', ICON.camera) : ''}
      ${b.subtitles && s.isVideo ? btn('panel', 'Subtitles', '<b>CC</b>', 'subtitles', s.track >= 0, 'subtitles') : ''}
      ${b.pip && s.isVideo && document.pictureInPictureEnabled ? btn('pip', 'Picture-in-picture', ICON.pip, 'pip', s.pip) : ''}
      ${b.mini ? btn('mini', s.mode === 'mini' ? 'Expand' : 'Mini player', ICON.mini, '', s.mode === 'mini') : ''}${b.theater ? btn('theater', 'Theater mode', ICON.theater, 'theater', s.mode === 'theater') : ''}
      ${btn('fullscreen', s.fullscreen ? 'Exit full screen' : 'Full screen', s.fullscreen ? ICON.unfull : ICON.full, 'fullscreen')}`;
    for (const node of root.querySelectorAll('[data-tip]')) {
      const combos = keys[node.dataset.cmd];
      node.title = combos?.length ? `${node.dataset.tip} (${combos.join(' or ')})` : node.dataset.tip;
    }
    paintTime(); paintVolume();
  }
  let showRemaining = false;
  function paintTime() {
    const total = length(), at = scrubbing ? (seek.value / 10000) * total : media?.currentTime || 0;
    if (!scrubbing) seek.value = total ? Math.round((at / total) * 10000) : 0;
    seek.style.setProperty('--fill', `${seek.value / 100}%`);
    const label = q('.xp-time');
    if (label) label.textContent = `${showRemaining && total ? `−${R.formatClock(total - at)}` : R.formatClock(at)} / ${total ? R.formatClock(total) : '--:--'}`;
    seek.setAttribute('aria-valuetext', label?.textContent || '');
    const skip = R.skipTarget(s.chapters, at, total), skipButton = q('.xp-skip');
    skipButton.hidden = !skip; if (skip) skipButton.textContent = `${skip.label} ▸▸`;
  }
  function paintVolume() {
    const range = q('.xp-volume'); if (!range || !media) return;
    range.value = media.muted ? 0 : media.volume;
    range.style.setProperty('--fill', `${range.value * 100}%`);
    // Updated in place: rebuilding the bar would break a drag on this slider.
    const quiet = media.muted || media.volume === 0, button = bar.querySelector('[data-act="mute"]');
    button.innerHTML = quiet ? ICON.muted : ICON.sound;
    button.dataset.tip = quiet ? 'Unmute' : 'Mute';
    button.setAttribute('aria-label', button.dataset.tip);
    button.setAttribute('aria-pressed', 'false');
  }
  function paintMarks() {
    const total = length();
    const dot = (cls, at, title) => `<i class="${cls}" style="left:${(at / total) * 100}%" title="${esc(title)}"></i>`;
    q('.xp-marks').innerHTML = !total ? '' : [
      s.a != null ? `<i class="ab" style="left:${(s.a / total) * 100}%;width:${(((s.b ?? s.a) - s.a) / total) * 100}%"></i>` : '',
      ...s.chapters.map(c => dot('chapter', c.at, c.title)), ...s.bookmarks.map(b => dot('mark', b.at, b.title)),
    ].join('');
  }
  function paintSubs() {
    const t = settings.sub, cues = s.tracks[s.track]?.cues;
    const text = cues && media && !s.pip ? textAt(cues, media.currentTime, s.subDelay) : '';
    if (subsBox.dataset.text === text) return;
    subsBox.dataset.text = text;
    subsBox.innerHTML = text ? `<span>${esc(text).replace(/\n/g, '<br>')}</span>` : '';
  }
  function styleSubs() {
    const t = settings.sub, rgb = [1, 3, 5].map(i => parseInt(t.background.slice(i, i + 2), 16) || 0);
    Object.assign(subsBox.style, { bottom: `${t.position}%`, fontFamily: t.font, color: t.color, fontSize: `${Math.max(12, stage.clientHeight * 0.045) * (t.size / 100)}px` });
    subsBox.style.setProperty('--sub-bg', `rgba(${rgb.join(',')},${t.backgroundOpacity / 100})`);
    subsBox.style.textShadow = [t.outline && '-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000', t.shadow && '2px 3px 6px #000'].filter(Boolean).join(',') || 'none';
    delete subsBox.dataset.text; paintSubs();
  }
  function layout() {
    styleSubs();
    if (!media || !s.isVideo) return;
    const v = s.view, W = stage.clientWidth, H = stage.clientHeight, turned = v.rotate % 180 !== 0;
    const natural = [media.videoWidth || 16, media.videoHeight || 9];
    const ratio = v.fit.includes(':') ? v.fit.split(':').map(Number) : null;
    const [rw, rh] = ratio || natural;
    const [boxW, boxH] = turned ? [H, W] : [W, H];
    const scale = v.fit === 'original' ? natural[0] / rw : (v.fit === 'fill' ? Math.max : Math.min)(boxW / rw, boxH / rh);
    Object.assign(media.style, { width: `${rw * scale}px`, height: `${rh * scale}px`, objectFit: ratio ? 'fill' : 'contain' });
    if (v.zoom <= 1) v.panX = v.panY = 0;
    media.style.transform = `translate(-50%,-50%) translate(${v.panX}px,${v.panY}px) rotate(${v.rotate}deg) scale(${v.zoom * (v.flipH ? -1 : 1)},${v.zoom * (v.flipV ? -1 : 1)})`;
    for (const f of root.querySelectorAll('#xp-gamma feFuncR,#xp-gamma feFuncG,#xp-gamma feFuncB')) f.setAttribute('exponent', String(1 / v.gamma));
    media.style.filter = filterText();
  }
  function filterText() {
    const v = s.view;
    return [v.gamma !== 1 && 'url(#xp-gamma)', v.brightness !== 100 && `brightness(${v.brightness}%)`, v.contrast !== 100 && `contrast(${v.contrast}%)`, v.saturation !== 100 && `saturate(${v.saturation}%)`, v.filter !== 'none' && v.filter].filter(Boolean).join(' ') || 'none';
  }
  function paintPanel() {
    if (panel.hidden) return;
    const at = body.scrollTop, same = body.dataset.tab === tab;
    body.dataset.tab = tab; body.innerHTML = renderPanel(tab, s); body.scrollTop = same ? at : 0;
    for (const n of panel.querySelectorAll('nav [data-arg]')) n.classList.toggle('on', n.dataset.arg === tab);
    paintInfo();
  }
  function paintInfo() {
    const box = body.querySelector('[data-info]'); if (!box || !media) return;
    const m = item(), size = source?.blob?.size || m?.size, total = length(), quality = media.getVideoPlaybackQuality?.(), x = s.info;
    const rows = [
      ['Title', m?.title], ['File', m?.fileName || m?.url], ['Container', m?.mime || source?.blob?.type], ['Size', size && `${(size / 1024 / 1024).toFixed(1)} MB`],
      ['Duration', total && R.formatClock(total)], ['Resolution', media.videoWidth && `${media.videoWidth} × ${media.videoHeight}`], ['Video codec', x.videoCodec],
      ['Frame rate', (x.frameRate && `${x.frameRate} fps`) || (measuredFps && `about ${measuredFps} fps (measured)`)], ['Average bitrate', size && total && `${Math.round(size * 8 / total / 1000)} kbps`],
      ['Audio codec', x.audioCodec], ['Channels', x.channels], ['Sample rate', x.sampleRate && `${x.sampleRate / 1000} kHz`], ['Speed', `${s.speed}×`],
      ['Dropped frames', quality && s.isVideo && `${quality.droppedVideoFrames} of ${quality.totalVideoFrames}`], ['Source', source?.online ? 'Online link' : 'This computer'],
    ];
    box.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v || 'Not available')}</dd>`).join('');
  }
  const paint = () => { paintBar(); paintMarks(); paintPanel(); layout(); };

  /* ---------- showing and hiding controls ---------- */

  function wake() {
    clearTimeout(idleTimer);
    if (forcedHidden) return;
    root.classList.remove('idle');
    if (media && !media.paused && s.isVideo && panel.hidden) idleTimer = setTimeout(() => {
      if (!root.querySelector('.xp-top:hover,.xp-bottom:hover') && !scrubbing) root.classList.add('idle');
    }, settings.hideDelay * 1000);
  }
  function toggleControls() {
    forcedHidden = !forcedHidden;
    root.classList.toggle('idle', forcedHidden);
    if (forcedHidden) { panel.hidden = true; say('Controls hidden. Press O to show them.'); } else wake();
  }

  /* ---------- loading ---------- */

  function unload() {
    if (!media) return;
    saveItem();
    cancelAnimationFrame(raf);
    if (document.pictureInPictureElement === media) document.exitPictureInPicture().catch(() => {});
    const old = media; media = null;
    old.pause(); old.removeAttribute('src'); old.load(); old.remove();
    if (thumb) { thumb.removeAttribute('src'); thumb.load(); thumb = null; }
    chain?.close(); chain = null; nativeTrack = null;
    if (source?.revoke) URL.revokeObjectURL(source.url);
    source = null;
  }
  function problem(title, text, extra = '') {
    center.hidden = false;
    center.innerHTML = `<div class="xp-card" role="alert"><strong>${esc(title)}</strong><p>${esc(text)}</p><div>${extra}<button type="button" class="xp-chip" data-act="retry">Try again</button></div></div>`;
  }
  async function load(index, autoplay = false) {
    if (index < 0 || index >= s.list.length) return;
    const mine = ++token;
    unload();
    s.index = index; s.played.add(index);
    const m = item(), before = read(STORE.items, {})[m.id] || {};
    Object.assign(s, { isVideo: m.type !== 'audio', info: {}, audio: flatAudio(), audioTracks: [], view: freshView(settings.fit), a: null, b: null, pip: false,
      bookmarks: before.bookmarks || [], chapters: before.chapters || [], subDelay: before.subDelay || 0, canProcess: false,
      tracks: (before.subs || []).map(t => ({ ...t, cues: parseSubtitles(t.text) })) });
    s.track = !s.tracks.length || !settings.subtitlesOn ? -1 : Math.min(Math.max(before.track ?? 0, 0), s.tracks.length - 1);
    measuredFps = 0; fixingDuration = false;
    root.classList.toggle('audio', !s.isVideo);
    q('.xp-title').textContent = m.title;
    center.hidden = true; seek.disabled = true; say('Loading…');
    let got = null;
    try { got = await loadSource(m); } catch { got = null; }
    if (mine !== token || closed) { if (got?.revoke) URL.revokeObjectURL(got.url); return; }
    if (!got) { paint(); return problem('File not available', m.outsideBackup ? 'This large file was not included in the backup. Add it again from your PC.' : 'This file is not on this computer any more.'); }
    source = got; s.canProcess = !got.online;
    media = document.createElement(s.isVideo ? 'video' : 'audio');
    media.preload = 'metadata'; media.playsInline = true;
    stage.append(media);
    wire(media, mine, autoplay, before.position);
    media.volume = settings.rememberVolume ? R.clamp(settings.volume, 0, 1) : R.clamp(settings.defaultVolume, 0, 1);
    media.muted = settings.muted;
    media.src = got.url;
    setSpeed(s.speed, true);
    if (s.isVideo) { thumb = document.createElement('video'); thumb.muted = true; thumb.preload = 'metadata'; thumb.src = got.url; on(thumb, 'seeked', drawThumb); }
    if (got.blob) probeMedia(got.blob).then(info => { if (mine === token) { s.info = { ...s.info, ...info }; paintPanel(); } });
    paint(); saveList();
  }
  function wire(el, mine, autoplay, position) {
    const listen = (name, fn) => on(el, name, event => { if (mine === token && el === media) fn(event); });
    let started = false;
    const begin = () => {
      if (started) return;
      started = true;
      say(''); seek.disabled = !length();
      s.info = { ...s.info, width: el.videoWidth, height: el.videoHeight };
      s.history = [{ id: item().id, title: item().title, at: Date.now() }, ...s.history.filter(h => h.id !== item().id)].slice(0, 100);
      write(STORE.history, s.history);
      readAudioTracks();
      paint();
      if (s.isVideo && !el.videoWidth) say('Sound only: this file’s picture codec is not supported here.');
      const at = R.resumePoint(position || 0, length());
      if (at && settings.resume === 'ask') {
        center.hidden = false;
        center.innerHTML = `<div class="xp-card"><strong>Resume playback?</strong><p>You stopped at ${R.formatClock(at)}.</p><div><button type="button" class="xp-chip on" data-act="resume" data-arg="${at}">Resume</button><button type="button" class="xp-chip" data-act="resume" data-arg="0">Start over</button></div></div>`;
      } else {
        if (at && settings.resume === 'always') el.currentTime = at;
        if (autoplay) play();
      }
    };
    listen('loadedmetadata', () => {
      // Some recorded WebM files do not store their length; jumping far ahead makes the browser find it.
      if (el.duration === Infinity) { fixingDuration = true; el.currentTime = 1e101; return; }
      begin();
    });
    listen('durationchange', () => {
      if (fixingDuration && Number.isFinite(el.duration)) { fixingDuration = false; el.currentTime = 0; begin(); }
    });
    listen('timeupdate', () => {
      if (fixingDuration) return;
      paintTime(); paintSubs();
      if (Date.now() - savedAt > 5000) { savedAt = Date.now(); saveItem(); }
    });
    listen('play', () => { center.hidden = true; paintBar(); wake(); tick(); });
    listen('pause', () => { paintBar(); wake(); saveItem(); });
    listen('seeked', () => { paintSubs(); if (osd.textContent === 'Loading…') say(''); });
    listen('volumechange', () => { settings.volume = el.volume; settings.muted = el.muted; saveSettings(); paintVolume(); });
    listen('waiting', () => say('Loading…'));
    listen('playing', () => { if (osd.textContent === 'Loading…') say(''); });
    listen('resize', layout);
    listen('enterpictureinpicture', () => { s.pip = true; fillNativeTrack(); paint(); });
    listen('leavepictureinpicture', () => { s.pip = false; if (nativeTrack) nativeTrack.mode = 'disabled'; paint(); });
    listen('ended', () => {
      saveItem();
      if (s.sleep === 'end') { s.sleep = 0; return paintPanel(); }
      if (s.a != null) { el.currentTime = s.a; return play(); }
      if (s.repeat === 'one') { el.currentTime = 0; return play(); }
      if (!settings.autoNext) return;
      const to = R.nextIndex(s.list.length, s.index, { repeat: s.repeat, shuffle: s.shuffle, played: s.played, auto: true });
      if (to === s.index) { el.currentTime = 0; play(); } else if (to >= 0) void load(to, true);
    });
    listen('error', () => {
      const code = el.error?.code, online = source?.online;
      const text = code === 2 ? (online ? 'The connection was lost. Check your internet and try again.' : 'This file could not be read from storage.')
        : code === 3 ? 'This file is damaged, or uses a codec this player cannot decode.'
          : online ? 'This link may be broken, blocked by the site, not a direct media file, or in an unsupported format.'
            : 'This format or codec is not supported here. MP4 (H.264 + AAC) and WebM work best; AVI, WMV and many MKV or H.265 files do not.';
      say('');
      problem('Can’t play this file', text, online ? '<button type="button" class="xp-chip" data-act="external">Open in browser</button>' : '<button type="button" class="xp-chip" data-act="saveCopy">Save a copy</button>');
    });
  }
  /** Smooth subtitle timing, A-B repeat and frame-rate measurement while playing. */
  function tick() {
    cancelAnimationFrame(raf);
    let last = null;
    const step = () => {
      if (!media || media.paused) return;
      if (s.a != null && s.b != null && (media.currentTime >= s.b || media.currentTime < s.a - 0.5)) media.currentTime = s.a;
      paintSubs();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    const el = media;
    const frame = (_, meta) => {
      if (el !== media || measuredFps || el.paused) return;
      if (last && meta.presentedFrames - last.presentedFrames >= 30) measuredFps = Math.round((meta.presentedFrames - last.presentedFrames) / (meta.mediaTime - last.mediaTime));
      else { last ||= meta; el.requestVideoFrameCallback(frame); }
    };
    if (s.isVideo && !measuredFps) el.requestVideoFrameCallback?.(frame);
  }

  /* ---------- actions ---------- */

  const play = () => media?.play()?.catch(error => { if (error.name !== 'AbortError') say('Press play to start.'); });
  const toggle = () => { if (!media || media.error) return; if (media.paused) { play(); say('Play'); } else { media.pause(); say('Pause'); } };
  const seekTo = seconds => { const total = length(); if (!total) return; media.currentTime = R.clamp(seconds, 0, total); center.hidden = true; paintTime(); };
  const seekBy = n => { if (!media) return; seekTo(media.currentTime + n); say(`${n < 0 ? '⏪' : '⏩'} ${Math.abs(n)}s`); };
  function setSpeed(rate, quiet = false) {
    s.speed = R.clampSpeed(rate);
    if (media) media.defaultPlaybackRate = media.playbackRate = s.speed;
    if (!quiet) { say(`Speed ${s.speed}×`); paintBar(); paintPanel(); }
  }
  const setVolume = v => { if (!media) return; media.volume = R.clamp(Math.round(v * 100) / 100, 0, 1); media.muted = media.volume === 0; say(`Volume ${Math.round(media.volume * 100)}%`); };
  function frameStep(dir) {
    if (!media || !s.isVideo) return;
    media.pause(); seekTo(media.currentTime + dir / fps()); say(`Frame ${dir > 0 ? '+1' : '−1'} (${Math.round(fps())} fps)`);
  }
  function applyAudio() {
    if (!media || !s.canProcess || (!chain && isFlat(s.audio))) return;
    try {
      if (!chain) { chain = createAudioChain(media); if (s.device) chain.setDevice(s.device)?.catch(() => {}); }
      chain.apply(s.audio);
    } catch { say('Audio effects are not available for this file.'); }
  }
  function readAudioTracks() {
    s.audioTracks = [...(media?.audioTracks || [])].map((t, i) => ({ label: t.label || t.language || `Track ${i + 1}`, on: t.enabled }));
  }
  function pickAudioTrack(i) {
    const tracks = media?.audioTracks; if (!tracks?.[i]) return;
    for (let n = 0; n < tracks.length; n++) tracks[n].enabled = n === i;
    media.currentTime = media.currentTime; // makes the new track start at once
    readAudioTracks(); say(`Audio: ${s.audioTracks[i].label}`); paintPanel();
  }
  async function readDevices() {
    try {
      const found = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default');
      s.devices = [['', 'System default'], ...found.map((d, i) => [d.deviceId, d.label || `Output ${i + 1}`])];
      paintPanel();
    } catch { s.devices = []; }
  }
  async function setDevice(deviceId) {
    try {
      if (chain) await chain.setDevice(deviceId); else await media.setSinkId(deviceId);
      s.device = deviceId; say('Audio output changed');
    } catch { say('That output device cannot be used.'); }
  }
  function fillNativeTrack() {
    if (!media || !s.isVideo) return;
    nativeTrack ||= media.addTextTrack('subtitles', 'UniDesk');
    nativeTrack.mode = 'hidden';
    for (const cue of [...(nativeTrack.cues || [])]) nativeTrack.removeCue(cue);
    for (const c of s.tracks[s.track]?.cues || []) if (c.end + s.subDelay > 0) nativeTrack.addCue(new VTTCue(Math.max(0, c.start + s.subDelay), c.end + s.subDelay, c.text));
    nativeTrack.mode = 'showing';
  }
  function subsChanged(text) {
    delete subsBox.dataset.text; paintSubs();
    if (s.pip) fillNativeTrack();
    if (text) say(text);
    saveItem(); paintBar(); paintPanel();
  }
  const setTrack = i => { s.track = i; subsChanged(i < 0 ? 'Subtitles off' : `Subtitles: ${s.tracks[i].name}`); };
  async function addSubtitles(file) {
    if (!file) return;
    if (file.size > MAX_SUBTITLE_BYTES) return say('That subtitle file is too large.');
    const mine = token, buffer = await file.arrayBuffer();
    if (mine !== token || closed) return;
    const text = decodeSubtitle(buffer, settings.sub.encoding), cues = parseSubtitles(text);
    if (!cues.length) return say('No subtitles found in that file.');
    s.tracks = [...s.tracks.filter(t => t.name !== file.name), { name: file.name, text, cues, buffer }];
    setTrack(s.tracks.length - 1);
  }
  function redecode() {
    let stale = false;
    for (const t of s.tracks) {
      if (!t.buffer) { stale = true; continue; }
      t.text = decodeSubtitle(t.buffer, settings.sub.encoding); t.cues = parseSubtitles(t.text);
    }
    subsChanged(stale ? 'Load the subtitle file again to apply this encoding.' : 'Encoding changed');
  }
  function addBookmark() {
    if (!media || !length()) return;
    const at = Math.round(media.currentTime * 10) / 10;
    s.bookmarks = [...s.bookmarks.filter(b => Math.abs(b.at - at) > 0.5), { at, title: `Bookmark at ${R.formatClock(at)}` }].sort((x, y) => x.at - y.at);
    saveItem(); paintMarks(); paintPanel(); say(`Bookmark added at ${R.formatClock(at)}`);
  }
  function setPoint(which) {
    if (!media || !length()) return;
    const at = media.currentTime;
    if (which === 'a') { s.a = at; if (s.b != null && s.b <= at) s.b = null; say(`A = ${R.formatClock(at)}`); }
    else if (s.a != null && at > s.a + 0.2) { s.b = at; say(`Repeating ${R.formatClock(s.a)} – ${R.formatClock(at)}`); if (!media.paused) tick(); } else say('Set point A first, then choose a later B.');
    paintBar(); paintMarks(); paintPanel();
  }
  const clearAB = () => { s.a = s.b = null; say('A-B repeat cleared'); paintBar(); paintMarks(); paintPanel(); };
  function chapterStep(dir) {
    if (!s.chapters.length || !media) return say('No chapters. Add them under Bookmarks.');
    const now = R.chapterAt(s.chapters, media.currentTime);
    const to = dir < 0 && now >= 0 && media.currentTime - s.chapters[now].at > 3 ? now : now + dir;
    const chapter = s.chapters[R.clamp(to, 0, s.chapters.length - 1)];
    seekTo(chapter.at); say(chapter.title);
  }
  function step(dir) {
    const to = R.nextIndex(s.list.length, s.index, { dir, repeat: s.repeat, shuffle: s.shuffle, played: s.played });
    if (to < 0) return say(dir > 0 ? 'End of the playlist' : 'Start of the playlist');
    void load(to, true);
  }
  function download(url, name) { const link = document.createElement('a'); link.href = url; link.download = name; link.click(); }
  function screenshot() {
    if (!media?.videoWidth) return say('There is no picture to capture.');
    const v = s.view, turned = v.rotate % 180 !== 0, w = media.videoWidth, h = media.videoHeight;
    const canvas = document.createElement('canvas'); canvas.width = turned ? h : w; canvas.height = turned ? w : h;
    const g = canvas.getContext('2d');
    g.translate(canvas.width / 2, canvas.height / 2); g.rotate(v.rotate * Math.PI / 180); g.scale(v.flipH ? -1 : 1, v.flipV ? -1 : 1);
    g.filter = filterText();
    const blocked = () => say('This website does not allow screenshots of its video.');
    try {
      g.drawImage(media, -w / 2, -h / 2, w, h);
      canvas.toBlob(blob => {
        if (!blob) return blocked();
        const url = URL.createObjectURL(blob);
        download(url, `${(item().title || 'frame').replace(/[^\p{L}\p{N} _.-]+/gu, ' ').trim()} ${R.formatClock(media?.currentTime).replace(/:/g, '.')}.png`);
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        say('Screenshot saved');
      }, 'image/png');
    } catch { blocked(); }
  }
  function setMode(mode) {
    if (document.fullscreenElement) void document.exitFullscreen();
    s.mode = mode;
    root.classList.toggle('theater', mode === 'theater'); root.classList.toggle('mini', mode === 'mini');
    if (mode === 'mini') panel.hidden = true;
    document.body.style.overflow = mode === 'mini' ? '' : 'hidden';
    paint(); wake(); root.focus({ preventScroll: true });
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else { if (s.mode === 'mini') setMode('window'); await root.requestFullscreen(); }
    } catch { say('Full screen is not available here.'); }
  }
  async function pip() {
    if (!media || !s.isVideo) return;
    try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await media.requestPictureInPicture(); } catch { say('Picture-in-picture is not available for this video.'); }
  }
  async function onTop() {
    if (!desktop) return say('Always on top works in the desktop app.');
    try { s.onTop = await desktop.setAlwaysOnTop(!s.onTop); say(s.onTop ? 'Always on top' : 'Always on top off'); paintPanel(); } catch { say('Could not change the window.'); }
  }
  function showPanel(name) {
    if (s.mode === 'mini') setMode('window');
    if (!panel.hidden && tab === name) panel.hidden = true;
    else { tab = name; panel.hidden = false; if (name === 'audio') void readDevices(); paintPanel(); }
    s.capturing = null; wake();
  }
  function setSleep(value) {
    clearTimeout(sleepTimer);
    s.sleep = value === 'end' ? 'end' : Number(value);
    if (s.sleep > 0) sleepTimer = setTimeout(() => { media?.pause(); s.sleep = 0; say('Sleep timer: paused'); paintPanel(); }, s.sleep * 60000);
    say(s.sleep === 'end' ? 'Stops when this one ends' : s.sleep ? `Sleep in ${s.sleep} minutes` : 'Sleep timer off'); paintPanel();
  }
  function changeList(next, keepId = item()?.id) {
    s.list = next; s.index = s.list.findIndex(m => m.id === keepId); s.played = new Set([s.index]);
    saveList(); paintPanel();
  }
  const view = patch => { Object.assign(s.view, patch); layout(); paintPanel(); };

  // Names match the shortcut command ids where there is one.
  const actions = {
    toggle, close: () => close(), stop: () => { if (!media) return; media.pause(); seekTo(0); say('Stop'); },
    back5: () => seekBy(-settings.seekShort), fwd5: () => seekBy(settings.seekShort), back10: () => seekBy(-settings.seekMedium), fwd10: () => seekBy(settings.seekMedium),
    back30: () => seekBy(-settings.seekLong), fwd30: () => seekBy(settings.seekLong), seekBy: n => seekBy(Number(n)), seekTo: n => seekTo(Number(n)),
    volumeUp: () => setVolume((media?.muted ? 0 : media?.volume ?? 0) + 0.05), volumeDown: () => setVolume((media?.muted ? 0 : media?.volume ?? 0) - 0.05),
    mute: () => { if (!media) return; if (media.muted || !media.volume) { media.muted = false; media.volume ||= 0.5; say('Sound on'); } else { media.muted = true; say('Muted'); } },
    fullscreen, theater: () => setMode(s.mode === 'theater' ? 'window' : 'theater'), mini: () => setMode(s.mode === 'mini' ? 'window' : 'mini'), pip, onTop,
    start: () => seekTo(0), end: () => seekTo(length()), prevFrame: () => frameStep(-1), nextFrame: () => frameStep(1),
    slower: () => setSpeed(R.stepSpeed(s.speed, -1)), faster: () => setSpeed(R.stepSpeed(s.speed, 1)), normalSpeed: () => setSpeed(1), setSpeed: v => setSpeed(Number(v)), slow: () => setSpeed(s.speed === 0.25 ? 1 : 0.25),
    subtitles: () => { if (!s.tracks.length) return say('No subtitles loaded.'); setTrack(s.track < 0 ? 0 : -1); },
    nextSubtitle: () => { if (!s.tracks.length) return say('No subtitles loaded.'); setTrack(s.track + 1 >= s.tracks.length ? -1 : s.track + 1); },
    subEarlier: () => { s.subDelay = Math.round((s.subDelay - 0.1) * 10) / 10; subsChanged(`Subtitle delay ${s.subDelay}s`); },
    subLater: () => { s.subDelay = Math.round((s.subDelay + 0.1) * 10) / 10; subsChanged(`Subtitle delay ${s.subDelay}s`); },
    track: i => setTrack(Number(i)), removeTrack: () => { if (s.track < 0) return; s.tracks = s.tracks.filter((_, i) => i !== s.track); setTrack(-1); }, loadSubs: () => q('.xp-subfile').click(),
    nextAudio: () => { if (s.audioTracks.length < 2) return say('Only one audio track.'); pickAudioTrack((s.audioTracks.findIndex(t => t.on) + 1) % s.audioTracks.length); },
    audioTrack: i => pickAudioTrack(Number(i)), device: setDevice,
    audioLater: () => audioDelay(0.05), audioEarlier: () => audioDelay(-0.05),
    eqPreset: name => { s.audio.eq = [...EQ_PRESETS[name]]; applyAudio(); paintPanel(); }, resetAudio: () => { s.audio = flatAudio(); applyAudio(); paintPanel(); say('Audio reset'); },
    info: () => showPanel('info'), settings: () => showPanel('playback'), panel: showPanel, closePanel: () => { panel.hidden = true; wake(); }, controls: toggleControls,
    bookmark: addBookmark, removeMark: i => { s.bookmarks = s.bookmarks.filter((_, n) => n !== Number(i)); saveItem(); paintMarks(); paintPanel(); },
    renameMark: (i, value) => { const b = s.bookmarks[Number(i)]; if (b) { b.title = value.trim().slice(0, 80) || b.title; saveItem(); paintMarks(); } },
    chapters: value => { s.chapters = R.parseChapters(value); saveItem(); paintMarks(); paintTime(); paintPanel(); say(`${s.chapters.length} chapter${s.chapters.length === 1 ? '' : 's'} saved`); },
    prevChapter: () => chapterStep(-1), nextChapter: () => chapterStep(1), skip: () => { const t = R.skipTarget(s.chapters, media.currentTime, length()); if (t) seekTo(t.to); },
    goTo: value => { const at = R.parseTimecode(value); if (at == null) return say('Type a time such as 1:23'); seekTo(at); },
    setA: () => setPoint('a'), setB: () => setPoint('b'), clearAB, ab: () => (s.a == null ? setPoint('a') : s.b == null ? setPoint('b') : clearAB()),
    repeat: () => { s.repeat = R.REPEATS[(R.REPEATS.indexOf(s.repeat) + 1) % 3]; say(`Repeat: ${s.repeat === 'one' ? 'this one' : s.repeat}`); saveList(); paintBar(); paintPanel(); },
    shuffle: () => { s.shuffle = !s.shuffle; s.played = new Set([s.index]); say(`Shuffle ${s.shuffle ? 'on' : 'off'}`); saveList(); paintPanel(); },
    next: () => step(1), previous: () => step(-1), playIndex: i => void load(Number(i), true),
    up: i => changeList(R.moveItem(s.list, Number(i), Number(i) - 1)),
    removeItem: i => { const gone = s.list[Number(i)]; if (Number(i) === s.index) return say('This one is playing. Pick another first.'); removed.add(gone.id); changeList(s.list.filter(m => m !== gone)); },
    clearList: () => { for (const m of s.list) if (m !== item()) removed.add(m.id); changeList(item() ? [item()] : []); },
    restoreList: () => { removed.clear(); changeList([...s.list, ...items.filter(m => !s.list.some(x => x.id === m.id))]); },
    sort: by => changeList(R.sortPlaylist(s.list, by)), clearHistory: () => { s.history = []; write(STORE.history, []); paintPanel(); },
    open: () => q('.xp-mediafile').click(), openFile: () => q('.xp-mediafile').click(), screenshot, remaining: () => { showRemaining = !showRemaining; paintTime(); },
    resume: at => { center.hidden = true; seekTo(Number(at)); play(); }, retry: () => void load(s.index),
    external: () => window.open(source?.url, '_blank', 'noopener,noreferrer'), saveCopy: () => source && download(source.url, item().fileName || item().title),
    fit: fit => { settings.fit = ['fit', 'fill'].includes(fit) ? fit : settings.fit; saveSettings(); view({ fit, panX: 0, panY: 0 }); },
    rotate: () => view({ rotate: (s.view.rotate + 90) % 360 }), flipH: () => view({ flipH: !s.view.flipH }), flipV: () => view({ flipV: !s.view.flipV }), filter: f => view({ filter: f }),
    resetView: () => view(freshView('fit')),
    addKey: cmd => { s.capturing = cmd; paintPanel(); },
    removeKey: value => { const [cmd, ...rest] = value.split('|'); settings.keys[cmd] = R.keyMap(settings)[cmd].filter(c => c !== rest.join('|')); saveSettings(); paint(); },
    resetKeys: () => { settings.keys = {}; s.capturing = null; saveSettings(); paint(); },
    resetAll: () => { settings = s.settings = R.mergeSettings({}); saveSettings(); s.view = freshView('fit'); s.audio = flatAudio(); applyAudio(); setSpeed(1, true); paint(); say('Player settings reset'); },
  };
  function audioDelay(by) {
    if (!s.canProcess) return say('Audio delay works with files on this computer.');
    s.audio.delay = R.clamp(Math.round((s.audio.delay + by) * 100) / 100, 0, 3);
    applyAudio(); paintPanel(); say(s.audio.delay ? `Audio delay ${s.audio.delay}s` : 'Audio delay 0s (it can only be made later)');
  }
  const run = (name, ...args) => { if (Object.hasOwn(actions, name)) actions[name](...args); };

  /* ---------- settings fields ---------- */

  function bind(node) {
    const path = node.dataset.bind.split('.'), numeric = node.type === 'range' || node.type === 'number';
    let value = node.type === 'checkbox' ? node.checked : numeric || node.dataset.bind === 'defaultSpeed' ? Number(node.value) : node.value;
    if (typeof value === 'number' && !Number.isFinite(value)) return;
    if (node.type === 'number') value = R.clamp(value, Number(node.min), Number(node.max));
    const session = path[0] === 'view' ? s.view : path[0] === 'audio' ? s.audio : null;
    let target = session || settings;
    const keys = session ? path.slice(1) : path;
    if (path[0] === 'subDelay') target = s;
    for (const k of keys.slice(0, -1)) target = target[k];
    target[keys.at(-1)] = value;
    const out = body.querySelector(`[data-out="${node.dataset.bind}"]`); if (out) out.textContent = `${value}${node.dataset.unit || ''}`;
    if (path[0] === 'audio') return applyAudio();
    if (path[0] === 'subDelay') { delete subsBox.dataset.text; paintSubs(); if (s.pip) fillNativeTrack(); return saveItem(); }
    if (!session) saveSettings();
    layout();
    if (path[0] === 'buttons' || path[0].startsWith('seek')) paintBar();
  }
  on(body, 'input', e => { if (e.target.dataset.bind && e.target.type !== 'number') bind(e.target); });
  on(body, 'change', e => {
    const node = e.target;
    if (node.dataset.bind) { bind(node); if (node.dataset.bind === 'sub.encoding') redecode(); }
    const act = node.dataset.actChange;
    if (act) node.dataset.arg !== undefined ? run(act, node.dataset.arg, node.value) : run(act, node.value);
  });

  /* ---------- pointer, touch, timeline ---------- */

  on(root, 'click', e => {
    const node = e.target.closest('[data-act]');
    if (node) { run(node.dataset.act, node.dataset.arg); wake(); if (!panel.hidden && node.closest('.xp-body')) paintPanel(); }
  });
  on(stage, 'pointerdown', e => { if (e.button === 0) drag = { x: e.clientX, y: e.clientY, panX: s.view.panX, panY: s.view.panY, from: media?.currentTime || 0, moved: false }; });
  on(root, 'pointermove', e => {
    wake();
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 12) return;
    drag.moved = true;
    if (s.view.zoom > 1) { s.view.panX = drag.panX + dx; s.view.panY = drag.panY + dy; layout(); }
    else if (settings.gestures.swipe && Math.abs(dx) > Math.abs(dy) && length()) {
      const by = Math.round((dx / stage.clientWidth) * Math.min(length(), 180));
      drag.to = drag.from + by; say(`${R.formatClock(R.clamp(drag.to, 0, length()))} (${by > 0 ? '+' : ''}${by}s)`);
    }
  });
  const endDrag = () => { if (drag?.to != null) seekTo(drag.to); const moved = drag?.moved; drag = null; return moved; };
  let justDragged = false;
  on(window, 'pointerup', () => { justDragged = !!endDrag(); });
  on(window, 'pointercancel', () => { drag = null; });
  on(stage, 'click', e => {
    if (justDragged) { justDragged = false; return; }
    // A tap on a touch screen only shows or hides the controls.
    if (lastPointer === 'touch') { if (root.classList.contains('idle')) wake(); else if (media && !media.paused) root.classList.add('idle'); return; }
    if (s.mode === 'mini' && e.detail === 1 && !settings.gestures.click) return setMode('window');
    if (!settings.gestures.click) return;
    clearTimeout(clickTimer);
    if (e.detail === 1) clickTimer = setTimeout(toggle, settings.gestures.doubleClick ? 230 : 0);
  });
  on(root, 'pointerdown', e => { lastPointer = e.pointerType; }, { capture: true });
  on(stage, 'dblclick', e => {
    if (!settings.gestures.doubleClick) return;
    clearTimeout(clickTimer);
    const box = stage.getBoundingClientRect(), at = (e.clientX - box.left) / box.width;
    if (at < 0.33) actions.back10(); else if (at > 0.67) actions.fwd10(); else void fullscreen();
  });
  on(stage, 'wheel', e => { if (!settings.gestures.wheel) return; e.preventDefault(); run(e.deltaY < 0 ? 'volumeUp' : 'volumeDown'); }, { passive: false });
  on(bar, 'input', e => { if (e.target.classList.contains('xp-volume')) setVolume(Number(e.target.value)); });
  on(seek, 'input', () => { scrubbing = true; seekTo((seek.value / 10000) * length()); });
  on(seek, 'change', () => { scrubbing = false; paintTime(); });
  function drawThumb() {
    if (thumb && !preview.hidden) preview.querySelector('canvas').getContext('2d').drawImage(thumb, 0, 0, 160, 90);
    if (thumbAt != null && thumb) { const at = thumbAt; thumbAt = null; thumb.currentTime = at; }
  }
  on(seek, 'pointermove', e => {
    const total = length(); if (!total) return;
    const box = seek.getBoundingClientRect(), part = R.clamp((e.clientX - box.left) / box.width, 0, 1), at = part * total;
    preview.hidden = false;
    preview.style.left = `${R.clamp(e.clientX - box.left, 84, box.width - 84)}px`;
    const chapter = s.chapters[R.chapterAt(s.chapters, at)];
    preview.querySelector('span').textContent = `${R.formatClock(at)}${chapter ? ` · ${chapter.title}` : ''}`;
    preview.querySelector('canvas').hidden = !thumb?.videoWidth;
    if (thumb?.videoWidth) { if (thumb.seeking) thumbAt = at; else thumb.currentTime = at; }
  });
  on(seek, 'pointerleave', () => { preview.hidden = true; });

  // Drag to reorder the playlist.
  let dragFrom = -1;
  on(body, 'dragstart', e => { dragFrom = Number(e.target.closest('[data-index]')?.dataset.index ?? -1); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragFrom)); });
  on(body, 'dragover', e => { if (dragFrom >= 0 && e.target.closest('[data-index]')) e.preventDefault(); });
  on(body, 'drop', e => { const to = e.target.closest('[data-index]'); if (to && dragFrom >= 0) { e.preventDefault(); changeList(R.moveItem(s.list, dragFrom, Number(to.dataset.index))); } dragFrom = -1; });

  on(q('.xp-subfile'), 'change', e => { void addSubtitles(e.target.files[0]); e.target.value = ''; });
  on(q('.xp-mediafile'), 'change', e => {
    const added = [...e.target.files].map(file => ({ id: `file:${file.name}:${file.size}`, title: file.name.replace(/\.[^.]+$/, ''), type: file.type.startsWith('audio/') ? 'audio' : 'video', source: 'file', file, fileName: file.name, mime: file.type, size: file.size }));
    e.target.value = '';
    if (!added.length) return;
    const fresh = added.filter(m => !s.list.some(x => x.id === m.id));
    s.list = [...s.list, ...fresh];
    void load(s.list.findIndex(m => m.id === added[0].id), true);
  });

  /* ---------- keyboard ---------- */

  on(window, 'keydown', e => {
    const modal = document.querySelector('#modalRoot')?.firstElementChild;
    const inside = root.contains(e.target);
    if (modal || (s.mode === 'mini' && !inside)) return;
    if (s.capturing) {
      e.preventDefault(); e.stopImmediatePropagation();
      const combo = R.comboOf(e); if (!combo) return;
      const cmd = s.capturing; s.capturing = null;
      if (R.isReserved(combo)) say(`${combo} is reserved.`);
      else {
        const keys = R.keyMap(settings), owner = R.commandFor(combo, keys);
        // A key can only do one thing: take it from the old action and say so.
        if (owner && owner !== cmd) { settings.keys[owner] = keys[owner].filter(c => c !== combo); say(`${combo} moved from “${R.COMMANDS.find(c => c[0] === owner)[1]}”`); }
        settings.keys[cmd] = [...new Set([...keys[cmd], combo])];
        saveSettings();
      }
      return paint();
    }
    if (e.key === 'Tab') return;
    const t = e.target, typing = t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'checkbox'].includes(t.type));
    if (s.mode !== 'mini') e.stopImmediatePropagation(); // the app's own shortcuts stay quiet behind the player
    if (e.key === 'Escape') {
      if (document.fullscreenElement) { e.preventDefault(); void document.exitFullscreen(); return; }
      e.preventDefault(); e.stopImmediatePropagation();
      if (!panel.hidden) { panel.hidden = true; root.focus(); } else if (s.mode === 'theater') setMode('window'); else if (s.mode !== 'mini') close();
      return;
    }
    if (typing) return;
    if ((e.key === ' ' || e.key === 'Enter') && !e.altKey && t.tagName === 'BUTTON' && inside) return;
    const combo = R.comboOf(e);
    if (/^[0-9]$/.test(combo)) { e.preventDefault(); seekTo(length() * Number(combo) / 10); say(`${combo}0%`); return wake(); }
    const cmd = R.commandFor(combo, R.keyMap(settings));
    if (!cmd) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat && ['toggle', 'fullscreen', 'mute', 'pip', 'theater', 'next', 'previous', 'screenshot', 'bookmark'].includes(cmd)) return;
    run(cmd); wake();
  }, { capture: true });

  /* ---------- window events ---------- */

  on(document, 'fullscreenchange', () => {
    s.fullscreen = document.fullscreenElement === root;
    root.classList.toggle('full', s.fullscreen);
    q('.xp-exit').hidden = !s.fullscreen;
    paint(); wake();
  });
  const hidden = () => { if (settings.pauseOnMinimize && !s.pip) media?.pause(); };
  const stopWatchingWindow = desktop?.onHidden?.(hidden);
  on(document, 'visibilitychange', () => { if (document.hidden) hidden(); });
  on(window, 'pagehide', () => saveItem());
  const sizes = new ResizeObserver(() => layout());
  sizes.observe(stage);
  // An app dialog (for example a reminder) must not be hidden behind full screen.
  const modals = new MutationObserver(() => { if (document.querySelector('#modalRoot')?.firstElementChild && document.fullscreenElement) void document.exitFullscreen(); });
  const modalRoot = document.querySelector('#modalRoot');
  if (modalRoot) modals.observe(modalRoot, { childList: true });
  const infoTimer = setInterval(() => { if (!panel.hidden && tab === 'info') paintInfo(); }, 1000);

  function close() {
    if (closed) return;
    unload();
    closed = true; token++;
    saveList(); abort.abort(); sizes.disconnect(); modals.disconnect(); stopWatchingWindow?.();
    for (const t of [idleTimer, osdTimer, sleepTimer, clickTimer]) clearTimeout(t);
    clearInterval(infoTimer);
    if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
    if (s.onTop) void desktop?.setAlwaysOnTop(false);
    root.remove();
    document.body.style.overflow = '';
    current = null;
    opened?.focus?.({ preventScroll: true });
  }

  document.body.style.overflow = 'hidden';
  const start = list.findIndex(m => m.id === id);
  void load(Math.max(start, 0));
  root.focus({ preventScroll: true });
  return { close };
}
