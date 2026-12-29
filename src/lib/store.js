// Where the live pool data lives once the Upload page is used.
//
// Two copies can exist:
//   • public/data.json — built into the site; updated when Claude Code commits a weekly update.
//   • the "POOL" Cloudflare KV store — written when the commissioner publishes from the Upload page.
// Whichever has the newer `updatedAt` (milliseconds) is the live one. Every publish first saves
// the copy it replaces into a history list, so any publish can be undone from the Upload page.
//
// Used by src/pages/api/data.js and src/pages/api/admin.js. Kept free of Worker-only imports so
// the tests can run it with a pretend KV store.
import { ADMIN_KEY } from './admin-key.js';
import { checkData } from './check.js';

const LIVE = 'data';
const HIST = 'hist:';
const KEEP = 40; // history entries kept

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const stamp = (D) => +D?.updatedAt || 0;

/** The live data: the newer of the KV copy and the built-in data.json. */
export async function liveData(kv, staticData) {
  const fromKv = kv ? parse(await kv.get(LIVE)) : null;
  return fromKv && stamp(fromKv) > stamp(staticData) ? fromKv : staticData;
}

/** True if pw is the commissioner password. */
export async function checkPassword(pw, secret) {
  pw = String(pw ?? '');
  if (!pw || pw.length > 200) return false;
  if (secret && same(pw, secret)) return true;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: hex2buf(ADMIN_KEY.salt), iterations: ADMIN_KEY.iterations }, key, 256);
  return same(buf2hex(bits), ADMIN_KEY.hash);
}

/** Basic shape checks before anything is written. Returns a problem in words, or ''. */
export function shapeProblem(D) {
  if (!D || typeof D != 'object') return 'No data sent';
  if (!Number.isInteger(D.season)) return 'Season is missing';
  if (!D.weeks || typeof D.weeks != 'object' || !D.totals || typeof D.totals != 'object') return 'Weeks or totals are missing';
  for (const [w, W] of Object.entries(D.weeks))
    if (!/^\d{1,2}$/.test(w) || !Array.isArray(W.games) || typeof W.picks != 'object' || typeof W.scores != 'object') return `Week ${w} is not in the right shape`;
  return '';
}

/**
 * Make D the live data. The copy it replaces goes into the history first.
 * Returns { ok, updatedAt, warnings } or { ok: 0, err }.
 */
export async function publish(kv, staticData, D, summary) {
  if (!kv) return { ok: 0, err: 'Storage is not set up yet (the site needs to finish publishing once)' };
  const bad = shapeProblem(D);
  if (bad) return { ok: 0, err: bad };
  const body = JSON.stringify(D);
  if (body.length > 5_000_000) return { ok: 0, err: 'Data is too large' };
  const prev = await liveData(kv, staticData);
  await saveHistory(kv, prev, `Before: ${String(summary || 'publish').slice(0, 120)}`);
  const now = Math.max(Date.now(), stamp(prev) + 1);
  const next = { ...D, updatedAt: now, updatedBy: 'upload' };
  await kv.put(LIVE, JSON.stringify(next));
  return { ok: 1, updatedAt: now, warnings: checkData(next) };
}

async function saveHistory(kv, D, summary) {
  const at = Date.now();
  // Newest first when listed: KV lists keys in ascending order, so count down from a big number.
  const k = HIST + String(9e15 - at).padStart(16, '0');
  await kv.put(k, JSON.stringify(D), { metadata: { at, summary, dataAt: stamp(D), by: D?.updatedBy || 'claude' } });
  const { keys } = await kv.list({ prefix: HIST });
  for (const old of keys.slice(KEEP)) await kv.delete(old.name);
}

/** Recent history entries, newest first: [{ id, at, summary, dataAt, by }]. */
export async function history(kv) {
  if (!kv) return [];
  const { keys } = await kv.list({ prefix: HIST, limit: KEEP });
  return keys.map((k) => ({ id: k.name.slice(HIST.length), ...(k.metadata || {}) }));
}

/** Put an older version back live (the current one is saved to history first). */
export async function restore(kv, staticData, id) {
  if (!/^\d{16}$/.test(String(id))) return { ok: 0, err: 'Unknown version' };
  const old = parse(await kv.get(HIST + id));
  if (!old) return { ok: 0, err: 'That version is no longer kept' };
  const when = new Date(9e15 - +id).toISOString().slice(0, 16).replace('T', ' ');
  return publish(kv, staticData, old, `Restored the version from ${when} UTC`);
}

function same(a, b) {
  a = String(a); b = String(b);
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
const hex2buf = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
const buf2hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
