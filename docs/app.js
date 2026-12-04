'use strict';
// Audiobook Reader: plays a local audiobook and scrolls its transcript in sync.
// Books (audio blob + transcript) are stored in IndexedDB on this device only.

const $ = id => document.getElementById(id);
const audio = $('audio');

/* ---------- storage ---------- */
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('audiobook-reader', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('books', { keyPath: 'id' });
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function store(mode, fn) {
  const db = await dbp;
  return new Promise((res, rej) => {
    const t = db.transaction('books', mode);
    const req = fn(t.objectStore('books'));
    t.oncomplete = () => res(req && req.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
const allBooks = () => store('readonly', s => s.getAll());
const getBook = id => store('readonly', s => s.get(id));
const putBook = b => store('readwrite', s => s.put(b));
const delBook = id => store('readwrite', s => s.delete(id));

const prefs = JSON.parse(localStorage.getItem('prefs') || '{}');
const savePrefs = () => localStorage.setItem('prefs', JSON.stringify(prefs));
const posKey = id => 'pos:' + id;

/* ---------- transcript parsing ---------- */
// Normalised form: { segments: [{ start, end, words: [[start, end, text], ...] }] }
function parseTranscript(name, raw) {
  if (/\.json$/i.test(name) || /^\s*[\[{]/.test(raw)) {
    const j = JSON.parse(raw);
    const segs = Array.isArray(j) ? j : j.segments;
    return {
      title: j.title,
      chapters: Array.isArray(j.chapters) && j.chapters.length ? j.chapters : undefined,
      chaptersSource: j.chaptersSource,
      segments: segs.map(s => ({
        start: s.start, end: s.end,
        words: s.words && s.words.length ? s.words.map(w => Array.isArray(w) ? w : [w.start, w.end, w.word])
                                         : spread(s.start, s.end, s.text),
      })),
    };
  }
  return { segments: parseCues(raw).map(c => ({ start: c.start, end: c.end, words: spread(c.start, c.end, c.text) })) };
}
// SRT / VTT cues
function parseCues(raw) {
  const t = s => { const p = s.replace(',', '.').split(':').map(Number); return p.reduce((a, b) => a * 60 + b, 0); };
  const out = [];
  for (const block of raw.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n');
    const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map(x => x.trim().split(/\s/)[0]);
    const text = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (text) out.push({ start: t(a), end: t(b), text });
  }
  return out;
}
// No word timings: spread the cue's duration over its words by length.
function spread(start, end, text) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const total = words.reduce((n, w) => n + w.length + 1, 0) || 1;
  let t = start;
  return words.map(w => { const d = (end - start) * (w.length + 1) / total; const r = [t, t + d, w]; t += d; return r; });
}

/* ---------- chapters ---------- */
// Use the transcript's chapters if it has them, otherwise detect them (docs/chapters.js)
// and keep the result on the transcript. Returns true if it changed anything.
function ensureChapters(tr, duration) {
  if (!tr || (tr.chapters && tr.chapters.length)) return false;
  tr.chapters = Chapters.detect(tr, duration);
  tr.chaptersSource = 'detected';
  return true;
}
// Index of the chapter playing at time t (-1 if none).
function chapterIndex(chs, t) {
  let ans = -1;
  if (chs) for (let n = 0; n < chs.length && chs[n].start <= t + 0.05; n++) ans = n;
  return ans;
}

/* ---------- library view ---------- */
const fmt = s => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};

async function showLibrary() {
  closeBook();
  $('reader').hidden = true; $('library').hidden = false;
  document.title = 'Audiobook Reader';
  const books = (await allBooks()).sort((a, b) => (b.opened || b.added) - (a.opened || a.added));
  const ul = $('books'); ul.textContent = '';
  $('empty').hidden = books.length > 0;
  for (const b of books) {
    const pos = +localStorage.getItem(posKey(b.id)) || 0;
    const li = document.createElement('li');
    li.innerHTML = `<button class="open"><span class="name"></span><span class="meta"></span>
      <div class="prog"><i></i></div></button>
      <button class="icon del" aria-label="Remove book"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg></button>`;
    li.querySelector('.name').textContent = b.title;
    const chs = b.transcript && b.transcript.chapters, cn = chapterIndex(chs, pos);
    li.querySelector('.meta').textContent = (cn >= 0 ? chs[cn].title + ' · ' : '') +
      (b.duration ? `${fmt(pos)} of ${fmt(b.duration)}` : '') + (b.transcript ? '' : ' · no transcript');
    if (!b.transcript) {
      const add = document.createElement('button');
      add.className = 'addtr'; add.textContent = 'Add transcript';
      add.onclick = () => pickTranscript(b.id);
      li.querySelector('.open').after(add);
    }
    li.querySelector('.prog i').style.width = b.duration ? (100 * pos / b.duration).toFixed(1) + '%' : '0';
    li.querySelector('.open').onclick = () => { location.hash = b.id; };
    li.querySelector('.del').onclick = async () => {
      if (!confirm(`Remove “${b.title}” from this device?`)) return;
      await delBook(b.id); localStorage.removeItem(posKey(b.id)); localStorage.removeItem(histKey(b.id)); showLibrary();
    };
    ul.append(li);
  }
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate();
    $('storage').textContent = `Using ${(e.usage / 1e6).toFixed(0)} MB of local storage.`;
  }
}

$('add').onsubmit = async e => {
  e.preventDefault();
  const fa = $('f-audio').files[0], ft = $('f-text').files[0];
  const st = $('add-status'), btn = e.submitter || $('add').querySelector('button');
  try {
    btn.disabled = true;
    let tr = null;
    if (ft) { st.textContent = 'Reading transcript…'; tr = await readTranscript(ft); }
    st.textContent = 'Checking audio…';
    const duration = await probeDuration(fa);
    ensureChapters(tr, duration);
    const title = $('f-title').value.trim() || (tr && tr.title) || fa.name.replace(/\.[^.]+$/, '');
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    st.textContent = 'Saving to this device…';
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
    await putBook({ id, title, audio: fa, audioType: fa.type, transcript: tr, duration, added: Date.now() });
    $('add').reset(); st.textContent = '';
    location.hash = id;
  } catch (err) {
    st.textContent = 'Could not add book: ' + err.message;
  } finally { btn.disabled = false; }
};
async function readTranscript(file) {
  const tr = parseTranscript(file.name, await file.text());
  if (!tr.segments.length) throw new Error('No timed text found in the transcript file.');
  return tr;
}

// Add or replace the transcript of a stored book, from the library or the reader.
let attachTo = null;
function pickTranscript(id) { attachTo = id; $('f-attach').value = ''; $('f-attach').click(); }
$('f-attach').onchange = async () => {
  const f = $('f-attach').files[0], id = attachTo; if (!f || !id) return;
  try {
    const tr = await readTranscript(f);
    const b = await getBook(id); ensureChapters(tr, b.duration); b.transcript = tr; await putBook(b);
    if (book && book.id === id) { logEvent('transcript', audio.currentTime); book.transcript = tr; render(tr); cur = -1; follow = true; $('follow').hidden = true; sync(true); }
    else showLibrary();
  } catch (err) { alert('Could not read that transcript: ' + err.message); }
};

function probeDuration(blob) {
  return new Promise((res, rej) => {
    const a = new Audio(), url = URL.createObjectURL(blob);
    a.preload = 'metadata';
    a.onloadedmetadata = () => { URL.revokeObjectURL(url); res(a.duration); };
    a.onerror = () => { URL.revokeObjectURL(url); rej(new Error('This browser cannot play that audio file.')); };
    a.src = url;
  });
}

/* ---------- transfer between readers (including localhost) ---------- */
function transferBusy(busy) {
  $('export-backup').disabled = busy; $('import-backup').disabled = busy;
}
$('export-backup').onclick = async () => {
  transferBusy(true);
  const status = $('backup-status'); status.textContent = 'Preparing reader backup…';
  try {
    const books = await allBooks();
    const blob = await ReaderBackup.encode(books, localStorage);
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = `audiobook-reader-${new Date().toISOString().slice(0, 10)}.abr`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status.textContent = `Backup download started (${books.length} books). Open the other reader and choose Import reader data.`;
  } catch (err) { status.textContent = 'Could not export: ' + err.message; }
  finally { transferBusy(false); }
};
$('import-backup').onclick = () => { $('backup-file').value = ''; $('backup-file').click(); };
$('backup-file').onchange = async () => {
  const file = $('backup-file').files[0]; if (!file) return;
  transferBusy(true);
  const status = $('backup-status'); status.textContent = 'Reading reader backup…';
  try {
    const incoming = await ReaderBackup.decode(file), existing = await allBooks();
    const overlap = incoming.books.filter(b => existing.some(old => old.id === b.id));
    if (overlap.length && !confirm(`Replace ${overlap.length} existing book(s) and their progress, highlights, page data and history with this backup? Other books stay in the reader.`)) {
      status.textContent = 'Import cancelled.'; return;
    }
    const previous = Object.fromEntries(Object.keys(incoming.storage).map(key => [key, localStorage.getItem(key)]));
    const writeStorage = values => {
      for (const [key, value] of Object.entries(values)) {
        if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
      }
    };
    try {
      writeStorage(incoming.storage);
      const db = await dbp;
      await new Promise((resolve, reject) => {
        const tx = db.transaction('books', 'readwrite');
        tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error || new Error('Import aborted.'));
        try { for (const b of incoming.books) tx.objectStore('books').put(b); }
        catch (err) { tx.abort(); reject(err); }
      });
    } catch (err) {
      // Free space occupied by a partial import before restoring the previous values.
      for (const key of Object.keys(previous)) localStorage.removeItem(key);
      writeStorage(previous); throw err;
    }
    for (const key of Object.keys(prefs)) delete prefs[key];
    const restored = JSON.parse(localStorage.getItem('prefs') || '{}');
    for (const key of ['fs', 'rate']) if (typeof restored?.[key] === 'number') prefs[key] = restored[key];
    await showLibrary();
    status.textContent = `Imported ${incoming.books.length} books, with audio and saved reader data.`;
  } catch (err) { status.textContent = 'Could not import: ' + err.message; }
  finally { transferBusy(false); }
};

/* ---------- listening history ---------- */
// Every play, pause, skip, seek, etc. is logged per book, so an accidental jump
// can be undone. Entries: { at: wall-clock ms, k: kind, from: seconds, to: seconds, x: extra }
const HIST_MAX = 1000;
const histKey = id => 'hist:' + id;
const loadHist = id => { try { return JSON.parse(localStorage.getItem(histKey(id)) || '[]'); } catch { return []; } };
function logEvent(k, from, to = from, x) {
  if (!book) return;
  const h = loadHist(book.id);
  const e = { at: Date.now(), k, from: +(+from || 0).toFixed(1), to: +(+to || 0).toFixed(1) };
  if (x !== undefined) e.x = x;
  h.push(e);
  if (h.length > HIST_MAX) h.splice(0, h.length - HIST_MAX);
  localStorage.setItem(histKey(book.id), JSON.stringify(h));
  if (!$('history').hidden) renderHistory();
}
const LABELS = {
  open: 'Opened book', close: 'Closed book', play: 'Played', pause: 'Paused', ended: 'Reached the end',
  skip: 'Skipped', tap: 'Tapped a word', scrub: 'Dragged the slider', remote: 'Seek from lock screen / headset',
  key: 'Keyboard skip', restore: 'Went back via history', undo: 'Undid a jump', speed: 'Speed', sleep: 'Sleep timer',
  transcript: 'Transcript added', chapter: 'Jumped to chapter', highlight: 'Highlighted', page: 'Found print page',
};
function describe(e) {
  let l = LABELS[e.k] || e.k;
  if (e.k === 'skip' || e.k === 'key') l += ` ${e.to >= e.from ? '+' : '−'}${Math.round(Math.abs(e.to - e.from))}s`;
  if (e.k === 'speed') l += ` ${e.x}×`;
  if (e.k === 'sleep') l += e.x ? ` set for ${e.x} min` : ' fired, paused';
  if ((e.k === 'play' || e.k === 'pause') && e.x) l += ` (${e.x})`;
  if (e.k === 'chapter' && e.x) l += `: ${e.x}`;
  if (e.k === 'highlight' && e.x) l += ` (p. ${e.x})`;
  if (e.k === 'page' && e.x) l += `: p. ${e.x}`;
  return l;
}
const isJump = e => Math.abs(e.to - e.from) >= 1;
// A few words of transcript at a position, to recognise where it was.
function snippet(t) {
  if (!starts || !starts.length) return '';
  const i = wordAt(t);
  return spans.slice(i, i + 9).map(s => s.textContent).join(' ').replace(/[\s.,;:!?]+$/, '') + '…';
}
function clock(ms) {
  const d = new Date(ms), today = new Date().toDateString() === d.toDateString();
  const tm = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  return today ? tm : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + tm;
}
// Human-readable span of wall-clock time: "45s", "12m 30s", "3h 12m", "2d 4h".
function span(ms) {
  const x = Math.max(0, Math.round(ms / 1000));
  if (x < 60) return x + 's';
  if (x < 3600) return `${Math.floor(x / 60)}m ${x % 60}s`;
  if (x < 86400) return `${Math.floor(x / 3600)}h ${Math.floor(x / 60) % 60}m`;
  return `${Math.floor(x / 86400)}d ${Math.floor(x / 3600) % 24}h`;
}
const STOPS = new Set(['pause', 'close', 'ended']);
// Walk the log in time order, pairing each play with the stop that ended it.
// Plays get "since last listened"; stops get "listened for" (wall time and audio covered).
function annotate(h) {
  let playAt = null, playPos = 0, lastStop = null;
  for (const e of h) {
    if (e.k === 'play' && playAt === null) {
      e.since = lastStop === null ? -1 : e.at - lastStop;
      playAt = e.at; playPos = e.from;
    } else if (playAt !== null && (STOPS.has(e.k) || (e.k === 'sleep' && !e.x))) {
      e.length = e.at - playAt; e.audioFrom = playPos;
      playAt = null; lastStop = e.at;
    } else if (e.k === 'open' && playAt !== null) {
      playAt = null;              // app was killed mid-play; that session's end is unknown
    }
  }
  return playAt;                  // non-null: a session is in progress now
}
function renderHistory() {
  const ul = $('hist-list'); ul.textContent = '';
  const h = book ? loadHist(book.id) : [];
  $('hist-empty').hidden = h.length > 0;
  const nowFrom = annotate(h);
  if (nowFrom !== null && !audio.paused) {
    const li = document.createElement('li'); li.className = 'live';
    li.innerHTML = '<div class="hrow"><span class="what">Playing now</span></div><div class="dur"></div>';
    li.querySelector('.dur').textContent = `▶ ${span(Date.now() - nowFrom)} so far`;
    ul.append(li);
  }
  for (let n = h.length - 1; n >= 0; n--) {
    const e = h[n], li = document.createElement('li');
    li.innerHTML = `<div class="hrow"><span class="what"></span><span class="when"></span></div>
      <div class="dur" hidden></div><div class="pos"></div><div class="snip"></div><div class="go"></div>`;
    li.querySelector('.what').textContent = describe(e);
    li.querySelector('.when').textContent = clock(e.at);
    const d = li.querySelector('.dur');
    if (e.since !== undefined) {
      d.hidden = false; d.className = 'dur gap';
      d.textContent = e.since < 0 ? '⏱ First listen' : `⏱ ${span(e.since)} since you last listened`;
    } else if (e.length !== undefined) {
      d.hidden = false;
      d.textContent = `▶ Listened for ${span(e.length)}  ·  ${fmt(e.audioFrom)} → ${fmt(e.from)}`;
    }
    const cn = chapterIndex(chapters, e.from);
    li.querySelector('.pos').textContent = (isJump(e) ? `${fmt(e.from)} → ${fmt(e.to)}` : `at ${fmt(e.from)}`) +
      (cn >= 0 ? ` · ${chapters[cn].title}` : '');
    li.querySelector('.snip').textContent = snippet(e.from);
    const go = li.querySelector('.go');
    const btn = (label, t, cls) => { const b = document.createElement('button'); b.textContent = label; b.className = cls;
      b.onclick = () => { seekTo(t, 'restore'); closeHistory(); }; go.append(b); };
    btn(isJump(e) ? `Back to ${fmt(e.from)}` : `Go to ${fmt(e.from)}`, e.from, 'hgo');
    if (isJump(e)) btn(`Go to ${fmt(e.to)}`, e.to, 'hgo alt');
    ul.append(li);
  }
}
function openHistory() { renderHistory(); $('history').hidden = false; }
function closeHistory() { $('history').hidden = true; }

// All position changes go through here so they are logged, and big jumps offer Undo.
let undoTimer = 0;
function seekTo(t, kind, x) {
  if (!audio.duration) return;
  const from = audio.currentTime, to = Math.min(Math.max(0, t), audio.duration);
  audio.currentTime = to;
  logEvent(kind, from, to, x);
  follow = true; $('follow').hidden = true; sync(true); updateTime();
  if (kind !== 'undo' && Math.abs(to - from) >= 20) offerUndo(from);
}
function offerUndo(from) {
  const u = $('undo');
  u.textContent = `Undo jump · back to ${fmt(from)}`; u.hidden = false;
  u.onclick = () => { u.hidden = true; seekTo(from, 'undo'); };
  clearTimeout(undoTimer); undoTimer = setTimeout(() => { u.hidden = true; }, 8000);
}

// Why the next play/pause event happened (button, sleep timer...); otherwise it came from the system.
let cause = '';
const doPlay = c => { cause = c; audio.play(); };
const doPause = c => { cause = c; audio.pause(); };

/* ---------- reader ---------- */
let book = null, starts = null, spans = [], paraOf = [], paras = [], cur = -1, follow = true, raf = 0, objUrl = null;
let chapters = [], curChap = -2;

async function openBook(id) {
  const b = await getBook(id);
  if (!b) { location.hash = ''; return; }
  closeBook();
  ensureChapters(b.transcript, b.duration);   // books added before chapters existed
  book = b; b.opened = Date.now(); putBook(b);
  highlights = loadJSON(hlKey(b.id), []); anchors = loadJSON(pgKey(b.id), []); labelPage = null;
  $('library').hidden = true; $('reader').hidden = false;
  $('title').textContent = document.title = b.title;
  render(b.transcript);
  objUrl = URL.createObjectURL(b.audio);
  audio.src = objUrl;
  audio.playbackRate = prefs.rate || 1;
  $('speed').textContent = (prefs.rate || 1) + '×';
  const pos = +localStorage.getItem(posKey(id)) || 0;
  audio.addEventListener('loadedmetadata', () => {
    audio.currentTime = pos; $('dur').textContent = fmt(audio.duration); drawChapterUI();
    logEvent('open', pos);
    sync(true);
  }, { once: true });
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: b.title, artist: 'Audiobook Reader',
      artwork: [{ src: 'icon.svg', sizes: '512x512', type: 'image/svg+xml' }] });
  }
}
function closeBook() {
  if (!book) return;
  savePos(); logEvent('close', audio.currentTime); cause = 'close'; audio.pause(); audio.removeAttribute('src'); audio.load();
  if (objUrl) URL.revokeObjectURL(objUrl);
  book = null; objUrl = null; cur = -1; curChap = -2; chapters = []; $('text').textContent = '';
  highlights = []; anchors = []; $('paused').hidden = true;
}

