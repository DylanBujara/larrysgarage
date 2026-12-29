// NFL team info shared by the website, the /api/scores Worker and the ingest script.

// Every spelling we might see in Larry's sheets, mapped to the standard abbreviation.
// Add a new spelling here if an upload ever fails to recognise a team.
const ALIASES = {
  ARI: 'ARIZONA', ATL: 'ATLANTA', BAL: 'BALTIMORE', BUF: 'BUFFALO', CAR: 'CAROLINA',
  CHI: 'CHICAGO', CIN: 'CINCINNATI', CLE: 'CLEVELAND', DAL: 'DALLAS', DEN: 'DENVER',
  DET: 'DETROIT', GB: 'GBAY|GREENBAY', HOU: 'HOUSTON', IND: 'INDIANAPOLIS|IDIANAPOLIS|INDY',
  JAX: 'JAC|AX|JACKSONVILLE', KC: 'KANSASCITY', LAR: 'LARAMS|RAMS|RAM', LAC: 'LACHARGERS|CHARGERS',
  LV: 'LVR|LVRAIDERS|LASVEGAS|RAIDERS', MIA: 'MIAMI', MIN: 'MINNESOTA', NE: 'NEWENGLAND',
  NO: 'NOLNS|NEWORLEANS', NYG: 'GIA|GIANTS|NYGIANTS', NYJ: 'JET|JETS|NYJETS',
  PHI: 'PHILADELPHIA', PIT: 'PITTSBURGH', SF: 'SANFRANCISCO', SEA: 'SEATTLE',
  TB: 'TBAY|TAMPABAY|TAMPA', TEN: 'TENNESSEE', WAS: 'WSH|WASHINGTON',
};

const LOOKUP = {};
for (const abbr in ALIASES) {
  LOOKUP[abbr] = abbr;
  ALIASES[abbr].split('|').forEach((alias) => (LOOKUP[alias] = abbr));
}

/** Turn any team spelling ("Green Bay", "GBAY", "gb") into an abbreviation, or null. */
export const team = (s) => {
  const k = String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  // Also forgives a doubled first letter typo, e.g. "BBALTIMORE"
  return LOOKUP[k] || (k[0] == k[1] && LOOKUP[k.slice(1)]) || null;
};

/**
 * Like team(), but also forgives a small typo in a longer name ("IDIANAPOLIS", "CINCINATTI"):
 * up to 2 letters off from exactly one known spelling of 5+ letters. Used for the standings doc,
 * where teams are written out in full. Not for the picks sheet's short codes, where it would guess.
 */
export const teamLoose = (s) => {
  const hit = team(s);
  if (hit) return hit;
  const k = String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  if (k.length < 5) return null;
  let best = null, bestD = 3, tie = false;
  for (const alias in LOOKUP) {
    if (alias.length < 5 || Math.abs(alias.length - k.length) > 2) continue;
    const d = editDistance(k, alias);
    if (d < bestD) { best = LOOKUP[alias]; bestD = d; tie = false; }
    else if (d == bestD && LOOKUP[alias] != best) tie = true;
  }
  return tie ? null : best;
};
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** City, nickname and badge colour for each team. */
export const TEAM_INFO = {};
`ARI|Arizona|Cardinals|#97233f;ATL|Atlanta|Falcons|#a71930;BAL|Baltimore|Ravens|#7b52c1;BUF|Buffalo|Bills|#2f6bd8;CAR|Carolina|Panthers|#0085ca;CHI|Chicago|Bears|#e8662a;CIN|Cincinnati|Bengals|#fb4f14;CLE|Cleveland|Browns|#e0601c;DAL|Dallas|Cowboys|#5b84c4;DEN|Denver|Broncos|#fb4f14;DET|Detroit|Lions|#0f8fd6;GB|Green Bay|Packers|#2a9d5c;HOU|Houston|Texans|#d6293e;IND|Indianapolis|Colts|#3a74d9;JAX|Jacksonville|Jaguars|#0f8a98;KC|Kansas City|Chiefs|#e31837;LV|Las Vegas|Raiders|#a5acaf;LAC|Los Angeles|Chargers|#0ea5e9;LAR|Los Angeles|Rams|#3b63d8;MIA|Miami|Dolphins|#12b5b0;MIN|Minnesota|Vikings|#7a4cc2;NE|New England|Patriots|#3a63b8;NO|New Orleans|Saints|#d3bc8d;NYG|New York|Giants|#2b61c9;NYJ|New York|Jets|#1f9d6b;PHI|Philadelphia|Eagles|#14937a;PIT|Pittsburgh|Steelers|#ffb612;SF|San Francisco|49ers|#d12a3a;SEA|Seattle|Seahawks|#69be28;TB|Tampa Bay|Buccaneers|#d50a0a;TEN|Tennessee|Titans|#4b92db;WAS|Washington|Commanders|#c8374b`
  .split(';')
  .forEach((row) => {
    const [abbr, city, name, color] = row.split('|');
    TEAM_INFO[abbr] = { c: city, n: name, col: color };
  });

/** Official team logo (hosted by ESPN, dark-background version, 96px). */
const ESPN_CODE = { WAS: 'wsh' };
export const logoUrl = (abbr) =>
  `https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500-dark/${ESPN_CODE[abbr] || abbr.toLowerCase()}.png&h=96&w=96`;
