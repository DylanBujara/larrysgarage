// Pool rules and maths. Pure functions: they take the data (D) and live scores (ES) as arguments.
//
// Rules: each player ranks 16 teams; pick #1 is worth 16 points, #2 is 15, ... #16 is 1.
// A pick wins if that team covers the spread. The favourite must WIN BY MORE than the spread;
// a push goes to the underdog.
//
// D (public/data.json):
//   { season, note,
//     weeks:  { "12": { games:[{fav,spr,dog}], picks:{Name:[team,...16]}, scores:{Name:pts}, cover:[1|0,...]|null } },
//     totals: { "11": { Name: seasonTotalAfterWeek11 } } }
// ES (live scores from /api/scores): { [week]: { ok, at, g:[{id,date,st:'pre'|'in'|'post',detail,bc,home:{abbr,score},away:{abbr,score},sit}] } }

export const pointsFor = (slot) => 16 - slot;

/** { name: rank } where ties share a rank (1 = best). */
export const ranks = (t) => {
  const o = {};
  for (const n in t) o[n] = 1 + Object.values(t).filter((x) => x > t[n]).length;
  return o;
};

/**
 * Work out which games the favourite covered, from the final scores alone (when Larry's sheets
 * give scores but not results). Tries every combination; returns it only if exactly one fits.
 */
export function inferCover(W) {
  const g = W.games, ps = Object.keys(W.picks).filter((n) => n in W.scores);
  if (!g.length || !ps.length) return null;
  const co = ps.map((n) => {
    const a = g.map(() => 0), b = g.map(() => 0);
    W.picks[n].forEach((t, i) => {
      const pts = 16 - i;
      g.forEach((x, j) => {
        if (t == x.fav) a[j] = pts;
        else if (t == x.dog) b[j] = pts;
      });
    });
    return { a, b, s: W.scores[n] };
  });
  const hit = [];
  for (let m = 0; m < 1 << g.length; m++) {
    let ok = 1;
    for (const c of co) {
      let s = 0;
      for (let j = 0; j < g.length; j++) s += (m >> j) & 1 ? c.a[j] : c.b[j];
      if (s != c.s) { ok = 0; break; }
    }
    if (ok) {
      hit.push(m);
      if (hit.length > 1) return null;
    }
  }
  return hit.length ? g.map((_, j) => (hit[0] >> j) & 1) : null;
}

/** Result of game i in week w: { st, e, f, d, fav } where fav = did the favourite cover (null = unknown). */
export function gameResult(D, ES, w, i) {
  const W = D.weeks[w], g = W.games[i];
  if (W.cover) return { st: 'post', fav: !!W.cover[i] };
  const e = ES[w]?.g?.find((x) => [x.home.abbr, x.away.abbr].includes(g.fav) && [x.home.abbr, x.away.abbr].includes(g.dog));
  if (!e) return { st: 'pre' };
  const f = e.home.abbr == g.fav ? e.home : e.away, d = e.home.abbr == g.fav ? e.away : e.home;
  return { st: e.st, e, f, d, fav: f.score != null ? f.score - d.score > g.spr : null };
}

/** 'won' | 'lost' | 'winning' | 'losing' | 'pending' for team t picked in week w. */
export function pickState(D, ES, w, t) {
  const W = D.weeks[w], i = W.games.findIndex((x) => x.fav == t || x.dog == t);
  if (i < 0) return 'pending';
  const r = gameResult(D, ES, w, i);
  if (r.st == 'pre' || r.fav == null) return 'pending';
  const ok = r.fav == (t == W.games[i].fav);
  return r.st == 'post' ? (ok ? 'won' : 'lost') : ok ? 'winning' : 'losing';
}

/** A player's points for week w: the official score if posted, otherwise live points. */
export const weekScore = (D, ES, w, n) =>
  D.weeks[w].scores?.[n] ??
  (D.weeks[w].picks[n] || []).reduce((s, t, i) => s + (/won|winning/.test(pickState(D, ES, w, t)) ? 16 - i : 0), 0);

/**
 * Picks Lab: for each game in week w, the season's against-the-spread form of both teams and
 * how favourites at a similar spread have done. Returns a cover probability (p), a lean and
 * suggested confidence points (pts).
 */
export function insights(D, w) {
  const all = [];
  Object.keys(D.weeks).map(Number).sort((a, b) => a - b).forEach((k) => {
    const W = D.weeks[k];
    if (k <= w && W.cover) W.games.forEach((g, i) => all.push({ k, g, fc: !!W.cover[i] }));
  });
  const raw = D.weeks[w].games.map((g) => {
    const pool = all.filter((x) => !(x.k == w && x.g.fav == g.fav && x.g.dog == g.dog));
    const form = (t) => {
      const l = pool.flatMap((x) =>
        x.g.fav == t ? [{ k: x.k, o: x.g.dog, r: 'fav', s: x.g.spr, c: x.fc }]
        : x.g.dog == t ? [{ k: x.k, o: x.g.fav, r: 'dog', s: x.g.spr, c: !x.fc }] : []);
      const c = l.filter((e) => e.c).length;
      return {
        t, l: l.reverse(), n: l.length, c, pct: l.length ? Math.round((c / l.length) * 100) : null,
        f: [l.filter((e) => e.r == 'fav' && e.c).length, l.filter((e) => e.r == 'fav' && !e.c).length],
        d: [l.filter((e) => e.r == 'dog' && e.c).length, l.filter((e) => e.r == 'dog' && !e.c).length],
      };
    };
    const f = form(g.fav), d = form(g.dog);
    let rg = 1.5, sim = pool.filter((x) => Math.abs(x.g.spr - g.spr) <= rg);
    if (sim.length < 5) { rg = 3; sim = pool.filter((x) => Math.abs(x.g.spr - g.spr) <= rg); }
    const sc = sim.filter((x) => x.fc).length, sh = (c, n) => (c + 1) / (n + 2);
    let p = 0.4 * sh(f.c, f.n) + 0.4 * (1 - sh(d.c, d.n)) + 0.2 * sh(sc, sim.length);
    p = Math.min(0.85, Math.max(0.15, p));
    return { g, f, d, p, lean: Math.abs(p - 0.5) < 0.02 ? null : p > 0.5 ? g.fav : g.dog, sim: { n: sim.length, c: sc, rg: `${Math.max(0, g.spr - rg)}–${g.spr + rg}` } };
  });
  const o = [...raw].sort((a, b) => Math.abs(b.p - 0.5) - Math.abs(a.p - 0.5));
  raw.forEach((r) => (r.pts = 16 - o.indexOf(r)));
  return raw;
}
