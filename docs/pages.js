// Map positions in the transcript to page numbers of a printed edition, from pages the
// reader has confirmed ("anchors"), and find an exact page by asking yes/earlier/later.
// Shared by the web app (window.Pages) and Node tests.
//
// An anchor is { w: word index in the transcript, p: page number }.
//
// Estimate: piecewise-linear interpolation between neighbouring anchors (page numbers grow
// steadily with the text); outside the anchors, extrapolate at the average words-per-page
// of the outermost anchors, or a typical 250 words per page with only one anchor.
//
// Search: interpolation search with exponential (galloping) fallback. Ask about the
// estimated page first; if the answer is "earlier" or "later", step 1, 2, 4, 8… pages that
// way until the page is bracketed, then bisect. Confirmed anchors bound the range, since an
// earlier passage can never be on a later page.
(function (root) {
  'use strict';
  const DEFAULT_WORDS_PER_PAGE = 250;

  const sorted = anchors => anchors.slice().sort((a, b) => a.w - b.w);

  function pagesPerWord(a) {
    if (a.length >= 2) {
      const f = a[0], l = a[a.length - 1];
      if (l.w > f.w && l.p > f.p) return (l.p - f.p) / (l.w - f.w);
    }
    return 1 / DEFAULT_WORDS_PER_PAGE;
  }

  // Estimated page (fractional) for word index w, or null with no anchors.
  function estimate(anchors, w) {
    const a = sorted(anchors);
    if (!a.length) return null;
    const k = pagesPerWord(a);
    const i = a.findIndex(x => x.w > w);
    if (i === 0) return Math.max(1, a[0].p + (w - a[0].w) * k);
    if (i === -1) return a[a.length - 1].p + (w - a[a.length - 1].w) * k;
    const L = a[i - 1], R = a[i];
    return R.w === L.w ? L.p : L.p + (w - L.w) * (R.p - L.p) / (R.w - L.w);
  }

  // Pages ruled in by anchors: not before an earlier anchor's page, not after a later one's.
  function bounds(anchors, w) {
    let lo = 1, hi = Infinity;
    for (const x of anchors) {
      if (x.w <= w) lo = Math.max(lo, x.p);
      if (x.w >= w) hi = Math.min(hi, x.p);
    }
    return { lo, hi };
  }

  // Add an anchor; drop any older ones that contradict it (newest answer wins).
  function addAnchor(anchors, w, p) {
    const keep = anchors.filter(x => !(x.w === w || (x.w < w && x.p > p) || (x.w > w && x.p < p)));
    keep.push({ w, p });
    return sorted(keep);
  }

  // Interactive search for the page holding word w. Call answer('yes'|'earlier'|'later')
  // until it returns a page number; `page` is the page to ask about next.
  function search(anchors, w) {
    let { lo, hi } = bounds(anchors, w);
    if (lo > hi) { lo = 1; hi = Infinity; }            // anchors inconsistent: ignore them
    const est = estimate(anchors, w);
    let q = clamp(Math.round(est == null ? lo : est), lo, hi), step = 1, asked = 0;
    const seen = new Set();
    function clamp(x, a, b) { return Math.min(Math.max(x, a), b); }
    return {
      get page() { return q; }, get lo() { return lo; }, get hi() { return hi; }, get asked() { return asked; },
      estimate: est,
      answer(ans) {
        asked++;
        if (ans === 'yes') return q;
        if (ans === 'earlier') hi = q - 1; else lo = q + 1;
        seen.add(ans);
        if (lo > hi) {                                   // contradictory answers: look around again
          lo = Math.max(1, q - 10); hi = q + 10; seen.clear(); step = 1;
        }
        if (lo === hi) return lo;                        // only one page left: that's it
        const bracketed = seen.size === 2 || (isFinite(hi) && hi - lo <= 2 * step);
        if (bracketed) q = Math.floor((lo + hi) / 2);
        else { q = ans === 'earlier' ? q - step : q + step; step *= 2; }
        q = clamp(q, lo, hi);
        return null;
      },
    };
  }

  // Match print-page boundaries despite punctuation, case, spacing, or line-end hyphens.
  // Keep all plausible pairs: repeated phrases must be clarified, never silently guessed.
  function matchPage(words, first, last) {
    const normal = s => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const head = normal(first), tail = normal(last);
    if (head.length < 6 || tail.length < 6) return { error: 'Enter a few more words in both fields.' };
    let text = '';
    const indices = [];
    words.forEach((w, i) => {
      const value = normal(w); text += value;
      for (let n = 0; n < value.length; n++) indices.push(i);
    });
    const occurrences = phrase => {
      const out = [];
      for (let at = text.indexOf(phrase); at !== -1; at = text.indexOf(phrase, at + 1)) out.push(at);
      return out;
    };
    const pairs = new Map();
    for (const a of occurrences(head)) for (const b of occurrences(tail)) {
      const start = indices[a], end = indices[b + tail.length - 1];
      if (b < a || b + tail.length < a + head.length || end - start > 1200) continue;
      pairs.set(start + ':' + end, { a: start, b: end });
      if (pairs.size > 1) return { error: 'Those words match more than one passage. Enter more words to narrow it down.' };
    }
    return pairs.size ? [...pairs.values()][0] : { error: 'No matching page found. Check the words or try a longer phrase from each end of the page.' };
  }

  const api = { matchPage, estimate, bounds, addAnchor, search, DEFAULT_WORDS_PER_PAGE };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Pages = api;
})(typeof self !== 'undefined' ? self : this);
