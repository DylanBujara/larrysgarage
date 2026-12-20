// The whole interactive site: tabs, leaderboard, scoreboard, Picks Lab, Side Quests, Upload and
// the "My picks" dock. Everything is drawn by go(), which re-renders the current tab from:
//   D  — pool data loaded from /data.json
//   ES — live scores loaded from /api/scores (refreshed every LIVE_REFRESH_MS)
//   st — UI state (which tab, filters, open panels)
//   B  — the visitor's pick builder (saved in their browser)
//
// Rendering uses HTML strings with inline onclick="..." handlers; those handlers call the functions
// exposed on `window` at the bottom of this file.

import { TEAM_INFO as TI, logoUrl } from '../lib/teams.js';
import { ranks, gameResult, pickState, weekScore, insights as poolInsights } from '../lib/pool.js';
import { ingestFile } from '../lib/parse.js';
import { COMMISSIONER_EMAIL as EMAIL, PICKS_DUE_TEXT, LIVE_REFRESH_MS } from '../lib/config.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const nm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim(), key = (s) => nm(s).toLowerCase();
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const ls = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lw = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

let D, log = [];
const ES = {};
const st = { tab: 'Standings', mode: null, wk: null, q: '', sw: null, pw: null, sheet: null, dockOpen: false, dtab: 'live', livePl: null, me: null }; // st.me = "This is me" player, saved on this device
const B = { name: '', slots: [] };

// Shorthands bound to the current data
const gres = (w, i) => gameResult(D, ES, w, i);
const pstate = (w, t) => pickState(D, ES, w, t);
const wscore = (w, n) => weekScore(D, ES, w, n);
const insights = (w) => poolInsights(D, w);
const wk = () => Object.keys(D.weeks).map(Number).sort((a, b) => a - b);
const scoredW = () => wk().filter((w) => Object.keys(D.weeks[w].scores || {}).length);
const CUR = () => Math.max(...wk()); // newest week in the data
const L = () => Math.max(...scoredW()); // newest week with official scores
const STATE_LABEL = { won: '✓ Won', lost: '✕ Lost', winning: 'Covering', losing: 'Trailing', pending: 'Pending' };

// ---------- small visual pieces ----------
// Team logo; if the image can't load, falls back to the coloured circle with the abbreviation.
const badge = (a, s = 26) => TI[a]
  ? `<span class="tb" style="--c:${TI[a].col};width:${s}px;height:${s}px;font-size:${Math.round(s * 0.4)}px"><img src="${logoUrl(a)}" alt="${esc(a)}" loading="lazy" onerror="this.parentNode.classList.add('nologo');this.remove()"><i>${esc(a)}</i></span>`
  : `<span class="tb nologo" style="--c:#888;width:${s}px;height:${s}px;font-size:${Math.round(s * 0.4)}px"><i>${esc(a)}</i></span>`;
