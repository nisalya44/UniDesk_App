// The side panel: playlist, settings tabs, bookmarks, information. Builds HTML only.

import { COMMANDS, SPEEDS, formatClock, findConflicts, keyMap, chaptersText } from './rules.js';
import { ENCODINGS } from './subtitles.js';
import { EQ_BANDS, EQ_PRESETS } from './audio.js';

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const TABS = [['playlist', 'Playlist'], ['playback', 'Playback'], ['video', 'Video'], ['audio', 'Audio'], ['subtitles', 'Subtitles'], ['marks', 'Bookmarks'], ['info', 'Info'], ['keys', 'Shortcuts'], ['more', 'Controls']];

const opts = (list, value) => list.map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(label)}</option>`).join('');
const row = (label, control) => `<label class="xp-field"><span>${label}</span>${control}</label>`;
const select = (bind, list, value) => `<select data-bind="${bind}">${opts(list, value)}</select>`;
const check = (bind, label, value) => `<label class="xp-check"><input type="checkbox" data-bind="${bind}" ${value ? 'checked' : ''}> ${label}</label>`;
const range = (bind, label, min, max, step, value, unit = '') => row(`${label} <b data-out="${bind}">${value}${unit}</b>`, `<input type="range" data-bind="${bind}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${value}">`);
const number = (bind, label, min, max, step, value) => row(label, `<input type="number" data-bind="${bind}" min="${min}" max="${max}" step="${step}" value="${value}">`);
const button = (act, label, on = false, arg = '') => `<button type="button" class="xp-chip ${on ? 'on' : ''}" data-act="${act}" ${arg === '' ? '' : `data-arg="${esc(arg)}"`} aria-pressed="${on}">${label}</button>`;
const group = (...items) => `<div class="xp-group">${items.join('')}</div>`;
const note = text => `<p class="xp-note">${text}</p>`;
const head = text => `<h4>${text}</h4>`;

const views = {
  playlist(s) {
    const items = s.list.map((m, i) => `<li draggable="true" data-index="${i}" class="${i === s.index ? 'on' : ''}">
      <button type="button" data-act="playIndex" data-arg="${i}"><span>${m.type === 'audio' ? '♪' : '▶'}</span><em>${esc(m.title)}</em><small>${m.duration ? formatClock(m.duration) : ''}</small></button>
      <button type="button" data-act="up" data-arg="${i}" aria-label="Move up">↑</button><button type="button" data-act="removeItem" data-arg="${i}" aria-label="Remove from playlist">×</button></li>`).join('');
    const recent = s.history.slice(0, 15).map(h => {
      const i = s.list.findIndex(m => m.id === h.id);
      return `<li class="xp-recent">${i < 0 ? `<em>${esc(h.title)}</em>` : `<button type="button" data-act="playIndex" data-arg="${i}"><em>${esc(h.title)}</em></button>`}<small>${new Date(h.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</small></li>`;
    }).join('');
    return `${group(button('shuffle', 'Shuffle', s.shuffle), button('repeat', `Repeat: ${s.repeat}`, s.repeat !== 'off'), button('openFile', 'Open file'))}
      ${row('Sort by', `<select data-act-change="sort">${opts([['', 'Current order'], ['title', 'Name'], ['newest', 'Newest'], ['oldest', 'Oldest'], ['duration', 'Length'], ['size', 'Largest']], '')}</select>`)}
      <ol class="xp-list">${items || '<li>The playlist is empty.</li>'}</ol>
      ${group(button('clearList', 'Clear playlist'), button('restoreList', 'Restore all'))}
      ${note('Drag to reorder. Removing here never deletes anything from your Media Library.')}
      ${head('Recently played')}<ul class="xp-list">${recent || '<li>Nothing yet.</li>'}</ul>${group(button('clearHistory', 'Clear history'))}`;
  },
  playback(s) {
    const t = s.settings;
    return `${head('Speed')}${group(...SPEEDS.map(v => button('setSpeed', `${v}×`, s.speed === v, v)))}
      ${row('Custom speed (0.25–4)', `<input type="number" data-act-change="setSpeed" min="0.25" max="4" step="0.05" value="${s.speed}">`)}
      ${group(button('slow', 'Slow motion', s.speed === 0.25))}
      ${head('Skip')}${group(...[5, 10, 15, 30].map(n => button('seekBy', `−${n}s`, false, -n)), ...[5, 10, 15, 30].map(n => button('seekBy', `+${n}s`, false, n)))}
      ${group(button('prevFrame', '◂ Frame'), button('nextFrame', 'Frame ▸'), button('start', 'Beginning'), button('end', 'End'))}
      ${row('Go to time', '<input type="text" data-act-change="goTo" placeholder="1:23 or 1:02:03">')}
      ${head('Repeat')}${group(button('repeat', `Repeat: ${s.repeat}`, s.repeat !== 'off'), button('setA', s.a == null ? 'Set A' : `A ${formatClock(s.a)}`, s.a != null), button('setB', s.b == null ? 'Set B' : `B ${formatClock(s.b)}`, s.b != null), button('clearAB', 'Clear A-B'))}
      ${head('Sleep timer')}${group(...[[0, 'Off'], [15, '15 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], ['end', 'End of this one']].map(([v, l]) => button('sleep', l, s.sleep === v, v)))}
      ${head('Preferences')}
      ${row('Resume where I left off', select('resume', [['ask', 'Ask me'], ['always', 'Always'], ['never', 'Never']], t.resume))}
      ${row('Default speed', select('defaultSpeed', SPEEDS.map(v => [v, `${v}×`]), t.defaultSpeed))}
      ${number('seekShort', 'Short skip (← →), seconds', 1, 600, 1, t.seekShort)}
      ${number('seekMedium', 'Medium skip (J L), seconds', 1, 600, 1, t.seekMedium)}
      ${number('seekLong', 'Long skip (Shift ← →), seconds', 1, 600, 1, t.seekLong)}
      ${check('autoNext', 'Play the next item automatically', t.autoNext)}
      ${check('pauseOnMinimize', 'Pause when UniDesk is minimised or hidden', t.pauseOnMinimize)}`;
  },
  video(s) {
    if (!s.isVideo) return note('This is an audio file, so there is no picture to adjust.');
    const v = s.view;
    return `${head('Quality')}${note(`${s.info.width ? `Original ${s.info.width}×${s.info.height}` : 'Original'}. A file or direct link holds one version, so there are no other qualities to choose.`)}
      ${head('Window')}${group(button('fullscreen', 'Fullscreen (borderless)', s.fullscreen), button('theater', 'Theater', s.mode === 'theater'), button('mini', 'Mini player', s.mode === 'mini'), button('pip', 'Picture-in-picture', s.pip), s.desktop ? button('onTop', 'Always on top', s.onTop) : '')}
      ${head('Size and shape')}${group(...[['fit', 'Fit'], ['fill', 'Fill'], ['original', 'Original size'], ['16:9', '16:9'], ['4:3', '4:3'], ['21:9', '21:9'], ['1:1', '1:1']].map(([k, l]) => button('fit', l, v.fit === k, k)))}
      ${range('view.zoom', 'Zoom', 1, 4, 0.1, v.zoom, '×')}${note('When zoomed in, drag the picture to move around.')}
      ${group(button('rotate', `Rotate (${v.rotate}°)`, v.rotate !== 0), button('flipH', 'Flip horizontal', v.flipH), button('flipV', 'Flip vertical', v.flipV))}
      ${head('Picture')}${range('view.brightness', 'Brightness', 50, 200, 5, v.brightness, '%')}${range('view.contrast', 'Contrast', 50, 200, 5, v.contrast, '%')}${range('view.saturation', 'Saturation', 0, 200, 5, v.saturation, '%')}${range('view.gamma', 'Gamma', 0.5, 2.5, 0.1, v.gamma)}
      ${group(...[['none', 'No filter'], ['grayscale(1)', 'Black & white'], ['sepia(0.8)', 'Sepia'], ['invert(1) hue-rotate(180deg)', 'Invert'], ['sepia(0.3) saturate(1.2)', 'Warm']].map(([k, l]) => button('filter', l, v.filter === k, k)))}
      ${group(button('resetView', 'Reset picture'), button('screenshot', 'Capture screenshot'))}`;
  },
  audio(s) {
    const a = s.audio, t = s.settings;
    const tracks = s.audioTracks.length > 1 ? `${head('Audio track')}${group(...s.audioTracks.map((x, i) => button('audioTrack', esc(x.label), x.on, i)))}` : note('This file has one audio track.');
    const fx = !s.canProcess ? note('Boost, equalizer, channels, delay and normalization work with files on this computer, not online links.') : `
      ${range('audio.boost', 'Volume boost', 1, 3, 0.1, a.boost, '×')}
      ${check('audio.normalize', 'Normalize loudness (compressor)', a.normalize)}
      ${row('Channels', select('audio.channel', [['stereo', 'Stereo'], ['left', 'Left only'], ['right', 'Right only']], a.channel))}
      ${range('audio.delay', 'Audio delay', 0, 3, 0.05, a.delay, 's')}${note('Audio can be made later, not earlier.')}
      ${head('Tone and equalizer')}${group(...Object.keys(EQ_PRESETS).map(name => button('eqPreset', name, false, name)))}
      ${range('audio.bass', 'Bass', -12, 12, 1, a.bass, ' dB')}${range('audio.treble', 'Treble', -12, 12, 1, a.treble, ' dB')}
      ${EQ_BANDS.map((hz, i) => range(`audio.eq.${i}`, hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`, -12, 12, 1, a.eq[i], ' dB')).join('')}
      ${group(button('resetAudio', 'Reset audio'))}`;
    const devices = s.devices.length > 1 ? row('Output device', `<select data-act-change="device">${opts(s.devices, s.device)}</select>`) : '';
    return `${tracks}${devices}${fx}${head('Defaults')}${range('defaultVolume', 'Default volume', 0, 1, 0.05, t.defaultVolume)}${check('rememberVolume', 'Remember my last volume instead', t.rememberVolume)}`;
  },
  subtitles(s) {
    const t = s.settings.sub;
    return `${group(button('loadSubs', 'Load subtitle file'), button('subtitles', 'Show subtitles', s.track >= 0))}
      ${s.tracks.length ? `${head('Tracks')}${group(button('track', 'Off', s.track < 0, -1), ...s.tracks.map((x, i) => button('track', esc(x.name), s.track === i, i)), button('removeTrack', 'Remove current'))}` : note('SRT, VTT, ASS and SSA files. Subtitles stored inside a video file cannot be read. ASS / SSA styling is not reproduced.')}
      ${range('subDelay', 'Delay (positive = later)', -10, 10, 0.1, s.subDelay, 's')}
      ${row('Text encoding', select('sub.encoding', ENCODINGS, t.encoding))}
      ${head('Appearance')}${range('sub.size', 'Size', 50, 250, 10, t.size, '%')}
      ${row('Font', select('sub.font', [['sans-serif', 'Sans serif'], ['serif', 'Serif'], ['monospace', 'Monospace'], ['cursive', 'Handwriting']], t.font))}
      ${row('Text colour', `<input type="color" data-bind="sub.color" value="${t.color}">`)}
      ${row('Background colour', `<input type="color" data-bind="sub.background" value="${t.background}">`)}
      ${range('sub.backgroundOpacity', 'Background strength', 0, 100, 5, t.backgroundOpacity, '%')}
      ${range('sub.position', 'Height from bottom', 0, 85, 1, t.position, '%')}
      ${check('sub.outline', 'Outline', t.outline)}${check('sub.shadow', 'Shadow', t.shadow)}
      ${check('subtitlesOn', 'Turn subtitles on by default', s.settings.subtitlesOn)}`;
  },
  marks(s) {
    const marks = s.bookmarks.map((b, i) => `<li><button type="button" data-act="seekTo" data-arg="${b.at}"><span>${formatClock(b.at)}</span></button><input type="text" data-act-change="renameMark" data-arg="${i}" value="${esc(b.title)}" aria-label="Bookmark name" maxlength="80"><button type="button" data-act="removeMark" data-arg="${i}" aria-label="Delete bookmark">×</button></li>`).join('');
    const chapters = s.chapters.map(c => `<li><button type="button" data-act="seekTo" data-arg="${c.at}"><span>${formatClock(c.at)}</span><em>${esc(c.title)}</em></button></li>`).join('');
    return `${head('Bookmarks')}${group(button('bookmark', 'Add bookmark here'))}<ul class="xp-list">${marks || '<li>No bookmarks yet.</li>'}</ul>
      ${head('Chapters')}<ul class="xp-list">${chapters}</ul>
      ${group(button('prevChapter', 'Previous chapter'), button('nextChapter', 'Next chapter'))}
      <textarea data-act-change="chapters" rows="6" placeholder="0:00 Intro&#10;1:30 Variables&#10;12:00 Outro" aria-label="Chapter list">${esc(chaptersText(s.chapters))}</textarea>
      ${note('One per line: time then name. Chapters named Intro, Recap, Outro or Credits get a Skip button.')}`;
  },
  info: () => '<dl class="xp-info" data-info></dl>',
  keys(s) {
    const keys = keyMap(s.settings), clashes = findConflicts(keys);
    const rows = COMMANDS.map(([id, label]) => `<li><em>${label}</em>${(keys[id] || []).map(c => `<button type="button" class="xp-key ${clashes.some(x => x.combo === c) ? 'clash' : ''}" data-act="removeKey" data-arg="${esc(`${id}|${c}`)}" title="Remove">${esc(c)} ×</button>`).join('')}<button type="button" class="xp-key" data-act="addKey" data-arg="${id}">${s.capturing === id ? 'Press a key…' : '+'}</button></li>`).join('');
    return `${clashes.length ? `<p class="xp-note xp-warn">Some keys do two things: ${clashes.map(c => esc(c.combo)).join(', ')}. Only the first action runs.</p>` : ''}
      <ul class="xp-list xp-keys">${rows}</ul>${note('Fixed: 0–9 jump to 0–90%, Esc goes back.')}${group(button('resetKeys', 'Reset shortcuts'))}`;
  },
  more(s) {
    const t = s.settings, names = { stop: 'Stop', previous: 'Previous / next', skip: 'Skip back / forward', frame: 'Frame step', loop: 'Repeat and A-B', bookmark: 'Bookmark', screenshot: 'Screenshot', speed: 'Speed', subtitles: 'Subtitles', pip: 'Picture-in-picture', mini: 'Mini player', theater: 'Theater mode' };
    return `${head('Buttons on the control bar')}${Object.entries(names).map(([k, l]) => check(`buttons.${k}`, l, t.buttons[k])).join('')}
      ${range('hideDelay', 'Hide controls after', 1, 10, 1, t.hideDelay, 's')}${group(button('controls', 'Hide / show controls'))}
      ${head('Mouse and touch gestures')}${check('gestures.click', 'Click to play / pause', t.gestures.click)}${check('gestures.doubleClick', 'Double-click: sides skip, middle fullscreen', t.gestures.doubleClick)}${check('gestures.wheel', 'Mouse wheel changes volume', t.gestures.wheel)}${check('gestures.swipe', 'Drag sideways to seek', t.gestures.swipe)}
      ${head('Frame stepping')}${number('frameRate', 'Frames per second (0 = detect)', 0, 240, 0.001, t.frameRate)}
      ${head('Reset')}${group(button('resetAll', 'Reset all player settings'))}`;
  },
};

export const renderPanel = (tab, state) => (views[tab] || views.playback)(state);
