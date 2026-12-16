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
