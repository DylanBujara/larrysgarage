#!/usr/bin/env node
// Sanity-check public/data.json. Run: npm run check
// Also used by scripts/ingest.mjs and the tests. Returns a list of problems (empty = all good).
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { TEAM_INFO } from '../src/lib/teams.js';

export function checkData(D) {
  const out = [], isTeam = (t) => t in TEAM_INFO;
  if (!Number.isInteger(D.season)) out.push('season should be a year, e.g. 2026');
  if (!D.weeks || !Object.keys(D.weeks).length) return [...out, 'no weeks in data'];
  for (const [w, W] of Object.entries(D.weeks)) {
    const inGames = new Set();
    for (const g of W.games || []) {
      if (!isTeam(g.fav) || !isTeam(g.dog)) out.push(`week ${w}: unknown team in game ${JSON.stringify(g)}`);
      if (!(g.spr >= 0)) out.push(`week ${w}: bad spread in ${g.fav} vs ${g.dog}`);
      inGames.add(g.fav).add(g.dog);
    }
    for (const [n, p] of Object.entries(W.picks || {})) {
      // Empty slots (null) are allowed: the player just gets nothing for that slot.
      if (p.length > Math.min(16, W.games.length)) out.push(`week ${w}: ${n} has ${p.length} pick slots (only ${Math.min(16, W.games.length)} games)`);
      const bad = p.filter((t) => t != null && !inGames.has(t));
      if (bad.length) out.push(`week ${w}: ${n} picked teams not on the slate: ${bad.join(', ')}`);
    }
    if (W.cover && W.cover.length != W.games.length) out.push(`week ${w}: results list length doesn't match games`);
    if (Object.keys(W.scores || {}).length && Object.keys(W.picks || {}).length && !W.cover)
      out.push(`week ${w}: has scores but game results couldn't be worked out (check a score or a pick)`);
  }
  const scored = Object.keys(D.weeks).filter((w) => Object.keys(D.weeks[w].scores || {}).length).map(Number);
  if (scored.length) {
    const l = Math.max(...scored);
    if (!D.totals?.[l]) out.push(`totals missing for week ${l} (the latest scored week)`);
  } else out.push('no week has scores yet — the leaderboard needs at least one');
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const D = JSON.parse(await readFile(new URL('../public/data.json', import.meta.url), 'utf8'));
  const p = checkData(D);
  if (p.length) { p.forEach((x) => console.log('⚠️ ', x)); process.exit(1); }
  console.log('✅ data.json looks good');
}
