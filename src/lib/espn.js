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
    const sit = c.situation;
    return {
      id: ev.id, date: ev.date, st: s, detail: ev.status.type.shortDetail, bc: c.broadcasts?.[0]?.names?.[0],
      home: side(h), away: side(a),
      sit: sit ? { shortDownDistanceText: sit.shortDownDistanceText, downDistanceText: sit.downDistanceText, possessionText: sit.possessionText } : undefined,
    };
  });
}
