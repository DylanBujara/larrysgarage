// Reads Larry's weekly files and merges them into the pool data (public/data.json).
//
//   * Picks sheet  (.xlsx) — every player's 16 ranked picks for week N, plus last week's totals.
//   * Standings doc (.docx) — the spreads for week N and everyone's scores/totals after week N-1.
//
// Works in the browser (Upload tab) and in Node (scripts/ingest.mjs). No libraries needed in the
// browser; in Node a DOMParser is provided by @xmldom/xmldom.

import { team, teamLoose } from './teams.js';
import { inferCover } from './pool.js';

const nm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const key = (s) => nm(s).toLowerCase();

// ---------- tiny zip reader (xlsx and docx files are zip archives) ----------
async function unzip(buf) {
  const v = new DataView(buf), u = new Uint8Array(buf), dc = new TextDecoder();
  let e = buf.byteLength - 22;
  while (v.getUint32(e, true) != 0x06054b50) e--;
  const n = v.getUint16(e + 10, true);
  let p = v.getUint32(e + 16, true);
  const f = {};
  for (let i = 0; i < n; i++) {
    const nl = v.getUint16(p + 28, true);
    f[dc.decode(u.subarray(p + 46, p + 46 + nl))] = { m: v.getUint16(p + 10, true), cs: v.getUint32(p + 20, true), o: v.getUint32(p + 42, true) };
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (name) => {
    const z = f[name];
    if (!z) return null;
    const s = z.o + 30 + v.getUint16(z.o + 26, true) + v.getUint16(z.o + 28, true), d = u.subarray(s, s + z.cs);
    if (!z.m) return dc.decode(d);
    return dc.decode(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  };
}

const xml = (s) => new globalThis.DOMParser().parseFromString(s, 'text/xml');
const tags = (el, name) => Array.from(el.getElementsByTagName(name));
const wordText = (el) => tags(el, 'w:t').map((x) => x.textContent).join('');

// ---------- xlsx: returns rows of cell values from the first sheet ----------
async function readXlsx(rd) {
  const ss = tags(xml((await rd('xl/sharedStrings.xml')) || '<a/>'), 'si').map((s) => tags(s, 't').map((t) => t.textContent).join(''));
  const rows = [];
  for (const c of tags(xml(await rd('xl/worksheets/sheet1.xml')), 'c')) {
    const m = c.getAttribute('r').match(/([A-Z]+)(\d+)/);
    const ci = [...m[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const v = c.getElementsByTagName('v')[0], ty = c.getAttribute('t');
    const val = ty == 'inlineStr' ? tags(c, 't').map((t) => t.textContent).join('')
      : v ? (ty == 's' ? ss[+v.textContent] : ty == 'str' ? v.textContent : +v.textContent) : null;
    (rows[+m[2] - 1] ??= [])[ci] = val;
  }
  return Array.from(rows, (r) => r || []);
}

// Picks sheet layout: row 1 contains the week number. Player rows: name, 16 picks (cols B–Q),
// previous total in col S. A row starting "FAV" begins the games list ("DAL 8.5 PHI ...") until "BYE".
// Only player rows are read (stops at the "FAV" games list).
// Each pick keeps its column: a blank cell stays an empty slot (null) so the picks after it keep
// their point values. Text that isn't a team is reported in `unknown` and also left empty.
// Empty slots at the end (fewer than 16 games) are dropped.
function parsePicks(rows) {
  const w = (rows[0] || []).find((x) => typeof x == 'number'), picks = {}, unknown = [], slots = [];
  if (!w) throw 'No week number found in cell row 1';
  for (const r of rows) {
    if (r[0] && String(r[0]).startsWith('FAV')) break;
    if (!r[0] || !team(r[1])) continue; // not a player row (title, header, blank)
    // "XXX", "X", "-" or "BYE" = filler Larry puts in unused slots (bye weeks) → treated as blank
    const n = nm(r[0]), cells = Array.from({ length: 16 }, (_, i) => String(r[i + 1] ?? '').trim().replace(/^(X+|-+|BYE)$/i, ''));
    const p = cells.map((c, i) => {
      if (!c) return null;
      if (!team(c)) { unknown.push(`${n}: "${c}" (${16 - i} pts)`); slots.push({ name: n, i, text: c }); }
      return team(c);
    });
    while (p.length && p[p.length - 1] == null && !cells[p.length - 1]) p.pop(); // weeks with < 16 games
    picks[n] = p;
  }
  return { w, picks, unknown, slots };
}

// Standings doc layout: text contains "WEEK n". Table 1 = games (fav | spread | dog).
// Table 2 = standings in blocks of 5 cells: [rank, name, week score, total before, total after].
function parseDocx(doc, lenient) {
  const body = doc.getElementsByTagName('w:body')[0], paras = tags(body, 'w:p').map(wordText);
  const w = +(paras.join(' ').match(/WEEK\s*(\d+)/i) || [])[1];
  if (!w) throw 'No "WEEK n" found';
  const T = tags(doc, 'w:tbl').map((t) => tags(t, 'w:tr').map((r) => tags(r, 'w:tc').map(wordText)));
  // Rows that are blank or "XXXX" filler are skipped; any other row we can't read is reported, never dropped silently.
  const filler = (x) => !String(x ?? '').replace(/[\sX]/gi, '');
  const rows = (T[0] || []).slice(1).filter((c) => !(filler(c[0]) && filler(c[2])));
  const games = rows.map((c) => ({ fav: teamLoose(c[0]), spr: parseFloat((c[1] || '').replace(/[^0-9.]/g, '')), dog: teamLoose(c[2]) }));
  const badIdx = rows.map((_, i) => i).filter((i) => !games[i].fav || !games[i].dog || !(games[i].spr >= 0));
  const unreadable = badIdx.map((i) => `"${nm(rows[i][0])}" ${nm(rows[i][1])} "${nm(rows[i][2])}"`);
  // The command line stops here; the Upload page (lenient) keeps the row so it can be fixed on screen.
  if (unreadable.length && !lenient) throw `Couldn't read ${unreadable.length} game row(s): ${unreadable.join('; ')} — add the spelling to src/lib/teams.js`;
  const bad = badIdx.map((i) => ({ i, text: unreadable[badIdx.indexOf(i)] }));
  const st = {};
  for (const r of (T[1] || []).slice(1))
    for (let i = 0; i + 4 < r.length; i += 5)
      if (r[i + 1].trim()) st[nm(r[i + 1])] = r.slice(i + 2, i + 5).map((s) => parseInt(s.replace(/\D/g, ''), 10));
  const note = nm(paras.find((p) => /WINNER/i.test(p)) || '');
  return { w, games: lenient ? games : games.filter((g) => g.fav && g.dog), st, note, bad };
}

// Match a name from the doc to the spelling already used in the data (case/spacing differences).
function canon(D, n) {
  const k = key(n);
  for (const w of Object.values(D.weeks)) for (const x of Object.keys(w.picks)) if (key(x) == k) return x;
  for (const t of Object.values(D.totals)) for (const x of Object.keys(t)) if (key(x) == k) return x;
  return nm(n);
}

const emptyWeek = () => ({ games: [], picks: {}, scores: {}, cover: null });

/**
 * Merge one uploaded file into the pool data D (modified in place).
 * @param D        the data.json object
 * @param fileName used only for its extension (.xlsx or .docx)
 * @param buf      the file's bytes as an ArrayBuffer
 * @param report   optional object filled with details for the Upload page, which also makes the
 *                 standings doc lenient (unreadable game rows are kept with an empty team to fix on screen):
 *                 { kind: 'picks'|'doc', week, slots:[{name,i,text}], bad:[{i,text}], kept:[{name,doc,kept}] }
 * @returns a one-line summary of what changed
 */
export async function ingestFile(D, fileName, buf, report) {
  const rd = await unzip(buf), ext = fileName.split('.').pop().toLowerCase();
  if (ext == 'xlsx') {
    // Only the picks are used. Spreads come from Tuesday's standings doc, and totals from
    // the doc as well, so the sheet's games list and totals column are deliberately ignored.
    const p = parsePicks(await readXlsx(rd)), W = (D.weeks[p.w] ??= emptyWeek());
    W.picks = p.picks;
    if (report) Object.assign(report, { kind: 'picks', week: p.w, slots: p.slots });
    W.cover = inferCover(W);
    const warn = (W.games.length ? '' : ' — no spreads for this week yet (send the standings doc)') +
      (p.unknown.length ? ` — not a team, left empty: ${p.unknown.join('; ')}` : '');
    return `Picks sheet · Week ${p.w}: ${Object.keys(p.picks).length} players${warn}`;
  }
  if (ext == 'docx') {
    const p = parseDocx(xml(await rd('word/document.xml')), !!report), N = p.w, W = (D.weeks[N] ??= emptyWeek());
    if (p.games.length) W.games = p.games;
    const P = (D.weeks[N - 1] ??= emptyWeek()), t1 = {}, t2 = {}, sc = {};
    for (const n in p.st) {
      const c = canon(D, n);
      [sc[c], t2[c], t1[c]] = p.st[n];
    }
    P.scores = sc;
    D.totals[N - 1] = { ...(D.totals[N - 1] || {}), ...t1 };
    // Totals from earlier weeks that are already on file win over the doc's "total before" column
    // (a typo there once turned 794 into 79). Disagreements are reported.
    const known = D.totals[N - 2] || {}, fixes = [];
    const kept = [];
    for (const c in t2) if (c in known && known[c] !== t2[c]) { fixes.push(`${c}: doc says ${t2[c]}, kept ${known[c]}`); kept.push({ name: c, doc: t2[c], kept: known[c] }); t2[c] = known[c]; }
    if (report) Object.assign(report, { kind: 'doc', week: N, bad: p.bad, kept });
    D.totals[N - 2] = { ...known, ...t2 };
    P.cover = inferCover(P);
    if (p.note) D.note = p.note;
    return `Standings doc · Week ${N}: ${Object.keys(p.st).length} players after Week ${N - 1}, ${p.games.length} new games` +
      (fixes.length ? ` — previous totals that didn't match our records: ${fixes.join('; ')}` : '');
  }
  throw 'Please use .xlsx or .docx files';
}
