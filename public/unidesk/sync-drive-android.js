// Google Drive for the Android app. Windows does this in the Electron main process (cloud.cjs);
// on a phone there is no main process, so the page itself signs in and talks to Drive.
//
// Sign-in: system browser + PKCE + a redirect back into the app (com.nisalya.unidesk:/oauth2redirect).
// Google does not allow sign-in inside an app's own WebView, and an Android OAuth client has no secret.
// The OAuth client id is not secret. The build writes it to /unidesk/android-client.json.
// Scope drive.file: UniDesk can only see the files it created itself.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const REDIRECT = 'com.nisalya.unidesk:/oauth2redirect';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const KEY = 'unidesk-drive-android';
const SYNC = 'unidesk-sync';

const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));

export function createAndroidDrive({ cap, storage = localStorage, fetchImpl = (...a) => fetch(...a), timeout = 300000 }) {
  let access = null, connecting = false;
  const read = () => { try { return JSON.parse(storage.getItem(KEY)) || {}; } catch { return {}; } };
  const write = data => storage.setItem(KEY, JSON.stringify(data));

  async function clientId() {
    const res = await fetchImpl('/unidesk/android-client.json').catch(() => null);
    const id = res?.ok ? (await res.json().catch(() => ({}))).client_id : null;
    if (!id) throw new Error('This build of UniDesk has no Google sign-in set up, so it cannot sync.');
    return id;
  }
  const check = async res => {
    if (res.ok) return res;
    const body = await res.json().catch(() => ({}));
    if (body.error === 'invalid_grant') { write({}); access = null; throw new Error('Google sign-in expired or was revoked. Connect again.'); }
    throw new Error(`Google Drive: ${body.error?.message || body.error_description || body.error || res.status}`);
  };
  const tokenRequest = async params => (await check(await fetchImpl(TOKEN_URL, { method: 'POST', body: new URLSearchParams(params) }))).json();

  async function token() {
    if (access && access.expires > Date.now()) return access.value;
    const { refresh } = read();
    if (!refresh) throw new Error('Connect Google Drive first.');
    const t = await tokenRequest({ client_id: await clientId(), refresh_token: refresh, grant_type: 'refresh_token' });
    access = { value: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
    return access.value;
  }
  const api = async (url, options = {}) => check(await fetchImpl(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${await token()}` } }));

  // Waits for Android to hand the redirect back to the app.
  function waitForRedirect(state) {
    return new Promise((resolve, reject) => {
      let handle, timer;
      const finish = (error, value) => { clearTimeout(timer); Promise.resolve(handle).then(h => h?.remove?.()).catch(() => {}); error ? reject(error) : resolve(value); };
      timer = setTimeout(() => finish(new Error('Google sign-in timed out.')), timeout);
      handle = cap.Plugins.App.addListener('appUrlOpen', ({ url }) => {
        if (!String(url).startsWith(REDIRECT)) return;
        const q = new URL(url.replace(`${REDIRECT.split(':')[0]}:`, 'https://redirect.invalid')).searchParams;
        if (q.get('state') !== state) return;
        if (q.get('error') || !q.get('code')) return finish(new Error('Google sign-in was cancelled.'));
        finish(null, q.get('code'));
      });
    });
  }

  return {
    async status() {
      let configured = true;
      try { await clientId(); } catch { configured = false; }
      return { configured, connected: !!read().refresh, builtin: true };
    },
    async connect() {
      if (connecting) throw new Error('A sign-in window is already open.');
      connecting = true;
      try {
        const client_id = await clientId();
        const verifier = random(48), state = random(16);
        const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
        const query = new URLSearchParams({ client_id, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'select_account consent', state, code_challenge_method: 'S256', code_challenge: challenge });
        const waiting = waitForRedirect(state);
        const url = `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
        if (cap.Plugins.Browser?.open) await cap.Plugins.Browser.open({ url }); else window.open(url, '_system');
        const code = await waiting;
        await cap.Plugins.Browser?.close?.().catch?.(() => {});
        const t = await tokenRequest({ client_id, code, code_verifier: verifier, redirect_uri: REDIRECT, grant_type: 'authorization_code' });
        if (!t.refresh_token || !t.scope?.includes(SCOPE)) throw new Error('Drive permission was not granted. Try again and allow access.');
        write({ refresh: t.refresh_token });
        access = { value: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 };
      } finally { connecting = false; }
    },
    async disconnect() {
      const { refresh } = read();
      if (refresh) await fetchImpl('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: refresh }) }).catch(() => {});
      access = null; storage.removeItem(KEY);
    },

    /** Which Google account this is, so the person can see where their data goes. */
    async account() {
      const user = (await (await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)')).json()).user || {};
      return { email: String(user.emailAddress || ''), name: String(user.displayName || '') };
    },

    // The four things sync needs (same shape as the Windows bridge in preload.cjs).
    async files() {
      const out = []; let pageToken;
      do {
        const q = new URLSearchParams({ q: `appProperties has { key='app' and value='${SYNC}' } and trashed=false`, pageSize: '1000', fields: 'nextPageToken,files(id,name,size,createdTime,modifiedTime,version,appProperties)', ...(pageToken ? { pageToken } : {}) });
        const body = await (await api(`${FILES}?${q}`)).json();
        out.push(...body.files); pageToken = body.nextPageToken;
      } while (pageToken);
      return out;
    },
    async download(id) {
      if (!/^[\w-]+$/.test(id)) throw new Error('Invalid file id.');
      return new Uint8Array(await (await api(`${FILES}/${id}?alt=media`)).arrayBuffer());
    },
    async upload(meta, bytes, id) {
      const p = meta?.props || {};
      const ok = /^(state\.json|blob-[\w-]+)$/.test(meta?.name || '') && p.app === SYNC && (p.kind === 'state' || (p.kind === 'blob' && /^[\w-]+$/.test(p.bid || '') && /^[0-9a-f]{64}$/.test(p.sha || '')));
      if (!ok) throw new Error('Invalid sync file.');
      if (id != null && !/^[\w-]+$/.test(id)) throw new Error('Invalid file id.');
      const appProperties = Object.fromEntries(['app', 'kind', 'bid', 'sha'].filter(k => p[k] !== undefined).map(k => [k, p[k]]));
      const json = { 'Content-Type': 'application/json' };
      const start = id
        ? await api(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=resumable`, { method: 'PATCH', headers: json, body: JSON.stringify({ appProperties }) })
        : await api('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', { method: 'POST', headers: json, body: JSON.stringify({ name: meta.name, appProperties }) });
      const result = await (await api(start.headers.get('location'), { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes })).json();
      return { id: result.id };
    },
    async remove(id) {
      if (!/^[\w-]+$/.test(id)) throw new Error('Invalid file id.');
      await api(`${FILES}/${id}`, { method: 'DELETE' });
    },
  };
}

// Installed only inside the Android app, where the page that hosts the workspace can reach it.
if (typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.()) {
  window.unideskSyncDrive = createAndroidDrive({ cap: window.Capacitor });
}
