// Google Gemini for the PDF viewer's AI assistant.
// Runs in the main process: the API key is encrypted with Windows (Electron safeStorage) and never reaches the web page.
// Only text the user asks about is sent. The key goes in a request header, never in the URL, and is never put in an error message.
const fs = require('node:fs');

const API = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_PROMPT = 40000, MAX_SYSTEM = 4000, MAX_OUT = 4096;
const NOT_TEXT = /embed|image|imagen|tts|live|audio|robotics|computer-use|veo|aqa|native/i;

/** Model names, best first: stable Flash, newest first, then Flash-Lite, previews, and the rest. */
function rankModels(names) {
  const version = n => Number((/gemini-(\d+(?:\.\d+)?)/.exec(n) || [])[1]) || 0;
  const score = n => (/flash/.test(n) ? 100 : 0) - (/lite/.test(n) ? 10 : 0) - (/preview|exp/.test(n) ? 20 : 0) + version(n);
  return [...names].sort((a, b) => score(b) - score(a) || (a < b ? -1 : 1));
}
const pickModel = names => rankModels(names)[0] || '';

/** A short message for the person. It never repeats what Google sent back, so the key cannot leak through it. */
function friendly(status, text = '') {
  if (/location is not supported|not available in your (country|region)/i.test(text)) return 'The Gemini API is not available for your region or account.';
  if (status === 400 && /api key/i.test(text)) return 'Google rejected the API key. Paste it again in Settings → AI assistant.';
  if (status === 400) return 'Google could not process that request. Try with less text.';
  if (status === 401 || status === 403) return 'Google refused the key (permission denied). Check the key in Google AI Studio.';
  if (status === 404) return 'That model is not available. Open Settings → AI assistant and press Refresh models.';
  if (status === 429) return 'Free limit reached. Wait a minute and try again. If it keeps happening, today’s free limit is used up.';
  if (status >= 500) return `Google is busy right now (${status}). Try again in a minute.`;
  return `Google returned an error (${status}).`;
}

const retryable = status => status === 429 || status === 404 || status >= 500;

function createGemini({ file, keyFile, safeStorage, fetch = globalThis.fetch, timeout = 60000 }) {
  let busy = false;

  const settings = () => {
    try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); return { enabled: s.enabled === true, model: typeof s.model === 'string' ? s.model : '', auto: s.auto !== false }; }
    catch { return { enabled: false, model: '', auto: true }; }
  };
  const saveSettings = patch => { fs.writeFileSync(file, JSON.stringify({ ...settings(), ...patch })); };
  const loadKey = () => {
    try { return safeStorage.decryptString(fs.readFileSync(keyFile)); } catch { return ''; }
  };
  const status = () => { const s = settings(), hasKey = !!loadKey(); return { enabled: s.enabled && hasKey, hasKey, model: s.model, auto: s.auto, encryption: !!safeStorage.isEncryptionAvailable() }; };

  async function call(path, init = {}) {
    const key = loadKey();
    if (!key) throw new Error('Save your Gemini API key in Settings → AI assistant first.');
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), timeout);
    let res;
    try { res = await fetch(`${API}${path}`, { ...init, signal: abort.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key } }); }
    catch (error) { throw new Error(error?.name === 'AbortError' ? 'Google took too long to answer. Try again.' : 'Could not reach Google. Check your internet connection.'); }
    finally { clearTimeout(timer); }
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok) throw Object.assign(new Error(friendly(res.status, String(data?.error?.message || ''))), { status: res.status });
    return data;
  }

  async function models() {
    const data = await call('/models?pageSize=1000');
    return (data?.models || [])
      .filter(m => /^models\/gemini-/.test(m.name) && (m.supportedGenerationMethods || []).includes('generateContent') && !NOT_TEXT.test(m.name))
      .map(m => ({ name: m.name.slice(7), label: String(m.displayName || m.name.slice(7)).slice(0, 80) }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  async function chosenModel() {
    const { model } = settings();
    if (model) return model;
    const picked = pickModel((await models()).map(m => m.name));
    if (!picked) throw new Error('No Gemini model is available for this key.');
    saveSettings({ model: picked, auto: true });
    return picked;
  }

  async function generate({ system = '', prompt, json = false }) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('There is no text to send.');
    if (prompt.length > MAX_PROMPT || String(system).length > MAX_SYSTEM) throw new Error('That is too much text for one request. Select less.');
    if (busy) throw new Error('Still working on the last request.');
    busy = true;
    try {
      const model = await chosenModel();
      const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: MAX_OUT, temperature: 0.3, ...(json ? { responseMimeType: 'application/json' } : {}) } };
      if (system) body.systemInstruction = { parts: [{ text: String(system) }] };
      const send = name => call(`/models/${encodeURIComponent(name)}:generateContent`, { method: 'POST', body: JSON.stringify(body) });
      let data, used = model;
      try { data = await send(model); }
      catch (first) {
        // On "Automatic", a busy, rate-limited or missing model is not the end: try the next best ones. A model the person chose is never swapped.
        if (!settings().auto || !retryable(first.status)) throw first;
        for (const name of rankModels((await models()).map(m => m.name)).filter(n => n !== model).slice(0, 2)) {
          try { data = await send(name); used = name; saveSettings({ model: name }); break; }
          catch (next) { if (!retryable(next.status)) throw next; }
        }
        if (!data) throw first;
      }
      const candidate = data?.candidates?.[0];
      const text = (candidate?.content?.parts || []).filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('').trim();
      if (!text) throw new Error(data?.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY' ? 'Google blocked this request with its safety filter. Try different text.' : 'Google returned an empty answer. Try again.');
      return { text, model: used, cut: candidate?.finishReason === 'MAX_TOKENS' };
    } finally { busy = false; }
  }

  return {
    status,
    setKey(key) {
      const k = String(key ?? '').trim();
      if (!/^[\x21-\x7E]{20,300}$/.test(k)) // printable characters, no spaces: newer Google keys can contain a dot, so the real check is Test connection
       throw new Error('That does not look like an API key. Copy it again from Google AI Studio.');
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows encryption is unavailable, so the key cannot be saved safely.');
      fs.writeFileSync(keyFile, safeStorage.encryptString(k), { mode: 0o600 });
      return status();
    },
    clearKey() { fs.rmSync(keyFile, { force: true }); saveSettings({ enabled: false }); return status(); },
    setEnabled(on) {
      if (on === true && !loadKey()) throw new Error('Save your API key first.');
      saveSettings({ enabled: on === true });
      return status();
    },
    setModel(name) {
      const m = String(name ?? '');
      if (m && !/^[a-z0-9][a-z0-9._-]{1,80}$/.test(m)) throw new Error('That is not a valid model name.');
      saveSettings({ model: m, auto: m === '' });
      return status();
    },
    models,
    /** Lists the models, picks one if none is chosen, and asks for one word. */
    async test() {
      const list = await models();
      if (!list.length) throw new Error('No Gemini model is available for this key.');
      const { model } = settings();
      if (!model || !list.some(m => m.name === model)) saveSettings({ model: pickModel(list.map(m => m.name)), auto: true });
      const r = await generate({ prompt: 'Reply with the single word OK.' });
      return { ok: true, model: r.model };
    },
    async ask(request) {
      if (!status().enabled) throw new Error('The AI assistant is off. Turn it on in Settings → AI assistant.');
      return generate({ system: request?.system, prompt: request?.prompt, json: request?.json === true });
    },
  };
}

module.exports = { createGemini, pickModel, rankModels, friendly, API, MAX_PROMPT };
