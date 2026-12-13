/**
 * audio-editor.js
 * ---------------------------------------------------------------------------
 * File playback (Web Audio, so a chosen section loops without gaps) and the
 * "Alarm sound" block inside the reminder form.
 */
import { normalizeAudio, clampSection, parseClock, formatClock, MIN_SECTION, MAX_REPEAT } from './alarm-audio.js';

export const MAX_TRACK_BYTES = 12 * 1024 * 1024;
const MAX_TRACK_SECONDS = 20 * 60;           // a decoded file is held in memory

/** Decode a blob. Throws when the file is damaged or the format is not supported. */
export async function decodeAudio(ctx, blob) {
  const buffer = await ctx.decodeAudioData(await blob.arrayBuffer());
  if (!(buffer.duration > 0)) throw new Error('Empty audio file');
  return buffer;
}

/** Play [start,end] of a decoded file `plays` times (Infinity = until stopped). */
export function playSection(ctx, buffer, { start = 0, end = 0, plays = 1, volume = 0.8, onEnd } = {}) {
  const section = clampSection(start, end, buffer.duration), length = section.end - section.start;
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  source.buffer = buffer; gain.gain.value = volume;
  source.connect(gain); gain.connect(ctx.destination);
  if (plays > 1) { source.loop = true; source.loopStart = section.start; source.loopEnd = section.end; }
  source.onended = () => { gain.disconnect(); onEnd?.(); };
  const at = ctx.currentTime + 0.02;
  if (plays === 1) source.start(at, section.start, length);
  else { source.start(at, section.start); if (Number.isFinite(plays)) source.stop(at + length * plays); }
  return { stop() { try { source.stop(); } catch (e) { /* already stopped */ } } };
}

/** Loudest sample per column, for the waveform picture. */
function peaks(buffer, columns) {
  const data = buffer.getChannelData(0), step = Math.max(1, Math.floor(data.length / columns));
  return Array.from({ length: columns }, (_, i) => {
    let max = 0;
    for (let j = i * step, stop = Math.min(data.length, j + step); j < stop; j += 16) max = Math.max(max, Math.abs(data[j]));
    return max;
  });
}

/**
 * Draw the sound settings into `root`.
 * @param {object} d  value, sounds() -> [{key,label,file}], load(key) -> Promise<Blob>, ctx(),
 *                    volume(), previewBuiltin(key) -> handle, importTrack(file) -> key|null,
 *                    removeTrack(key), esc(), onChange?(audio)
 *                    card: true = the Alarm sound card, which picks the sound itself
 * @returns {{getValue: () => {value?:object, error?:string}}}
 */
