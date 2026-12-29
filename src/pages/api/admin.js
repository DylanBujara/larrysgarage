// POST /api/admin  { pw, action, ... }  — the Upload page's commissioner actions.
//   action 'login'                  → { ok }               (checks the password)
//   action 'publish' { data, summary } → { ok, updatedAt, warnings }
//   action 'history'                → { ok, items }
//   action 'restore' { id }         → { ok, updatedAt }
// Every action needs the commissioner password. See src/lib/store.js.
import { env } from 'cloudflare:workers';
import { checkPassword, publish, history, restore } from '../../lib/store.js';
import { builtIn } from './data.js';

export const prerender = false;

export async function POST({ request, url }) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: 0, err: 'Bad request' }, 400); }
  if (!(await checkPassword(body.pw, env.UPLOAD_PASSWORD))) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return json({ ok: 0, err: 'Wrong password' }, 401);
  }
  const kv = env.POOL;
  try {
    if (body.action == 'login') return json({ ok: 1, storage: !!kv });
    if (body.action == 'publish') return json(await publish(kv, await builtIn(url), body.data, body.summary));
    if (body.action == 'history') return json({ ok: 1, items: await history(kv) });
    if (body.action == 'restore') return json(await restore(kv, await builtIn(url), body.id));
    return json({ ok: 0, err: 'Unknown action' }, 400);
  } catch (e) {
    return json({ ok: 0, err: String(e?.message || e) }, 500);
  }
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
