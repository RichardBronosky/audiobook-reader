// Run with: node tools/test-highlights.mjs (requires Chromium).
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const app = readFileSync(new URL('../docs/app.js', import.meta.url), 'utf8');
const functions = app.slice(app.indexOf('function passageText'), app.indexOf('// Where the story'));
const dir = mkdtempSync(join(tmpdir(), 'books-highlights-'));
try {
  const html = readFileSync(new URL('./highlights-test.html', import.meta.url), 'utf8')
    .replace('/* HIGHLIGHT_FUNCTIONS */', functions);
  writeFileSync(join(dir, 'test.html'), html);
  const result = spawnSync('chromium', ['--headless', '--no-sandbox', '--disable-gpu',
    '--user-data-dir=' + join(dir, 'profile'), '--dump-dom', 'file://' + join(dir, 'test.html')],
    { encoding: 'utf8', timeout: 30000 });
  const message = result.stdout?.match(/<pre id="result">([^<]*)<\/pre>/)?.[1];
  if (result.status !== 0 || !message?.startsWith('PASS:')) {
    throw new Error(message || result.error?.message || result.stderr);
  }
  console.log(message);
} finally { rmSync(dir, { recursive: true, force: true }); }