export function mountAudioEditor(root, d) {
  const a = normalizeAudio(d.value), { esc } = d;
  if (d.card && a.mode === 'app') a.mode = 'dismiss';
  const id = (name) => (d.card ? `aeCard${name}` : `ae${name}`);
  const changed = () => d.onChange?.(normalizeAudio(a));
  let buffer = null, wave = null, preview = null, loadId = 0, missing = false;

  root.innerHTML = `<label for="${id('Sound')}" data-ae="title">Alarm sound</label>
    <div class="ae-pick" data-ae="pick"><select id="${id('Sound')}" data-ae="sound"></select>
      <button type="button" class="button button-secondary" data-ae="import">Import…</button>
      <input type="file" data-ae="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac" hidden></div>
    <p class="ae-warn" data-ae="warn" role="alert" hidden></p>
    <small class="ae-len" data-ae="hint" hidden>Uses the sound and section chosen on the Alarm sound card.</small>
    <div data-ae="section" hidden>
      <div class="ae-wave"><canvas width="800" height="72" data-ae="canvas" aria-hidden="true"></canvas></div>
      <label class="ae-slide"><span>Start</span><input type="range" class="range" min="0" step="0.1" data-ae="startRange" aria-label="Section start"><input class="ae-time" data-ae="start" aria-label="Start time"></label>
      <label class="ae-slide"><span>End</span><input type="range" class="range" min="0" step="0.1" data-ae="endRange" aria-label="Section end"><input class="ae-time" data-ae="end" aria-label="End time"></label>
      <small class="ae-len" data-ae="len"></small>
    </div>
    <div class="ae-row"><button type="button" class="button button-secondary" data-ae="preview">▶ Preview</button>
      <button type="button" class="button button-quiet" data-ae="remove" hidden>Remove this track</button></div>
    <div class="ae-play"><div><label for="${id('Mode')}">Play</label><select id="${id('Mode')}" data-ae="mode">
        ${d.card ? '' : '<option value="app">Same as the Alarm sound card</option>'}<option value="dismiss">Loop until I dismiss it</option><option value="once">Once</option>
        <option value="repeat">A number of times</option><option value="until">Loop until a set time</option></select></div>
      <div data-ae="countBox"><label for="${id('Count')}">How many times</label><input id="${id('Count')}" type="number" min="1" max="${MAX_REPEAT}" data-ae="count" value="${a.count}"></div>
      <div data-ae="stopBox"><label for="${id('Stop')}">Stop at</label><input id="${id('Stop')}" type="time" data-ae="stop" value="${esc(a.stopTime)}"></div></div>`;

  const q = (k) => root.querySelector(`[data-ae="${k}"]`);
  if (d.card) { q('title').hidden = true; q('pick').hidden = true; }
  const current = () => d.sounds().find((s) => s.key === a.sound);
  const warn = (text) => { q('warn').textContent = text; q('warn').hidden = !text; };

  function stopPreview() {
    preview?.stop(); preview = null;
    if (q('preview')) q('preview').textContent = '▶ Preview';
  }

  function fillSounds() {
    const list = d.sounds();
    if (!list.some((s) => s.key === a.sound)) list.push({ key: a.sound, label: `${a.fileName || 'Saved track'} (missing)`, file: true });
    q('sound').innerHTML = list.map((s) => `<option value="${esc(s.key)}">${esc(s.label)}</option>`).join('');
    q('sound').value = a.sound;
  }

  function draw() {
    const c = q('canvas'), g = c.getContext('2d'), style = getComputedStyle(root);
    g.clearRect(0, 0, c.width, c.height);
    if (!wave) return;
    const s = clampSection(a.start, a.end, buffer.duration), top = Math.max(0.01, ...wave);
    wave.forEach((p, i) => {
      const t = (i / wave.length) * buffer.duration, h = Math.max(2, (p / top) * c.height);
      const inside = t >= s.start && t <= s.end;
      g.globalAlpha = inside ? 1 : 0.28;
      g.fillStyle = (inside ? style.getPropertyValue('--accent') : style.color) || '#8b9cf7';
      g.fillRect(i * 4, (c.height - h) / 2, 3, h);
    });
  }

  function showSection() {
    const s = clampSection(a.start, a.end, buffer.duration);
    for (const k of ['start', 'end']) {
      q(`${k}Range`).max = buffer.duration;
      q(`${k}Range`).value = s[k];
      q(k).value = formatClock(s[k]);
    }
    q('len').textContent = `Plays ${formatClock(s.end - s.start)} of ${formatClock(buffer.duration)}`;
    draw();
  }

  function setEdge(edge, value) {
    const s = clampSection(a.start, a.end, buffer.duration), gap = Math.min(MIN_SECTION, buffer.duration);
    if (edge === 'start') s.start = Math.min(Math.max(0, value), s.end - gap);
    else s.end = Math.max(Math.min(buffer.duration, value), s.start + gap);
    a.start = s.start; a.end = s.end;
    stopPreview(); showSection();
  }

  async function load() {
    const id = ++loadId, sound = current();
    stopPreview(); buffer = null; wave = null; missing = false; warn('');
    q('section').hidden = true;
    q('hint').hidden = d.card || a.sound !== 'default';
    q('remove').hidden = !a.sound.startsWith('track:');
    if (a.sound !== 'default' && sound && !sound.file) return;       // built-in tone
    if (a.sound === 'default') return;
    try {
      const decoded = await decodeAudio(d.ctx(), await d.load(a.sound));
      if (id !== loadId || !root.isConnected) return;
      buffer = decoded; wave = peaks(buffer, 200);
      a.fileName = sound.label;
      q('section').hidden = false; showSection();
    } catch (e) {
      if (id !== loadId) return;
      missing = true;
      warn('This file is missing or cannot be played. The reminder will ring with Chime until you choose another sound.');
    }
  }

  async function togglePreview() {
    if (preview) { stopPreview(); return; }
    const volume = d.volume();
    const mine = preview = { stop() {} };
    q('preview').textContent = '■ Stop';
    const done = () => { if (preview === mine || preview === handle) stopPreview(); };
    let handle = null;
    if (buffer) handle = playSection(d.ctx(), buffer, { start: a.start, end: a.end, volume, onEnd: done });
    else handle = await d.previewBuiltin(missing ? 'chime' : a.sound, done);
    if (preview !== mine) { handle.stop(); return; }
    preview = handle;
  }

  function syncMode() {
    q('countBox').hidden = a.mode !== 'repeat';
    q('stopBox').hidden = a.mode !== 'until';
  }

  root.addEventListener('input', (e) => {
    const k = e.target.dataset.ae;
    if (k === 'startRange') setEdge('start', Number(e.target.value));
    if (k === 'endRange') setEdge('end', Number(e.target.value));
  });
  root.addEventListener('change', async (e) => {
    const k = e.target.dataset.ae;
    if (k === 'count') a.count = Number(e.target.value);
    if (k === 'stop') a.stopTime = e.target.value;
    if (k === 'sound') { a.sound = e.target.value; a.start = 0; a.end = 0; a.fileName = ''; load(); }
    if (k === 'mode') { a.mode = e.target.value; syncMode(); }
    if (k === 'start' || k === 'end') { const t = parseClock(e.target.value); if (t === null) showSection(); else setEdge(k, t); }
    if (['mode', 'count', 'stop', 'start', 'end', 'startRange', 'endRange'].includes(k)) changed();
    if (k === 'file') {
      const file = e.target.files[0]; e.target.value = '';
      const key = file && await d.importTrack(file);
      if (key && root.isConnected) { a.sound = key; a.start = 0; a.end = 0; fillSounds(); load(); }
    }
  });
  let armed = 0;
  root.addEventListener('click', async (e) => {
    const k = e.target.dataset.ae;
    if (k === 'import') q('file').click();
    if (k === 'preview') togglePreview();
    if (k === 'remove') {
      if (Date.now() - armed > 4000) { armed = Date.now(); e.target.textContent = 'Click again to remove'; return; }
      e.target.textContent = 'Remove this track';
      await d.removeTrack(a.sound);
      a.sound = 'default'; a.start = 0; a.end = 0; a.fileName = ''; fillSounds(); load();
    }
  });

  // The form can be closed by Cancel, ×, Escape or Save: stop the preview in every case.
  const watch = setInterval(() => { if (!root.isConnected) { stopPreview(); clearInterval(watch); } }, 200);

  fillSounds(); q('mode').value = a.mode; syncMode(); load();

  return {
    getValue() {
      for (const k of ['start', 'end']) { const t = parseClock(q(k).value); if (buffer && t !== null && q(k).value !== formatClock(a[k] || (k === 'end' ? buffer.duration : 0))) setEdge(k, t); }
      a.count = Math.round(Number(q('count').value));
      a.stopTime = q('stop').value;
      if (a.mode === 'repeat' && !(a.count >= 1 && a.count <= MAX_REPEAT)) return { error: `Choose between 1 and ${MAX_REPEAT} plays.` };
      if (a.mode === 'until' && !a.stopTime) return { error: 'Choose the time the sound should stop.' };
      return { value: a.sound === 'default' && a.mode === 'app' ? null : normalizeAudio(a) };
    },
  };
}
