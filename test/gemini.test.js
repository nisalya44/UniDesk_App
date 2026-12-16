import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGemini, pickModel, rankModels, friendly } from '../gemini.cjs';

const KEY = 'AIzaSyTestKey_1234567890abcdefghij';
const safeStorage = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: s => Buffer.from('ENC:' + s),
  decryptString: b => { const t = b.toString(); if (!t.startsWith('ENC:')) throw new Error('bad'); return t.slice(4); },
});
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const answer = text => reply(200, { candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }] });
const MODELS = reply(200, { models: [
  { name: 'models/gemini-3.5-flash', displayName: 'Gemini 3.5 Flash', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-3.5-flash-lite', displayName: 'Lite', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-3.6-flash-preview', displayName: 'Preview', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
  { name: 'models/gemini-3.5-flash-image', supportedGenerationMethods: ['generateContent'] },
  { name: 'models/gemma-3', supportedGenerationMethods: ['generateContent'] },
] });

function setup({ fetch, encryption = true, timeout } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unidesk-ai-'));
  const calls = [];
  const f = fetch || (async (url, init) => { calls.push({ url, init }); return answer('OK'); });
  const wrapped = async (url, init) => { calls.push({ url, init }); return f(url, init); };
  const g = createGemini({ file: path.join(dir, 's.json'), keyFile: path.join(dir, 'k.bin'), safeStorage: safeStorage(encryption), fetch: wrapped, timeout });
  return { g, dir, calls };
}

test('the key is stored encrypted and never given back', () => {
  const { g, dir } = setup();
  assert.deepEqual(g.status(), { enabled: false, hasKey: false, model: '', auto: true, encryption: true });
  const s = g.setKey(`  ${KEY}  `);
  assert.equal(s.hasKey, true);
  assert.ok(!JSON.stringify(s).includes(KEY));
  assert.ok(fs.readFileSync(path.join(dir, 'k.bin')).toString().startsWith('ENC:')); // went through safeStorage
  assert.ok(!fs.existsSync(path.join(dir, 's.json')) || !fs.readFileSync(path.join(dir, 's.json'), 'utf8').includes(KEY));
});

test('bad keys and missing Windows encryption are refused', () => {
  assert.throws(() => setup().g.setKey('short'), /does not look like an API key/);
  assert.throws(() => setup().g.setKey('has spaces in it, definitely not a key'), /does not look like/);
  const { g, dir } = setup({ encryption: false });
  assert.throws(() => g.setKey(KEY), /encryption is unavailable/);
  assert.ok(!fs.existsSync(path.join(dir, 'k.bin')));
});

test('newer key formats (with dots or dashes) and pasted whitespace are accepted', () => {
  for (const k of ['AQ.Ab8RN6Jabcdefghijklmnopqrstuvwxyz0123456789ABCD', 'AIzaSy-abc_DEF1234567890ghijklmnopqrs']) {
    const { g } = setup();
    assert.equal(g.setKey(`\n  ${k}\r\n`).hasKey, true);
  }
  assert.throws(() => setup().g.setKey('AQ.has a space inside the key 123456789'), /does not look like/);
  assert.throws(() => setup().g.setKey('x'.repeat(301)), /does not look like/);
});

test('it cannot be turned on without a key, and removing the key turns it off', () => {
  const { g } = setup();
  assert.throws(() => g.setEnabled(true), /Save your API key first/);
  g.setKey(KEY);
  assert.equal(g.setEnabled(true).enabled, true);
  const after = g.clearKey();
  assert.deepEqual([after.hasKey, after.enabled], [false, false]);
});

test('asking while off is refused and sends nothing', async () => {
  const { g, calls } = setup();
  g.setKey(KEY);
  await assert.rejects(() => g.ask({ prompt: 'hi' }), /assistant is off/);
  assert.equal(calls.length, 0);
});

test('the key travels in a header, not in the URL, and the text is sent as asked', async () => {
  const { g, calls } = setup({ fetch: async url => (url.includes('/models?') ? MODELS : answer('Hello')) });
  g.setKey(KEY); g.setEnabled(true); g.setModel('gemini-3.5-flash');
  const r = await g.ask({ system: 'be brief', prompt: 'what is 2+2', json: true });
  assert.equal(r.text, 'Hello'); assert.equal(r.model, 'gemini-3.5-flash'); assert.equal(r.cut, false);
  const { url, init } = calls.at(-1);
  assert.ok(url.endsWith('/models/gemini-3.5-flash:generateContent'));
  assert.ok(!url.includes(KEY) && !url.includes('key='));
  assert.equal(init.headers['x-goog-api-key'], KEY);
  const body = JSON.parse(init.body);
  assert.equal(body.contents[0].parts[0].text, 'what is 2+2');
  assert.equal(body.systemInstruction.parts[0].text, 'be brief');
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
});

test('with no model chosen, the newest stable Flash is picked and remembered', async () => {
  const { g, calls } = setup({ fetch: async url => (url.includes('/models?') ? MODELS : answer('Hi')) });
  g.setKey(KEY); g.setEnabled(true);
  const r = await g.ask({ prompt: 'hello' });
  assert.equal(r.model, 'gemini-3.5-flash');
  assert.equal(g.status().model, 'gemini-3.5-flash');
  await g.ask({ prompt: 'again' });
  assert.equal(calls.filter(c => c.url.includes('/models?')).length, 1);
});

test('models() lists only text models that can generate', async () => {
  const { g } = setup({ fetch: async () => MODELS });
  g.setKey(KEY);
  assert.deepEqual((await g.models()).map(m => m.name), ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.6-flash-preview']);
});

test('pickModel prefers stable Flash, then newest, and copes with an empty list', () => {
  assert.equal(pickModel(['gemini-3.5-flash-lite', 'gemini-3.6-flash-preview', 'gemini-3.5-flash', 'gemini-3.5-pro']), 'gemini-3.5-flash');
  assert.equal(pickModel(['gemini-2.5-flash', 'gemini-3.5-flash']), 'gemini-3.5-flash');
  assert.equal(pickModel(['gemini-3.5-pro']), 'gemini-3.5-pro');
  assert.equal(pickModel([]), '');
});

test('errors are friendly and never contain the key or Google’s raw text', async () => {
  for (const [status, text, expect] of [[400, `API key not valid ${KEY}`, /rejected the API key/], [403, '', /refused the key/], [404, '', /Refresh models/], [429, '', /Free limit reached/], [503, '', /busy/], [400, 'User location is not supported', /region or account/]]) {
    const { g } = setup({ fetch: async () => reply(status, { error: { message: text } }) });
    g.setKey(KEY); g.setEnabled(true); g.setModel('gemini-3.5-flash');
    await assert.rejects(() => g.ask({ prompt: 'x' }), e => expect.test(e.message) && !e.message.includes(KEY) && !e.message.includes(text || '\u0000'));
  }
  assert.match(friendly(418), /\(418\)/);
});

test('a network failure and a timeout are explained', async () => {
  let { g } = setup({ fetch: async () => { throw new TypeError('fetch failed'); } });
  g.setKey(KEY); g.setEnabled(true); g.setModel('m1');
  await assert.rejects(() => g.ask({ prompt: 'x' }), /Could not reach Google/);
  ({ g } = setup({ timeout: 10, fetch: (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))) }));
  g.setKey(KEY); g.setEnabled(true); g.setModel('m1');
  await assert.rejects(() => g.ask({ prompt: 'x' }), /took too long/);
});

