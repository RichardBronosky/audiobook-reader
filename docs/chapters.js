// Chapter detection from a timed transcript.
// Shared by the web app (window.Chapters) and tools/chapters.mjs (Node, via require).
//
// A transcript is { segments: [{ start, end, words: [[start, end, text], ...] }] }.
// A chapter is   { start: seconds, title, kind, preview }, where kind is one of
//   'credits'  opening or closing credits of the recording
//   'heading'  a spoken heading such as "Chapter Three" or "Prologue"
//   'pause'    no headings found; an estimated section break at a long pause in the narration
//   'metadata' / 'manual' (set by tools/chapters.mjs, never by detect())
(function (root) {
  'use strict';

  const NUMS = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen ' +
    'sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred ' +
    'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth last final';
  const NUM = `(?:\\d+|[ivxlc]+|${NUMS.split(' ').join('|')})`;
  const NUMBERED = new RegExp(`^(chapter|part|book|act|volume)\\s+${NUM}\\b`, 'i');
  const NAMED = /^(prologue|epilogue|introduction|foreword|preface|afterword|interlude|conclusion|postscript|acknowledg(e)?ments)\b/i;
  const OPENING = /\b(presents|read by|narrated by|performed by|recorded (by|for)|copyright|unabridged|abridged)\b/i;
  const CLOSING = /\b(this has been|you have been listening|was produced by|produced by|was recorded|was written by|copyright|end of (the )?book)/i;
  const SENTENCE_END = /[.!?"”’)]$/;

  const clean = t => t.replace(/^[\s"'“”‘’(]+|[\s"'“”‘’(),;:.!?-]+$/g, '');

  function flatten(tr) {
    const W = [];
    for (const seg of tr.segments || []) {
      let first = true;
      for (const [s, e, w] of seg.words || []) {
        const t = String(w).trim(); if (!t) continue;
        W.push({ s, e, t, segStart: first }); first = false;
      }
    }
    return W;
  }
  const text = (W, i, n) => W.slice(i, i + n).map(w => w.t).join(' ');
  const gapBefore = (W, i) => (i === 0 ? Infinity : W[i].s - W[i - 1].e);
  function preview(W, i, skip = 0, n = 10) {
    const s = text(W, i + skip, n);
    return s ? s.replace(/[\s.,;:!?]+$/, '') + '…' : '';
  }
  // Index of the first word starting at or after t.
  function indexAt(W, t) {
    let lo = 0, hi = W.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (W[m].s < t - 0.05) lo = m + 1; else hi = m; }
    return lo;
  }

  // The biggest sentence-ending pause in [a, b) of the word list; returns the index after it.
  function biggestBreak(W, a, b) {
    let best = -1, bestGap = 0;
    for (let i = Math.max(1, a); i < b && i < W.length; i++) {
      const g = gapBefore(W, i);
      if (g >= bestGap && SENTENCE_END.test(W[i - 1].t)) { bestGap = g; best = i; }  // ties: the later one
    }
    return { i: best, gap: bestGap };
  }

  function detect(tr, duration) {
    const W = flatten(tr);
    if (!W.length) return [];
    const dur = duration || W[W.length - 1].e;
    const out = [];

    // 1. Opening credits: "X presents… read by Y" in the first few minutes, then a clear pause.
    let storyIdx = 0;
    const openEnd = indexAt(W, Math.min(240, Math.max(60, dur * 0.1)));
    const credit = W.slice(0, openEnd).findIndex((w, i) => OPENING.test(text(W, i, 3)));
    if (credit >= 0) {
      // The story starts after the first clear pause that follows the credits phrase.
      for (let i = credit + 1; i < openEnd; i++) {
        if (gapBefore(W, i) >= 1.5 && SENTENCE_END.test(W[i - 1].t)) {
          out.push({ start: 0, title: 'Opening credits', kind: 'credits', preview: preview(W, 0) });
          storyIdx = i; break;
        }
      }
    }

    // 2. Closing credits: a credits phrase in the last few minutes, after a clear pause.
    let endIdx = W.length;
    const tailStart = indexAt(W, dur - Math.min(420, dur * 0.1));
    for (let i = Math.max(tailStart, storyIdx + 1); i < W.length; i++) {
      const cm = text(W, i, 4).match(CLOSING);
      if (!cm || cm.index !== 0) continue;
      const br = biggestBreak(W, Math.max(storyIdx + 1, i - 80), i + 1);
      if (br.i > 0 && br.gap >= 2) { endIdx = br.i; break; }
    }

    // 3. Spoken headings ("Chapter Seven", "Part Two", "Prologue") right after a pause.
    const heads = [];
    for (let i = storyIdx; i < endIdx; i++) {
      if (gapBefore(W, i) < 0.8 && i !== storyIdx) continue;
      const lead = text(W, i, 4).replace(/[^\w\s'-]/g, ' ').replace(/\s+/g, ' ').trim();
      const m = lead.match(NUMBERED) || lead.match(NAMED);
      if (!m) continue;
      // Title: the heading, plus a spoken subtitle ("Chapter 3. The Return") when the subtitle
      // follows closely and is itself followed by a longer pause.
      const h = i + m[0].split(' ').length;
      let j = h;
      while (j < endIdx - 1 && j < h + 8 && gapBefore(W, j + 1) < 0.6) j++;
      j = (j < h + 8 && j + 1 < endIdx && gapBefore(W, h) < gapBefore(W, j + 1)) ? j + 1 : h;
      const title = clean(text(W, i, j - i));
      heads.push({ start: W[i].s, title: title[0].toUpperCase() + title.slice(1), kind: 'heading',
                   preview: preview(W, i, j - i) });
    }

    let body;
    if (heads.length >= 2) {
      body = heads;
      if (W[storyIdx].s < heads[0].start - 30) {
        body.unshift({ start: W[storyIdx].s, title: 'Beginning', kind: 'heading', preview: preview(W, storyIdx) });
      }
    } else {
      // 4. No headings: estimated sections at the longest pauses between transcript segments
      // (Whisper starts a new segment at real pauses; gaps inside a segment can be dropped words).
      const spacing = Math.min(600, Math.max(180, dur / 30));
      const cands = [];
      for (let i = storyIdx + 1; i < endIdx; i++) {
        const g = gapBefore(W, i);
        if (W[i].segStart && g >= 1.2 && SENTENCE_END.test(W[i - 1].t)) cands.push({ i, g });
      }
      cands.sort((a, b) => b.g - a.g);
      const storyStart = W[storyIdx].s, storyEnd = endIdx < W.length ? W[endIdx].s : dur;
      const picked = [];
      for (const c of cands) {
        const t = W[c.i].s;
        if (t - storyStart < spacing || storyEnd - t < spacing / 2) continue;
        if (picked.some(p => Math.abs(W[p].s - t) < spacing)) continue;
        picked.push(c.i);
      }
      body = [storyIdx, ...picked.sort((a, b) => a - b)].map((i, n) => ({
        start: W[i].s, title: `Section ${n + 1}`, kind: 'pause', preview: preview(W, i),
      }));
    }
    out.push(...body);
    if (endIdx < W.length) {
      out.push({ start: W[endIdx].s, title: 'Closing credits', kind: 'credits', preview: preview(W, endIdx) });
    }
    out[0].start = 0;               // the first chapter covers the very beginning
    return out.map(c => ({ ...c, start: Math.round(c.start * 100) / 100 }));
  }

  // "1:02:03 Title" / "62:03 Title" lines -> chapters (blank lines and # comments ignored).
  function parseList(raw) {
    const out = [];
    for (const line of raw.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d+(?::\d+){0,2}(?:\.\d+)?)\s+(.+)$/);
      if (!m || line.trim().startsWith('#')) continue;
      const start = m[1].split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
      out.push({ start, title: m[2].trim(), kind: 'manual' });
    }
    return out.sort((a, b) => a.start - b.start);
  }

  const api = { detect, parseList };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Chapters = api;
})(typeof self !== 'undefined' ? self : this);
