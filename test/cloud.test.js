import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDrive } from '../cloud.cjs';

test('a shipped client file means users only need to click Connect', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ud-'));
  const builtin = path.join(dir, 'google-client.json');
  fs.writeFileSync(builtin, '{"installed":{"client_id":"id","client_secret":"cs"}}');
  const drive = createDrive({ file: path.join(dir, 'drive.bin'), builtin });
  assert.deepEqual(drive.status(), { configured: true, connected: false, builtin: true });
});

test('PKCE sign-in saves only encrypted data; disconnect removes it', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ud-')), 'drive.bin');
  const flip = b => Buffer.from(b).map(x => x ^ 90); // stand-in for Windows DPAPI
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => flip(s), decryptString: b => flip(b).toString() };
  const sent = [];
  const fake = async (url, o) => { sent.push(String(o?.body)); return { ok: true, json: async () => ({ access_token: 'AT', refresh_token: 'SECRET-RT', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' }) }; };
  const openExternal = async url => { const q = new URL(url).searchParams; assert.equal(q.get('code_challenge_method'), 'S256'); await fetch(`${q.get('redirect_uri')}/?code=abc&state=${q.get('state')}`); };
  const drive = createDrive({ file, safeStorage, openExternal, fetch: fake });
  assert.throws(() => drive.setup('{"web":{}}'), /Desktop app/);
  assert.throws(() => drive.setup('not json at all'), /Desktop app/); // a wrong file gives the same friendly hint, not a raw parse error
  drive.setup('{"installed":{"client_id":"id","client_secret":"cs"}}');
  await drive.connect();
  assert.match(sent[0], /code_verifier=/);
  assert.equal(drive.status().connected, true);
  assert.ok(!fs.readFileSync(file).includes('SECRET-RT'));
  await drive.disconnect();
  assert.equal(fs.existsSync(file), false);
});

test('sync file calls: only sync-shaped files, paged listing, update vs create', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ud-')), 'drive.bin');
  const flip = b => Buffer.from(b).map(x => x ^ 90);
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => flip(s), decryptString: b => flip(b).toString() };
  const calls = [];
  const fake = async (url, o = {}) => {
    calls.push([o.method || 'GET', String(url), o.body]);
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) return { ok: true, json: async () => ({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' }) };
    if (u.includes('uploadType=resumable')) return { ok: true, headers: { get: () => 'https://upload.example/session' }, json: async () => ({}) };
    if (u === 'https://upload.example/session') return { ok: true, json: async () => ({ id: 'newid' }) };
    if (u.includes('pageToken=P2')) return { ok: true, json: async () => ({ files: [{ id: 'b' }] }) };
    if (u.includes('/files?')) return { ok: true, json: async () => ({ files: [{ id: 'a' }], nextPageToken: 'P2' }) };
    return { ok: true, json: async () => ({}) };
  };
  const openExternal = async url => { const q = new URL(url).searchParams; await fetch(`${q.get('redirect_uri')}/?code=abc&state=${q.get('state')}`); };
  const drive = createDrive({ file, safeStorage, openExternal, fetch: fake });
  drive.setup('{"installed":{"client_id":"id","client_secret":"cs"}}');
  await drive.connect();

  assert.deepEqual((await drive.syncFiles()).map(f => f.id), ['a', 'b']);
  const sha = 'a'.repeat(64);
  assert.deepEqual(await drive.syncUpload({ name: 'blob-f1', props: { app: 'unidesk-sync', kind: 'blob', bid: 'f1', sha } }, new Uint8Array([1])), { id: 'newid' });
  const create = calls.find(c => c[0] === 'POST' && c[1].includes('uploadType=resumable'));
  assert.deepEqual(JSON.parse(create[2]), { name: 'blob-f1', appProperties: { app: 'unidesk-sync', kind: 'blob', bid: 'f1', sha } });
  await drive.syncUpload({ name: 'state.json', props: { app: 'unidesk-sync', kind: 'state' } }, new Uint8Array([1]), 'abc123');
  assert.ok(calls.some(c => c[0] === 'PATCH' && c[1].includes('/files/abc123?uploadType=resumable')));
  await drive.syncRemove('abc123');
  assert.ok(calls.some(c => c[0] === 'DELETE' && c[1].endsWith('/files/abc123')));

  for (const bad of [{ name: '../x', props: { app: 'unidesk-sync', kind: 'state' } }, { name: 'state.json', props: { app: 'other', kind: 'state' } }, { name: 'blob-x', props: { app: 'unidesk-sync', kind: 'blob', bid: 'x', sha: 'nothex' } }]) {
    await assert.rejects(drive.syncUpload(bad, new Uint8Array()), /Invalid sync file/);
  }
  await assert.rejects(drive.syncRemove('../etc'), /Invalid file id/);
});

test('the connected account is looked up, and the sign-in always offers the account picker', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ud-')), 'drive.bin');
  const flip = b => Buffer.from(b).map(x => x ^ 90);
  const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => flip(s), decryptString: b => flip(b).toString() };
  let prompt, aboutUrl;
  const fake = async (url) => {
    const u = String(url);
    if (u.includes('/drive/v3/about')) { aboutUrl = u; return { ok: true, json: async () => ({ user: { emailAddress: 'sam@example.com', displayName: 'Sam' } }) }; }
    return { ok: true, json: async () => ({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' }) };
  };
  const openExternal = async url => { const q = new URL(url).searchParams; prompt = q.get('prompt'); await fetch(`${q.get('redirect_uri')}/?code=abc&state=${q.get('state')}`); };
  const drive = createDrive({ file, safeStorage, openExternal, fetch: fake });
  drive.setup('{"installed":{"client_id":"id","client_secret":"cs"}}');
  await drive.connect();
  assert.match(prompt, /select_account/);
  assert.deepEqual(await drive.account(), { email: 'sam@example.com', name: 'Sam' });
  assert.match(aboutUrl, /fields=user/);
});
