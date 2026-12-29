// Run with: npm test
// Rebuilds weeks 11/12 from sample files in Larry's layout and checks the result matches the real data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { DOMParser } from '@xmldom/xmldom';
import { ingestFile } from '../src/lib/parse.js';
import { pickState, weekScore, insights } from '../src/lib/pool.js';
import { slimScoreboard } from '../src/lib/espn.js';
import { checkData } from '../scripts/check-data.mjs';

globalThis.DOMParser ??= DOMParser;
const fx = (f) => new URL('./fixtures/' + f, import.meta.url);
const load = async (f) => { const b = await readFile(fx(f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const baseline = async () => JSON.parse(await readFile(fx('data-baseline.json'), 'utf8'));

test('baseline data passes the checks', async () => {
  assert.deepEqual(checkData(await baseline()), []);
});

test('picks sheet + standings doc rebuild week 11 exactly', async () => {
  const want = await baseline();
  // State after the week-11 standings doc: week 11 spreads known, no picks yet.
  const D = { season: want.season, note: '', weeks: { 11: { games: want.weeks['11'].games, picks: {}, scores: {}, cover: null } }, totals: {} };
  const xl = await ingestFile(D, 'week11-picks.xlsx', await load('week11-picks.xlsx'));
  assert.equal(xl, 'Picks sheet · Week 11: 60 players');
  const dc = await ingestFile(D, 'week12-standings.docx', await load('week12-standings.docx'));
  assert.match(dc, /Week 12: 60 players after Week 11, 16 new games/);

  assert.deepEqual(D.weeks['11'].picks, want.weeks['11'].picks);
  assert.deepEqual(D.weeks['11'].games, want.weeks['11'].games);
  assert.deepEqual(D.weeks['11'].scores, want.weeks['11'].scores); // incl. upper-case name matched back
  assert.deepEqual(D.weeks['11'].cover, want.weeks['11'].cover); // results worked out from scores
  assert.deepEqual(D.weeks['12'].games, want.weeks['12'].games);
  assert.deepEqual(D.totals['11'], want.totals['11']);
  assert.deepEqual(D.totals['10'], want.totals['10']);
  assert.equal(D.note, want.note);
  assert.deepEqual(checkData(D), []);
});

test('picks sheet never changes spreads or totals', async () => {
  const D = await baseline();
  const games = structuredClone(D.weeks['11'].games), totals = structuredClone(D.totals);
  D.weeks['11'].games[0].spr = 99; // pretend the doc said something different from the sheet
  await ingestFile(D, 'week11-picks.xlsx', await load('week11-picks.xlsx'));
  assert.equal(D.weeks['11'].games[0].spr, 99);
  assert.deepEqual(D.weeks['11'].games.slice(1), games.slice(1));
  assert.deepEqual(D.totals, totals);
});

test('picks sheet for a week without spreads says so', async () => {
  const D = { season: 2026, note: '', weeks: {}, totals: {} };
  assert.match(await ingestFile(D, 'week11-picks.xlsx', await load('week11-picks.xlsx')), /no spreads for this week yet/);
});

test('scores follow the pool rules', async () => {
  const D = await baseline();
  for (const [n, pts] of Object.entries(D.weeks['11'].scores)) {
    const W = { ...D.weeks['11'], scores: {} };
    const live = weekScore({ ...D, weeks: { ...D.weeks, 11: W } }, {}, 11, n);
    assert.equal(live, pts, `${n} week 11 points`);
  }
});

test('live game states: favourite must win by more than the spread, push goes to the dog', () => {
  const D = { weeks: { 1: { games: [{ fav: 'DAL', spr: 3, dog: 'PHI' }], picks: {}, scores: {}, cover: null } } };
  const live = (fs, ds, st = 'in') => ({ 1: { ok: 1, g: [{ id: '1', st, home: { abbr: 'DAL', score: fs }, away: { abbr: 'PHI', score: ds } }] } });
  assert.equal(pickState(D, live(24, 20), 1, 'DAL'), 'winning');
  assert.equal(pickState(D, live(23, 20, 'post'), 1, 'DAL'), 'lost'); // push
  assert.equal(pickState(D, live(23, 20, 'post'), 1, 'PHI'), 'won');
  assert.equal(pickState(D, { 1: { ok: 1, g: [] } }, 1, 'DAL'), 'pending');
});

test('Picks Lab gives every game a distinct suggested point value', async () => {
  const D = await baseline();
  const pts = insights(D, 12).map((r) => r.pts).sort((a, b) => a - b);
  assert.deepEqual(pts, Array.from({ length: 16 }, (_, i) => i + 1));
});

test('ESPN scoreboard is trimmed to what the site needs', () => {
  const ev = (state, h, a) => ({
    id: '9', date: '2026-11-29T18:00Z', status: { type: { state, shortDetail: 'Q3 4:12' } },
    competitions: [{ broadcasts: [{ names: ['FOX'] }], situation: { downDistanceText: '2nd & 7', possessionText: 'DAL 30', lastPlay: { text: 'long' } },
      competitors: [{ homeAway: 'home', score: '17', team: { abbreviation: h, displayName: 'x' } }, { homeAway: 'away', score: '10', team: { abbreviation: a, displayName: 'Washington Commanders' } }] }],
  });
  const [g] = slimScoreboard({ events: [ev('in', 'DAL', 'WSH')] });
  assert.deepEqual(g.home, { abbr: 'DAL', score: 17 });
  assert.deepEqual(g.away, { abbr: 'WAS', score: 10 }); // ESPN's WSH → WAS
  assert.equal(g.bc, 'FOX');
  assert.equal(g.sit.lastPlay, undefined);
  assert.equal(slimScoreboard({ events: [ev('pre', 'DAL', 'WSH')] })[0].home.score, null);
});

test('a blank or unreadable pick keeps every other pick in its own slot', async () => {
  const want = await baseline(), D = await baseline();
  const msg = await ingestFile(D, 'gaps.xlsx', await load('week11-picks-gaps.xlsx'));
  const [name] = Object.keys(want.weeks['11'].picks), exp = [...want.weeks['11'].picks[name]];
  exp[1] = null; // blank → empty 15-point slot
  exp[3] = null; // "ZZZ" → empty 13-point slot, reported
  assert.deepEqual(D.weeks['11'].picks[name], exp);
  assert.match(msg, /not a team, left empty: .*"ZZZ" \(13 pts\)/);
  assert.deepEqual(checkData(D).filter((p) => !p.includes('worked out')), []);
});

test('"XXX" filler in unused slots is treated as no game, not a typo', async () => {
  const want = await baseline(), D = await baseline();
  const msg = await ingestFile(D, 'xxx.xlsx', await load('week11-picks-xxx.xlsx'));
  assert.equal(msg, 'Picks sheet · Week 11: 60 players');
  assert.deepEqual(D.weeks['11'].picks, want.weeks['11'].picks);
});

test('team names: doubled first letter is forgiven', async () => {
  const { team } = await import('../src/lib/teams.js');
  assert.equal(team('BBALTIMORE'), 'BAL');
  assert.equal(team('+Minnesota'), 'MIN');
  assert.equal(team('*JACKSONVILLE'), 'JAX');
  assert.equal(team('XXXXXXXX'), null);
});

test('a typo in the doc\'s "total before" column does not overwrite the official total', async () => {
  const D = await baseline(), [name] = Object.keys(D.totals['10']), real = D.totals['10'][name];
  D.totals['10'][name] = real + 1; // pretend our record differs from what the doc says
  const msg = await ingestFile(D, 'w12.docx', await load('week12-standings.docx'));
  assert.equal(D.totals['10'][name], real + 1);
  assert.match(msg, new RegExp(`didn't match our records: ${name.replace('.', '\\.')}: doc says ${real}, kept ${real + 1}`));
});

// ---------- Upload page publishing (src/lib/store.js) ----------
import { liveData, publish, history, restore, checkPassword, shapeProblem } from '../src/lib/store.js';
import { teamLoose } from '../src/lib/teams.js';

const fakeKV = () => {
  const m = new Map();
  return {
    get: async (k) => (m.has(k) ? m.get(k).v : null),
    put: async (k, v, o = {}) => void m.set(k, { v, metadata: o.metadata }),
    delete: async (k) => void m.delete(k),
    list: async ({ prefix = '', limit = 1000 } = {}) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit).map((name) => ({ name, metadata: m.get(name).metadata })) }),
  };
};

