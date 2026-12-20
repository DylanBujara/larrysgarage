// Turns ESPN's (very large) NFL scoreboard response into the small list of games the site needs.
// Used by the Worker endpoint src/pages/api/scores.js.
import { team } from './teams.js';

export const espnUrl = (season, week, seasonType = 2) =>
  `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week=${week}&seasontype=${seasonType}&dates=${season}`;

export function slimScoreboard(j) {
  return (j.events || []).map((ev) => {
    const c = ev.competitions[0];
    const h = c.competitors.find((x) => x.homeAway == 'home'), a = c.competitors.find((x) => x.homeAway == 'away');
    const s = ev.status.type.state; // 'pre' | 'in' | 'post'
    const side = (x) => ({ abbr: team(x.team.abbreviation) || team(x.team.displayName), score: s == 'pre' ? null : +x.score });
    const home = side(h), away = side(a);
    return {
      id: ev.id, date: ev.date, st: s, detail: ev.status.type.shortDetail, bc: c.broadcasts?.[0]?.names?.[0],
      home, away,
      sit: s == 'in' && c.situation ? situation(c.situation, { [h.team.id]: home.abbr, [a.team.id]: away.abbr }, home.abbr, away.abbr) : undefined,
    };
  });
}

/**
 * Ball position for a live game, for the little field drawing on the Scores tab.
 *   poss: team with the ball · dd: "2nd & 6 at IND 49" · sdd: "2nd & 6" · rz: red zone
 *   x: ball spot in yards from the AWAY team's goal line (0-100; away end zone is drawn on the left)
 *   dir: +1 if the team with the ball is driving right (toward the home end zone), -1 if left
 *   dist: yards to go · lp: last play text
 */
function situation(sit, idToAbbr, home, away) {
  const poss = idToAbbr[sit.possession] || null;
  let x = null;
  const m = /^\s*([A-Za-z.]+)?\s*(\d{1,2})\s*$/.exec(sit.possessionText || '');
  if (m) {
    const n = +m[2], t = m[1] ? team(m[1]) : null;
    x = n == 50 || !t ? 50 : t == away ? n : t == home ? 100 - n : null;
  }
  if (x == null && Number.isFinite(sit.yardLine)) x = 100 - sit.yardLine; // ESPN yardLine counts from the home goal line
  return {
    poss, x, dir: poss == away ? 1 : poss == home ? -1 : 0,
    dd: sit.downDistanceText || null, sdd: sit.shortDownDistanceText || null,
    dist: Number.isFinite(sit.distance) ? sit.distance : null, rz: !!sit.isRedZone,
    lp: String(sit.lastPlay?.text || '').trim().slice(0, 180) || null,
  };
}