test('empty, blocked and cut-off answers', async () => {
  const run = async body => { const { g } = setup({ fetch: async () => reply(200, body) }); g.setKey(KEY); g.setEnabled(true); g.setModel('m1'); return g.ask({ prompt: 'x' }); };
  await assert.rejects(() => run({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] }), /empty answer/);
  await assert.rejects(() => run({ promptFeedback: { blockReason: 'SAFETY' } }), /safety filter/);
  const cut = await run({ candidates: [{ content: { parts: [{ text: 'part', thought: false }, { text: 'hidden', thought: true }] }, finishReason: 'MAX_TOKENS' }] });
  assert.deepEqual([cut.text, cut.cut], ['part', true]);
});

test('too much text, empty text and overlapping requests are refused', async () => {
  let release;
  const { g } = setup({ fetch: () => new Promise(r => { release = () => r(answer('done')); }) });
  g.setKey(KEY); g.setEnabled(true); g.setModel('m1');
  await assert.rejects(() => g.ask({ prompt: '   ' }), /no text to send/);
  await assert.rejects(() => g.ask({ prompt: 'a'.repeat(40001) }), /too much text/);
  const first = g.ask({ prompt: 'one' });
  await assert.rejects(() => g.ask({ prompt: 'two' }), /Still working/);
  await new Promise(r => setTimeout(r, 5)); release();
  assert.equal((await first).text, 'done');
  release = null; const next = g.ask({ prompt: 'three' }); await new Promise(r => setTimeout(r, 5)); release(); assert.equal((await next).text, 'done');
});