test('publishing from the Upload page: newest copy wins, history keeps what was replaced, undo works', async () => {
  const kv = fakeKV(), base = await baseline();
  base.updatedAt = 1000;
  assert.equal(await liveData(kv, base), base); // nothing published yet → built-in data
  const edited = JSON.parse(JSON.stringify(base)); edited.note = 'Edited on the Upload page';
  const r = await publish(kv, base, edited, 'Winner note');
  assert.equal(r.ok, 1);
  const live = await liveData(kv, base);
  assert.equal(live.note, 'Edited on the Upload page');
  assert.equal(live.updatedBy, 'upload');
  // A later Claude commit (newer updatedAt in data.json) takes over again
  assert.equal((await liveData(kv, { ...base, updatedAt: live.updatedAt + 1 })).note, base.note);
  const h = await history(kv);
  assert.equal(h.length, 1);
  assert.match(h[0].summary, /Winner note/);
  await new Promise((res) => setTimeout(res, 2)); // distinct history keys
  assert.equal((await restore(kv, base, h[0].id)).ok, 1);
  assert.equal((await liveData(kv, base)).note, base.note);
  assert.equal((await history(kv)).length, 2);
  assert.match(shapeProblem({ season: 2026 }), /missing/);
  assert.equal((await publish(kv, base, { season: 2026 }, 'x')).ok, 0);
});

test('upload password is checked against the stored scramble only', async () => {
  assert.equal(await checkPassword('definitely-not-it'), false);
  assert.equal(await checkPassword(''), false);
  assert.equal(await checkPassword('from-secret', 'from-secret'), true);
});

test('typo-tolerant team names for the standings doc', () => {
  for (const [s, t] of [['IDIANAPOLIS', 'IND'], ['CINCINATTI', 'CIN'], ['Jacksonvile', 'JAX'], ['BBALTIMORE', 'BAL']]) assert.equal(teamLoose(s), t);
  for (const s of ['UF', 'JX', 'ZZZZZZZ']) assert.equal(teamLoose(s), null);
});
