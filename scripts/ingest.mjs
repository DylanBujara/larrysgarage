#!/usr/bin/env node
// Apply Larry's weekly files to public/data.json.
//
//   npm run ingest -- "path/to/Week 13 picks.xlsx" "path/to/Week 13 spreads.docx"
//   npm run ingest -- --dry-run file.xlsx      (show what would change, don't save)
//
// Run `npm run pull` first: the commissioner may have published changes from the Upload page.
//
// Same parsing code as the website's Upload tab (src/lib/parse.js).
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { ingestFile } from '../src/lib/parse.js';
import { checkData } from './check-data.mjs';

globalThis.DOMParser ??= DOMParser;

const DATA = fileURLToPath(new URL('../public/data.json', import.meta.url));
const args = process.argv.slice(2), dry = args.includes('--dry-run'), files = args.filter((a) => !a.startsWith('--'));
if (!files.length) {
  console.error('Usage: npm run ingest -- [--dry-run] <picks.xlsx> <standings.docx>');
  process.exit(1);
}

const D = JSON.parse(await readFile(DATA, 'utf8'));
let failed = false;
for (const f of files) {
  try {
    const b = await readFile(f);
    console.log('✅', await ingestFile(D, f, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  } catch (e) {
    failed = true;
    console.error('⚠️ ', f + ':', e?.message || e);
  }
}

for (const w of Object.keys(D.weeks)) for (const [n, p] of Object.entries(D.weeks[w].picks)) {
  const empty = p.map((t, i) => (t == null ? 16 - i : null)).filter((x) => x != null);
  if (empty.length) console.log(`  ℹ️  week ${w}: ${n} left the ${empty.join(', ')}-point slot${empty.length > 1 ? 's' : ''} empty`);
}

const problems = checkData(D);
problems.forEach((p) => console.warn('  ⚠️ ', p));

const weeks = Object.keys(D.weeks).map(Number).sort((a, b) => a - b);
for (const w of weeks.slice(-2)) {
  const W = D.weeks[w];
  console.log(`  Week ${w}: ${W.games.length} games, ${Object.keys(W.picks).length} pick lists, ${Object.keys(W.scores).length} scores, results ${W.cover ? 'worked out' : 'not final'}`);
}
if (D.note) console.log(`  Note: ${D.note}`);

if (failed) process.exit(1);
if (dry) console.log('Dry run — data.json not changed.');
else {
  // Newer than anything published from the Upload page, so this becomes the live copy (src/lib/store.js).
  Object.assign(D, { updatedAt: Date.now(), updatedBy: 'claude' });
  await writeFile(DATA, JSON.stringify(D, null, 1) + '\n');
  console.log('Saved public/data.json');
}
