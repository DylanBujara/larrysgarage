#!/usr/bin/env node
// Keep public/data.json in step with the live site.
//
//   npm run pull    Copy the live data (which may include changes the commissioner published
//                   from the Upload page) into public/data.json. Run this before any data change.
//   npm run stamp   After editing public/data.json by hand, mark it as the newest copy so it
//                   becomes the live one once committed to main. (`npm run ingest` does this itself.)
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const DATA = fileURLToPath(new URL('../public/data.json', import.meta.url));
const SITE = process.env.SITE || 'https://larrysgarage.crme.workers.dev';
const local = JSON.parse(await readFile(DATA, 'utf8'));
const save = (D) => writeFile(DATA, JSON.stringify(D, null, 1) + '\n');

if (process.argv.includes('--stamp')) {
  await save({ ...local, updatedAt: Date.now(), updatedBy: 'claude' });
  console.log('✅ public/data.json marked as the newest copy');
} else {
  const r = await fetch(`${SITE}/api/data?t=${Date.now()}`);
  if (!r.ok) throw new Error(`Live site answered ${r.status}`);
  const live = await r.json();
  if ((+live.updatedAt || 0) > (+local.updatedAt || 0)) {
    await save(live);
    console.log(`✅ Copied the live data (published ${new Date(live.updatedAt).toLocaleString()} from the ${live.updatedBy == 'upload' ? 'Upload page' : 'repo'}) into public/data.json`);
  } else console.log('✅ public/data.json is already up to date with the live site');
}
