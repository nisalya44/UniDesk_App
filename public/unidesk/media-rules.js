/**
 * media-rules.js
 * ---------------------------------------------------------------------------
 * Pure rules for the Media Library (local videos, images and online links).
 * No DOM, no storage - app.js owns those.
 *
 * Saved shape (state.media, plain small JSON - the files themselves are NOT in it):
 *   { id, title, caption, tags[], moduleId ('' = common library),
 *     type: 'image' | 'video' | 'audio',  source: 'local' | 'online',
 *     createdAt, updatedAt,
 *     local : fileName, mime, size, hasThumb, duration?, width?, height?
 *     online: url, provider ('youtube' | 'vimeo' | 'image' | 'video' | 'audio'), thumbUrl? }
 *
 * Big data lives in IndexedDB, next to the other uploads:
 *   <id>        the video / image file
 *   <id>-thumb  a small JPEG thumbnail (a few KB)
 */

// No size limit for adding media: files are stored by reference in the browser's file storage.
// Backups are zipped in memory, so files bigger than this stay on this computer only (see markLargeForBackup).
export const BACKUP_MEDIA_MAX = 250 * 1024 * 1024;        // 250 MB per file
export const THUMB_MAX = 360;                             // longest side of a thumbnail, px
export const THUMB_QUALITY = 0.82;
export const VIDEO_THUMB_TIMEOUT_MS = 8000;
export const MAX_TAGS = 12;
export const MAX_TAG_LENGTH = 24;
export const MAX_TITLE = 120;
export const MAX_CAPTION = 600;

const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp']);
const VIDEO_EXT = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXT = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'weba']);
const extOf = name => { const m = /\.([a-z0-9]+)$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; };

export const thumbBlobId = id => `${id}-thumb`;
/** Stored files that belong to an item (none for online items). */
export const mediaBlobIds = item => (item && item.source === 'local' && item.id != null ? [String(item.id), thumbBlobId(item.id)] : []);

export const formatSize = bytes => {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
};

export const formatDuration = seconds => {
  const s = Math.round(Number(seconds));
  if (!Number.isFinite(s) || s <= 0) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};

/* ---------- local files ---------- */

/** Is this a picture, a video or an audio file we accept? Returns { ok, type } or { ok:false, error }. */
export function classifyFile({ name = '', type = '', size = 0 } = {}) {
  const mime = String(type).toLowerCase(), ext = extOf(name);
  let kind = '';
  if (mime.startsWith('image/')) kind = 'image';
  else if (mime.startsWith('video/')) kind = 'video';
  else if (mime.startsWith('audio/')) kind = 'audio';
  else if (!mime && IMAGE_EXT.has(ext)) kind = 'image';
  else if (!mime && VIDEO_EXT.has(ext)) kind = 'video';
  else if (!mime && AUDIO_EXT.has(ext)) kind = 'audio';
  if (!kind) return { ok: false, error: `${name || 'This file'} is not a picture, a video or an audio file.` };
  if (mime === 'image/svg+xml' || ext === 'svg') return { ok: false, error: `${name} is an SVG drawing, which is not supported here.` };
  if (!(size > 0)) return { ok: false, error: `${name} is empty.` };
  return { ok: true, type: kind };
}

