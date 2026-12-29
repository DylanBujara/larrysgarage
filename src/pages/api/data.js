// GET /api/data → the live pool data (the newer of data.json and what the Upload page published).
// The site loads this instead of /data.json. See src/lib/store.js.
import { env } from 'cloudflare:workers';
import { liveData } from '../../lib/store.js';

export const prerender = false;

export async function GET({ url }) {
  const D = await liveData(env.POOL, await builtIn(url));
  return new Response(JSON.stringify(D), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** The data.json that was built into the site. */
export async function builtIn(url) {
  const r = await env.ASSETS.fetch(new Request(new URL('/data.json', url)));
  return r.json();
}
