// GET /api/scores?week=12&season=2026  → { ok, at, g: [games] }
//
// Runs on Cloudflare Workers (not prerendered). Fetches ESPN's public scoreboard, keeps only the
// fields the site uses, and caches the result for a few seconds so that everyone refreshing the
// page at once only causes one request to ESPN.
import { espnUrl, slimScoreboard } from '../../lib/espn.js';

export const prerender = false;

const TTL_MS = 15_000;
const memo = new Map(); // per-Worker-instance cache: url -> { at, body }

export async function GET({ url }) {
  const week = clampInt(url.searchParams.get('week'), 1, 25, 1);
  const season = clampInt(url.searchParams.get('season'), 2000, 2100, new Date().getUTCFullYear());
  const type = clampInt(url.searchParams.get('type'), 1, 3, 2); // 1 preseason, 2 regular, 3 playoffs
  const src = espnUrl(season, week, type);

  const hit = memo.get(src);
  if (hit && Date.now() - hit.at < TTL_MS) return json(hit.body);

  try {
    const r = await fetch(src, { cf: { cacheTtl: 10, cacheEverything: true } });
    if (!r.ok) throw new Error(`ESPN responded ${r.status}`);
    const body = { ok: 1, at: Date.now(), g: slimScoreboard(await r.json()) };
    memo.set(src, { at: Date.now(), body });
    return json(body);
  } catch (e) {
    // Serve the last good copy if we have one, so a brief ESPN outage doesn't blank the board.
    if (hit) return json(hit.body);
    return json({ ok: 0, err: String(e?.message || e) }, 502);
  }
}

function clampInt(v, min, max, dflt) {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=10' },
  });
