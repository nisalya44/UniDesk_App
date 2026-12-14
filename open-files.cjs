// Opens a stored file in the Windows default app (PowerPoint, Word, Excel...).
// UniDesk keeps files inside the browser database, so a copy is written to the temp folder first.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Only these are handed to Windows. Programs and scripts (.exe, .bat, .js, .py...) would RUN
// if opened, so anything not listed is only shown in its folder.
const SAFE = new Set(('doc docx dot dotx rtf odt txt md log ppt pptx pps ppsx pot potx odp xls xlsx xlsb csv tsv ods ' +
  'pdf epub one pub vsd vsdx mpp accdb png jpg jpeg gif bmp webp tif tiff heic mp3 wav m4a aac ogg flac mp4 mkv mov avi webm wmv ' +
  'zip rar 7z gz tar json xml yaml yml sql java c h cpp cs kt ipynb drawio').split(' '));
const MAX_BYTES = 512 * 1024 * 1024;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

function safeName(name) {
  let base = String(name || '').split(/[\\/]/).pop().replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
  if (!base) base = 'file';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(base)) base = `_${base}`;
  const ext = path.extname(base).slice(0, 12);
  return base.length > 120 ? base.slice(0, 120 - ext.length) + ext : base;
}
const canLaunch = name => SAFE.has(path.extname(safeName(name)).slice(1).toLowerCase());

function createOpener({ dir, shell }) {
  return {
    async open(name, data) {
      if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) throw new Error('No file data.');
      const bytes = Buffer.from(data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      if (bytes.length > MAX_BYTES) throw new Error('This file is too large to open. Use Download instead.');
      // One folder per content, so a file still open in PowerPoint is never overwritten.
      const folder = path.join(dir, crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16));
      const file = path.join(folder, safeName(name));
      await fs.promises.mkdir(folder, { recursive: true });
      // Read-only, so edits are not silently lost in the temp copy: the app asks "Save As".
      try { await fs.promises.writeFile(file, bytes, { flag: 'wx', mode: 0o444 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      if (canLaunch(name) && !(await shell.openPath(file))) return 'opened';
      shell.showItemInFolder(file);
      return 'folder';
    },
    /** Removes copies older than a week. A file that is still open is left for next time. */
    async clean(now = Date.now()) {
      for (const entry of await fs.promises.readdir(dir).catch(() => [])) {
        const folder = path.join(dir, entry);
        try {
          if (now - (await fs.promises.stat(folder)).mtimeMs < KEEP_MS) continue;
          for (const name of await fs.promises.readdir(folder)) await fs.promises.chmod(path.join(folder, name), 0o666);
          await fs.promises.rm(folder, { recursive: true, force: true });
        } catch { /* in use */ }
      }
    },
  };
}

module.exports = { createOpener, safeName, canLaunch };
