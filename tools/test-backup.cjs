// Run with: node tools/test-backup.cjs
const assert = require('node:assert/strict');
const Backup = require('../docs/backup.js');
(async () => {
  const books = [
    { id: 'one', title: 'A book', audio: new Blob([new Uint8Array([0, 255, 128, 42])], { type: 'audio/webm' }), transcript: { segments: [{ start: 0, end: 1, words: [[0, 1, 'Hello']] }] }, duration: 1 },
    { id: 'two', title: 'Another book', audio: new Blob(['audio two'], { type: 'audio/mpeg' }), transcript: null },
  ];
  const values = { prefs: '{"fs":25,"rate":1.2}', 'pos:one': '0.5', 'hl:one': '[{"start":0,"end":0,"aOffset":1,"bOffset":4,"text":"ell"}]', 'pages:one': '[{"t":0,"p":16}]', 'hist:one': '[{"k":"play","at":123,"from":0,"to":0}]', unrelated: 'private' };
  const blob = await Backup.encode(books, { getItem: k => values[k] ?? null });
  const restored = await Backup.decode(blob);
  assert.equal(restored.books.length, 2);
  for (let i = 0; i < books.length; i++) {
    const { audio, ...meta } = books[i], { audio: actual, ...actualMeta } = restored.books[i];
    assert.deepEqual(actualMeta, meta);
    assert.equal(actual.type, audio.type);
    assert.deepEqual(await actual.arrayBuffer(), await audio.arrayBuffer());
  }
  for (const [key, value] of Object.entries(values)) if (key !== 'unrelated') assert.equal(restored.storage[key], value);
  assert.equal(restored.storage['hl:two'], null);
  assert(!Object.hasOwn(restored.storage, 'unrelated'));
  await assert.rejects(Backup.decode(new Blob(['wrong file'])));
  await assert.rejects(Backup.decode(blob.slice(0, blob.size - 1)));
  await assert.rejects(Backup.decode(new Blob([blob, 'unexpected'])));
  assert.equal((await Backup.decode(await Backup.encode([], { getItem: () => null }))).books.length, 0);
  console.log('PASS: multi-book backup, binary audio, transcript, progress, exact highlights, pages, history, settings, empty library, invalid/truncated/extra data');
})().catch(err => { console.error(err); process.exitCode = 1; });
