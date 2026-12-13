/**
 * media-player.js
 * ---------------------------------------------------------------------------
 * The Media Library's video / audio player. It plays only what Chromium /
 * Electron can decode. mountMediaPlayer() returns { destroy } which stops
 * playback and frees the file, subtitle and event listeners.
 */

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const PREFS_KEY = 'unidesk-player';
const IDLE_MS = 2500;

/* ---------- pure helpers ---------- */

export function formatClock(seconds) {
  const s = Number.isFinite(Number(seconds)) ? Math.max(0, Math.floor(Number(seconds))) : 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

export const stepSpeed = (rate, dir) => {
  const at = SPEEDS.indexOf(rate), from = at < 0 ? SPEEDS.indexOf(1) : at;
  return SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, from + dir))];
};

/** Which player action does this key press mean? null = leave the key alone. */
export function keyAction({ key, ctrlKey, metaKey, altKey } = {}) {
  if (ctrlKey || metaKey || altKey) return null;
  if (/^[0-9]$/.test(key)) return { type: 'percent', value: Number(key) / 10 };
  const map = {
    ' ': { type: 'toggle' }, k: { type: 'toggle' },
    ArrowLeft: { type: 'seek', value: -5 }, ArrowRight: { type: 'seek', value: 5 },
    j: { type: 'seek', value: -10 }, l: { type: 'seek', value: 10 },
    ArrowUp: { type: 'volume', value: 0.05 }, ArrowDown: { type: 'volume', value: -0.05 },
    Home: { type: 'percent', value: 0 }, End: { type: 'percent', value: 1 },
    m: { type: 'mute' }, f: { type: 'fullscreen' }, c: { type: 'captions' },
    '<': { type: 'speed', value: -1 }, '>': { type: 'speed', value: 1 },
  };
  const name = String(key).length === 1 ? String(key).toLowerCase() : key;
  return Object.hasOwn(map, name) ? map[name] : null;
}

/** MediaError.code -> words a person can act on. */
export function describeMediaError(code, { online = false } = {}) {
  if (code === 2) return online ? 'The connection was lost or the server stopped sending this file. Check your internet and try again.' : 'This file could not be read from storage. Try again.';
  if (code === 3) return 'This file is damaged, or uses a codec this player cannot decode.';
  if (code === 4) return online
    ? 'This link cannot be played here. It may be broken, blocked by the site, not a direct media file, or in an unsupported format.'
    : 'This format or codec is not supported here. MP4 (H.264 + AAC) and WebM work best; AVI, WMV and many MKV or H.265 files do not.';
  return 'Playback failed. Try again.';
}

/** Accepts .vtt or .srt text and returns WebVTT, or null when it has no subtitle timings. */
export function toVtt(text) {
  const body = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim();
  const fixed = body.replace(/^((?:\d+:)?\d{1,2}:\d{2})[,.](\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2})[,.](\d{1,3})(.*)$/gm, (_, a, am, b, bm, rest) => {
    const stamp = (t, ms) => `${t.split(':').length === 2 ? '00:' : ''}${t.replace(/^(\d):/, '0$1:')}.${ms.padEnd(3, '0')}`;
    return `${stamp(a, am)} --> ${stamp(b, bm)}${rest}`;
  });
  if (!/\d{2}:\d{2}\.\d{3} --> /.test(fixed)) return null;
  return /^WEBVTT/.test(fixed) ? `${fixed}\n` : `WEBVTT\n\n${fixed}\n`;
}

export function decodeSubtitle(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/* ---------- the player ---------- */

const icon = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  play: icon('<path d="M7 4l13 8-13 8z" fill="currentColor"/>'),
  pause: icon('<path d="M8 5v14M16 5v14" stroke-width="3.5"/>'),
  sound: icon('<path d="M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 010 7M19 6a8.5 8.5 0 010 12"/>'),
  muted: icon('<path d="M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6"/>'),
  full: icon('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
};

const loadPrefs = () => { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } };
const savePrefs = prefs => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode */ } };

