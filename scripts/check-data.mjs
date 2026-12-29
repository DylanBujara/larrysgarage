#!/usr/bin/env node
// Sanity-check public/data.json. Run: npm run check
// Also used by scripts/ingest.mjs and the tests. Returns a list of problems (empty = all good).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { checkData } from '../src/lib/check.js';
export { checkData };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const D = JSON.parse(await readFile(new URL('../public/data.json', import.meta.url), 'utf8'));
  const p = checkData(D);
  if (p.length) { p.forEach((x) => console.log('⚠️ ', x)); process.exit(1); }
  console.log('✅ data.json looks good');
}
