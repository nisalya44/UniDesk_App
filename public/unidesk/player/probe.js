// Reads codec, frame rate and audio details from MP4 / MOV and WebM / MKV headers.
// Anything the file does not state is simply left out.

const CODEC_NAMES = {
  avc1: 'H.264', avc3: 'H.264', hvc1: 'H.265 (HEVC)', hev1: 'H.265 (HEVC)', av01: 'AV1', vp09: 'VP9', vp08: 'VP8', mp4v: 'MPEG-4',
  mp4a: 'AAC', 'ac-3': 'Dolby AC-3', 'ec-3': 'Dolby E-AC-3', Opus: 'Opus', fLaC: 'FLAC', '.mp3': 'MP3',
  V_VP8: 'VP8', V_VP9: 'VP9', V_AV1: 'AV1', 'V_MPEG4/ISO/AVC': 'H.264', 'V_MPEGH/ISO/HEVC': 'H.265 (HEVC)',
  A_OPUS: 'Opus', A_VORBIS: 'Vorbis', A_AAC: 'AAC', A_FLAC: 'FLAC', A_AC3: 'Dolby AC-3', 'A_MPEG/L3': 'MP3',
};
const MAX_MOOV = 32 * 1024 * 1024;

const fourcc = (v, at) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));

function boxes(view, from, to) {
  const out = [];
  while (from + 8 <= to) {
    let size = view.getUint32(from), head = 8;
    if (size === 1 && from + 16 <= to) { size = Number(view.getBigUint64(from + 8)); head = 16; }
    if (size === 0) size = to - from;
    if (size < head || from + size > to) break;
    out.push({ type: fourcc(view, from + 4), from: from + head, to: from + size });
    from += size;
  }
  return out;
}

function parseMoov(view) {
  const found = {};
  const child = (box, name) => box && boxes(view, box.from, box.to).find(b => b.type === name);
  for (const trak of boxes(view, 0, view.byteLength).filter(b => b.type === 'trak')) {
    const mdia = child(trak, 'mdia'), hdlr = child(mdia, 'hdlr'), mdhd = child(mdia, 'mdhd');
    const stbl = child(child(mdia, 'minf'), 'stbl'), stsd = child(stbl, 'stsd');
    if (!hdlr || !stsd) continue;
    const kind = fourcc(view, hdlr.from + 8), entry = stsd.from + 8, code = fourcc(view, entry + 4);
    if (kind === 'vide' && !found.videoCodec) {
      found.videoCodec = CODEC_NAMES[code] || code;
      const stsz = child(stbl, 'stsz');
      if (mdhd && stsz) {
        const long = view.getUint8(mdhd.from) === 1;
        const scale = view.getUint32(mdhd.from + (long ? 20 : 12));
        const length = long ? Number(view.getBigUint64(mdhd.from + 24)) : view.getUint32(mdhd.from + 16);
        const frames = view.getUint32(stsz.from + 8);
        if (scale && length && frames) found.frameRate = Math.round((frames * scale / length) * 1000) / 1000;
      }
    } else if (kind === 'soun' && !found.audioCodec) {
      found.audioCodec = CODEC_NAMES[code] || code;
      found.channels = view.getUint16(entry + 24);
      found.sampleRate = view.getUint32(entry + 32) >>> 16;
    }
  }
  return found;
}

async function probeMp4(blob) {
  let at = 0;
  for (let n = 0; n < 64 && at + 8 <= blob.size; n++) {
    const head = new DataView(await blob.slice(at, at + 16).arrayBuffer());
    let size = head.getUint32(0), skip = 8;
    if (size === 1 && head.byteLength >= 16) { size = Number(head.getBigUint64(8)); skip = 16; }
    if (size === 0) size = blob.size - at;
    if (size < skip) break;
    if (fourcc(head, 4) === 'moov') return size <= MAX_MOOV ? parseMoov(new DataView(await blob.slice(at + skip, at + size).arrayBuffer())) : {};
    at += size;
  }
  return {};
}

function parseWebm(bytes) {
  const found = {}, tracks = [];
  // [id length kept, value]  EBML stores numbers with a leading length marker.
  const vint = (at, keep) => {
    const first = bytes[at];
    if (!first) return null;
    let len = 1, mask = 0x80;
    while (!(first & mask)) { mask >>= 1; len++; }
    let value = keep ? first : first & (mask - 1), unknown = !keep && value === mask - 1;
    for (let i = 1; i < len; i++) { value = value * 256 + bytes[at + i]; unknown = unknown && bytes[at + i] === 255; }
    return { len, value, unknown };
  };
  const uint = (from, to) => bytes.slice(from, to).reduce((n, b) => n * 256 + b, 0);
  const float = (from, to) => { const v = new DataView(bytes.slice(from, to).buffer); return to - from === 4 ? v.getFloat32(0) : to - from === 8 ? v.getFloat64(0) : 0; };
  const walk = (from, to, track) => {
    while (from < to) {
      const id = vint(from, true); if (!id) return;
      const size = vint(from + id.len, false); if (!size) return;
      const start = from + id.len + size.len, end = size.unknown ? to : Math.min(to, start + size.value);
      if ([0x18538067, 0x1654ae6b, 0xe1].includes(id.value)) walk(start, end, track);
      else if (id.value === 0xae) { const t = {}; tracks.push(t); walk(start, end, t); }
      else if (track) {
        if (id.value === 0x83) track.kind = uint(start, end);
        if (id.value === 0x86) track.codec = new TextDecoder().decode(bytes.slice(start, end)).replace(/\0+$/, '');
        if (id.value === 0x23e383) track.frameNs = uint(start, end);
        if (id.value === 0xb5) track.sampleRate = float(start, end);
        if (id.value === 0x9f) track.channels = uint(start, end);
      }
      from = end;
    }
  };
  walk(0, bytes.length, null);
  const video = tracks.find(t => t.kind === 1), audio = tracks.find(t => t.kind === 2);
  if (video?.codec) found.videoCodec = CODEC_NAMES[video.codec] || video.codec;
  if (video?.frameNs) found.frameRate = Math.round((1e9 / video.frameNs) * 1000) / 1000;
  if (audio?.codec) { found.audioCodec = CODEC_NAMES[audio.codec] || audio.codec; found.channels = audio.channels || 1; found.sampleRate = audio.sampleRate; }
  return found;
}

export async function probeMedia(blob) {
  try {
    const start = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (start[0] === 0x1a && start[1] === 0x45) return parseWebm(new Uint8Array(await blob.slice(0, 2 * 1024 * 1024).arrayBuffer()));
    if (String.fromCharCode(...start.slice(4, 8)) === 'ftyp') return await probeMp4(blob);
  } catch { /* damaged or unusual file: show only what the player itself knows */ }
  return {};
}