/**
 * host: empty element to fill.  src: playable address (blob: or http/https).
 * type: 'video' | 'audio'.  revokeSrc: free the blob address on destroy.
 */
export function mountMediaPlayer(host, { src, type = 'video', title = '', fileName = '', online = false, revokeSrc = false, notify = () => {} }) {
  const video = type === 'video';
  host.innerHTML = `<div class="mp mp-${video ? 'video' : 'audio'}" tabindex="0" role="group" aria-label="Media player">
    <div class="mp-stage">${video ? '<video preload="metadata" playsinline></video>' : '<div class="media-audio-art" aria-hidden="true">♪</div><audio preload="metadata"></audio>'}
      <div class="mp-status" role="status">Loading…</div></div>
    <div class="mp-error" role="alert" hidden><strong>Can’t play this ${video ? 'video' : 'audio'}</strong><p></p><div class="mp-error-actions">
      <button type="button" class="button button-secondary" data-mp="retry">Try again</button>
      ${online ? '<button type="button" class="button button-secondary" data-mp="external">Open in browser</button>' : '<button type="button" class="button button-secondary" data-mp="save">Save a copy</button>'}</div></div>
    <div class="mp-bar">
      <input type="range" class="mp-seek" min="0" max="1000" step="1" value="0" aria-label="Seek" disabled>
      <div class="mp-row">
        <button type="button" class="mp-btn" data-mp="toggle" aria-label="Play" title="Play / pause (Space)">${ICONS.play}</button>
        <span class="mp-time">0:00 / 0:00</span>
        <button type="button" class="mp-btn" data-mp="mute" aria-label="Mute" title="Mute (M)">${ICONS.sound}</button>
        <input type="range" class="mp-volume" min="0" max="1" step="0.05" aria-label="Volume">
        <span class="mp-gap"></span>
        <select class="mp-speed" aria-label="Playback speed" title="Speed (< and >)">${SPEEDS.map(s => `<option value="${s}">${s}×</option>`).join('')}</select>
        ${video ? `<button type="button" class="mp-btn mp-text" data-mp="captions" title="Subtitles on / off (C)" aria-pressed="false" hidden>CC</button>
        <button type="button" class="mp-btn mp-text" data-mp="load-subs" title="Load a .srt or .vtt subtitle file">+ Subtitles</button>
        <button type="button" class="mp-btn" data-mp="fullscreen" aria-label="Fullscreen" title="Fullscreen (F)">${ICONS.full}</button>
        <input type="file" class="mp-subs" accept=".srt,.vtt" hidden>` : ''}
      </div>
    </div></div>`;

  const q = sel => host.querySelector(sel);
  const root = q('.mp'), media = q(video ? 'video' : 'audio'), seek = q('.mp-seek'), volume = q('.mp-volume'), speed = q('.mp-speed');
  const status = q('.mp-status'), errorBox = q('.mp-error'), time = q('.mp-time'), ccButton = q('[data-mp="captions"]');
  const abort = new AbortController(), signal = abort.signal;
  const prefs = loadPrefs();
  let destroyed = false, scrubbing = false, fixingDuration = false, idleTimer = 0, track = null, trackUrl = '';

  const on = (node, name, fn, opts = {}) => node.addEventListener(name, fn, { signal, ...opts });
  const length = () => (Number.isFinite(media.duration) ? media.duration : 0);
  const say = text => { status.textContent = text; status.hidden = !text; };
  const fill = (range, part) => range.style.setProperty('--mp-fill', `${Math.round(part * 1000) / 10}%`);

  function paintTime() {
    const total = length(), at = scrubbing ? (seek.value / 1000) * total : media.currentTime;
    if (!scrubbing) seek.value = total ? Math.round((media.currentTime / total) * 1000) : 0;
    fill(seek, seek.value / 1000);
    time.textContent = `${formatClock(at)} / ${total ? formatClock(total) : '--:--'}`;
    seek.setAttribute('aria-valuetext', time.textContent);
  }
  function paintPlay() {
    const paused = media.paused, button = q('[data-mp="toggle"]');
    button.innerHTML = paused ? ICONS.play : ICONS.pause;
    button.setAttribute('aria-label', paused ? 'Play' : 'Pause');
    wake();
  }
  function paintVolume() {
    const quiet = media.muted || media.volume === 0, button = q('[data-mp="mute"]');
    button.innerHTML = quiet ? ICONS.muted : ICONS.sound;
    button.setAttribute('aria-label', quiet ? 'Unmute' : 'Mute');
    volume.value = quiet ? 0 : media.volume;
    fill(volume, Number(volume.value));
  }
  /** In fullscreen the controls hide while the video plays and the mouse rests. */
  function wake() {
    clearTimeout(idleTimer);
    root.classList.remove('mp-idle');
    if (!media.paused && document.fullscreenElement === root) idleTimer = setTimeout(() => root.classList.add('mp-idle'), IDLE_MS);
  }

  const toggle = () => {
    if (!errorBox.hidden) return;
    if (!media.paused) return media.pause();
    media.play()?.catch(error => { if (!destroyed && error.name !== 'AbortError' && errorBox.hidden) notify('Press play again to start.'); });
  };
  const seekTo = seconds => { const total = length(); if (total) { media.currentTime = Math.min(total, Math.max(0, seconds)); paintTime(); } };
  const setVolume = value => { media.volume = Math.min(1, Math.max(0, Math.round(value * 100) / 100)); media.muted = media.volume === 0; };
  const toggleMute = () => { if (media.muted || media.volume === 0) { media.muted = false; if (!media.volume) media.volume = 0.5; } else media.muted = true; };
  const setSpeed = rate => { media.defaultPlaybackRate = media.playbackRate = rate; speed.value = String(rate); };
  const toggleFullscreen = async () => {
    if (!video) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch { notify('Fullscreen is not available here.'); }
  };
  const toggleCaptions = () => {
    const text = media.textTracks[0]; if (!text) return;
    text.mode = text.mode === 'showing' ? 'hidden' : 'showing';
    ccButton.setAttribute('aria-pressed', String(text.mode === 'showing'));
  };

  function dropSubtitles() {
    track?.remove(); track = null;
    if (trackUrl) URL.revokeObjectURL(trackUrl);
    trackUrl = '';
  }
  async function loadSubtitles(file) {
    if (!file) return;
    if (file.size > MAX_SUBTITLE_BYTES) return notify('That subtitle file is too large.');
    let vtt = null;
    try { vtt = toVtt(decodeSubtitle(await file.arrayBuffer())); } catch { /* reported below */ }
    if (destroyed) return;
    if (!vtt) return notify('No subtitles found. Choose a .srt or .vtt file.');
    dropSubtitles();
    trackUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
    track = document.createElement('track');
    Object.assign(track, { kind: 'subtitles', label: file.name, src: trackUrl, default: true });
    media.append(track);
    track.track.mode = 'showing';
    ccButton.hidden = false; ccButton.setAttribute('aria-pressed', 'true');
  }

  function fail(code) {
    say('');
    errorBox.querySelector('p').textContent = describeMediaError(code, { online });
    errorBox.hidden = false; root.classList.add('mp-failed');
  }

  const actions = {
    toggle, mute: toggleMute, fullscreen: toggleFullscreen, captions: toggleCaptions,
    'load-subs': () => q('.mp-subs').click(),
    retry: () => { errorBox.hidden = true; root.classList.remove('mp-failed'); say('Loading…'); media.load(); },
    external: () => window.open(src, '_blank', 'noopener,noreferrer'),
    save: () => { const link = document.createElement('a'); link.href = src; link.download = fileName || title || 'media'; link.click(); },
  };
  on(root, 'click', event => {
    const name = event.target.closest('[data-mp]')?.dataset.mp;
    if (name) actions[name]();
    else if (video && event.target === media) toggle();
    wake();
  });
  if (video) {
    on(media, 'dblclick', toggleFullscreen);
    on(q('.mp-subs'), 'change', event => { void loadSubtitles(event.target.files[0]); event.target.value = ''; });
  }
  on(seek, 'input', () => { scrubbing = true; seekTo((seek.value / 1000) * length()); });
  on(seek, 'change', () => { scrubbing = false; paintTime(); });
  on(volume, 'input', () => setVolume(Number(volume.value)));
  on(speed, 'change', () => setSpeed(Number(speed.value)));
  on(root, 'pointermove', wake);
  on(document, 'fullscreenchange', wake);

  on(media, 'loadedmetadata', () => {
    say('');
    // Some recorded WebM files do not store their length; jumping far ahead makes the browser find it.
    if (media.duration === Infinity) { fixingDuration = true; media.currentTime = 1e101; return; }
    seek.disabled = !length(); paintTime();
    if (video && !media.videoWidth) { say('Sound only: this file’s picture codec is not supported here.'); }
  });
  on(media, 'durationchange', () => {
    if (fixingDuration && Number.isFinite(media.duration)) { fixingDuration = false; media.currentTime = 0; }
    seek.disabled = !length(); paintTime();
  });
  on(media, 'timeupdate', () => { if (!fixingDuration) paintTime(); });
  on(media, 'play', paintPlay);
  on(media, 'pause', paintPlay);
  on(media, 'waiting', () => say('Loading…'));
  for (const name of ['playing', 'canplay', 'seeked']) on(media, name, () => { if (status.textContent === 'Loading…') say(''); });
  on(media, 'volumechange', () => { paintVolume(); savePrefs({ volume: media.volume, muted: media.muted, speed: media.playbackRate }); });
  on(media, 'ratechange', () => savePrefs({ volume: media.volume, muted: media.muted, speed: media.playbackRate }));
  on(media, 'error', () => fail(media.error?.code));

  // Capture phase, so the app's own shortcuts do not also react to these keys.
  on(document, 'keydown', event => {
    if (event.key === 'Escape') { if (document.fullscreenElement) event.stopPropagation(); return; }
    const action = keyAction(event); if (!action) return;
    const target = event.target;
    if (target.tagName === 'SELECT' || (event.key === ' ' && target.tagName === 'BUTTON')) return;
    event.preventDefault(); event.stopPropagation();
    if (!errorBox.hidden) return;
    if (action.type === 'toggle') { if (!event.repeat) toggle(); }
    else if (action.type === 'seek') seekTo(media.currentTime + action.value);
    else if (action.type === 'percent') seekTo(length() * action.value);
    else if (action.type === 'volume') setVolume((media.muted ? 0 : media.volume) + action.value);
    else if (action.type === 'mute') toggleMute();
    else if (action.type === 'fullscreen') void toggleFullscreen();
    else if (action.type === 'captions') toggleCaptions();
    else if (action.type === 'speed') setSpeed(stepSpeed(media.playbackRate, action.value));
    wake();
  }, { capture: true });

  media.volume = prefs.volume >= 0 && prefs.volume <= 1 ? prefs.volume : 1;
  media.muted = !!prefs.muted;
  media.src = src;
  setSpeed(SPEEDS.includes(prefs.speed) ? prefs.speed : 1);
  paintVolume(); paintTime();

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      abort.abort(); clearTimeout(idleTimer);
      if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
      media.pause(); dropSubtitles();
      media.removeAttribute('src'); media.load(); // lets go of the file and the decoder
      if (revokeSrc) URL.revokeObjectURL(src);
      host.innerHTML = '';
    },
  };
}