// Paragraph breaks: a pause of over a second after a sentence (tuned on Whisper word timings),
// or a very long run of text.
const PARA_GAP = 1.0, PARA_MAX_WORDS = 150;
function render(tr) {
  const box = $('text'); box.textContent = '';
  const startList = []; spans = []; paraOf = []; paras = [];
  box.style.setProperty('--fs', (prefs.fs || 21) + 'px');
  chapters = (tr && tr.chapters) || []; curChap = -2;
  drawChapterUI();
  if (!tr) {
    starts = new Float64Array(0);
    box.innerHTML = `<div class="notr"><p>No transcript for this book yet. The audio plays without one.</p>
      <button class="primary">Add transcript</button>
      <p class="hint small">Use a .json from <code>tools/transcribe.py</code> (word-by-word highlighting)
      or any .vtt / .srt subtitle file (line-by-line).</p></div>`;
    box.querySelector('button').onclick = () => pickTranscript(book.id);
    return;
  }
  let p = null, prevEnd = -Infinity, prevWord = '', count = 0, nextCh = 0;
  const frag = document.createDocumentFragment();
  for (const seg of tr.segments) {
    for (const [s, e, w] of seg.words) {
      const t = w.trim(); if (!t) continue;
      const sentenceEnd = /[.!?"”’]$/.test(prevWord);
      let newChapter = false;
      while (nextCh < chapters.length && s >= chapters[nextCh].start - 0.05) {
        const c = chapters[nextCh], h = document.createElement('h2');
        h.className = 'ch ' + (c.kind || ''); h.textContent = c.title; h.dataset.c = nextCh;
        frag.append(h); nextCh++; newChapter = true;
      }
      if (!p || newChapter || (sentenceEnd && (s - prevEnd > PARA_GAP || count > PARA_MAX_WORDS))) {
        p = document.createElement('p'); frag.append(p); paras.push(p); count = 0;
      } else p.append(' ');
      const sp = document.createElement('span');
      sp.textContent = t; sp.dataset.i = spans.length;
      p.append(sp); spans.push(sp); startList.push(s); paraOf.push(paras.length - 1);
      prevEnd = e; prevWord = t; count++;
    }
  }
  box.append(frag);
  starts = Float64Array.from(startList);
  box.style.setProperty('--fs', (prefs.fs || 21) + 'px');
  box.scrollTop = 0;
  applyMarks();
  $('paused').hidden = !audio.paused;
}

// Index of the last word that has started at time t.
function wordAt(t) {
  let lo = 0, hi = starts.length - 1, ans = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (starts[m] <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

function sync(jump) {
  updateChapter();
  if (!book || !starts || !starts.length) return;
  const i = wordAt(audio.currentTime);
  if (i !== cur) {
    const old = spans[cur];
    if (old) { old.classList.remove('on'); if (paraOf[cur] !== paraOf[i]) paras[paraOf[cur]].classList.remove('now'); }
    spans[i].classList.add('on'); paras[paraOf[i]].classList.add('now');
    const moved = !old || Math.abs(spans[i].offsetTop - old.offsetTop) > 4;
    cur = i;
    const pg = anchors.length ? Math.round(Pages.estimate(anchorsW(), i)) : null;
    if (pg !== labelPage) { labelPage = pg; updateLabel(); }
    if (follow && (moved || jump)) scrollToCur(!jump);
  } else if (jump && follow) scrollToCur(false);
}
function scrollToCur(smooth) {
  const box = $('text'), el = spans[cur]; if (!el) return;
  const target = el.offsetTop - box.clientHeight * 0.38;
  box.scrollTo({ top: Math.max(0, target), behavior: smooth ? 'smooth' : 'auto' });
}
function loop() { sync(false); updateTime(); raf = requestAnimationFrame(loop); }

let scrubbing = false;
function updateTime() {
  if (scrubbing || !audio.duration) return;
  $('cur').textContent = fmt(audio.currentTime);
  $('scrub').value = Math.round(1000 * audio.currentTime / audio.duration);
}

let lastSave = 0;
function savePos() { if (book && audio.duration) localStorage.setItem(posKey(book.id), audio.currentTime.toFixed(1)); }

/* follow mode: stop auto-scrolling when the reader scrolls by hand */
const text = $('text');
const userScroll = () => { if (follow) { follow = false; $('follow').hidden = false; } };
['wheel', 'touchmove'].forEach(ev => text.addEventListener(ev, userScroll, { passive: true }));
$('follow').onclick = () => { follow = true; $('follow').hidden = true; scrollToCur(true); };

// Tap a word to jump there.
text.addEventListener('click', e => {
  if (!window.getSelection().isCollapsed) return;
  const h = e.target.closest('h2[data-c]');
  if (h) { goChapter(+h.dataset.c); return; }
  const sp = e.target.closest('span[data-i]'); if (!sp) return;
  seekTo(starts[+sp.dataset.i] + 0.01, 'tap');
  if (audio.paused) doPlay('tap');
});

/* ---------- highlights and print page numbers ---------- */
// Highlights: { id, start, end (seconds of first/last word), aOffset?, bOffset?, text, page|null, at }.
// Page anchors: { t (seconds of a word), p (page in the reader's print edition) }, learned from
// their answers. Both are stored by time so they survive replacing the transcript.
const hlKey = id => 'hl:' + id, pgKey = id => 'pages:' + id;
const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
let highlights = [], anchors = [];
function saveMarks() {
  localStorage.setItem(hlKey(book.id), JSON.stringify(highlights));
  localStorage.setItem(pgKey(book.id), JSON.stringify(anchors));
}
const anchorsW = () => anchors.map(a => ({ w: wordAt(a.t + 0.01), p: a.p }));
function learnPage(t, p) {
  // Pages.addAnchor only compares positions, so time works as the position here.
  anchors = Pages.addAnchor(anchors.map(a => ({ w: a.t, p: a.p })), t, p).map(a => ({ t: a.w, p: a.p }));
}
const wordsText = (a, b) => spans.slice(a, b + 1).map(s => s.textContent).join(' ');
const endsSentence = i => /[.!?]["”’)]*$/.test(spans[i].textContent);
function sentenceAround(i) {
  let a = i, b = i;
  while (a > 0 && i - a < 80 && !endsSentence(a - 1)) a--;
  while (b < spans.length - 1 && b - i < 80 && !endsSentence(b)) b++;
  return [a, b];
}
// Character offsets within the first and last timed words (absent on older highlights).
function passageText(a, b, aOffset = 0, bOffset = spans[b].textContent.length) {
  return spans.slice(a, b + 1).map((sp, n) =>
    sp.textContent.slice(n === 0 ? aOffset : 0, a + n === b ? bOffset : undefined)).join(' ');
}
function selectedPassage() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!text.contains(range.startContainer) || !text.contains(range.endContainer)) return null;
  let first = null, last = null;
  for (let i = 0; i < spans.length; i++) {
    if (!range.intersectsNode(spans[i])) continue;
    const walker = document.createTreeWalker(spans[i], NodeFilter.SHOW_TEXT);
    let node, offset = 0;
    while ((node = walker.nextNode())) {
      for (let j = 0; j < node.length; j++) {
        if (range.comparePoint(node, j) === 0 && range.comparePoint(node, j + 1) === 0) {
          if (!first) first = { i, offset: offset + j };
          last = { i, offset: offset + j + 1 };
        }
      }
      offset += node.length;
    }
  }
  return first ? { a: first.i, b: last.i, aOffset: first.offset, bOffset: last.offset } : null;
}
function applyMarks() {
  // Merge overlapping character intervals before rendering; keep each timed word intact.
  const intervals = new Map();
  for (const sp of spans) {
    if (sp.querySelector('mark')) sp.textContent = sp.textContent;
    sp.classList.remove('mark', 'mark-end');
  }
  if (!starts || !starts.length) return;
  for (const h of highlights) {
    const a = wordAt(h.start + 0.01), b = wordAt(h.end + 0.01);
    for (let i = a; i <= b; i++) {
      const lo = i === a ? (h.aOffset ?? 0) : 0;
      const hi = i === b ? (h.bOffset ?? spans[i].textContent.length) : spans[i].textContent.length;
      if (!intervals.has(i)) intervals.set(i, []);
      intervals.get(i).push([lo, hi]);
    }
  }
  for (const [i, ranges] of intervals) {
    const sp = spans[i], value = sp.textContent, merged = [];
    for (const [lo, hi] of ranges.sort((a, b) => a[0] - b[0])) {
      const prev = merged[merged.length - 1];
      if (prev && lo <= prev[1]) prev[1] = Math.max(prev[1], hi);
      else merged.push([lo, hi]);
    }
    sp.textContent = '';
    let pos = 0;
    for (const [lo, hi] of merged) {
      sp.append(value.slice(pos, lo));
      const mark = document.createElement('mark');
      mark.textContent = value.slice(lo, hi); sp.append(mark); pos = hi;
    }
    sp.append(value.slice(pos));
  }
}
// Where the story itself starts and ends (skipping credits), for the two calibration questions.
function storyBounds() {
  const story = chapters.filter(c => c.kind !== 'credits');
  const a = story.length ? wordAt(story[0].start + 0.06) : 0;
  const close = chapters.find(c => c.kind === 'credits' && c.start > 60);
  const b = close ? Math.max(a, wordAt(close.start + 0.06) - 1) : spans.length - 1;
  return [a, b];
}

// The highlight sheet: compose → (calibrate) → ask yes/earlier/later → saved.
let pending = null;   // { a, b, id? } word range being highlighted / edited
function startHighlight() {
  if (!starts || !starts.length) return;
  const selected = markSelection || selectedPassage();
  markSelection = null;
  doPause('highlight');
  const [a, b] = sentenceAround(Math.max(0, cur));
  pending = selected || { a, b };
  pending.base = { ...pending };
  window.getSelection().removeAllRanges();
  showCompose();
  $('hlsheet').hidden = false;
}
function body(html) { const el = $('hl-body'); el.innerHTML = html; return el; }
function quote(a, b, aOffset = 0, bOffset) { const q = document.createElement('blockquote'); q.className = 'hlq'; q.textContent = passageText(a, b, aOffset, bOffset); return q; }
function showCompose() {
  $('hl-title').textContent = 'Highlight';
  const el = body(`<div class="hlrow"><button id="hx-prev" class="hgo alt">+ sentence before</button>
      <button id="hx-next" class="hgo alt">+ sentence after</button><button id="hx-reset" class="hgo alt">Reset</button></div>
    <button id="hx-find" class="primary">Find the page in my book</button>
    <button id="hx-save" class="hgo alt wide">Save without a page number</button>`);
  el.prepend(quote(pending.a, pending.b, pending.aOffset, pending.bOffset));
  $('hx-prev').onclick = () => { if (pending.a > 0) { pending.a = sentenceAround(pending.a - 1)[0]; pending.aOffset = 0; showCompose(); } };
  $('hx-next').onclick = () => { if (pending.b < spans.length - 1) { pending.b = sentenceAround(pending.b + 1)[1]; delete pending.bOffset; showCompose(); } };
  $('hx-reset').onclick = () => { Object.assign(pending, { aOffset: undefined, bOffset: undefined }, pending.base); showCompose(); };
  $('hx-find').onclick = () => findPage();
  $('hx-save').onclick = () => saveHighlight(null);
}
function findPage() {
  if (!anchors.length) return calibrate(0);
  askPage(Pages.search(anchorsW(), pending.a));
}
// Two one-time questions give a straight-line page model for the whole book.
function calibrate(step) {
  const [a, b] = storyBounds();
  const w = step === 0 ? a : b;
  const words = step === 0 ? wordsText(a, Math.min(b, a + 11)) + '…' : '…' + wordsText(Math.max(a, b - 11), b);
  $('hl-title').textContent = `Set up page numbers (${step + 1} of 2)`;
  const el = body(`<p>${step === 0
      ? 'Your edition’s page numbers are unknown, so first two quick questions. Open your book to where the story <b>begins</b>:'
      : 'Now turn to where the story <b>ends</b>:'}</p>
    <blockquote class="hlq"></blockquote>
    <label class="pgin">Page number <input id="cal-p" type="number" inputmode="numeric" min="1"></label>
    <button id="cal-next" class="primary">Next</button>
    <button id="cal-skip" class="hgo alt wide">I don’t know / skip</button>`);
  el.querySelector('blockquote').textContent = words;
  const input = $('cal-p'); input.focus();
  const next = () => step === 0 ? calibrate(1) : askPage(Pages.search(anchorsW(), pending.a));
  $('cal-next').onclick = () => {
    const p = parseInt(input.value, 10);
    if (!(p > 0)) { input.focus(); return; }
    learnPage(starts[w], p); saveMarks(); next();
  };
  input.onkeydown = e => { if (e.key === 'Enter') $('cal-next').click(); };
  $('cal-skip').onclick = next;
}
// Interpolation search with galloping: ask the predicted page; earlier/later narrows it down.
function askPage(srch) {
  $('hl-title').textContent = 'Find the page';
  const range = isFinite(srch.hi) ? `pages ${srch.lo}–${srch.hi}` : `page ${srch.lo} or later`;
  const el = body(`<p class="hint small">Question ${srch.asked + 1}${srch.asked ? ' · narrowed to ' + range : ''}</p>
    <p class="askp">Does this passage <b>start</b> on <b>page ${srch.page}</b>?</p>
    <div class="hlrow three">
      <button data-a="earlier" class="hgo alt">◀ Earlier page</button>
      <button data-a="yes" class="hgo">Yes, page ${srch.page}</button>
      <button data-a="later" class="hgo alt">Later page ▶</button>
    </div>
    <label class="pgin">Or type the page <input id="ask-p" type="number" inputmode="numeric" min="1"></label>
    <button id="ask-set" class="hgo alt wide">Use this page</button>
    <button id="ask-words" class="hgo alt wide">Enter the first words of the page</button>`);
  el.prepend(quote(pending.a, Math.min(pending.b, pending.a + 30), pending.aOffset, pending.b <= pending.a + 30 ? pending.bOffset : undefined));
  for (const btn of el.querySelectorAll('[data-a]')) btn.onclick = () => {
    const found = srch.answer(btn.dataset.a);
    found == null ? askPage(srch) : pageFound(found);
  };
  $('ask-words').onclick = () => enterPageWords(srch);
  $('ask-set').onclick = () => { const p = parseInt($('ask-p').value, 10); if (p > 0) pageFound(p); };
  $('ask-p').onkeydown = e => { if (e.key === 'Enter') $('ask-set').click(); };
}
// A reader can transcribe the edges of any open print page instead of scanning it.
function enterPageWords(srch) {
  $('hl-title').textContent = 'Match the page';
  const el = body(`<p>Open your book to page ${srch.page}, or any nearby page. Enter a few words from its beginning and end, leaving out headers and page numbers.</p>
    <form id="page-words">
      <label class="page-words">Page number<input id="pw-page" type="number" min="1" step="1" required value="${srch.page}"></label>
      <label class="page-words">First words on the page<input id="pw-first" type="text" required autocomplete="off"></label>
      <label class="page-words">Last words on the page<input id="pw-last" type="text" required autocomplete="off"></label>
      <button class="primary" type="submit">Match these words</button>
    </form>
    <p id="pw-status" class="hint" role="status"></p>
    <div id="pw-match"></div>
    <button id="pw-back" class="hgo alt wide">Back to page questions</button>`);
  $('pw-back').onclick = () => askPage(srch);
  const clearMatch = () => { $('pw-match').textContent = ''; $('pw-status').textContent = ''; };
  el.querySelector('form').addEventListener('input', clearMatch);
  $('page-words').onsubmit = e => {
    e.preventDefault(); clearMatch();
    const page = Number($('pw-page').value);
    if (!Number.isInteger(page) || page < 1) return;
    const match = Pages.matchPage(spans.map(sp => sp.textContent), $('pw-first').value, $('pw-last').value);
    if (match.error) { $('pw-status').textContent = match.error; return; }
    const { a, b } = match, inside = pending.a >= a && pending.a <= b;
    $('pw-status').textContent = inside
      ? `The passage starts on page ${page}. Confirm the matched page below.`
      : `The passage starts ${pending.a < a ? 'before' : 'after'} page ${page}. Confirm this match to narrow the search.`;
    const result = $('pw-match');
    result.append(quote(a, Math.min(b, a + 15)));
    if (b > a + 15) result.append(quote(Math.max(a + 16, b - 15), b));
    const use = document.createElement('button'); use.className = 'primary';
    use.textContent = 'Use this matched page'; result.append(use);
    use.onclick = () => {
      learnPage(starts[a], page); learnPage(starts[b], page); saveMarks();
      labelPage = null;
      if (inside) pageFound(page);
      else askPage(Pages.search(anchorsW(), pending.a));
    };
  };
  $('pw-first').focus();
}
function pageFound(p) {
  learnPage(starts[pending.a], p);
  if (!pending.pageOnly) return saveHighlight(p);
  // "Find page" without highlighting: report it, offer to highlight too.
  saveMarks(); logEvent('page', starts[pending.a], starts[pending.a], p);
  labelPage = null; cur = -1; sync(false);
  $('hl-title').textContent = 'Page found';
  const el = body(`<p class="askp">This passage starts on <b>page ${p}</b> of your book.</p>
    <button id="pf-done" class="primary">Done</button>
    <button id="pf-mark" class="hgo alt wide">Highlight it too</button>`);
  el.prepend(quote(pending.a, Math.min(pending.b, pending.a + 30), pending.aOffset, pending.b <= pending.a + 30 ? pending.bOffset : undefined));
  $('pf-done').onclick = closeHlSheet;
  $('pf-mark').onclick = () => { pending.pageOnly = false; saveHighlight(p); };
}
// Find the print page of what's playing now, without making a highlight.
function findCurrentPage() {
  if (!starts || !starts.length) return;
  doPause('find page');
  const [a, b] = sentenceAround(Math.max(0, cur));
  pending = { a, b, base: [a, b], pageOnly: true };
  $('hlsheet').hidden = false;
  findPage();
}
function saveHighlight(page) {
  const a = pending.a, b = pending.b;
  const h = highlights.find(x => x.id === pending.id) ||
    { id: Date.now().toString(36), at: Date.now() };
  Object.assign(h, { start: starts[a], end: starts[b], text: passageText(a, b, pending.aOffset, pending.bOffset), aOffset: pending.aOffset, bOffset: pending.bOffset, page: page ?? h.page ?? null });
  if (!highlights.includes(h)) { highlights.push(h); logEvent('highlight', h.start, h.start, page ?? undefined); }
  highlights.sort((x, y) => x.start - y.start);
  saveMarks(); applyMarks(); labelPage = null; cur = -1; sync(false);
  pending = null; $('hlsheet').hidden = true;
  if (!$('hllist').hidden) renderHighlights();
}
function closeHlSheet() { pending = null; $('hlsheet').hidden = true; }

// The list of highlights.
function renderHighlights() {
  const ul = $('hl-items'); ul.textContent = '';
  $('hl-empty').hidden = highlights.length > 0;
  for (const h of highlights) {
    const li = document.createElement('li'), cn = chapterIndex(chapters, h.start);
    li.innerHTML = `<blockquote class="hlq"></blockquote><div class="pos"></div>
      <div class="go"><button class="hgo" data-k="go">Go to</button>
      <button class="hgo alt" data-k="page"></button><button class="hgo alt" data-k="del">Delete</button></div>`;
    li.querySelector('.hlq').textContent = h.text;
    li.querySelector('.pos').textContent = [h.page ? `p. ${h.page}` : 'No page yet', fmt(h.start),
      cn >= 0 ? chapters[cn].title : ''].filter(Boolean).join(' · ');
    li.querySelector('[data-k=page]').textContent = h.page ? 'Change page' : 'Find page';
    li.querySelector('[data-k=go]').onclick = () => { closeHighlights(); seekTo(h.start, 'restore'); };
    li.querySelector('[data-k=page]').onclick = () => {
      const a = wordAt(h.start + 0.01), b = wordAt(h.end + 0.01);
      pending = { a, b, aOffset: h.aOffset, bOffset: h.bOffset, base: [a, b], id: h.id };
      $('hlsheet').hidden = false; findPage();
    };
    li.querySelector('[data-k=del]').onclick = () => {
      if (!confirm('Delete this highlight?')) return;
      highlights = highlights.filter(x => x !== h); saveMarks(); applyMarks(); renderHighlights();
    };
    ul.append(li);
  }
  const n = anchors.length;
  $('pg-note').innerHTML = n
    ? `Page numbers are estimated from ${n} page${n > 1 ? 's' : ''} you’ve confirmed in your edition. <button id="pg-reset" class="linkish">Reset page data</button>`
    : 'Page numbers: the first time you use “Find the page”, you’ll be asked two questions to learn your edition.';
  const r = $('pg-reset');
  if (r) r.onclick = () => {
    if (!confirm('Forget all confirmed pages for this book? Highlights keep their page numbers.')) return;
    anchors = []; labelPage = null; saveMarks(); updateLabel(); renderHighlights();
  };
}
function openHighlights() { renderHighlights(); $('hllist').hidden = false; }
function closeHighlights() { $('hllist').hidden = true; }
$('hl-copy').onclick = async () => {
  const out = highlights.map(h => `${h.page ? 'p. ' + h.page : '(no page)'} [${fmt(h.start)}]\n“${h.text}”`).join('\n\n');
  try { await navigator.clipboard.writeText(`${book.title}: highlights\n\n${out}\n`); $('hl-copy').textContent = 'Copied'; }
  catch { $('hl-copy').textContent = 'Copy failed'; }
  setTimeout(() => { $('hl-copy').textContent = 'Copy all'; }, 1500);
};
let markSelection = null;
// Capture before a pointer press on the button can collapse the browser selection.
$('mark').addEventListener('pointerdown', () => { markSelection = selectedPassage(); });
$('mark').onclick = startHighlight;
$('findpg').onclick = findCurrentPage;
$('pg-now').onclick = findCurrentPage;
$('hl-close').onclick = closeHlSheet;
$('hll-close').onclick = closeHighlights;
$('hlsheet').addEventListener('click', e => { if (e.target.id === 'hlsheet') closeHlSheet(); });
$('hllist').addEventListener('click', e => { if (e.target.id === 'hllist') closeHighlights(); });

/* ---------- chapter navigation ---------- */
// Header subtitle: current chapter and, once pages are calibrated, the estimated print page.
let labelPage = null;
// Header subtitle: [current chapter ▾] [print page]. The page part is a button: before the
// edition is set up it reads "Find page", afterwards the estimate ("p. ≈53"); tap to pin it down.
function updateLabel() {
  const c = curChap >= 0 && chapters[curChap];
  $('chap-now').textContent = c ? c.title : '';
  $('chap-now').hidden = !c;
  $('pg-now').textContent = labelPage != null ? `p. ≈${labelPage}` : 'Find page';
  $('pg-now').hidden = !(starts && starts.length);
}
function drawChapterUI() {
  const has = chapters.length > 0;
  $('prevch').hidden = !has; $('nextch').hidden = !has;
  const ticks = $('ticks'); ticks.textContent = '';
  const d = (book && book.duration) || audio.duration;
  if (has && d) for (const c of chapters.slice(1)) {
    const i = document.createElement('i'); i.style.left = (100 * c.start / d) + '%'; ticks.append(i);
  }
}
function updateChapter() {
  const n = chapterIndex(chapters, audio.currentTime);
  if (n === curChap) return;
  curChap = n;
  updateLabel();
  if (!$('chapters').hidden) renderChapters();
}
function goChapter(n) {
  if (n < 0 || n >= chapters.length) return;
  seekTo(chapters[n].start, 'chapter', chapters[n].title);
}
// Previous: restart this chapter, or go to the one before if we are within 3 s of its start.
function prevChapter() {
  const n = chapterIndex(chapters, audio.currentTime);
  goChapter(n > 0 && audio.currentTime - chapters[n].start < 3 ? n - 1 : Math.max(0, n));
}
function nextChapter() { goChapter(chapterIndex(chapters, audio.currentTime) + 1); }

function renderChapters() {
  const ul = $('chap-list'); ul.textContent = '';
  const d = audio.duration || (book && book.duration) || 0, now = chapterIndex(chapters, audio.currentTime);
  const src = book && book.transcript && book.transcript.chaptersSource;
  $('chap-note').textContent = chapters.some(c => c.kind === 'pause')
    ? 'This recording has no chapter markers or spoken headings, so sections were estimated from long pauses in the narration.'
    : src === 'detected' ? 'Detected from the transcript.' : src === 'metadata' ? 'From the audio file\'s chapter markers.' : '';
  chapters.forEach((c, n) => {
    const end = n + 1 < chapters.length ? chapters[n + 1].start : d;
    const li = document.createElement('li'); if (n === now) li.className = 'now';
    li.innerHTML = `<button><span class="hrow"><span class="what"></span><span class="when"></span></span>
      <span class="snip"></span><span class="cbar"><i></i></span></button>`;
    li.querySelector('.what').textContent = c.title;
    li.querySelector('.when').textContent = `${fmt(c.start)} · ${span((end - c.start) * 1000)}`;
    li.querySelector('.snip').textContent = c.preview || (starts && starts.length ? snippet(c.start + 0.1) : '');
    const prog = n < now ? 1 : n > now ? 0 : (audio.currentTime - c.start) / Math.max(1, end - c.start);
    li.querySelector('.cbar i').style.width = (100 * Math.min(1, prog)).toFixed(1) + '%';
    li.querySelector('button').onclick = () => { goChapter(n); closeChapters(); };
    ul.append(li);
  });
}
function openChapters() {
  if (!chapters.length) return;
  renderChapters(); $('chapters').hidden = false;
  const now = $('chap-list').querySelector('.now'); if (now) now.scrollIntoView({ block: 'center' });
}
function closeChapters() { $('chapters').hidden = true; }
$('chap-now').onclick = () => chapters.length ? openChapters() : openHighlights();
$('chap-close').onclick = closeChapters;
$('chapters').addEventListener('click', e => { if (e.target.id === 'chapters') closeChapters(); });
$('prevch').onclick = prevChapter;
$('nextch').onclick = nextChapter;

/* ---------- player controls ---------- */
const skip = (d, kind = 'skip') => seekTo(audio.currentTime + d, kind);
$('play').onclick = () => audio.paused ? doPlay('button') : doPause('button');
$('rew').onclick = () => skip(-15);
$('fwd').onclick = () => skip(15);
const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
$('speed').onclick = () => {
  const r = RATES[(RATES.indexOf(audio.playbackRate) + 1) % RATES.length] || 1;
  audio.playbackRate = prefs.rate = r; savePrefs(); $('speed').textContent = r + '×';
  logEvent('speed', audio.currentTime, audio.currentTime, r);
};
// Text size: tap Aa to cycle through sizes.
const SIZES = [16, 18, 21, 24, 28, 32];
$('fs').onclick = () => {
  prefs.fs = SIZES[(SIZES.indexOf(prefs.fs || 21) + 1) % SIZES.length]; savePrefs();
  text.style.setProperty('--fs', prefs.fs + 'px'); requestAnimationFrame(() => scrollToCur(false));
};
$('hist').onclick = openHistory;
$('hls').onclick = () => book && openHighlights();
$('hist-close').onclick = closeHistory;
$('history').addEventListener('click', e => { if (e.target.id === 'history') closeHistory(); });
$('attach').onclick = () => book && pickTranscript(book.id);
$('back').onclick = () => { location.hash = ''; };

const scrub = $('scrub');
scrub.addEventListener('input', () => { scrubbing = true; $('cur').textContent = fmt(scrub.value / 1000 * audio.duration); });
scrub.addEventListener('change', () => {
  scrubbing = false; seekTo(scrub.value / 1000 * audio.duration, 'scrub');
});

// Sleep timer: tap to cycle off → 15 → 30 → 60 minutes.
const SLEEPS = [0, 15, 30, 60];
let sleepIdx = 0, sleepTimer = 0;
$('sleep').onclick = () => {
  sleepIdx = (sleepIdx + 1) % SLEEPS.length; clearTimeout(sleepTimer);
  const m = SLEEPS[sleepIdx], b = $('sleep');
  b.classList.toggle('armed', !!m); b.textContent = m ? m + 'm' : 'Zz';
  logEvent('sleep', audio.currentTime, audio.currentTime, m);
  if (m) sleepTimer = setTimeout(() => { logEvent('sleep', audio.currentTime); doPause('sleep timer'); sleepIdx = 0; b.classList.remove('armed'); b.textContent = 'Zz'; }, m * 60e3);
};

/* keep the screen on while playing, so the text stays visible */
let lock = null;
async function wake(on) {
  try {
    if (on && !lock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      lock = await navigator.wakeLock.request('screen'); lock.onrelease = () => { lock = null; };
    } else if (!on && lock) { await lock.release(); lock = null; }
  } catch { /* not allowed; fine */ }
}

audio.addEventListener('play', () => {
  if (book && audio.src) logEvent('play', audio.currentTime, audio.currentTime, cause || 'system'); cause = '';
  $('play').classList.add('playing'); $('play').setAttribute('aria-label', 'Pause'); $('paused').hidden = true;
  cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); wake(true);
});
audio.addEventListener('ended', () => logEvent('ended', audio.currentTime));
audio.addEventListener('pause', () => {
  if (cause !== 'close' && book && audio.src && !audio.ended) logEvent('pause', audio.currentTime, audio.currentTime, cause || 'system'); cause = '';
  $('play').classList.remove('playing'); $('play').setAttribute('aria-label', 'Play');
  $('paused').hidden = !(book && starts && starts.length);
  cancelAnimationFrame(raf); savePos(); wake(false);
});
audio.addEventListener('timeupdate', () => {
  if (Date.now() - lastSave > 5000) { lastSave = Date.now(); savePos(); }
  if (audio.paused || document.hidden) { sync(false); updateTime(); }
  if ('mediaSession' in navigator && audio.duration && navigator.mediaSession.setPositionState) {
    try { navigator.mediaSession.setPositionState({ duration: audio.duration, position: audio.currentTime, playbackRate: audio.playbackRate }); } catch {}
  }
});
audio.addEventListener('seeked', () => { if (audio.paused) { sync(true); updateTime(); } });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) savePos();
  else if (!audio.paused) { wake(true); sync(true); }
});
window.addEventListener('pagehide', savePos);

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => doPlay('lock screen / headset'));
  ms.setActionHandler('pause', () => doPause('lock screen / headset'));
  ms.setActionHandler('seekbackward', () => skip(-15, 'remote'));
  ms.setActionHandler('seekforward', () => skip(15, 'remote'));
  try { ms.setActionHandler('seekto', d => seekTo(d.seekTime, 'remote')); } catch {}
  // Headset double/triple press and the notification's next/previous buttons move by chapter.
  try { ms.setActionHandler('previoustrack', () => chapters.length ? prevChapter() : skip(-15, 'remote')); } catch {}
  try { ms.setActionHandler('nexttrack', () => chapters.length ? nextChapter() : skip(15, 'remote')); } catch {}
}

document.addEventListener('keydown', e => {
  if (!book || e.target.tagName === 'INPUT') return;
  if (e.key === ' ') { e.preventDefault(); $('play').click(); }
  else if (e.key === 'ArrowLeft') skip(-5, 'key');
  else if (e.key === 'ArrowRight') skip(5, 'key');
});

/* ---------- routing ---------- */
function route() { const id = location.hash.slice(1); id ? openBook(id) : showLibrary(); }
window.addEventListener('hashchange', route);
route();
window.appStarted = true;

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