const avatar = (n, s = 28) => {
  let h = 0;
  for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<span class="av" style="width:${s}px;height:${s}px;background:hsl(${h} 70% 62%)">${esc(n.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase())}</span>`;
};
const ICONS = {
  Standings: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.7V17c0 .6-.5 1-1.2 1.2C7.8 18.5 7 20 7 22M14 14.7V17c0 .6.5 1 1.2 1.2 1 .3 1.8 1.8 1.8 3.8M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  Scores: '<rect width="20" height="15" x="2" y="7" rx="2"/><path d="m17 2-5 5-5-5"/>',
  Picks: '<circle cx="12" cy="12" r="10"/><path d="M22 12h-4M6 12H2M12 6V2M12 22v-4"/>',
  'Side Quests': '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.2-.2-4.1 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.4 1-3 0 1.5 1 2.5 2.5 2.5Z"/>',
  Upload: '<path d="M4 14.9A7 7 0 1 1 15.7 8h1.8a4.5 4.5 0 0 1 2.5 8.2M12 12v9M16 16l-4-4-4 4"/>',
};
const svg = (k, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[k]}</svg>`;
const TABS = Object.keys(ICONS);
// Phone bottom bar: every tab except Upload, then the lime "My picks" button that opens the dock.
const BAR_TABS = TABS.filter((k) => k != 'Upload');
// What each tab is called on screen (the key stays the same internally). The phone bar needs a short name.
const LABEL = { Picks: 'Select Picks & Send to Larry' }, BAR_LABEL = { Picks: 'Pick & Send' };
ICONS.mine = '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>';
const toggleDock = () => { st.dockOpen = !st.dockOpen; lw('lg-dock', st.dockOpen ? '1' : '0'); go(); };
const pickRow = (w, t, i) => {
  if (!t) return `<div class="ps pending"><span class="p">${16 - i}</span><b class="d" style="font-size:17px;color:var(--mf)">No pick</b></div>`;
  const s = pstate(w, t);
  return `<div class="ps ${s}"><span class="p">${16 - i}</span>${badge(t, 24)}<b class="d" style="font-size:17px">${t}</b><span class="s2">${STATE_LABEL[s]}</span></div>`;
};
const weekSelect = (weeks, cur, onchange) =>
  `<select onchange="${onchange}">${weeks.map((x) => `<option value="${x}" ${x == cur ? 'selected' : ''}>Week ${x}</option>`).join('')}</select>`;

// ---------- live scores ----------
async function loadScores(w) {
  try {
    const j = await (await fetch(`/api/scores?week=${w}&season=${D.season}`)).json();
    if (!j.ok) throw new Error(j.err || 'feed error');
    ES[w] = j;
  } catch (e) {
    ES[w] = { ...ES[w], ok: 0, err: String(e.message || e) }; // keep the last scores we had
  }
}
const liveN = () => new Set(Object.values(ES).flatMap((e) => (e.g || []).filter((x) => x.st == 'in').map((x) => x.id))).size;

// ---------- pick builder ----------
const bw = () => CUR(), slate = () => D.weeks[bw()].games, total = () => Math.min(slate().length, 16);
const opp = (t) => { for (const g of slate()) { if (g.fav == t) return g.dog; if (g.dog == t) return g.fav; } };
const pts = (i) => Math.max(1, 16 - i);
function relocate(a, f, t) {
  const n = [...a];
  if (f == t || n[f] == null) return n;
  if (n[t] == null) { n[t] = n[f]; n[f] = null; return n; }
  const [x] = n.splice(f, 1);
  n.splice(t, 0, x);
  return n;
}
function insShift(a, i, t) {
  const n = [...a];
  if (n[i] != null) {
    let o = -1;
    for (let k = i + 1; k < n.length; k++) if (n[k] == null) { o = k; break; }
    if (o >= 0) { for (let k = o; k > i; k--) n[k] = n[k - 1]; }
    else {
      for (let k = i - 1; k >= 0; k--) if (n[k] == null) { o = k; break; }
      if (o >= 0) for (let k = o; k < i; k++) n[k] = n[k + 1];
    }
  }
  n[i] = t;
  return n;
}
function loadSlots() {
  let s = [];
  try { s = JSON.parse(ls('lg-picks-w' + bw()) || '[]'); } catch {}
  const u = new Set();
  B.slots = Array.from({ length: total() }, (_, i) => {
    const t = s[i];
    if (typeof t == 'string' && opp(t) && !u.has(t) && !u.has(opp(t))) { u.add(t); return t; }
    return null;
  });
}
const commit = (n) => { B.slots = n; lw('lg-picks-w' + bw(), JSON.stringify(n)); go(); };
function place(t, i) {
  if (i < 0 || i >= B.slots.length || !opp(t)) return;
  const n = [...B.slots], o = n.indexOf(opp(t));
  if (o >= 0) n[o] = null;
  const f = n.indexOf(t);
  commit(f >= 0 ? relocate(n, f, i) : insShift(n, i, t));
}
function toggle(t) {
  const a = B.slots.indexOf(t);
  if (a >= 0) { const n = [...B.slots]; n[a] = null; return commit(n); }
  const o = B.slots.indexOf(opp(t));
  if (o >= 0) return place(t, o);
  const e = B.slots.indexOf(null);
  if (e < 0) return alert('All slots are filled — drag a team onto a slot or remove a pick first.');
  place(t, e);
}
const mv = (f, t) => { if (t >= 0 && t < B.slots.length && f != t) commit(relocate(B.slots, f, t)); };
const rm = (i) => { const n = [...B.slots]; n[i] = null; commit(n); };
const clr = () => commit(B.slots.map(() => null));
const fromLean = () => {
  const o = insights(bw()).sort((a, b) => b.pts - a.pts).map((r) => r.lean || r.g.fav);
  commit(Array.from({ length: total() }, (_, i) => o[i] ?? null));
};
const locked = () => (ES[bw()]?.g || []).some((x) => x.st != 'pre'); // first kickoff closes submissions
const body = () => B.slots.map((t, i) => `${pts(i)}. ${t ?? ''}`).join('\r\n');
const subj = () => `Week ${bw()} Picks - ${B.name.trim()}`;
const ready = () => !locked() && B.slots.length && B.slots.every(Boolean) && B.name.trim();
function submit() { if (ready()) location.href = `mailto:${EMAIL}?subject=${encodeURIComponent(subj())}&body=${encodeURIComponent(body())}`; }
async function copyP() { try { await navigator.clipboard.writeText(body()); alert('Picks copied.'); } catch { alert("Couldn't copy."); } }
// "This is me": remember which player this device belongs to (stored only in this browser).
function setMe(n) {
  st.me = n || null;
  lw('lg-me', n || '');
  st.livePl = null;
  if (n && !B.name.trim()) { B.name = n; lw('lg-name', n); } // prefill the pick builder's name
  go();
}
function setName(v) { B.name = v; lw('lg-name', v); const b = $('#sub'); if (b) b.disabled = !ready(); }
function drop(e, i) {
  const d = e.dataTransfer.getData('text');
  if (d.startsWith('team:')) place(d.slice(5), i);
  else if (d.startsWith('pick:')) mv(+d.slice(5), i);
}

// ---------- tab: Standings ----------
function standings() {
  const l = L(), W = D.weeks[l], ws = scoredW().reverse();
  const curP = Object.keys(D.weeks[CUR()].picks).length > 0 && CUR() > l; // picks are in for an unscored week
  const mode = st.mode || (curP ? 'weekly' : 'overall');
  const aw = ws.includes(st.wk) ? st.wk : curP ? CUR() : ws[0];
  let rows;
  if (mode == 'overall') {
    const t = D.totals[l], R = ranks(t), P = D.totals[l - 1] ? ranks(D.totals[l - 1]) : null, wins = {};
    scoredW().forEach((w) => {
      const s = D.weeks[w].scores, m = Math.max(...Object.values(s));
      for (const n in s) if (s[n] == m) wins[n] = (wins[n] || 0) + 1;
    });
    rows = Object.keys(t).sort((a, b) => t[b] - t[a] || a.localeCompare(b))
      .map((n) => ({ n, r: R[n], main: t[n], mv: P && P[n] != null ? P[n] - R[n] : undefined, chip: W.scores[n] ? `+${W.scores[n]} wk ${l}` : '', wins: wins[n] }));
  } else {
    const w = aw, Wk = D.weeks[w], s = {};
    Object.keys(Wk.picks).forEach((n) => (s[n] = wscore(w, n)));
    if (!Object.keys(s).length) Object.assign(s, Wk.scores);
    const R = ranks(s), g = Wk.games.length, official = Object.keys(Wk.scores || {}).length > 0;
    // Max possible = live points (wins + picks currently covering) + picks not started or trailing
    const maxPts = (n) => s[n] + (Wk.picks[n] || []).reduce((a, t, i) => a + (t && pickState(D, ES, w, t).match(/pending|losing/) ? 16 - i : 0), 0); // covering picks are already in s[n]
    rows = Object.keys(s).sort((a, b) => s[b] - s[a] || a.localeCompare(b))
      .map((n) => ({ n, r: R[n], main: s[n], chip: Wk.cover && Wk.picks[n] ? `${Wk.picks[n].filter((t) => pstate(w, t) == 'won').length}/${g} right` : '', max: official || !Wk.picks[n] ? null : maxPts(n) }))
      .map((r) => (r.max != null && r.max == r.main ? { ...r, max: null } : r)); // hide once nothing is left to play
  }
  const q = key(st.q), f = rows.filter((r) => key(r.n).includes(q)), tie = {};
  rows.forEach((r) => (tie[r.r] = (tie[r.r] || 0) + 1));
  const ld = rows[0], s2 = rows[1], live = curP && mode == 'weekly' && aw == CUR() && liveN() > 0;
  return `<section class="hero"><div><p class="kick">${mode == 'overall' ? `Season · after week ${l}` : `Week ${aw}`}</p><h1 class="title">${mode == 'overall' ? 'Overall Leaderboard' : (live ? 'Live ' : '') + `Week ${aw} Board`}</h1><p class="sub">${Object.keys(D.totals[l]).length} players · Week ${CUR()} ${CUR() > l ? (curP ? 'in progress' : 'up next') : 'complete'}</p></div>${ld ? `<div class="lc"><span style="color:var(--gold)">♛</span><div><b class="d" style="font-size:18px">${esc(ld.n)}</b><small>${s2 ? (ld.main == s2.main ? 'Tied at the top' : `+${ld.main - s2.main} clear`) : 'Leading'}</small></div><span class="s">${ld.main}</span></div>` : ''}</section>
<div class="ctl"><div class="seg">${(curP ? ['weekly', 'overall'] : ['overall', 'weekly']).map((m) => `<button class="${mode == m ? 'on' : ''}" onclick="st.mode='${m}';go()">${m == 'overall' ? 'Overall' : curP ? `Live Week ${CUR()}` : 'Weekly'}</button>`).join('')}</div>${mode == 'weekly' ? weekSelect(curP ? [CUR(), ...ws] : ws, aw, 'st.wk=+this.value;go()') : ''}<input id="q" placeholder="Find a player" value="${esc(st.q)}" oninput="st.q=this.value;go(1)"></div>
<ol class="list">${f.map((r) => `<li><button class="row ${['', 'gold', 'silver', 'bronze'][r.r] || ''} ${r.n == st.me ? 'me' : ''}" data-n="${esc(r.n)}" onclick="st.sheet=this.dataset.n;go()"><span class="rk">${tie[r.r] > 1 ? 'T' : ''}${r.r}</span>${avatar(r.n)}<span class="who"><span class="nm">${esc(r.n)}</span>${r.chip || r.wins || r.max != null ? `<span class="sl">${r.chip ? `<span class="chip ${mode == 'overall' ? 'lv' : ''}">${esc(r.chip)}</span>` : ''}${r.wins ? `<span>🏆 ${r.wins}</span>` : ''}${r.max != null ? `<span class="mx" title="Most points still possible this week">Max ${r.max}</span>` : ''}</span>` : ''}</span>${r.mv === undefined ? '' : r.mv > 0 ? `<span class="mv up">▲ ${r.mv}</span>` : r.mv < 0 ? `<span class="mv dn">▼ ${-r.mv}</span>` : '<span class="mv fl">–</span>'}<span class="sc">${r.main}</span></button></li>`).join('') || '<li class="empty">No players match.</li>'}</ol>${D.note ? `<p class="rule">${esc(D.note)}</p>` : ''}`;
}

// ---------- player sheet (opens when a leaderboard row is tapped) ----------
function sheetHtml() {
  if (!st.sheet) return '';
  const n = st.sheet, l = L(), R = ranks(D.totals[l]);
  const pw = Object.keys(D.weeks).map(Number).filter((w) => D.weeks[w].picks[n]).sort((a, b) => b - a)[0];
  const hist = scoredW().reverse().map((w) => {
    const s = D.weeks[w].scores, r = ranks(s);
    return s[n] != null ? `<div class="hs"><span>Week ${w}</span><b>${s[n]} pts</b><span style="color:var(--mf)">#${r[n]}</span></div>` : '';
  }).join('');
  return `<div class="ov2" onclick="if(event.target==this){st.sheet=null;go()}"><div class="sheet"><div style="display:flex;gap:12px;align-items:center">${avatar(n, 52)}<div><h2 style="font-size:26px">${esc(n)}</h2><div class="sub">#${R[n]} overall · ${D.totals[l][n]} pts</div></div></div>${pw ? `<div class="sh">Week ${pw} picks</div>${D.weeks[pw].picks[n].map((t, i) => pickRow(pw, t, i)).join('')}` : ''}<div class="sh">Weekly results</div>${hist}</div></div>`;
}

// ---------- live field: who has the ball, where, and what down ----------
// Away end zone on the left, home on the right (same order as the team rows). sit comes from src/lib/espn.js.
function field(sit, away, home) {
  const at = (y) => `${8 + Math.max(0, Math.min(100, y)) * 0.84}%`; // yards from the away goal line → % across the drawing
  const hasSpot = sit.x != null, goal = /goal/i.test(sit.sdd || '');
  const fd = hasSpot && sit.dir && sit.dist != null && !goal ? sit.x + sit.dir * sit.dist : null;
  const down = sit.sdd ? sit.sdd.replace(/^(\S+ & \S+).*/, '$1') : '', spot = sit.dd && sit.dd.includes(' at ') ? sit.dd.split(' at ').pop() : '';
  const lines = [10, 20, 30, 40, 50, 60, 70, 80, 90].map((y) => `<i style="left:${at(y)}"></i>`).join('');
  const nums = [10, 20, 30, 40, 50, 60, 70, 80, 90].map((y) => `<em style="left:${at(y)}">${y <= 50 ? y : 100 - y}</em>`).join('');
  const ez = (a, side) => `<div class="ez ${side}" style="--c:${TI[a]?.col || '#334'}"><span>${esc(a)}</span></div>`;
  return `<div class="fld-w${sit.rz ? ' rz' : ''}">
    <div class="fld-h">${sit.poss ? `${badge(sit.poss, 18)}<b>${esc(sit.poss)} ball</b>` : '<b>Live</b>'}${down ? `<span class="dn">${esc(down)}</span>` : ''}${spot ? `<span class="spot">at ${esc(spot)}</span>` : ''}${sit.rz ? '<span class="rzt">Red zone</span>' : ''}</div>
    <div class="fld">${ez(away, 'l')}${ez(home, 'r')}<div class="yl">${lines}${nums}</div>
      ${fd != null && fd > 0 && fd < 100 ? `<div class="fdl" style="left:${at(fd)}" title="First down line"></div>` : ''}
      ${hasSpot ? `<div class="los" style="left:${at(sit.x)}"></div><div class="ball ${sit.dir > 0 ? 'r' : sit.dir < 0 ? 'l' : ''}" style="left:${at(sit.x)}"><span></span></div>` : ''}
    </div>
    ${sit.lp ? `<div class="lp"><b>Last play:</b> ${esc(sit.lp)}</div>` : ''}
  </div>`;
}

// ---------- tab: Scores ----------
function scores() {
  const ws = wk().filter((w) => D.weeks[w].games.length).reverse(), w = ws.includes(st.sw) ? st.sw : CUR(), W = D.weeks[w], E = ES[w];
  const cards = W.games.map((g, i) => {
    const r = gres(w, i), e = r.e, away = e ? e.away.abbr : g.fav, home = e ? e.home.abbr : g.dog, fs = r.f?.score, ds = r.d?.score;
    const fin = r.st == 'post', lv = r.st == 'in';
    let cv = `${g.fav} −${fmt(g.spr)}`, ct = '';
    if (fs != null) {
      const d = fs - ds - g.spr;
      ct = d > 0 ? 'f' : 'd';
      cv = d > 0 ? `${g.fav} ${fin ? 'covered' : 'covering'} by ${fmt(d)}` : d == 0 ? `Push · ${g.dog}` : `${g.dog} ${fin ? 'covered' : 'covering'} by ${fmt(-d)}`;
    } else if (W.cover) {
      ct = W.cover[i] ? 'f' : 'd';
      cv = `${W.cover[i] ? g.fav : g.dog} covered`;
    }
    const picks = Object.values(W.picks), fp = picks.filter((p) => p.includes(g.fav)).length, tp = picks.filter((p) => p.includes(g.fav) || p.includes(g.dog)).length, pc = tp ? Math.round((fp / tp) * 100) : 0;
    const s = lv ? `<span class="st lv"><span class="dot"></span>${esc(e.detail)}</span>` : fin ? '<span class="st fi">Final</span>' : e?.date ? `<span>${new Date(e.date).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>` : '<span>Upcoming</span>';
    const sit = lv && e.sit ? e.sit : null;
    const teamRow = (a) => {
      const t = TI[a] || {}, me = e && (e.home.abbr == a ? e.home : e.away), them = e && (e.home.abbr == a ? e.away : e.home);
      const sv = e ? me.score : null, win = fin && e && sv != null && sv > them.score;
      return `<div class="tm ${win ? 'w' : ''}">${badge(a, 28)}<div class="n"><span class="full">${esc(t.c || a)} <small>${esc(t.n || '')}</small></span><span class="ab">${esc(a)}</span>${sit?.poss == a ? ' <span class="hasb" title="Has the ball"></span>' : ''}</div><span class="ln ${a == g.fav ? 'f' : ''}">${a == g.fav ? '−' : '+'}${fmt(g.spr)}</span><span class="s">${sv ?? '–'}</span></div>`;
    };
    return `<article class="gc ${lv ? 'lv' : ''}"><div class="gh">${s}<span>${e?.bc || ''}</span></div>${[away, home].map(teamRow).join('')}<div class="cv ${ct}">${esc(cv)}</div>${tp ? `<div class="fs"><div style="display:flex;justify-content:space-between"><span>${g.fav} ${pc}%</span><span class="lpk">league picks</span><span>${100 - pc}% ${g.dog}</span></div><div class="pb"><span style="width:${pc}%"></span></div></div>` : ''}${sit ? field(sit, away, home) : ''}</article>`;
  }).join('');
  const nl = W.games.filter((g, i) => gres(w, i).st == 'in').length, nf = W.games.filter((g, i) => gres(w, i).st == 'post').length;
  return `<section class="hero"><div><p class="kick">Live NFL · against the spread</p><h1 class="title">Week ${w} Scoreboard</h1><p class="sub">${nl} live · ${nf} final · ${W.games.length} on the league slate${E?.at ? ` · feed ${new Date(E.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : ''}</p></div>${weekSelect(ws, w, 'st.sw=+this.value;loadScores(+this.value).then(go);go()')}</section>${E && !E.ok ? '<div class="err">Live feed hiccup — showing the last scores we had.</div>' : ''}<div class="grid sg">${cards}</div><p class="rule">Rule: the favourite must beat the spread. A push goes to the underdog.</p>`;
}

// ---------- tab: Picks (Picks Lab) ----------
function picksLab() {
  const ws = wk().filter((w) => D.weeks[w].games.length).reverse(), w = ws.includes(st.pw) ? st.pw : CUR();
  const ins = insights(w).sort((a, b) => b.pts - a.pts), open = !locked() && w == bw();
  const col = (f, role, g) => `<div class="tc"><div class="h">${badge(f.t, 26)}<div>${f.t} <span class="ln">${role == 'fav' ? '−' : '+'}${fmt(g.spr)}</span><div style="font:500 12px 'Inter Tight';color:var(--mf)">${f.n ? `<b>${f.c}-${f.n - f.c}</b> ATS · ${f.pct}%` : 'No games on file'}</div></div></div>${f.n ? `<div style="margin-top:6px">As fav ${f.f[0]}-${f.f[1]} · As dog ${f.d[0]}-${f.d[1]}</div><ul>${f.l.slice(0, 4).map((e) => `<li class="${e.c ? 'c' : 'm'}">${e.c ? '✓' : '✕'} Wk ${e.k} vs ${e.o} · ${e.r == 'fav' ? 'Fav −' : 'Dog +'}${fmt(e.s)}</li>`).join('')}</ul>` : ''}</div>`;
  const btn = (a, side, o, g) => {
    const at = B.slots.indexOf(a), k = at >= 0 ? pts(at) : null;
    return `<button class="pbt ${k != null ? 'on' : ''} ${B.slots.includes(o) ? 'ot' : ''}" ${open ? '' : 'disabled'} onclick="toggle('${a}')">${badge(a, 20)}<span><small>${side}</small><strong>${a} <span>${a == g.fav ? '−' : '+'}${fmt(g.spr)}</span></strong></span>${k != null ? `<span class="k">${k}</span>` : ''}</button>`;
  };
  return `<div class="cta"><button class="ctab" onclick="st.dockOpen=true;st.dtab='build';lw('lg-dock','1');go()">${svg('mine', 26)}<span>Build my picks</span></button><p>${locked() ? `Week ${bw()} picks are closed — games have started.` : `Pick a team in every Week ${bw()} game, rank them, then send them to Larry.`}</p></div><section class="hero"><div><p class="kick">Against the spread · this season</p><h1 class="title">Select Picks &amp; Send to Larry</h1></div><div class="ctl" style="margin:0">${weekSelect(ws, w, 'st.pw=+this.value;go()')}</div></section><div class="grid">${ins.map((r) => {
    const g = r.g, p = Math.round(r.p * 100);
    return `<article class="pc"><div class="ph"><div class="pts" title="Suggested confidence points"><span>${r.pts}</span><small>suggested pts</small></div><div class="pbs">${btn(g.fav, 'Fav', g.dog, g)}<span class="at">vs</span>${btn(g.dog, 'Dog', g.fav, g)}</div></div><div class="mt"><div class="l"><span>${g.fav} covers <strong>${p}%</strong></span><span><strong>${100 - p}%</strong> ${g.dog} covers</span></div><div class="pb"><span style="width:${p}%"></span></div><div class="sub" style="margin-top:4px">${r.lean ? `Lean: ${r.lean} (${Math.round(Math.max(r.p, 1 - r.p) * 100)}%)` : 'Toss-up'}</div></div><div class="ta">${col(r.f, 'fav', g)}${col(r.d, 'dog', g)}</div><div class="fs">${r.sim.n ? `Favourites laying ${r.sim.rg} have covered ${r.sim.c} of ${r.sim.n} this season.` : 'No finished games at a similar spread yet.'}</div></article>`;
  }).join('')}</div>`;
}

// ---------- tab: Side Quests ----------
function sideQuests() {
  const l = L(), W = D.weeks[l], s = W.scores, t = D.totals[l], p = D.totals[l - 1];
  if (!p) return '<p class="empty">Need two weeks of totals.</p>';
  const R = ranks(t), P = ranks(p), ns = Object.keys(s), by = (f, d) => ns.reduce((a, b) => (d * f(b) > d * f(a) ? b : a));
  const ok = (n) => (W.cover ? (W.picks[n] || []).filter((x) => pstate(l, x) == 'won').length : null);
  const T = (a, b, c) => `<div class="tile"><small>${a}</small><b>${esc(b)}</b><span class="sub">${esc(c)}</span></div>`;
  const hi = by((n) => s[n], 1), lo = by((n) => s[n], -1), up = by((n) => (P[n] ?? R[n]) - R[n], 1), dn = by((n) => R[n] - (P[n] ?? R[n]), 1), mc = W.cover ? by((n) => ok(n) || 0, 1) : null;
  return `<section class="hero"><div><p class="kick">Week ${l} · the extras</p><h1 class="title">Side Quests</h1></div></section><div class="tiles">${T('Largest leaderboard jump', up, '▲ ' + ((P[up] ?? R[up]) - R[up]) + ' spots')}${T('Largest fall', dn, '▼ ' + (R[dn] - (P[dn] ?? R[dn])) + ' spots')}${mc ? T('Most games correct', mc, ok(mc) + ' of ' + W.games.length) : ''}${T('Highest score', hi, s[hi] + ' pts')}${T('Lowest score', lo, s[lo] + ' pts')}</div>`;
}

// ---------- tab: Upload (preview only — publishing is done through Claude Code) ----------
function upload() {
  return `<section class="hero"><div><p class="kick">Commissioner</p><h1 class="title">Upload</h1></div></section><div class="card"><h2>Drop the weekly sheets</h2><div class="note">Drop the <b>picks sheet (.xlsx)</b> and the <b>spreads/standings doc (.docx)</b>, in any order or both at once. The site reads them in your browser and updates every tab right away.</div><label class="drop" id="dz">Drag files here or tap to choose<input type="file" id="f" multiple accept=".xlsx,.docx" hidden></label><div class="log">${log.map((x) => `<div>${x}</div>`).join('')}</div><div style="padding:12px 14px"><button class="btn" onclick="dl()">Download data.json</button></div><div class="note"><b>To make it live for everyone:</b> give the same files to Claude Code and ask it to publish this week's update. Until then, updates show only in this browser.</div></div>`;
}
function dl() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(D, null, 1)], { type: 'application/json' }));
  a.download = 'data.json';
  a.click();
}
async function files(fl) {
  for (const f of fl) {
    try { log.push('✅ ' + esc(await ingestFile(D, f.name, await f.arrayBuffer()))); }
    catch (e) { log.push('⚠️ ' + esc(f.name) + ': ' + esc(e.message || e)); }
  }
  loadSlots();
  go();
}

