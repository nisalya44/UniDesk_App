// Pure player rules: time, keys, settings, playlist, chapters. No DOM, no storage.

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const clampSpeed = v => (Number(v) > 0 ? clamp(Math.round(Number(v) * 100) / 100, 0.25, 4) : 1);
export const stepSpeed = (rate, dir) => (dir > 0 ? SPEEDS.find(s => s > rate + 0.001) ?? 4 : [...SPEEDS].reverse().find(s => s < rate - 0.001) ?? 0.25);

export function formatClock(seconds) {
  const s = Number.isFinite(Number(seconds)) ? Math.max(0, Math.floor(Number(seconds))) : 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** "90", "1:30", "1:02:03.5" -> seconds, or null. */
export function parseTimecode(text) {
  const parts = String(text ?? '').trim().split(':');
  if (parts.length > 3 || !parts.every(p => /^\d+(\.\d+)?$/.test(p))) return null;
  return parts.reduce((total, p) => total * 60 + Number(p), 0);
}

/* ---------- keyboard ---------- */

// [id, label, default keys]
export const COMMANDS = [
  ['toggle', 'Play / Pause', ['Space', 'K']],
  ['stop', 'Stop', ['S']],
  ['back5', 'Back (short)', ['ArrowLeft']],
  ['fwd5', 'Forward (short)', ['ArrowRight']],
  ['back30', 'Back (long)', ['Shift+ArrowLeft']],
  ['fwd30', 'Forward (long)', ['Shift+ArrowRight']],
  ['back10', 'Back (medium)', ['J']],
  ['fwd10', 'Forward (medium)', ['L']],
  ['volumeUp', 'Volume up', ['ArrowUp']],
  ['volumeDown', 'Volume down', ['ArrowDown']],
  ['mute', 'Mute', ['M']],
  ['fullscreen', 'Fullscreen', ['F', 'Alt+Enter']],
  ['start', 'Jump to beginning', ['Home']],
  ['end', 'Jump to end', ['End']],
  ['prevFrame', 'Previous frame', [',']],
  ['nextFrame', 'Next frame', ['.']],
  ['slower', 'Decrease speed', ['[']],
  ['faster', 'Increase speed', [']']],
  ['normalSpeed', 'Reset speed', ['Backspace']],
  ['subtitles', 'Subtitles on / off', ['C']],
  ['nextSubtitle', 'Next subtitle track', ['V']],
  ['subEarlier', 'Subtitle delay −', ['G']],
  ['subLater', 'Subtitle delay +', ['H']],
  ['nextAudio', 'Next audio track', ['A']],
  ['audioLater', 'Audio delay +', ['+', '=']],
  ['audioEarlier', 'Audio delay −', ['-']],
  ['pip', 'Picture-in-picture', ['P']],
  ['theater', 'Theater mode', ['T']],
  ['info', 'Video information', ['I', 'Ctrl+M']],
  ['controls', 'Show / hide controls', ['O']],
  ['bookmark', 'Add bookmark', ['B']],
  ['repeat', 'Change repeat mode', ['R']],
  ['next', 'Next in playlist', ['N']],
  ['previous', 'Previous in playlist', ['Shift+N']],
  ['open', 'Open a file', ['Ctrl+O']],
  ['screenshot', 'Capture screenshot', ['Ctrl+S']],
  ['settings', 'Player settings', ['Ctrl+,']],
];
export const DEFAULT_KEYS = Object.fromEntries(COMMANDS.map(([id, , keys]) => [id, keys]));

/** A key press as text: "Ctrl+S", "Shift+ArrowLeft", "Space", "+". '' for a lone modifier. */
export function comboOf({ key, ctrlKey, metaKey, altKey, shiftKey } = {}) {
  if (!key || ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(key)) return '';
  const name = key === ' ' ? 'Space' : key.length === 1 ? key.toUpperCase() : key;
  // For symbols such as "+" or "<" Shift is already part of the character.
  const useShift = shiftKey && (name.length > 1 || /[A-Z0-9]/.test(name));
  return [(ctrlKey || metaKey) && 'Ctrl', altKey && 'Alt', useShift && 'Shift', name].filter(Boolean).join('+');
}

export const commandFor = (combo, keys) => (combo ? Object.keys(keys).find(id => keys[id].includes(combo)) || null : null);

/** Keys given to more than one command, plus keys the player reserves. */
export const isReserved = combo => combo === 'Escape' || combo === 'Tab' || /^[0-9]$/.test(combo);
export function findConflicts(keys) {
  const owners = new Map();
  for (const [id, combos] of Object.entries(keys)) for (const c of combos) owners.set(c, [...(owners.get(c) || []), id]);
  return [...owners].filter(([, ids]) => ids.length > 1).map(([combo, ids]) => ({ combo, ids }));
}

/* ---------- settings ---------- */

export const DEFAULT_SETTINGS = {
  resume: 'ask', autoNext: true, pauseOnMinimize: false, hideDelay: 3, frameRate: 0,
  seekShort: 5, seekMedium: 10, seekLong: 30, defaultSpeed: 1, defaultVolume: 1, rememberVolume: true, volume: 1, muted: false,
  fit: 'fit', subtitlesOn: true,
  sub: { size: 100, font: 'sans-serif', color: '#ffffff', background: '#000000', backgroundOpacity: 60, position: 6, outline: true, shadow: false, encoding: 'auto' },
  gestures: { click: true, doubleClick: true, wheel: true, swipe: true },
  buttons: { stop: true, previous: true, skip: true, frame: false, loop: true, bookmark: true, screenshot: true, speed: true, subtitles: true, pip: true, mini: true, theater: true },
  keys: {},
};

/** Saved (possibly old or damaged) settings on top of the defaults. */
export function mergeSettings(saved) {
  const take = (base, value) => {
    const out = {};
    for (const [k, def] of Object.entries(base)) {
      const v = value?.[k];
      if (def && typeof def === 'object' && !Array.isArray(def)) out[k] = k === 'keys' ? {} : take(def, v);
      else out[k] = typeof v === typeof def && (typeof v !== 'number' || Number.isFinite(v)) ? v : def;
    }
    return out;
  };
  const out = take(DEFAULT_SETTINGS, saved);
  for (const [id] of Object.entries(DEFAULT_KEYS)) {
    const v = saved?.keys?.[id];
    if (Array.isArray(v)) out.keys[id] = v.filter(c => typeof c === 'string' && c && !isReserved(c));
  }
  return out;
}
export const keyMap = settings => ({ ...DEFAULT_KEYS, ...settings.keys });

/* ---------- playlist ---------- */

export const REPEATS = ['off', 'all', 'one'];

/** Index to play after `index`, or -1 to stop. `random` is injectable for tests. */
export function nextIndex(length, index, { dir = 1, repeat = 'off', shuffle = false, played = new Set(), auto = false, random = Math.random } = {}) {
  if (!length) return -1;
  if (auto && repeat === 'one') return index;
  if (shuffle && dir > 0) {
    let pool = [...Array(length).keys()].filter(i => i !== index && !played.has(i));
    if (!pool.length && (repeat === 'all' || !auto)) pool = [...Array(length).keys()].filter(i => i !== index);
    return pool.length ? pool[Math.floor(random() * pool.length)] : repeat === 'all' ? index : -1;
  }
  const to = index + dir;
  if (to >= 0 && to < length) return to;
  return repeat === 'all' ? (to + length) % length : -1;
}

export function moveItem(list, from, to) {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

export function sortPlaylist(list, by) {
  const value = { title: m => String(m.title || '').toLowerCase(), newest: m => -(m.createdAt || 0), oldest: m => m.createdAt || 0, duration: m => m.duration || 0, size: m => -(m.size || 0) }[by];
  return value ? [...list].sort((a, b) => { const x = value(a), y = value(b); return typeof x === 'string' ? x.localeCompare(y, undefined, { numeric: true }) : x - y; }) : list;
}

/* ---------- chapters, resume ---------- */

/** Lines such as "0:00 Intro" or "12:30 - Loops". */
export function parseChapters(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*(\d+(?::\d{1,2}){0,2}(?:\.\d+)?)\s*[-–|]?\s*(.*)$/.exec(line);
    const at = m && parseTimecode(m[1]);
    if (at != null) out.push({ at, title: m[2].trim().slice(0, 80) || 'Chapter' });
  }
  return out.sort((a, b) => a.at - b.at);
}
export const chaptersText = chapters => chapters.map(c => `${formatClock(c.at)} ${c.title}`).join('\n');
export const chapterAt = (chapters, time) => chapters.reduce((found, c, i) => (c.at <= time + 0.05 ? i : found), -1);

/** The intro / outro the person is inside, with where "Skip" should go. */
export function skipTarget(chapters, time, duration) {
  const i = chapterAt(chapters, time);
  if (i < 0) return null;
  const m = /\b(intro|opening|recap|outro|ending|credits)\b/i.exec(chapters[i].title);
  const to = chapters[i + 1]?.at ?? duration;
  return m && to - time > 1 ? { label: `Skip ${m[1].toLowerCase()}`, to } : null;
}

export const resumePoint = (position, duration) => (position > 10 && (!duration || position < duration * 0.95) ? position : 0);
