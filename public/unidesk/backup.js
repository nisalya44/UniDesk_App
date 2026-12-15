import { zipSync, unzipSync, strToU8, strFromU8 } from './vendor/fflate.js';
import { SECTION_IDS } from './backup-sections.js';

const FORMAT = 'unidesk-complete-backup';
async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

// Preserve the entire state, including unknown fields added by future releases.
// Full backups stay version 2. Partial ones are version 3, so an older UniDesk
// refuses them instead of replacing the whole workspace with only a few sections.
export async function createBackup(state, records, { sections = null, moduleRefs = [] } = {}) {
  const entries = {};
  const files = [];
  for (const [index, record] of records.entries()) {
    if (!(record.blob instanceof Blob)) throw new Error(`Missing file contents: ${record.id}`);
    const bytes = new Uint8Array(await record.blob.arrayBuffer());
    const path = `files/${index}`;
    entries[path] = bytes;
    files.push({ id: record.id, path, type: record.blob.type, size: bytes.length, sha256: await digest(bytes) });
  }
  entries['workspace.json'] = strToU8(JSON.stringify(state));
  entries['manifest.json'] = strToU8(JSON.stringify({ format: FORMAT, version: sections ? 3 : 2, ...(sections ? { sections, moduleRefs } : {}), exportedAt: new Date().toISOString(), workspaceSha256: await digest(entries['workspace.json']), files }));
  return new Blob([zipSync(entries, { level: 6 })], { type: 'application/zip' });
}

const LISTS = { modules: 'modules', assignments: 'assignments', notes: 'notes', files: 'files', media: 'media', events: 'calendar', countdowns: 'countdowns', exams: 'exams', sessions: 'planner', lessons: 'planner', studyTasks: 'planner', focusLog: 'planner', alarms: 'reminders', alertLog: 'reminders', audioTracks: 'reminders', pdfMarks: 'pdfMarks' };

/** Shape check shared by zip and old JSON backups. sections = null means a full backup. */
export function validateState(state, sections = null) {
  const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!isObject(state)) throw new Error('Invalid workspace data.');
  if (!sections && (!Array.isArray(state.modules) || !Array.isArray(state.assignments))) throw new Error('This file does not look like a UniDesk backup.');
  for (const [key, section] of Object.entries(LISTS)) {
    const required = sections?.includes(section) && (key === 'modules' || key === 'assignments');
    if (state[key] === undefined && !required) continue;
    if (!Array.isArray(state[key]) || !state[key].every(isObject)) throw new Error(`The backup has invalid "${key}" data. Nothing was changed.`);
  }
  for (const key of ['profile', 'settings']) if (state[key] !== undefined && !isObject(state[key])) throw new Error(`The backup has invalid "${key}" data. Nothing was changed.`);
}

export async function readBackup(buffer) {
  let entries;
  try { entries = unzipSync(new Uint8Array(buffer)); }
  catch { throw new Error('This file is damaged or is not a UniDesk backup.'); }
  if (!entries['manifest.json'] || !entries['workspace.json']) throw new Error('This is not a complete UniDesk backup.');
  const manifest = JSON.parse(strFromU8(entries['manifest.json']));
  if (manifest.format !== FORMAT || ![2, 3].includes(manifest.version) || !Array.isArray(manifest.files)) throw new Error('Unsupported backup version. Update UniDesk before restoring this backup.');
  if (await digest(entries['workspace.json']) !== manifest.workspaceSha256) throw new Error('The workspace backup is damaged. No data was replaced.');
  const state = JSON.parse(strFromU8(entries['workspace.json']));
  const partial = manifest.version === 3;
  if (partial && (!Array.isArray(manifest.sections) || !manifest.sections.length || manifest.sections.some(id => !SECTION_IDS.includes(id)))) throw new Error('This backup lists sections this version does not know. Update UniDesk before restoring it.');
  validateState(state, partial ? manifest.sections : null);
  const records = [], seen = new Set();
  for (const file of manifest.files) {
    if (typeof file.id !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(file.id) || seen.has(file.id)) throw new Error('Invalid file record.');
    seen.add(file.id);
    const bytes = entries[file.path];
    if (!bytes || bytes.length !== file.size || await digest(bytes) !== file.sha256) throw new Error(`The backup contains a damaged or missing file: ${file.id}. No data was replaced.`);
    records.push({ id: file.id, blob: new Blob([bytes], { type: file.type || 'application/octet-stream' }) });
  }
  for (const file of state.files || []) {
    if (file.isUpload && !file.url && !seen.has(file.id)) throw new Error(`Missing attachment: ${file.name || file.id}`);
  }
  for (const m of state.media || []) {
    if (m.source === 'local' && !m.outsideBackup && !seen.has(m.id)) throw new Error(`Missing media file: ${m.title || m.id}`);
  }
  for (const a of state.assignments || []) {
    for (const f of a.attachments || []) {
      if (!seen.has(f.id)) throw new Error(`Missing assignment attachment: ${f.name || f.id}`);
    }
  }
  if (state.settings?.appearance?.bg === 'image' && !seen.has('app-bg')) throw new Error('The background image is missing from this backup.');
  // v8: the exam timetable PDF and a custom alarm sound travel inside the backup as normal files.
  if (state.examTimetable?.fileId && !seen.has(state.examTimetable.fileId)) throw new Error('The exam timetable PDF is missing from this backup.');
  if (state.settings?.alarm?.sound === 'custom' && !seen.has('alarm-sound')) throw new Error('The custom alarm sound is missing from this backup.');
  return { state, records, sections: partial ? manifest.sections : null, moduleRefs: Array.isArray(manifest.moduleRefs) ? manifest.moduleRefs : [] };
}