/** "Lecture_01-intro.mp4" -> "Lecture 01 intro" */
export function defaultTitle(fileName) {
  const base = String(fileName || '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return (base || 'Untitled').slice(0, MAX_TITLE);
}

/** Size that fits inside max x max, keeping the shape and never enlarging. */
export function fitSize(width, height, max = THUMB_MAX) {
  const w = Number(width), h = Number(height);
  if (!(w > 0) || !(h > 0)) return { width: max, height: Math.round(max * 9 / 16) };
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/* ---------- online links ---------- */

const PRIVATE_V4 = /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
/** Only real public host names - never this computer or the home network. */
export function isPublicHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan')) return false;
  if (h.includes(':')) return false;                                   // IPv6 literals
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return !PRIVATE_V4.test(h);
  return h.includes('.');
}

const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be']);
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

export const SUPPORTED_LINKS_HINT = 'YouTube, Vimeo, or a direct link to a picture (.jpg, .png, .gif, .webp…), video (.mp4, .webm…) or audio file (.mp3, .wav, .m4a…).';

/**
 * Understands a pasted web address. Returns
 *   { ok:true, provider, type, url, thumbUrl? }  or  { ok:false, error }.
 * Only https/http addresses on public hosts are accepted; the address is rebuilt
 * from its parts, so nothing else the person pasted is kept.
 */
export function parseOnlineUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, error: 'Paste a link first.' };
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`); } catch { return { ok: false, error: 'That does not look like a web address.' }; }
  if (!['https:', 'http:'].includes(u.protocol)) return { ok: false, error: 'Only http and https links are supported.' };
  if (u.username || u.password) return { ok: false, error: 'Links that contain a user name or password are not supported.' };
  if (!isPublicHost(u.hostname)) return { ok: false, error: 'That address points to this computer or a private network.' };
  const host = u.hostname.toLowerCase();

  if (YT_HOSTS.has(host)) {
    let id = '';
    if (host === 'youtu.be') id = u.pathname.split('/')[1] || '';
    else if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
    else { const m = /^\/(shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname); if (m) id = m[2]; }
    if (!YT_ID.test(id)) return { ok: false, error: 'That YouTube link has no video in it.' };
    return { ok: true, provider: 'youtube', type: 'video', url: `https://www.youtube.com/watch?v=${id}`, thumbUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  }
  if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
    const m = /\/(?:video\/)?(\d{5,12})(?:\/([0-9a-f]{6,12}))?\/?$/i.exec(u.pathname);
    if (!m) return { ok: false, error: 'That Vimeo link has no video in it.' };
    return { ok: true, provider: 'vimeo', type: 'video', url: `https://vimeo.com/${m[1]}${m[2] ? `/${m[2]}` : ''}` };
  }
  const ext = extOf(u.pathname);
  if (IMAGE_EXT.has(ext)) return { ok: true, provider: 'image', type: 'image', url: u.href, thumbUrl: u.href };
  if (VIDEO_EXT.has(ext)) return { ok: true, provider: 'video', type: 'video', url: u.href };
  if (AUDIO_EXT.has(ext)) return { ok: true, provider: 'audio', type: 'audio', url: u.href };
  return { ok: false, error: `Only ${SUPPORTED_LINKS_HINT}` };
}

export const PROVIDER_LABEL = { youtube: 'YouTube', vimeo: 'Vimeo', image: 'Image link', video: 'Video link', audio: 'Audio link' };

/** Nice default name for a link: its host and file name. */
export function defaultLinkTitle(parsed) {
  if (parsed.provider === 'youtube') return 'YouTube video';
  if (parsed.provider === 'vimeo') return 'Vimeo video';
  try { const u = new URL(parsed.url); return defaultTitle(decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.hostname)); } catch { return 'Online media'; }
}

/* ---------- text fields ---------- */

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max);

