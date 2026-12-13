// Media Library: file checks, safe link parsing, tags, search/filter, items and backup / undo hooks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyFile, parseOnlineUrl, isPublicHost, normalizeTags, cleanFields, makeLocalItem, makeOnlineItem, filterMedia, tagCounts, fitSize, formatSize, formatDuration, defaultTitle, mediaBlobIds, thumbBlobId, unlinkModule, totalLocalBytes, MAX_TAGS, markLargeForBackup, BACKUP_MEDIA_MAX } from '../public/unidesk/media-rules.js';
import { blobOwners, SECTIONS } from '../public/unidesk/backup-sections.js';
import { snapshotOf, diffSnapshots, applyChanges, labelFor } from '../public/unidesk/undo-rules.js';
import { ACTIVITY_SECTIONS } from '../public/unidesk/activity-rules.js';

test('pictures and videos are accepted, other files and SVG are not', () => {
  assert.deepEqual(classifyFile({ name: 'a.png', type: 'image/png', size: 10 }), { ok: true, type: 'image' });
  assert.deepEqual(classifyFile({ name: 'lec.mp4', type: 'video/mp4', size: 10 }), { ok: true, type: 'video' });
  assert.deepEqual(classifyFile({ name: 'lec.MOV', type: '', size: 10 }), { ok: true, type: 'video' });
  assert.equal(classifyFile({ name: 'notes.pdf', type: 'application/pdf', size: 10 }).ok, false);
  assert.equal(classifyFile({ name: 'logo.svg', type: 'image/svg+xml', size: 10 }).ok, false);
  assert.equal(classifyFile({ name: 'empty.jpg', type: 'image/jpeg', size: 0 }).ok, false);
});

test('there is no size limit for adding pictures or videos', () => {
  assert.deepEqual(classifyFile({ name: 'movie.mp4', type: 'video/mp4', size: 8 * 1024 ** 3 }), { ok: true, type: 'video' });
  assert.deepEqual(classifyFile({ name: 'huge.png', type: 'image/png', size: 900 * 1024 * 1024 }), { ok: true, type: 'image' });
});

test('very large local files stay out of backups but their items are kept', () => {
  const small = { id: 's', source: 'local', size: 1000, title: 'Small' };
  const big = { id: 'b', source: 'local', size: BACKUP_MEDIA_MAX + 1, title: 'Movie', hasThumb: true };
  const link = { id: 'l', source: 'online', title: 'Link' };
  const { list, skipped } = markLargeForBackup([small, big, link]);
  assert.deepEqual(skipped.map(m => m.id), ['b']);
  assert.equal(list.find(m => m.id === 'b').outsideBackup, true);
  assert.equal(list.find(m => m.id === 's').outsideBackup, undefined);
  assert.equal(big.outsideBackup, undefined);                           // input untouched
  assert.equal(markLargeForBackup([{ ...big, size: 10, outsideBackup: true }]).list[0].outsideBackup, undefined);   // flag clears when it fits
  assert.deepEqual(markLargeForBackup(undefined), { list: [], skipped: [] });
  assert.equal(markLargeForBackup([{ id: 'x', source: 'local', size: BACKUP_MEDIA_MAX }]).skipped.length, 0);
});

test('audio files and audio links are accepted', () => {
  assert.deepEqual(classifyFile({ name: 'talk.mp3', type: 'audio/mpeg', size: 10 }), { ok: true, type: 'audio' });
  assert.deepEqual(classifyFile({ name: 'voice.M4A', type: '', size: 10 }), { ok: true, type: 'audio' });
  assert.deepEqual(classifyFile({ name: 'song.ogg', type: '', size: 10 }), { ok: true, type: 'audio' });
  assert.equal(classifyFile({ name: 'clip.ogv', type: '', size: 10 }).type, 'video');
  assert.equal(classifyFile({ name: 'x.txt', type: 'text/plain', size: 10 }).ok, false);
  const link = parseOnlineUrl('https://cdn.example.org/podcast/ep1.MP3?x=1');
  assert.equal(link.ok, true); assert.equal(link.provider, 'audio'); assert.equal(link.type, 'audio'); assert.equal(link.thumbUrl, undefined);
  const item = makeLocalItem({ id: 'au', file: { name: 'Lecture_audio.mp3', type: 'audio/mpeg', size: 4e6 }, type: 'audio', duration: 125.55, now: 1 });
  assert.equal(item.title, 'Lecture audio'); assert.equal(item.duration, 125.6); assert.equal(item.hasThumb, false);
  assert.deepEqual(filterMedia([item, ...library()], { type: 'audio' }).map(m => m.id), ['au']);
  assert.equal(makeOnlineItem({ id: 'o', parsed: link, now: 2 }).title, 'ep1');
  assert.equal(formatDuration(item.duration), '2:06');
});

