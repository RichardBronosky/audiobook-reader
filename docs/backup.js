// Binary backup: small JSON manifest followed by original audio blobs (no base64 copies).
(function (root) {
  'use strict';
  const magic = 'ABRBACK1';
  const keys = id => ['pos:', 'hist:', 'hl:', 'pages:'].map(prefix => prefix + id);
  async function encode(books, storage) {
    const records = books.map(({ audio, ...meta }) => ({ meta, size: audio.size, type: audio.type }));
    const saved = {};
    for (const key of ['prefs', ...books.flatMap(b => keys(b.id))]) {
      const value = storage.getItem(key);
      if (value !== null) saved[key] = value;
    }
    const manifest = new TextEncoder().encode(JSON.stringify({ version: 1, books: records, storage: saved }));
    const size = new ArrayBuffer(4); new DataView(size).setUint32(0, manifest.length);
    return new Blob([magic, size, manifest, ...books.map(b => b.audio)], { type: 'application/octet-stream' });
  }
  async function decode(file) {
    if (await file.slice(0, 8).text() !== magic || file.size < 12) throw new Error('Choose an Audiobook Reader backup (.abr).');
    const length = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0);
    if (length > file.size - 12) throw new Error('The backup is incomplete.');
    const data = JSON.parse(await file.slice(12, 12 + length).text());
    if (data.version !== 1 || !Array.isArray(data.books) || !data.storage || typeof data.storage !== 'object') throw new Error('Unsupported backup format.');
    const ids = new Set(), books = [];
    let offset = 12 + length;
    for (const record of data.books) {
      const { meta, size, type } = record;
      if (!meta || typeof meta.id !== 'string' || !meta.id || ids.has(meta.id) ||
          typeof meta.title !== 'string' || !Number.isSafeInteger(size) || size < 0 || size > file.size - offset ||
          typeof type !== 'string') throw new Error('Invalid book in backup.');
      ids.add(meta.id);
      books.push({ ...meta, audio: file.slice(offset, offset + size, type) });
      offset += size;
    }
    if (offset !== file.size) throw new Error('The backup has unexpected or missing audio data.');
    const allowed = ['prefs', ...books.flatMap(b => keys(b.id))], storage = {};
    for (const key of allowed) {
      const value = Object.hasOwn(data.storage, key) ? data.storage[key] : null;
      if (value !== null) {
        if (typeof value !== 'string') throw new Error('Invalid saved reader data.');
        JSON.parse(value);
      }
      storage[key] = value;
    }
    return { books, storage };
  }
  const api = { encode, decode };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ReaderBackup = api;
})(typeof self !== 'undefined' ? self : this);
