#!/usr/bin/env node
// Add chapter information to a transcript .json made by tools/transcribe.py.
//
//   node tools/chapters.mjs media/book.json                       # detect from the transcript
//   node tools/chapters.mjs media/book.json --audio media/book.m4b # use the file's embedded chapters if any
//   node tools/chapters.mjs media/book.json --list chapters.txt    # your own list: "1:02:03 Title" per line
//   add --dry-run to print the result without writing the file
//
// Priority: --list, then embedded chapters from --audio (needs ffprobe), then detection
// (spoken headings, opening/closing credits, else estimated sections at long pauses).
// The detection code is docs/chapters.js, the same code the web app runs.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const Chapters = createRequire(import.meta.url)('../docs/chapters.js');

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const flag = name => { const i = args.indexOf(name); return i >= 0 ? (args.splice(i, 1), true) : false; };
const audio = opt('--audio'), list = opt('--list'), dry = flag('--dry-run');
const file = args[0];
if (!file || args.length > 1) {
  console.error('usage: node tools/chapters.mjs TRANSCRIPT.json [--audio FILE] [--list FILE] [--dry-run]');
  process.exit(2);
}

const tr = JSON.parse(readFileSync(file, 'utf8'));
let chapters = null, source = null;

if (list) {
  chapters = Chapters.parseList(readFileSync(list, 'utf8'));
  source = 'manual';
  if (!chapters.length) { console.error(`No "time title" lines found in ${list}`); process.exit(1); }
} else if (audio) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_chapters', '-of', 'json', audio], { encoding: 'utf8' });
  const found = JSON.parse(out).chapters || [];
  if (found.length) {
    chapters = found.map((c, n) => ({ start: +(+c.start_time).toFixed(2),
      title: (c.tags && c.tags.title) || `Chapter ${n + 1}`, kind: 'metadata' }));
    source = 'metadata';
  } else console.error('No embedded chapters in the audio file; detecting from the transcript instead.');
}
if (!chapters) { chapters = Chapters.detect(tr, tr.duration); source = 'detected'; }

const fmt = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
console.log(`${chapters.length} chapters (${source}):`);
for (const c of chapters) console.log(`${fmt(c.start).padStart(8)}  ${c.kind.padEnd(8)}  ${c.title}`);

if (!dry) {
  tr.chapters = chapters; tr.chaptersSource = source;
  writeFileSync(file, JSON.stringify(tr));
  console.log(`Wrote ${file}`);
}
