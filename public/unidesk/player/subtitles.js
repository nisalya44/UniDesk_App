// Reads SRT, VTT, ASS and SSA subtitles into [{ start, end, text }].

export const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
export const ENCODINGS = [['auto', 'Automatic'], ['utf-8', 'UTF-8'], ['utf-16le', 'UTF-16'], ['windows-1252', 'Western'], ['windows-1250', 'Central European'], ['windows-1251', 'Cyrillic'], ['windows-1256', 'Arabic']];

export function decodeSubtitle(buffer, encoding = 'auto') {
  const bytes = new Uint8Array(buffer);
  if (encoding !== 'auto') return new TextDecoder(encoding).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

const seconds = stamp => stamp.replace(',', '.').split(':').reduce((t, p) => t * 60 + Number(p), 0);
const plain = text => text.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();

function parseAss(body) {
  const cues = [];
  let fields = null;
  for (const line of body.split('\n')) {
    if (/^Format:/i.test(line) && /\bText\b/i.test(line)) fields = line.slice(7).split(',').map(f => f.trim().toLowerCase());
    if (!/^Dialogue:/i.test(line) || !fields) continue;
    const parts = line.slice(9).split(',');
    const at = name => parts[fields.indexOf(name)]?.trim() || '';
    const text = parts.slice(fields.indexOf('text')).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').replace(/\\h/g, ' ').trim();
    if (text) cues.push({ start: seconds(at('start')), end: seconds(at('end')), text });
  }
  return cues;
}

/** Styling inside ASS / SSA files is not reproduced, only the words and times. */
export function parseSubtitles(text) {
  const body = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  let cues = [];
  if (/^Dialogue:/im.test(body)) cues = parseAss(body);
  else for (const block of body.split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) continue;
    const m = /((?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[,.]\d{1,3})/.exec(lines[i]);
    const words = m && plain(lines.slice(i + 1).join('\n'));
    if (words) cues.push({ start: seconds(m[1]), end: seconds(m[2]), text: words });
  }
  return cues.filter(c => c.end > c.start).sort((a, b) => a.start - b.start);
}

/** Text to show at `time`. A positive delay shows subtitles later. */
export const textAt = (cues, time, delay = 0) => cues.filter(c => time >= c.start + delay && time < c.end + delay).map(c => c.text).join('\n');