/** "Maths, #exam prep ,maths" -> ['Maths', 'exam prep']  (no repeats, trimmed, limited) */
export function normalizeTags(input) {
  const parts = Array.isArray(input) ? input : String(input ?? '').split(/[,\n;]/);
  const seen = new Set(), out = [];
  for (const part of parts) {
    const tag = clean(String(part).trim().replace(/^#+\s*/, ''), MAX_TAG_LENGTH);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key); out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** Result of the edit form -> safe values. Empty title falls back to `fallbackTitle`. */
export function cleanFields({ title, caption, tags, moduleId } = {}, fallbackTitle = 'Untitled') {
  return {
    title: clean(title, MAX_TITLE) || fallbackTitle,
    caption: clean(caption, MAX_CAPTION),
    tags: normalizeTags(tags),
    moduleId: moduleId ? String(moduleId) : '',
  };
}

/* ---------- building items ---------- */

export function makeLocalItem({ id, file, type, title, caption, tags, moduleId, hasThumb = false, duration, width, height, now = Date.now() }) {
  const item = {
    id, ...cleanFields({ title, caption, tags, moduleId }, defaultTitle(file.name)),
    type, source: 'local', createdAt: now, updatedAt: now,
    fileName: clean(file.name, 200), mime: String(file.type || ''), size: Number(file.size) || 0, hasThumb: !!hasThumb,
  };
  if (Number(duration) > 0 && Number.isFinite(Number(duration))) item.duration = Math.round(Number(duration) * 10) / 10;
  if (Number(width) > 0 && Number(height) > 0) { item.width = Math.round(width); item.height = Math.round(height); }
  return item;
}

export function makeOnlineItem({ id, parsed, title, caption, tags, moduleId, now = Date.now() }) {
  const item = {
    id, ...cleanFields({ title, caption, tags, moduleId }, defaultLinkTitle(parsed)),
    type: parsed.type, source: 'online', createdAt: now, updatedAt: now,
    url: parsed.url, provider: parsed.provider,
  };
  if (parsed.thumbUrl) item.thumbUrl = parsed.thumbUrl;
  return item;
}

/* ---------- browsing ---------- */

export const sortMedia = list => [...(Array.isArray(list) ? list : [])].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

/**
 * Search + filters. `moduleNameOf(id)` gives a module's name for searching.
 *   type:   'all' | 'image' | 'video' | 'audio'
 *   source: 'all' | 'local' | 'online'
 *   moduleId: 'all' | 'common' | <module id>
 *   tag: '' or one tag (case-insensitive)
 */
export function filterMedia(list, { query = '', type = 'all', source = 'all', moduleId = 'all', tag = '' } = {}, moduleNameOf = () => '') {
  const q = String(query).trim().toLowerCase(), t = String(tag).trim().toLowerCase();
  return sortMedia(list).filter(m => {
    if (type !== 'all' && m.type !== type) return false;
    if (source !== 'all' && m.source !== source) return false;
    if (moduleId === 'common' && m.moduleId) return false;
    if (moduleId !== 'all' && moduleId !== 'common' && m.moduleId !== moduleId) return false;
    if (t && !(m.tags || []).some(x => x.toLowerCase() === t)) return false;
    if (!q) return true;
    const hay = [m.title, m.caption, (m.tags || []).join(' '), m.fileName, m.url, PROVIDER_LABEL[m.provider], m.moduleId ? moduleNameOf(m.moduleId) : 'common library'].join(' ').toLowerCase();
    return q.split(/\s+/).every(word => hay.includes(word));
  });
}

/** [{ tag, count }] most used first - for the tag filter. */
export function tagCounts(list) {
  const counts = new Map();
  for (const m of Array.isArray(list) ? list : []) for (const tag of m.tags || []) {
    const key = tag.toLowerCase(), cur = counts.get(key);
    counts.set(key, { tag: cur?.tag || tag, count: (cur?.count || 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export const totalLocalBytes = list => (Array.isArray(list) ? list : []).reduce((n, m) => n + (m.source === 'local' ? Number(m.size) || 0 : 0), 0);

/** Items linked to a module that is being deleted go back to the common library. */
export const unlinkModule = (list, moduleId) => (Array.isArray(list) ? list : []).map(m => (m.moduleId === moduleId ? { ...m, moduleId: '' } : m));

/**
 * For a backup: local files above BACKUP_MEDIA_MAX are not packed into the zip.
 * Their items stay in the backup (title, caption, tags, thumbnail) with `outsideBackup: true`.
 * Returns { list, skipped }; the input list is not changed.
 */
export function markLargeForBackup(list, max = BACKUP_MEDIA_MAX) {
  const skipped = [];
  const out = (Array.isArray(list) ? list : []).map(m => {
    if (m.source === 'local' && Number(m.size) > max) { skipped.push(m); return { ...m, outsideBackup: true }; }
    if (m.outsideBackup) { const { outsideBackup, ...rest } = m; return rest; }
    return m;
  });
  return { list: out, skipped };
}
