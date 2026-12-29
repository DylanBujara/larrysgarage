// The commissioner's Upload page: drop Larry's weekly files, fix anything that needs it, publish
// to the live site — no Claude needed. Also a "Manual override" section to edit games, picks,
// scores, totals and the winner note by hand, and a history of publishes that can be undone.
//
// How it works: every change is made to a DRAFT copy of the live data (U.W). Nothing is live until
// "Publish" sends the draft to /api/admin (password protected), which stores it in Cloudflare and
// keeps the version it replaces in the history. See src/lib/store.js.
//
// Handlers in the HTML call window.U.* (set up at the bottom of app.js).

import { TEAM_INFO } from '../lib/teams.js';
import { inferCover } from '../lib/pool.js';
import { ingestFile } from '../lib/parse.js';
import { checkData } from '../lib/check.js';

const TEAMS = Object.keys(TEAM_INFO).sort();
const clone = (x) => JSON.parse(JSON.stringify(x));
const ss = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} } };
const PW_KEY = 'lg-admin';

export function makeUpload({ getD, setD, go, esc, badge, ls, lw }) {
  const U = {
    pw: null, ok: false, tried: false, busy: '', msg: null, // sign-in and status
    W: null, log: [], reports: [], res: {}, guessed: {}, // draft and what the dropped files said
    hist: null, tab: 'games', ow: null, owBy: {}, op: null, // manual override (week chosen per tab)
  };
  const rerender = () => go();
  const draft = () => (U.W ||= clone(getD()));
  const weeksOf = (D) => Object.keys(D.weeks).map(Number).sort((a, b) => a - b);
  const say = (text, ok = true) => { U.msg = { text, ok }; rerender(); };

  // ---------- talking to the site ----------
  async function api(action, extra = {}) {
    const r = await fetch('/api/admin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pw: U.pw, action, ...extra }) });
    let j = null;
    try { j = await r.json(); } catch {}
    if (!j) throw new Error(r.status == 404 ? 'The publish service isn’t available here' : `The site answered ${r.status}`);
    return j;
  }
  async function login(pw, remember) {
    U.pw = String(pw || '').trim();
    if (!U.pw) return say('Type the password first', false);
    U.busy = 'Checking…'; rerender();
    try {
      const j = await api('login');
      U.busy = '';
      if (!j.ok) { U.pw = null; forget(); return say(j.err || 'Wrong password', false); }
      U.ok = true; U.msg = j.storage ? null : { ok: false, text: 'Signed in, but storage isn’t ready yet: the site needs to finish publishing once. Try again in a few minutes.' };
      ss.set(PW_KEY, U.pw);
      if (remember) lw(PW_KEY, U.pw);
      rerender();
    } catch (e) { U.busy = ''; U.pw = null; say(String(e.message || e), false); }
  }
  function forget() { ss.set(PW_KEY, null); try { localStorage.removeItem(PW_KEY); } catch {} }
  function logout() { Object.assign(U, { pw: null, ok: false, msg: null }); forget(); rerender(); }
  function autoLogin() {
    if (U.ok || U.tried || U.busy) return;
    U.tried = true;
    const pw = ss.get(PW_KEY) || ls(PW_KEY);
    if (pw) login(pw, !!ls(PW_KEY));
  }

  // ---------- dropping files ----------
  async function onFiles(list) {
    U.msg = null;
    const files = [...list].sort((a, b) => (a.name.endsWith('.docx') ? -1 : 1)); // doc first: it sets the week's games
    for (const f of files) {
      const rep = {};
      try {
        const text = await ingestFile(draft(), f.name, await f.arrayBuffer(), rep);
        U.log.push({ ok: true, text });
        U.reports.push(rep);
        if (rep.kind == 'picks') guessSlots(rep);
        if (rep.kind == 'doc') loadResults(rep.week - 1);
      } catch (e) {
        U.log.push({ ok: false, text: `${f.name}: ${e.message || e}` });
      }
    }
    rerender();
  }
  // A pick the sheet spelled wrong ("UF", "JX"): if the player has exactly one game left unpicked,
  // fill in the team from that game whose name looks most like what was typed. Shown for checking.
  function guessSlots(rep) {
    const W = U.W.weeks[rep.week];
    for (const s of rep.slots) {
      const p = W.picks[s.name];
      if (!p || p[s.i] != null) continue;
      const open = W.games.filter((g) => !p.includes(g.fav) && !p.includes(g.dog));
      if (open.length != 1) continue;
      const [a, b] = [open[0].fav, open[0].dog].map((t) => [t, likeness(s.text, t)]);
      if (a[1] == b[1]) continue;
      p[s.i] = a[1] > b[1] ? a[0] : b[0];
      U.guessed[`${rep.week}|${s.name}|${s.i}`] = s.text;
    }
    W.cover = inferCover(W);
  }
  const likeness = (typed, t) => { const x = String(typed).toUpperCase().replace(/[^A-Z]/g, ''); let n = 0; for (const c of x) if (t.includes(c)) n++; return n * 10 - Math.abs(x.length - t.length); };

  // Real game results for a week (from ESPN through /api/scores), to double-check the doc's scores.
  async function loadResults(w) {
    if (!(w > 0)) return;
    try {
      const j = await (await fetch(`/api/scores?week=${w}&season=${getD().season}`)).json();
      if (j.ok) { U.res[w] = j.g; rerender(); }
    } catch {}
  }
  function coverFromResults(W, games) {
    const out = W.games.map((g) => {
      const e = (games || []).find((x) => [x.home.abbr, x.away.abbr].includes(g.fav) && [x.home.abbr, x.away.abbr].includes(g.dog));
      if (!e || e.st != 'post') return null;
      const m = e.home.abbr == g.fav ? e.home.score - e.away.score : e.away.score - e.home.score;
      return m > g.spr ? 1 : 0;
    });
    return out.every((x) => x != null) ? out : null;
  }
  const scoreWith = (W, cover, n) => (W.picks[n] || []).reduce((a, t, i) => {
    const k = W.games.findIndex((g) => g.fav == t || g.dog == t);
    return a + (t && k >= 0 && (t == W.games[k].fav) == !!cover[k] ? 16 - i : 0);
  }, 0);

  // ---------- what needs a look before publishing ----------
  function attention(W) {
    const block = [], warn = [], info = [];
    const tsel = (val, on, picks) => `<select onchange="${on}"><option value="">Choose team…</option>${(picks || TEAMS).map((t) => `<option ${t == val ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    for (const w of weeksOf(W)) {
      const Wk = W.weeks[w];
      Wk.games.forEach((g, i) => {
        if (g.fav && g.dog && g.spr >= 0) return;
        const raw = U.reports.find((r) => r.kind == 'doc' && r.week == w)?.bad?.find((b) => b.i == i)?.text;
        block.push(`<b>Week ${w}, game ${i + 1}:</b> couldn't read ${raw ? `<q>${esc(raw)}</q>` : 'this game'}. Pick the teams:<div class="fx">${tsel(g.fav, `U.setGame(${w},${i},'fav',this.value)`)} <input type="number" step="0.5" min="0" value="${g.spr >= 0 ? g.spr : ''}" placeholder="Spread" onchange="U.setGame(${w},${i},'spr',this.value)"> ${tsel(g.dog, `U.setGame(${w},${i},'dog',this.value)`)}</div>`);
      });
    }
    for (const r of U.reports) {
      if (r.kind == 'picks') {
        const Wk = W.weeks[r.week];
        for (const s of r.slots) {
          const p = Wk.picks[s.name];
          if (!p) continue;
          const open = Wk.games.filter((g) => !p.includes(g.fav) && !p.includes(g.dog)).flatMap((g) => [g.fav, g.dog]);
          const opts = p[s.i] && !open.includes(p[s.i]) ? [p[s.i], ...open] : open;
          const guessed = U.guessed[`${r.week}|${s.name}|${s.i}`] != null && p[s.i];
          (guessed ? info : warn).push(`<b>${esc(s.name)}</b>, ${16 - s.i}-pt pick: the sheet says <q>${esc(s.text)}</q>. ${guessed ? 'Filled in as the only game left:' : 'Not a team — choose one or leave it empty:'}<div class="fx">${tsel(p[s.i], `U.setPick(${r.week},'${jsq(s.name)}',${s.i},this.value)`, opts.length ? opts : null)}</div>`);
        }
        for (const [n, p] of Object.entries(Wk.picks)) {
          const seen = {};
          p.forEach((t, i) => {
            if (!t) return;
            if (seen[t] == null) { seen[t] = i; return; }
            const open = Wk.games.filter((g) => !p.includes(g.fav) && !p.includes(g.dog)).flatMap((g) => [g.fav, g.dog]);
            warn.push(`<b>${esc(n)}</b> picked <b>${t}</b> twice (${16 - seen[t]} and ${16 - i} pts). Change the ${16 - i}-pt pick:<div class="fx">${tsel(t, `U.setPick(${r.week},'${jsq(n)}',${i},this.value)`, [t, ...open])}</div>`);
          });
        }
        if (!Wk.games.length) info.push(`Week ${r.week} has picks but no games yet — drop that week's standings doc too.`);
      }
      if (r.kind == 'doc') {
        const w = r.week - 1, P = W.weeks[w];
        for (const k of r.kept || []) info.push(`<b>${esc(k.name)}</b>: the doc's “total before” says ${k.doc}, but the site already had ${k.kept} — kept ${k.kept}.`);
        const cover = P && coverFromResults(P, U.res[w]);
        const fixed = new Set();
        if (cover) for (const n of Object.keys(P.scores)) {
          if (!P.picks[n]) continue;
          const real = scoreWith(P, cover, n);
          if (real == P.scores[n]) continue;
          fixed.add(n);
          warn.push(`<b>${esc(n)}</b>, Week ${w}: the doc says <b>${P.scores[n]}</b> pts, but the real game results give <b>${real}</b>.<div class="fx"><button class="btn sm" onclick="U.setScore(${w},'${jsq(n)}',${real})">Use ${real}</button></div>`);
        } else if (P && Object.keys(P.scores).length && !U.res[w]) info.push(`Checking Week ${w}'s scores against the real game results…`);
        const before = W.totals[w - 1] || {}, after = W.totals[w] || {};
        for (const n of Object.keys(after)) {
          if (fixed.has(n) || before[n] == null || P?.scores?.[n] == null) continue;
          const sum = before[n] + P.scores[n];
          if (sum != after[n]) warn.push(`<b>${esc(n)}</b>: ${before[n]} + ${P.scores[n]} (Week ${w}) = ${sum}, but the doc's season total says ${after[n]}.<div class="fx"><button class="btn sm o" onclick="U.setTotal(${w},'${jsq(n)}',${sum})">Make total ${sum}</button></div>`);
        }
      }
    }
    const skip = /unknown team in game|bad spread/;
    for (const p of checkData(W)) {
      if (skip.test(p)) continue;
      const m = /^week (\d+): has scores but/.exec(p);
      block.push(m ? `Week ${m[1]}: the scores don't line up with everyone's picks yet, so the game results can't be worked out. Fix the items below (usually a score typo or a misread pick).` : esc(p.replace(/^week /, 'Week ')));
    }
    return { block, warn, info };
  }
  const jsq = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');

  // ---------- what will change ----------
  function changes(L, W) {
    const out = [], same = (a, b) => JSON.stringify(a) == JSON.stringify(b);
    for (const w of [...new Set([...weeksOf(L), ...weeksOf(W)])].sort((a, b) => a - b)) {
      const a = L.weeks[w] || { games: [], picks: {}, scores: {} }, b = W.weeks[w];
      if (!b) { out.push(`Week ${w} removed`); continue; }
      if (!same(a.games, b.games)) out.push(`Week ${w}: ${b.games.length} games & spreads`);
      if (!same(a.picks, b.picks)) out.push(`Week ${w}: picks for ${Object.keys(b.picks).length} players`);
      if (!same(a.scores, b.scores)) out.push(`Week ${w}: scores for ${Object.keys(b.scores).length} players`);
    }
    for (const w of new Set([...Object.keys(L.totals), ...Object.keys(W.totals)])) if (!same(L.totals[w], W.totals[w])) out.push(`Season totals after Week ${w}`);
    if (L.note != W.note) out.push('Winner note');
    if (L.season != W.season) out.push(`Season ${W.season}`);
    return out;
  }

  async function publish(anyway) {
    if (!U.W) return;
    const L = getD(), ch = changes(L, U.W), a = attention(U.W);
    if (!ch.length) return say('Nothing has changed yet', false);
    if (a.block.length && !anyway) return say('Fix the red items first (or use “Publish anyway”)', false);
    if (anyway && !confirm('Publish even though some items are marked red?')) return;
    U.busy = 'Publishing…'; rerender();
    try {
      const j = await api('publish', { data: U.W, summary: ch.join(' · ') });
      U.busy = '';
      if (!j.ok) return say(j.err || 'Publishing failed', false);
      setD({ ...U.W, updatedAt: j.updatedAt, updatedBy: 'upload' });
      Object.assign(U, { W: null, log: [], reports: [], res: {}, guessed: {}, hist: null });
      say('Published! It’s live for everyone now (it can take up to a minute to show on every phone).');
    } catch (e) { U.busy = ''; say(String(e.message || e), false); }
  }
  function discard() {
    if (U.W && !confirm('Throw away the changes you haven’t published?')) return;
    Object.assign(U, { W: null, log: [], reports: [], res: {}, guessed: {}, msg: null });
    rerender();
  }
  async function loadHistory() {
    U.hist = 'loading'; rerender();
    try { const j = await api('history'); U.hist = j.ok ? j.items : []; } catch { U.hist = []; }
    rerender();
  }
  async function restoreVersion(id, when) {
    if (U.W) return say('Publish or discard your current changes first', false);
    if (!confirm(`Put the version from ${when} back on the live site? (The current one is kept in the history, so this can be undone too.)`)) return;
    U.busy = 'Restoring…'; rerender();
    try {
      const j = await api('restore', { id });
      U.busy = '';
      if (!j.ok) return say(j.err || 'Restore failed', false);
      const D = await (await fetch('/api/data?' + Date.now())).json();
      setD(D); U.hist = null;
      say(`Restored the version from ${when}. It’s live now.`);
    } catch (e) { U.busy = ''; say(String(e.message || e), false); }
  }

  // ---------- manual edits (all on the draft) ----------
  const recalc = (w) => { const Wk = U.W.weeks[w]; if (Wk) Wk.cover = inferCover(Wk); };
  const edit = {
    setGame(w, i, f, v) { const g = draft().weeks[w].games[i]; g[f] = f == 'spr' ? (v === '' ? NaN : Math.abs(parseFloat(v))) : v || null; recalc(w); rerender(); },
    swapGame(w, i) { const g = draft().weeks[w].games[i]; [g.fav, g.dog] = [g.dog, g.fav]; recalc(w); rerender(); },
    delGame(w, i) { const Wk = draft().weeks[w]; if (!confirm(`Remove ${Wk.games[i].fav || '?'} vs ${Wk.games[i].dog || '?'}?`)) return; Wk.games.splice(i, 1); recalc(w); rerender(); },
    addGame(w) { draft().weeks[w].games.push({ fav: null, spr: NaN, dog: null }); rerender(); },
    addWeek() { const W = draft(), n = Math.max(0, ...weeksOf(W)) + 1; W.weeks[n] = { games: [], picks: {}, scores: {}, cover: null }; U.owBy.games = n; rerender(); },
    setPick(w, n, i, v) { const p = draft().weeks[w].picks[n]; while (p.length <= i) p.push(null); p[i] = v || null; delete U.guessed[`${w}|${n}|${i}`]; recalc(w); rerender(); },
    addPlayer(w, name) { name = String(name || '').replace(/\s+/g, ' ').trim(); if (!name) return; const Wk = draft().weeks[w]; Wk.picks[name] ||= Array(Math.min(16, Wk.games.length)).fill(null); U.op = name; rerender(); },
    delPlayer(w, n) { if (!confirm(`Remove ${n}'s Week ${w} picks?`)) return; delete draft().weeks[w].picks[n]; U.op = null; recalc(w); rerender(); },
    setScore(w, n, v) { const Wk = draft().weeks[w]; v === '' || v == null ? delete Wk.scores[n] : (Wk.scores[n] = parseInt(v, 10) || 0); recalc(w); rerender(); },
    setTotal(w, n, v) { const W = draft(); W.totals[w] ||= {}; v === '' || v == null ? delete W.totals[w][n] : (W.totals[w][n] = parseInt(v, 10) || 0); rerender(); },
    setNote(v) { draft().note = String(v || '').trim(); rerender(); },
  };

  // ---------- page ----------
  function view() {
    if (!U.ok) autoLogin();
    const L = getD();
    const head = `<section class="hero"><div><p class="kick">Commissioner</p><h1 class="title">Upload &amp; publish</h1><p class="sub">${L.updatedAt ? `Live data last published ${new Date(L.updatedAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${L.updatedBy == 'upload' ? ' from this page' : ' by Claude'}` : `Season ${esc(L.season)}`}</p></div>${U.ok ? '<button class="btn o sm" onclick="U.logout()">Sign out</button>' : ''}</section>`;
    const msg = U.msg ? `<div class="${U.msg.ok ? 'okm' : 'err'}">${esc(U.msg.text)}</div>` : '';
    const busy = U.busy ? `<div class="okm busy"><span class="sp"></span>${esc(U.busy)}</div>` : '';
    if (!U.ok) {
      return `${head}${msg}${busy}<div class="card up-login"><h2>Sign in</h2><div class="note">Only the commissioner can publish. Enter the upload password.</div>
        <form class="fx" style="padding:0 14px 14px" onsubmit="event.preventDefault();U.login(this.pw.value,this.rm.checked)">
          <input name="pw" type="password" autocomplete="current-password" placeholder="Password" style="flex:1">
          <button class="btn" ${U.busy ? 'disabled' : ''}>Unlock</button>
          <label class="chk"><input name="rm" type="checkbox" checked> Remember on this device</label>
        </form></div>`;
    }
    const W = U.W, a = W ? attention(W) : null, ch = W ? changes(L, W) : [];
    const item = (cls) => (x) => `<li class="${cls}">${x}</li>`;
    const drop = `<div class="card"><h2>1 · Drop this week's files</h2><div class="note">The <b>standings doc (.docx)</b> on Tuesday and the <b>picks sheet (.xlsx)</b> after Thursday — one or both at once. Nothing goes live until you press Publish.</div>
      <label class="drop" id="dz">${'<b>Drag files here</b> or tap to choose'}<input type="file" id="f" multiple accept=".xlsx,.docx" hidden></label>
      ${U.log.length ? `<ul class="ulog">${U.log.map((l) => `<li class="${l.ok ? 'ok' : 'bad'}">${l.ok ? '✅' : '⚠️'} ${esc(l.text.replace(/ — not a team, left empty:.*$/, ''))}</li>`).join('')}</ul>` : ''}</div>`;
    const check = W ? `<div class="card"><h2>2 · Check</h2>${a.block.length + a.warn.length + a.info.length ? `<ul class="att">${a.block.map(item('b')).join('')}${a.warn.map(item('w')).join('')}${a.info.map(item('i')).join('')}</ul>` : '<div class="note">✅ Everything looks right.</div>'}</div>` : '';
    const pub = W ? `<div class="card"><h2>3 · Publish</h2>${ch.length ? `<ul class="chg">${ch.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : '<div class="note">No changes yet.</div>'}
      <div class="fx" style="padding:4px 14px 14px"><button class="btn big" ${U.busy || !ch.length || a.block.length ? 'disabled' : ''} onclick="U.publish()">Publish to the live site</button>${a.block.length && ch.length ? '<button class="btn o" onclick="U.publish(true)">Publish anyway</button>' : ''}<button class="btn o" onclick="U.discard()">Discard changes</button></div></div>` : '';
    return `${head}${msg}${busy}${drop}${check}${pub}${override()}`;
  }

  function override() {
    const W = U.W || getD(), ws = weeksOf(W);
    // Each tab opens on the newest week that has something to edit there.
    const has = { picks: (x) => Object.keys(W.weeks[x].picks).length, scores: (x) => Object.keys(W.weeks[x].scores).length || W.totals[x] };
    const usable = ws.filter((x) => !has[U.tab] || has[U.tab](x));
    let w = U.owBy[U.tab];
    if (!ws.includes(w)) w = U.owBy[U.tab] = (usable.length ? usable : ws)[(usable.length ? usable : ws).length - 1];
    const Wk = W.weeks[w] || { games: [], picks: {}, scores: {} };
    const wsel = (extra = '') => `<select onchange="U.owBy[U.tab]=+this.value;U.op=null;go()">${ws.map((x) => `<option value="${x}" ${x == w ? 'selected' : ''}>Week ${x}</option>`).join('')}</select>${extra}`;
    const tabs = [['games', 'Games & spreads'], ['picks', 'Picks'], ['scores', 'Scores & totals'], ['note', 'Winner note'], ['history', 'History & undo']];
    let body = '';
    if (U.tab == 'games') {
      const tsel = (v, f, i) => `<select onchange="U.setGame(${w},${i},'${f}',this.value)"><option value="">—</option>${TEAMS.map((t) => `<option ${t == v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
      body = `<div class="fx">${wsel(' <button class="btn o sm" onclick="U.addWeek()">+ New week</button>')}</div>
        <div class="og"><div class="ogh"><span>Favourite</span><span>Spread</span><span>Underdog</span><span></span></div>${Wk.games.map((g, i) => `<div class="ogr">${tsel(g.fav, 'fav', i)}<input type="number" step="0.5" min="0" value="${g.spr >= 0 ? g.spr : ''}" onchange="U.setGame(${w},${i},'spr',this.value)">${tsel(g.dog, 'dog', i)}<span class="oga"><button class="ib" title="Swap favourite and underdog" onclick="U.swapGame(${w},${i})">⇄</button><button class="ib" title="Remove game" onclick="U.delGame(${w},${i})">✕</button></span></div>`).join('')}</div>
        <div class="fx"><button class="btn o sm" onclick="U.addGame(${w})">+ Add game</button></div>`;
    } else if (U.tab == 'picks') {
      const names = Object.keys(Wk.picks).sort((a, b) => a.localeCompare(b));
      const n = names.includes(U.op) ? U.op : names[0], p = n ? Wk.picks[n] : [];
      const teams = Wk.games.flatMap((g) => [g.fav, g.dog]).filter(Boolean);
      const count = {};
      p.forEach((t) => t && (count[t] = (count[t] || 0) + 1));
      body = `<div class="fx">${wsel()}${names.length ? ` <select onchange="U.op=this.value;go()">${names.map((x) => `<option ${x == n ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : ''}</div>
        ${n ? `<div class="opk">${Array.from({ length: Math.min(16, Wk.games.length) }, (_, i) => { const t = p[i] || ''; const opts = t && !teams.includes(t) ? [t, ...teams] : teams; return `<label class="${count[t] > 1 ? 'dup' : ''}"><b>${16 - i}</b><select onchange="U.setPick(${w},'${jsq(n)}',${i},this.value)"><option value="">No pick</option>${opts.map((x) => `<option ${x == t ? 'selected' : ''}>${x}</option>`).join('')}</select></label>`; }).join('')}</div>
        <div class="fx"><button class="btn o sm" onclick="U.delPlayer(${w},'${jsq(n)}')">Remove ${esc(n)}'s picks</button></div>` : '<div class="note">No picks for this week yet.</div>'}
        <form class="fx" onsubmit="event.preventDefault();U.addPlayer(${w},this.nn.value)"><input name="nn" placeholder="Add a player (name)"><button class="btn o sm">Add</button></form>`;
    } else if (U.tab == 'scores') {
      const t = W.totals[w] || {}, t0 = W.totals[w - 1] || {};
      const names = [...new Set([...Object.keys(Wk.scores), ...Object.keys(t), ...Object.keys(Wk.picks)])].sort((a, b) => a.localeCompare(b));
      body = `<div class="fx">${wsel()}</div><div class="note" style="padding:0 0 8px">Week ${w} points and the season total after Week ${w}. Totals that don't add up (previous total + points) are marked.</div>
        <div class="osc"><div class="osh"><span>Player</span><span>Wk ${w} pts</span><span>Total</span></div>${names.map((n) => { const bad = t0[n] != null && Wk.scores[n] != null && t[n] != null && t0[n] + Wk.scores[n] != t[n]; return `<div class="osr ${bad ? 'bad' : ''}"><span>${esc(n)}</span><input type="number" min="0" value="${Wk.scores[n] ?? ''}" onchange="U.setScore(${w},'${jsq(n)}',this.value)"><input type="number" min="0" value="${t[n] ?? ''}" onchange="U.setTotal(${w},'${jsq(n)}',this.value)" title="${bad ? `${t0[n]} + ${Wk.scores[n]} = ${t0[n] + Wk.scores[n]}` : ''}"></div>`; }).join('')}</div>`;
    } else if (U.tab == 'note') {
      body = `<div class="note" style="padding:0 0 8px">The message shown at the top of the standings.</div><textarea rows="4" onchange="U.setNote(this.value)">${esc(W.note || '')}</textarea>`;
    } else {
      if (U.hist == null) setTimeout(loadHistory);
      const list = Array.isArray(U.hist) ? U.hist : [];
      body = `<div class="note" style="padding:0 0 8px">Every publish saves the version it replaced. Put any of them back if something went wrong.</div>
        ${U.hist == 'loading' || U.hist == null ? '<div class="note">Loading…</div>' : list.length ? `<ul class="hist">${list.map((h) => { const when = new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); return `<li><div><b>${esc(when)}</b><small>${esc(String(h.summary || '').replace(/^Before: /, 'Replaced by: '))}</small></div><button class="btn o sm" onclick="U.restore('${esc(h.id)}','${esc(when)}')">Restore</button></li>`; }).join('')}</ul>` : '<div class="note">Nothing published from this page yet.</div>'}
        <div class="fx"><button class="btn o sm" onclick="U.download()">Download a backup (data.json)</button></div>`;
    }
    return `<div class="card ovr"><h2>Manual override</h2><div class="note">Change anything by hand. Edits go into the same draft as the files above, and nothing is live until you publish.</div>
      <div class="otabs">${tabs.map(([k, l]) => `<button class="${k == U.tab ? 'on' : ''}" onclick="U.tab='${k}';go()">${l}</button>`).join('')}</div>
      <div class="obody">${body}</div>${U.W ? '' : ''}</div>`;
  }

  function bind() {
    const dz = document.getElementById('dz'), f = document.getElementById('f');
    if (!dz || !f) return;
    f.onchange = () => onFiles(f.files);
    ['dragover', 'dragenter'].forEach((e) => dz.addEventListener(e, (x) => { x.preventDefault(); dz.classList.add('hv'); }));
    ['dragleave', 'drop'].forEach((e) => dz.addEventListener(e, (x) => { x.preventDefault(); dz.classList.remove('hv'); }));
    dz.addEventListener('drop', (x) => onFiles(x.dataTransfer.files));
  }

  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(U.W || getD(), null, 1)], { type: 'application/json' }));
    a.download = 'data.json';
    a.click();
  }

  addEventListener('beforeunload', (e) => { if (U.W && changes(getD(), U.W).length) { e.preventDefault(); e.returnValue = ''; } });

  Object.assign(U, edit, { login, logout, publish, discard, restore: restoreVersion, download, view, bind, hasDraft: () => !!U.W });
  return U;
}