// ---------- "My picks" dock (Live / Build) ----------
function dock() {
  if (!st.dockOpen) return `<button class="dockp" onclick="st.dockOpen=true;lw('lg-dock','1');go()">☰ My picks ${liveN() ? '<span class="dot"></span>' : ''}</button>`;
  let c;
  if (st.dtab == 'live') {
    const w = Object.keys(D.weeks).map(Number).filter((x) => Object.keys(D.weeks[x].picks).length).sort((a, b) => b - a)[0];
    const ns = Object.keys(D.weeks[w].picks).sort((a, b) => a.localeCompare(b)), me = ns.includes(st.me) ? st.me : ns.find((n) => key(n) == key(B.name));
    const pl = st.livePl && ns.includes(st.livePl) ? st.livePl : me || ns[0], isMe = pl == st.me;
    c = `<select style="width:100%;margin-bottom:8px" onchange="st.livePl=this.value;go()">${ns.map((n) => `<option ${n == pl ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select><button class="meb ${isMe ? 'on' : ''}" data-n="${esc(pl)}" onclick="setMe(${isMe ? "''" : 'this.dataset.n'})" title="${isMe ? 'Tap to forget' : 'Always show this player in My picks on this device'}">${isMe ? '★ This is me' : '☆ This is me'}</button><div class="sh">Week ${w} · ${wscore(w, pl)} pts</div>${D.weeks[w].picks[pl].map((t, i) => pickRow(w, t, i)).join('')}`;
  } else {
    const g = slate(), lk = locked(), insg = g.length ? insights(bw()) : [];
    const chip = (a, l, pc, at, bl) => `<div class="ch ${at >= 0 ? 'on' : ''} ${bl ? 'off' : ''}" draggable="true" ondragstart="event.dataTransfer.setData('text','team:${a}')" onclick="toggle('${a}')">${badge(a, 24)}<span><strong>${a}</strong><small>${l} · ${pc}%</small></span>${at >= 0 ? `<span class="k">${pts(at)}</span>` : ''}</div>`;
    const slotInfo = (t) => { const gm = g.find((x) => x.fav == t || x.dog == t); return gm ? `${t == gm.fav ? 'Fav −' : 'Dog +'}${fmt(gm.spr)} vs ${t == gm.fav ? gm.dog : gm.fav}` : ''; };
    c = !g.length ? '<p class="empty">The pick builder opens when the commissioner posts the weekly spreads.</p>' : `<div style="display:flex;justify-content:space-between;align-items:baseline"><h2 style="font-size:20px">Week ${bw()} picks</h2><b class="d" style="font-size:20px"><span style="color:var(--pr)">${B.slots.filter(Boolean).length}</span>/${total()}</b></div>${lk ? '' : `<p class="sub">${esc(PICKS_DUE_TEXT)}</p>`}<div class="sh">1 · Pick a side in each game</div>${g.map((x) => {
      const fa = B.slots.indexOf(x.fav), da = B.slots.indexOf(x.dog), r = insg.find((i) => i.g == x), p = r ? Math.round(r.p * 100) : 50;
      return `<div class="gm">${chip(x.fav, '−' + fmt(x.spr), p, fa, da >= 0)}<span class="at">vs</span>${chip(x.dog, '+' + fmt(x.spr), 100 - p, da, fa >= 0)}</div>`;
    }).join('')}
<div class="sh"><span>2 · Order your points</span><span><button onclick="fromLean()">Start from leans</button><button onclick="clr()">Clear</button></span></div><p class="sub" style="margin:0 0 6px">Drag a pick, use ▲▼, or choose a number to jump it to any slot.</p>
<ol style="padding:0;margin:0">${B.slots.map((t, i) => `<li class="slot ${t ? 'f' : ''}" data-i="${i}" ${t ? `draggable="true" ondragstart="event.dataTransfer.setData('text','pick:${i}')"` : ''} ondragover="event.preventDefault();this.classList.add('ov')" ondragleave="this.classList.remove('ov')" ondrop="event.preventDefault();drop(event,${i})"><select ${t ? '' : 'disabled'} onchange="mv(${i},${16}-this.value)">${B.slots.map((_, k) => `<option ${pts(k) == pts(i) ? 'selected' : ''} value="${pts(k)}">${pts(k)}</option>`).join('')}</select>${t ? `${badge(t, 24)}<span class="t"><strong>${t}</strong><small>${slotInfo(t)}</small></span><button class="mb" onclick="mv(${i},${i - 1})">▲</button><button class="mb" onclick="mv(${i},${i + 1})">▼</button><button class="mb" onclick="rm(${i})">✕</button>` : `<span class="e">${pts(i)} · Click a team or drop one here</span>`}</li>`).join('')}</ol>
<div class="sh">Your name</div><input style="width:100%" value="${esc(B.name)}" maxlength="40" placeholder="Name as it appears on the sheet" oninput="setName(this.value)"><div style="display:flex;gap:8px;margin-top:10px"><button class="btn" id="sub" style="flex:1" ${ready() ? '' : 'disabled'} onclick="submit()">✉ Submit picks</button><button class="btn o" onclick="copyP()" ${B.slots.some(Boolean) && !lk ? '' : 'disabled'}>Copy</button></div><p class="sub">${lk ? 'Games have started — submitting is closed.' : !B.slots.every(Boolean) ? `${total() - B.slots.filter(Boolean).length} more to pick — every slot needs a team.` : !B.name.trim() ? 'Add your name to send.' : `Opens an email to ${EMAIL} — subject “${esc(subj())}”.`}</p>`;
  }
  return `<aside class="dock"><div class="db"><div class="seg"><button class="${st.dtab == 'live' ? 'on' : ''}" onclick="st.dtab='live';go()">Live ${liveN() ? '<span class="dot"></span>' : ''}</button><button class="${st.dtab == 'build' ? 'on' : ''}" onclick="st.dtab='build';go()">Build</button></div><button class="x" onclick="st.dockOpen=false;lw('lg-dock','0');go()">⌄</button></div><div class="dc" id="dc">${c}</div></aside>`;
}

// ---------- shell ----------
const VIEWS = { Standings: standings, Scores: scores, Picks: picksLab, 'Side Quests': sideQuests, Upload: upload };
function nav(t) { st.tab = t; go(); }
function go(keepFocus) {
  const q = $('#q'), pos = q && q.selectionStart, sc = $('#dc')?.scrollTop;
  $('#top').innerHTML = TABS.map((k) => `<button class="${k == st.tab ? 'on' : ''}" onclick="nav('${k}')">${LABEL[k] || k}</button>`).join('');
  $('#bn').innerHTML = BAR_TABS.map((k) => `<button class="${k == st.tab ? 'on' : ''}" onclick="nav('${k}')">${svg(k)}<span>${BAR_LABEL[k] || k}</span></button>`).join('') +
    `<button class="mpb${st.dockOpen ? ' open' : ''}" onclick="toggleDock()">${svg('mine')}<span>My picks</span>${liveN() ? '<span class="dot"></span>' : ''}</button>`;
  const n = liveN();
  $('#lp').className = 'pillx ' + (n ? 'lv' : '');
  $('#lp').innerHTML = n ? `<span class="dot"></span> ${n} LIVE` : `NFL ${esc(D.season)}`;
  $('#v').innerHTML = VIEWS[st.tab]();
  $('#dk').innerHTML = dock();
  $('#ov').innerHTML = sheetHtml();
  if (sc && $('#dc')) $('#dc').scrollTop = sc;
  if (st.tab == 'Upload') {
    const dz = $('#dz'), f = $('#f');
    f.onchange = () => files(f.files);
    ['dragover', 'dragenter'].forEach((e) => dz.addEventListener(e, (x) => { x.preventDefault(); dz.classList.add('hv'); }));
    ['dragleave', 'drop'].forEach((e) => dz.addEventListener(e, (x) => { x.preventDefault(); dz.classList.remove('hv'); }));
    dz.addEventListener('drop', (x) => files(x.dataTransfer.files));
  }
  if (keepFocus && $('#q')) { $('#q').focus(); $('#q').setSelectionRange(pos, pos); }
}
async function poll() {
  await Promise.all([...new Set([CUR(), L()])].map(loadScores));
  go();
}

// ---------- pull down to refresh (phones) ----------
// Drag down from the top of the page to reload the pool data (standings, picks) and the live scores.
async function refreshAll() {
  try { D = await (await fetch('/data.json?' + Date.now())).json(); } catch (e) { /* keep what we have */ }
  await poll();
}
(() => {
  const el = document.createElement('div');
  el.id = 'ptr';
  el.innerHTML = '<span class="sp"></span><b>Pull to refresh</b>';
  document.body.appendChild(el);
  let y0 = null, pull = 0, busy = false;
  const set = (d, txt) => { el.style.transform = `translate(-50%,${Math.min(d, 90) - 60}px)`; el.style.opacity = Math.min(1, d / 50); if (txt) el.querySelector('b').textContent = txt; el.classList.toggle('go', d >= 70); };
  addEventListener('touchstart', (e) => {
    if (busy || scrollY > 0 || e.touches.length > 1 || e.target.closest('.dock,.sheet,.ov2,select,input')) return;
    y0 = e.touches[0].clientY; pull = 0; el.style.transition = 'none';
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    pull = (e.touches[0].clientY - y0) * 0.5;
    if (pull <= 0 || scrollY > 0) { pull = 0; set(0); return; }
    set(pull, pull >= 70 ? 'Release to refresh' : 'Pull to refresh');
  }, { passive: true });
  addEventListener('touchend', async () => {
    if (y0 == null) return;
    y0 = null; el.style.transition = '';
    if (pull < 70) return set(0);
    busy = true; el.classList.add('busy'); set(80, 'Refreshing…');
    await refreshAll();
    set(80, 'Updated ✓'); el.classList.remove('busy');
    setTimeout(() => { set(0); busy = false; }, 700);
  });
})();

// ---------- installable app (Android "Install app") ----------
// Chrome fires beforeinstallprompt when the site can be installed; we show our own button for it.
let installEvt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('#inst').hidden = false; });
addEventListener('appinstalled', () => { installEvt = null; $('#inst').hidden = true; });
async function installApp() {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice;
  installEvt = null;
  $('#inst').hidden = true;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// Functions called from inline onclick="..." handlers
Object.assign(window, { st, setMe, toggleDock, installApp, nav, go, loadScores, toggle, mv, rm, clr, fromLean, submit, copyP, setName, drop, dl, lw });

fetch('/data.json?' + Date.now())
  .then((r) => r.json())
  .then((d) => {
    D = d;
    B.name = ls('lg-name') || '';
    st.me = ls('lg-me') || null;
    st.dockOpen = ls('lg-dock') == '1' || innerWidth >= 720;
    loadSlots();
    go();
    poll();
    setInterval(() => { if (!document.hidden) poll(); }, LIVE_REFRESH_MS);
  })
  .catch((e) => ($('#v').textContent = 'Could not load data.json: ' + e));