test('YouTube links in every common shape become one clean address with a thumbnail', () => {
  for (const url of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'youtu.be/dQw4w9WgXcQ?si=abc', 'https://m.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ']) {
    const r = parseOnlineUrl(url);
    assert.equal(r.ok, true, url);
    assert.equal(r.provider, 'youtube');
    assert.equal(r.url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(r.thumbUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  }
  assert.equal(parseOnlineUrl('https://www.youtube.com/watch?v=short').ok, false);
  assert.equal(parseOnlineUrl('https://www.youtube.com/').ok, false);
});

test('Vimeo, direct picture and direct video links are understood', () => {
  assert.deepEqual(parseOnlineUrl('https://vimeo.com/123456789'), { ok: true, provider: 'vimeo', type: 'video', url: 'https://vimeo.com/123456789' });
  assert.equal(parseOnlineUrl('https://player.vimeo.com/video/123456789').url, 'https://vimeo.com/123456789');
  const img = parseOnlineUrl('https://example.com/pics/cat.JPG?x=1');
  assert.equal(img.provider, 'image'); assert.equal(img.type, 'image'); assert.equal(img.thumbUrl, img.url);
  const vid = parseOnlineUrl('https://cdn.example.org/lecture.mp4');
  assert.equal(vid.provider, 'video'); assert.equal(vid.thumbUrl, undefined);
});

test('unsupported, unsafe and private addresses are refused', () => {
  for (const bad of ['', 'not a url at all', 'javascript:alert(1)', 'file:///C:/secret.png', 'ftp://example.com/a.png', 'https://user:pw@example.com/a.png', 'http://localhost:27843/a.png', 'http://127.0.0.1/a.png', 'http://192.168.1.5/a.mp4', 'http://10.0.0.2/a.jpg', 'http://[::1]/a.jpg', 'https://intranet/a.jpg', 'https://example.com/page.html', 'https://example.com/']) {
    assert.equal(parseOnlineUrl(bad).ok, false, bad);
  }
  assert.equal(isPublicHost('example.com'), true);
  assert.equal(isPublicHost('8.8.8.8'), true);
  assert.equal(isPublicHost('172.20.0.1'), false);
  assert.equal(isPublicHost('printer.local'), false);
});

test('tags are trimmed, de-duplicated and limited', () => {
  assert.deepEqual(normalizeTags(' Maths, #exam prep ,maths;; ,Lab\nlab '), ['Maths', 'exam prep', 'Lab']);
  assert.deepEqual(normalizeTags(['a', 'A', ' b ']), ['a', 'b']);
  assert.equal(normalizeTags(Array.from({ length: 30 }, (_, i) => `t${i}`)).length, MAX_TAGS);
  assert.ok(normalizeTags('x'.repeat(100))[0].length <= 24);
  assert.deepEqual(normalizeTags(null), []);
});

test('form fields are cleaned and an empty title falls back', () => {
  const f = cleanFields({ title: '   ', caption: '  hello \u0007 there ', tags: 'a,b', moduleId: 'm1' }, 'Fallback');
  assert.deepEqual(f, { title: 'Fallback', caption: 'hello there', tags: ['a', 'b'], moduleId: 'm1' });
  assert.equal(cleanFields({ title: 't'.repeat(500) }).title.length, 120);
  assert.equal(cleanFields({}).moduleId, '');
});

test('a local item keeps only small details, never the file', () => {
  const item = makeLocalItem({ id: 'v1', file: { name: 'Lecture_01-intro.mp4', type: 'video/mp4', size: 5e8 }, type: 'video', tags: 'intro', moduleId: '', hasThumb: true, duration: 61.234, width: 1920, height: 1080, now: 5 });
  assert.equal(item.title, 'Lecture 01 intro');
  assert.equal(item.source, 'local'); assert.equal(item.size, 5e8); assert.equal(item.duration, 61.2); assert.equal(item.moduleId, '');
  assert.ok(JSON.stringify(item).length < 600);
  assert.deepEqual(mediaBlobIds(item), ['v1', 'v1-thumb']);
  assert.equal(thumbBlobId('v1'), 'v1-thumb');
  const online = makeOnlineItem({ id: 'o1', parsed: parseOnlineUrl('youtu.be/dQw4w9WgXcQ'), now: 6 });
  assert.equal(online.title, 'YouTube video'); assert.deepEqual(mediaBlobIds(online), []);
  assert.equal(online.thumbUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
});

const library = () => [
  makeLocalItem({ id: 'a', file: { name: 'diagram.png', type: 'image/png', size: 100 }, type: 'image', title: 'ER diagram', tags: 'database, exam', moduleId: 'm1', now: 1 }),
  makeLocalItem({ id: 'b', file: { name: 'lab.mp4', type: 'video/mp4', size: 900 }, type: 'video', title: 'Lab demo', caption: 'Soldering basics', tags: 'lab', moduleId: '', now: 3 }),
  makeOnlineItem({ id: 'c', parsed: parseOnlineUrl('youtu.be/dQw4w9WgXcQ'), title: 'Intro lecture', tags: 'database', moduleId: 'm1', now: 2 }),
];
const names = { m1: 'Databases' };

test('search looks at title, caption, tags, module and provider; newest first', () => {
  const run = f => filterMedia(library(), f, id => names[id]).map(m => m.id);
  assert.deepEqual(run({}), ['b', 'c', 'a']);
  assert.deepEqual(run({ query: 'soldering' }), ['b']);
  assert.deepEqual(run({ query: 'databases' }), ['c', 'a']);
  assert.deepEqual(run({ query: 'youtube' }), ['c']);
  assert.deepEqual(run({ query: 'common library' }), ['b']);
  assert.deepEqual(run({ query: 'er exam' }), ['a']);
  assert.deepEqual(run({ query: 'zzz' }), []);
});

test('type, source, module and tag filters combine', () => {
  const run = f => filterMedia(library(), f, id => names[id]).map(m => m.id);
  assert.deepEqual(run({ type: 'video' }), ['b', 'c']);
  assert.deepEqual(run({ type: 'video', source: 'online' }), ['c']);
  assert.deepEqual(run({ source: 'local' }), ['b', 'a']);
  assert.deepEqual(run({ moduleId: 'common' }), ['b']);
  assert.deepEqual(run({ moduleId: 'm1' }), ['c', 'a']);
  assert.deepEqual(run({ tag: 'DATABASE' }), ['c', 'a']);
  assert.deepEqual(run({ moduleId: 'm1', tag: 'exam' }), ['a']);
  assert.deepEqual(tagCounts(library()).map(t => `${t.tag}:${t.count}`), ['database:2', 'exam:1', 'lab:1']);
});

test('thumbnails keep their shape and are never enlarged', () => {
  assert.deepEqual(fitSize(1920, 1080, 360), { width: 360, height: 203 });
  assert.deepEqual(fitSize(1080, 1920, 360), { width: 203, height: 360 });
  assert.deepEqual(fitSize(100, 50, 360), { width: 100, height: 50 });
  assert.equal(fitSize(0, 0, 360).width, 360);
});

test('sizes and durations read nicely', () => {
  assert.equal(formatSize(512), '512 B'); assert.equal(formatSize(1536), '1.5 KB'); assert.equal(formatSize(5 * 1024 * 1024), '5.0 MB'); assert.equal(formatSize(3 * 1024 ** 3), '3.0 GB');
  assert.equal(formatDuration(75), '1:15'); assert.equal(formatDuration(3725), '1:02:05'); assert.equal(formatDuration(0), '');
  assert.equal(defaultTitle('my_photo-1.final.JPG'), 'my photo 1 final');
  assert.equal(totalLocalBytes(library()), 1000);
});

test('deleting a module sends its media back to the common library', () => {
  const out = unlinkModule(library(), 'm1');
  assert.deepEqual(out.map(m => m.moduleId), ['', '', '']);
  assert.equal(library()[0].moduleId, 'm1');
});

test('backups know which stored files belong to the media section', () => {
  const owners = blobOwners({ media: library() });
  assert.equal(owners.get('a'), 'media'); assert.equal(owners.get('a-thumb'), 'media');
  assert.equal(owners.has('c'), false);
  assert.ok(SECTIONS.some(s => s.id === 'media'));
});

test('media can be undone and its files are tracked for Undo', () => {
  const before = { media: library() }, after = { media: library().slice(1) };
  const changes = diffSnapshots(snapshotOf(before), snapshotOf(after));
  assert.deepEqual(changes[0].blobs.sort(), ['a', 'a-thumb']);
  assert.match(labelFor(changes), /Delete resource|Delete media/);
  const live = structuredClone(after);
  applyChanges(live, changes, 'undo');
  assert.deepEqual(live, before);
});

test('History and notification switches include the media section', () => {
  assert.ok(ACTIVITY_SECTIONS.some(s => s.key === 'media'));
});
