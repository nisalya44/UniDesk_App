// Google Drive backups. Runs only in the Electron main process: tokens never reach the page.
// Scope drive.file = UniDesk can only see files that UniDesk itself created.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FILES = 'https://www.googleapis.com/drive/v3/files';

const SYNC = 'unidesk-sync';
// Only the two kinds of file sync writes, with only the properties sync reads back.
function syncMeta(meta) {
  const p = meta?.props || {};
  const ok = /^(state\.json|blob-[\w-]+)$/.test(meta?.name || '') && p.app === SYNC && (p.kind === 'state' || (p.kind === 'blob' && /^[\w-]+$/.test(p.bid || '') && /^[0-9a-f]{64}$/.test(p.sha || '')));
  if (!ok) throw new Error('Invalid sync file.');
  return { name: meta.name, appProperties: Object.fromEntries(['app', 'kind', 'bid', 'sha'].filter(k => p[k] !== undefined).map(k => [k, p[k]])) };
}

function createDrive({ file, builtin, safeStorage, openExternal, fetch = globalThis.fetch, timeout = 180000 }) {
  let access = null, connecting = false;
  const BAD_CLIENT = 'That file is not a Google sign-in file of type "Desktop app". In Google Cloud Console open APIs & Services > Credentials, create an OAuth client ID of type "Desktop app", then download its JSON.';
  const parseClient = json => {
    let c; try { c = JSON.parse(json).installed; } catch { throw new Error(BAD_CLIENT); }
    if (!c?.client_id || !c?.client_secret) throw new Error(BAD_CLIENT);
    return { client_id: c.client_id, client_secret: c.client_secret };
  };
  // google-client.json shipped with the app lets every user connect in one click.
  const hasBuiltin = () => !!builtin && fs.existsSync(builtin);
  const load = () => {
    const saved = loadSaved();
    return saved.client || !hasBuiltin() ? saved : { ...saved, client: parseClient(fs.readFileSync(builtin, 'utf8')) };
  };
  const loadSaved = () => {
    if (!fs.existsSync(file)) return {};
    try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(file))); }
    catch { throw new Error('Saved Google sign-in cannot be read. Disconnect and set up again.'); }
  };
  const store = data => {
    // Refuse rather than fall back to plain text.
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is unavailable, so sign-in cannot be saved safely.');
    fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(data)));
  };
  const check = async res => {
    if (res.ok) return res;
    const body = await res.json().catch(() => ({}));
    if (body.error === 'invalid_grant') throw new Error('Google sign-in expired or was revoked. Disconnect, then connect again.');
    throw new Error(`Google Drive: ${body.error?.message || body.error_description || body.error || res.status}`);
  };
  const tokenRequest = async params => (await check(await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams(params) }))).json();
  async function token() {
    if (access && access.expires > Date.now()) return access.value;
    const { client, refresh } = load();
    if (!refresh) throw new Error('Connect Google Drive first.');
    const t = await tokenRequest({ ...client, refresh_token: refresh, grant_type: 'refresh_token' });
    access = { value: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
    return access.value;
  }
  const api = async (url, options = {}) => check(await fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${await token()}` } }));

  // System browser + loopback redirect + PKCE, as Google documents for desktop apps.
  function authorize(client) {
    const verifier = crypto.randomBytes(48).toString('base64url');
    const state = crypto.randomBytes(16).toString('hex');
    return new Promise((resolve, reject) => {
      let redirect, timer;
      const done = (error, value) => { clearTimeout(timer); server.close(); error ? reject(error) : resolve(value); };
      const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.searchParams.get('state') !== state) return res.writeHead(400).end();
        const code = url.searchParams.get('code');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' }).end(code ? 'Done. Return to UniDesk.' : 'Sign-in cancelled. Return to UniDesk.');
        if (!code) return done(new Error('Google sign-in was cancelled.'));
        done(null, { code, code_verifier: verifier, redirect_uri: redirect });
      });
      server.on('error', done);
      server.listen(0, '127.0.0.1', () => {
        redirect = `http://127.0.0.1:${server.address().port}`;
        timer = setTimeout(() => done(new Error('Google sign-in timed out.')), timeout);
        const query = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'select_account consent', state, code_challenge_method: 'S256', code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url') });
        Promise.resolve(openExternal(`https://accounts.google.com/o/oauth2/v2/auth?${query}`)).catch(done);
      });
    });
  }

  return {
    status() { const d = load(); return { configured: !!d.client, connected: !!d.refresh, builtin: hasBuiltin() }; },
    setup(json) {
      const client = parseClient(json);
      access = null;
      store({ client });
    },
    async connect() {
      const { client } = load();
      if (!client) throw new Error('Add your Google client file first.');
      if (connecting) throw new Error('A sign-in window is already open in your browser.');
      connecting = true;
      try {
        const t = await tokenRequest({ ...client, ...await authorize(client), grant_type: 'authorization_code' });
        if (!t.refresh_token || !t.scope?.includes(SCOPE)) throw new Error('Drive permission was not granted. Try again and allow access.');
        store({ client, refresh: t.refresh_token });
        access = { value: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
      } finally { connecting = false; }
    },
    async disconnect() {
      let data = {};
      try { data = load(); } catch { /* unreadable: just delete it */ }
      if (data.refresh) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: data.refresh }) }).catch(() => {});
      access = null;
      fs.rmSync(file, { force: true });
    },
    async upload(name, bytes, deadline) {
      // Automatic backups pass the window end, so an upload is cut off rather than overrun it.
      if (deadline && Date.now() >= deadline) throw new Error('The backup window has closed.');
      const signal = deadline ? AbortSignal.timeout(deadline - Date.now()) : undefined;
      if (!/^[\w.-]+\.unidesk$/.test(name)) throw new Error('Invalid backup name.');
      const start = await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, appProperties: { app: 'unidesk' } }) });
      const result = await (await api(start.headers.get('location'), { method: 'PUT', signal, headers: { 'Content-Type': 'application/zip' }, body: bytes })).json();
      return { id: result.id };
    },
    async list() {
      const q = new URLSearchParams({ q: "appProperties has { key='app' and value='unidesk' } and trashed=false", orderBy: 'createdTime desc', pageSize: '20', fields: 'files(id,name,size,createdTime)' });
      return (await (await api(`${FILES}?${q}`)).json()).files;
    },
    /** Which Google account this is, so the person can see where their data goes. Empty when Google does not say. */
    async account() {
      const user = (await (await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)')).json()).user || {};
      return { email: String(user.emailAddress || ''), name: String(user.displayName || '') };
    },
    // ---- Sync between devices. Same sign-in and the same drive.file scope; the page decides what to copy.
    async syncFiles() {
      const out = []; let pageToken;
      do {
        const q = new URLSearchParams({ q: `appProperties has { key='app' and value='${SYNC}' } and trashed=false`, pageSize: '1000', fields: 'nextPageToken,files(id,name,size,createdTime,modifiedTime,version,appProperties)', ...(pageToken ? { pageToken } : {}) });
        const body = await (await api(`${FILES}?${q}`)).json();
        out.push(...body.files); pageToken = body.nextPageToken;
      } while (pageToken);
      return out;
    },
    async syncUpload(meta, bytes, id) {
      const m = syncMeta(meta);
      if (id != null && !/^[\w-]+$/.test(id)) throw new Error('Invalid file id.');
      const json = { 'Content-Type': 'application/json' };
      const start = id
        ? await api(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=resumable`, { method: 'PATCH', headers: json, body: JSON.stringify({ appProperties: m.appProperties }) })
        : await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', { method: 'POST', headers: json, body: JSON.stringify(m) });
      const result = await (await api(start.headers.get('location'), { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })).json();
      return { id: result.id };
    },
    async syncRemove(id) {
      if (!/^[\w-]+$/.test(id)) throw new Error('Invalid file id.');
      await api(`${FILES}/${id}`, { method: 'DELETE' });
      return true;
    },
    async download(id) {
      if (!/^[\w-]+$/.test(id)) throw new Error('Invalid file id.');
      return new Uint8Array(await (await api(`${FILES}/${id}?alt=media`)).arrayBuffer());
    },
  };
}

module.exports = { createDrive };
