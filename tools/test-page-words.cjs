// Run with: node tools/test-page-words.cjs
const assert = require('node:assert/strict');
const Pages = require('../docs/pages.js');
const words = 'Before this page Once there had been a tinted photograph of his wife on the wall but he had taken it down because it made him too lonely to see it After this page'.split(' ');
const match = Pages.matchPage(words, 'ONCE, there had', 'to see it.');
assert.deepEqual(match, { a: 3, b: 30 });
assert.deepEqual(Pages.matchPage(words, 'Once there had', 'too lone-\nly to see it'), match);
assert(Pages.matchPage(words, 'missing opening words', 'to see it').error);
assert(Pages.matchPage(words, 'Once', 'it').error);
assert(Pages.matchPage(words, 'to see it', 'Once there had').error);
assert(Pages.matchPage([...words, ...words], 'Once there had', 'to see it').error);
let anchors = Pages.addAnchor([], match.a, 16);
anchors = Pages.addAnchor(anchors, match.b, 16);
assert.equal(Pages.search(anchors, 10).page, 16);
assert(Pages.search(anchors, 1).page <= 16);
assert(Pages.search(anchors, 35).page >= 16);
console.log('PASS: page words, punctuation, hyphenation, missing/short/reversed/ambiguous text, page search');
