import test from 'node:test';
import assert from 'node:assert/strict';
import { createAndroidDrive } from '../public/unidesk/sync-drive-android.js';

const memory = () => { const m = {}; return { getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = v; }, removeItem: k => { delete m[k]; } }; };

test('Android sign-in: PKCE in the system browser, redirect back into the app, refresh token kept', async () => {
  let listener, opened;
  const cap = { Plugins: {
    App: { addListener: (_n, cb) => { listener = cb; return Promise.resolve({ remove() {} }); } },
    Browser: { open: async ({ url }) => { opened = new URL(url); setTimeout(() => listener({ url: `com.nisalya.unidesk:/oauth2redirect?code=abc&state=${opened.searchParams.get('state')}` }), 0); } },
  } };
  const sent = [];
  const fetchImpl = async (url, o = {}) => {
    const u = String(url);
    if (u.endsWith('android-client.json')) return { ok: true, json: async () => ({ client_id: 'cid.apps.googleusercontent.com' }) };
    if (u.includes('/token')) { sent.push(String(o.body)); return { ok: true, json: async () => ({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' }) }; }
    return { ok: true, json: async () => ({}) };
  };
  const storage = memory();
  const drive = createAndroidDrive({ cap, storage, fetchImpl });
  assert.equal((await drive.status()).connected, false);
  await drive.connect();
  assert.equal(opened.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(opened.searchParams.get('redirect_uri'), 'com.nisalya.unidesk:/oauth2redirect');
  assert.equal(opened.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
  assert.match(sent[0], /code_verifier=/);
  assert.ok(!sent[0].includes('client_secret'));
  assert.equal((await drive.status()).connected, true);
  await drive.disconnect();
  assert.equal((await drive.status()).connected, false);
});

test('a redirect with the wrong state is ignored, and a missing client id explains itself', async () => {
  let listener;
  const cap = { Plugins: { App: { addListener: (_n, cb) => { listener = cb; return Promise.resolve({ remove() {} }); } }, Browser: { open: async () => { listener({ url: 'com.nisalya.unidesk:/oauth2redirect?code=evil&state=wrong' }); } } } };
  const fetchImpl = async url => String(url).endsWith('android-client.json') ? { ok: true, json: async () => ({ client_id: 'cid' }) } : { ok: true, json: async () => ({}) };
  const drive = createAndroidDrive({ cap, storage: memory(), fetchImpl, timeout: 50 });
  await assert.rejects(drive.connect(), /timed out/);
  const none = createAndroidDrive({ cap, storage: memory(), fetchImpl: async () => ({ ok: false }) });
  assert.equal((await none.status()).configured, false);
  await assert.rejects(none.connect(), /no Google sign-in set up/);
});

test('uploads only accept sync-shaped files', async () => {
  const drive = createAndroidDrive({ cap: {}, storage: memory(), fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
  await assert.rejects(drive.upload({ name: '../x', props: { app: 'unidesk-sync', kind: 'state' } }, new Uint8Array()), /Invalid sync file/);
  await assert.rejects(drive.remove('../x'), /Invalid file id/);
});
