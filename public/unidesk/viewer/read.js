// Read aloud: speaks the page sentence by sentence with pause, voice, speed and a highlight on the sentence being read.
// Uses the system voices (speechSynthesis); nothing is sent anywhere.
import { joinItems, splitSentences, speakable, overlapping, sentenceAt, parsePrefs, clampRate, MIN_RATE, MAX_RATE } from './read-rules.js';

const PREFS = 'pv-read';
const read = key => { try { return localStorage.getItem(key); } catch { return null; } };

export function createReader({ root, main, tab, go, notify }) {
  const synth = globalThis.speechSynthesis;
  let bar = null, st = null, gen = 0, prefs = parsePrefs(read(PREFS)); // gen changes whenever speech is restarted, so late callbacks can tell they are old
  const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch {} };
  const wait = ms => new Promise(r => setTimeout(r, ms));

  /** The text-layer pieces of a drawn page, in order, or null while the page is not ready. */
  function collect(n) {
    const text = main.querySelector(`[data-n="${n}"] .pv-text[data-ready]`);
    if (!text) return null;
    const items = [], els = [];
    for (const node of text.querySelectorAll('span:not(.markedContent), br')) {
      if (node.tagName === 'BR') { if (items.length) items[items.length - 1].eol = true; continue; }
      items.push({ str: node.textContent, eol: false }); els.push(node);
    }
    return { items, els };
  }
  async function waitFor(n, mine) {
    for (let t = 0; t < 40; t++) { if (mine !== gen) return null; const c = collect(n); if (c) return c; await wait(100); }
    return null;
  }

  function clearLight() { for (const el of main.querySelectorAll('.reading')) el.classList.remove('reading'); }
  function light() {
    clearLight();
    const s = st.sentences[st.i], c = collect(st.page);
    if (!c) return;
    const j = joinItems(c.items);
    if (j.raw !== st.raw) return; // the page changed under us; keep reading, skip the highlight
    const hit = overlapping(j.ranges, s.start, s.end).map(k => c.els[k]);
    hit.forEach(el => el.classList.add('reading'));
    const box = main.getBoundingClientRect(), at = hit[0]?.getBoundingClientRect();
    if (at && (at.bottom > box.bottom || at.top < box.top || at.right > box.right || at.left < box.left)) hit[0].scrollIntoView({ block: 'center', inline: 'center' });
  }

  function label() {
    if (!bar) return;
    const play = bar.querySelector('[data-r=play]');
    const paused = !st || st.paused;
    play.textContent = paused ? '▶' : '⏸'; play.title = play.ariaLabel = !st ? 'Start reading' : paused ? 'Resume' : 'Pause (P)';
    bar.querySelector('.pv-read-at').textContent = st ? `Page ${st.page} · sentence ${st.i + 1} of ${st.sentences.length}${st.paused ? ' · paused' : ''}` : 'Stopped';
  }

  function voiceFor(utt) {
    const v = prefs.voice && synth.getVoices().find(x => x.voiceURI === prefs.voice);
    if (v) { utt.voice = v; utt.lang = v.lang; }
  }
  function say(delay = 0) {
    light(); label();
    const mine = gen, utt = new SpeechSynthesisUtterance(speakable(st.sentences[st.i].text));
    utt.rate = prefs.rate; voiceFor(utt);
    utt.onend = () => { if (mine === gen && st && !st.paused) advance(); };
    utt.onerror = e => { if (mine !== gen || e.error === 'canceled' || e.error === 'interrupted') return; notify('Read aloud stopped: the voice reported an error'); stop(); };
    st.utt = utt; // keep a reference so it is not collected before it ends
    if (delay) setTimeout(() => { if (mine === gen) synth.speak(utt); }, delay); else synth.speak(utt);
  }
  /** Stops the current voice and speaks the current sentence again, e.g. after a voice or speed change. */
  const restart = () => { gen++; synth.cancel(); say(40); };

  async function load(n, from = 'start') {
    const mine = ++gen; synth.cancel();
    st.page = n; st.paused = false; st.sentences = []; st.i = 0; label();
    go(n);
    const c = await waitFor(n, mine);
    if (mine !== gen || !st) return;
    let items;
    if (c) items = c.items;
    else try { items = (await (await st.tab.doc.getPage(n)).getTextContent()).items.filter(i => typeof i.str === 'string').map(i => ({ str: i.str, eol: !!i.hasEOL })); } catch { items = []; }
    if (mine !== gen || !st) return;
    st.raw = joinItems(items).raw; st.sentences = splitSentences(st.raw);
    if (!st.sentences.length) {
      st.empty++;
      if (prefs.auto && n < st.tab.doc.numPages && st.empty < 3) return load(n + 1);
      notify(st.spoke ? 'Finished reading' : st.empty > 1 ? 'No readable text found. Scanned pages need 👁️ OCR first.' : 'No readable text on this page. Scanned pages need 👁️ OCR first.');
      return stop();
    }
    st.empty = 0; st.spoke = true;
    st.i = from === 'end' ? st.sentences.length - 1 : typeof from === 'number' ? sentenceAt(st.sentences, from) : 0;
    say();
  }

  function advance() {
    if (st.i + 1 < st.sentences.length) { st.i++; return say(); }
    if (prefs.auto && st.page < st.tab.doc.numPages) return load(st.page + 1);
    notify('Finished reading'); stop();
  }

  /** The text offset the selection starts at, with its page, or null. */
  function fromSelection() {
    const s = getSelection();
    if (!s || !s.rangeCount || s.isCollapsed) return null;
    const r = s.getRangeAt(0), start = r.startContainer;
    if (!main.contains(start)) return null;
    const pageEl = (start.nodeType === 1 ? start : start.parentElement)?.closest?.('.pv-page');
    const n = pageEl && +pageEl.dataset.n, c = n && collect(n);
    if (!c) return null;
    const k = c.els.findIndex(el => el.contains(start));
    if (k < 0) return null;
    const at = joinItems(c.items).ranges[k].start + (start.nodeType === 3 && c.els[k].firstChild === start ? r.startOffset : 0);
    return { page: n, at };
  }

  function begin() {
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return notify('Read aloud is not available on this computer');
    const t = tab(), sel = fromSelection();
    gen++; synth.cancel();
    st = { tab: t, page: t.page, raw: '', sentences: [], i: 0, paused: false, empty: 0, spoke: false, utt: null };
    load(sel?.page ?? t.page, sel ? sel.at : 'start');
  }

  function stop() {
    gen++; synth?.cancel(); st = null; clearLight(); label();
  }
  function toggle() {
    if (bar) { stop(); synth?.removeEventListener?.('voiceschanged', bar.fill); bar.remove(); bar = null; return; }
    if (!synth) return notify('Read aloud is not available on this computer');
    build(); begin();
  }
  function pauseOrPlay() {
    if (!st) return begin();
    if (st.paused) { st.paused = false; gen++; synth.cancel(); say(40); }
    else { st.paused = true; gen++; synth.cancel(); label(); }
  }
  function step(dir) {
    if (!st) return begin();
    if (!st.sentences.length) return;
    gen++; synth.cancel(); st.paused = false;
    if (dir > 0) { if (st.i + 1 < st.sentences.length) { st.i++; return say(40); } return st.page < st.tab.doc.numPages ? load(st.page + 1) : (notify('Finished reading'), stop()); }
    if (st.i > 0) { st.i--; return say(40); }
    return st.page > 1 ? load(st.page - 1, 'end') : say(40);
  }

  function build() {
    bar = document.createElement('div'); bar.className = 'pv-bar pv-readbar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Read aloud');
    const button = (r, label, title, run) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.r = r; b.textContent = label; b.title = title; b.setAttribute('aria-label', title); b.onclick = e => { e.stopPropagation(); run(); }; return b; };
    const voices = document.createElement('select'); voices.setAttribute('aria-label', 'Voice');
    const fill = () => {
      const list = [...synth.getVoices()].sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
      voices.replaceChildren(new Option('Default voice', ''), ...list.map(v => new Option(`${v.name} (${v.lang})`, v.voiceURI)));
      voices.value = list.some(v => v.voiceURI === prefs.voice) ? prefs.voice : '';
    };
    fill(); synth.addEventListener?.('voiceschanged', fill); bar.fill = fill;
    voices.onchange = () => { prefs.voice = voices.value; savePrefs(); if (st && !st.paused) restart(); };
    const speed = Object.assign(document.createElement('input'), { type: 'range', min: MIN_RATE, max: MAX_RATE, step: 0.1, value: prefs.rate }), speedText = document.createElement('span');
    speed.setAttribute('aria-label', 'Reading speed'); speedText.className = 'pv-read-speed'; speedText.textContent = prefs.rate.toFixed(1) + '×';
    speed.oninput = () => { speedText.textContent = clampRate(speed.value).toFixed(1) + '×'; };
    speed.onchange = () => { prefs.rate = clampRate(speed.value); savePrefs(); if (st && !st.paused) restart(); };
    const auto = Object.assign(document.createElement('input'), { type: 'checkbox', checked: prefs.auto }), autoLabel = document.createElement('label');
    auto.onchange = () => { prefs.auto = auto.checked; savePrefs(); };
    autoLabel.append(auto, ' Next pages');
    const at = document.createElement('span'); at.className = 'pv-read-at'; at.setAttribute('aria-live', 'polite');
    bar.append(button('prev', '⏮', 'Previous sentence', () => step(-1)), button('play', '▶', 'Start reading', pauseOrPlay), button('next', '⏭', 'Next sentence', () => step(1)), button('stop', '⏹', 'Stop', stop),
      voices, speed, speedText, autoLabel, at, button('close', '✕', 'Close read aloud', toggle));
    root.querySelector('.pv-body').before(bar);
    label();
  }

  return {
    toggle, stop,
    /** P pauses or resumes while reading. Returns true when the key was used. */
    key(k) { if (k !== 'p' || !st) return false; pauseOrPlay(); return true; },
    /** Escape stops the reading. Returns false when nothing is being read. */
    escape() { if (!st) return false; stop(); return true; },
    reading: () => !!st,
  };
}