test('test() chooses a model and confirms the connection', async () => {
  const { g } = setup({ fetch: async url => (url.includes('/models?') ? MODELS : answer('OK')) });
  g.setKey(KEY);
  assert.deepEqual(await g.test(), { ok: true, model: 'gemini-3.5-flash' });
  assert.equal(g.status().model, 'gemini-3.5-flash');
});

test('model names are checked', () => {
  const { g } = setup();
  assert.throws(() => g.setModel('../../etc'), /not a valid model name/);
  assert.equal(g.setModel('gemini-3.5-flash').model, 'gemini-3.5-flash');
  assert.equal(g.setModel('').model, '');
});

test('on Automatic, a busy model is skipped for the next best one, and that choice is kept', async () => {
  const tried = [];
  const { g } = setup({ fetch: async url => {
    if (url.includes('/models?')) return MODELS;
    tried.push(url.match(/models\/([^:]+):/)[1]);
    return tried.at(-1) === 'gemini-3.5-flash' ? reply(503, { error: { message: 'overloaded' } }) : answer('Saved by the fallback');
  } });
  g.setKey(KEY); g.setEnabled(true);
  const r = await g.ask({ prompt: 'hello' });
  assert.deepEqual(tried, ['gemini-3.5-flash', 'gemini-3.5-flash-lite']);
  assert.deepEqual([r.text, r.model], ['Saved by the fallback', 'gemini-3.5-flash-lite']);
  assert.deepEqual([g.status().model, g.status().auto], ['gemini-3.5-flash-lite', true]);
});

test('free-tier limits are per model, so a 429 also moves on; other errors do not', async () => {
  let n = 0;
  const { g } = setup({ fetch: async url => (url.includes('/models?') ? MODELS : ++n === 1 ? reply(429, {}) : answer('second model')) });
  g.setKey(KEY); g.setEnabled(true);
  assert.equal((await g.ask({ prompt: 'x' })).text, 'second model');
  const bad = setup({ fetch: async url => (url.includes('/models?') ? MODELS : reply(403, {})) });
  bad.g.setKey(KEY); bad.g.setEnabled(true);
  await assert.rejects(() => bad.g.ask({ prompt: 'x' }), /refused the key/);
  assert.equal(bad.calls.filter(c => c.url.includes(':generateContent')).length, 1);
});

test('a model the person chose is never swapped, and the busy message shows the code', async () => {
  const { g, calls } = setup({ fetch: async () => reply(503, {}) });
  g.setKey(KEY); g.setEnabled(true);
  assert.deepEqual([g.setModel('gemini-3.5-flash').model, g.status().auto], ['gemini-3.5-flash', false]);
  await assert.rejects(() => g.ask({ prompt: 'x' }), /busy right now \(503\)/);
  assert.equal(calls.length, 1);
  assert.equal(g.setModel('').auto, true);
});

test('when every candidate is busy, the first error is reported', async () => {
  const { g, calls } = setup({ fetch: async url => (url.includes('/models?') ? MODELS : reply(503, {})) });
  g.setKey(KEY); g.setEnabled(true);
  await assert.rejects(() => g.ask({ prompt: 'x' }), /busy right now \(503\)/);
  assert.equal(calls.filter(c => c.url.includes(':generateContent')).length, 3);
  assert.deepEqual(rankModels(['gemini-3.5-flash-lite', 'gemini-3.5-flash']), ['gemini-3.5-flash', 'gemini-3.5-flash-lite']);
});
