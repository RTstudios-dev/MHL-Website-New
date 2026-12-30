// The lists on /replays. Everything here is a game whose replay the website has, reduced to what a card shows.
// A Season 2 game is one in the site's own Season 2 match data with both teams known; the match type the game
// servers send is empty and is not used.
'use strict';
const DAY_MS = 24 * 3600 * 1000;
const TOP_DAYS = 30;  // the "Top 10 (Last 30 Days)" button; the TOP 10 row counts every game
const SIZE = 10;
const LEAST_GOALS = 3; // for a place in the Top 10

// scorersOf(id): { blue, red }, what a card shows of each side's top scorer; null for a side when nobody knows for sure.
// shotsOf(id): shots on goal of both teams together; null when they were not recorded.
module.exports = function replayLists(data, entries, now = Date.now(), scorersOf = () => null, shotsOf = () => null) {
  const hidden = new Set(data.hiddenTrackedGameIds || []);
  const teams = new Map((data.season2Teams || []).map(team => [team.id, team]));
  const season2 = new Map((data.season2TrackedMatches || [])
    .filter(match => match && match.status !== 'rejected' && !hidden.has(match.id) && teams.has(match.blueTeamId) && teams.has(match.redTeamId))
    .map(match => [match.id, match]));
  const team = id => {
    const found = teams.get(id);
    return found ? { name: found.name, short: found.short || '', color: found.color || '', logo: found.logo || '' } : null;
  };
  const card = entry => {
    const match = season2.get(entry.id), sides = match || entry;
    const blue = team(sides.blueTeamId), red = team(sides.redTeamId), scorers = scorersOf(entry.id);
    const ahead = entry.blueScore === entry.redScore ? '' : entry.blueScore > entry.redScore ? 'blue' : 'red';
    const winner = entry.unfinished ? '' : entry.forfeit === 'Blue' ? 'red' : entry.forfeit === 'Red' ? 'blue' : Number.isInteger(entry.blueScore) && Number.isInteger(entry.redScore) ? ahead : '';
    return {
      id: entry.id, playedAt: entry.playedAt, seconds: entry.seconds || null, season2: !!match,
      ...(entry.periods ? { periods: { played: entry.periods.played, overtimes: entry.periods.overtimes } } : {}),
      blueScore: entry.blueScore, redScore: entry.redScore,
      ...(blue && red ? { blue, red } : {}),
      ...(entry.pugNumber ? { pugNumber: entry.pugNumber } : {}),
      ...(entry.unfinished ? { unfinished: true } : {}), ...(entry.forfeit ? { forfeit: true } : {}),
      ...(winner ? { winner } : {}),
      ...(scorers && (scorers.blue || scorers.red) ? { scorers } : {}),
    };
  };
  const newest = [...entries].sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt)));
  // Most shots on goal, of completed games with at least three goals that were not forfeited. A game whose shots nobody
  // recorded has no place. The sort is stable, so equal games stay newest first.
  const goals = entry => entry.blueScore + entry.redScore;
  const top = list => list.filter(entry => !entry.unfinished && !entry.forfeit && Number.isInteger(entry.blueScore) && Number.isInteger(entry.redScore) && goals(entry) >= LEAST_GOALS)
    .map(entry => ({ entry, shots: shotsOf(entry.id) })).filter(({ shots }) => Number.isFinite(shots))
    .sort((a, b) => b.shots - a.shots || goals(b.entry) - goals(a.entry)).slice(0, SIZE).map(({ entry, shots }) => ({ ...card(entry), shots }));
  return {
    top: () => top(newest),
    top30: () => top(newest.filter(entry => now - Date.parse(entry.playedAt) <= TOP_DAYS * DAY_MS)),
    last: () => newest.slice(0, SIZE).map(card),
    season2: () => newest.filter(entry => season2.has(entry.id)).map(card),
    of: steamId => newest.filter(entry => (entry.steamIds || []).includes(steamId)).slice(0, SIZE).map(card),
  };
};

// The teams of a stored replay for the viewer's scoreboard, or null when they are not certain. A PUG never has teams. A game nobody has
// accepted yet counts only when its recording was given the same teams: the site takes any game of more than six linked players for a Season 2 one.
// As in the game itself, the scoreboard does not know a team without a logo on the site: that side is null.
module.exports.sureTeams = data => {
  const hidden = new Set(data.hiddenTrackedGameIds || []), teams = new Map((data.season2Teams || []).map(team => [team.id, team]));
  const matches = new Map((data.season2TrackedMatches || []).filter(Boolean).map(match => [match.id, match]));
  const shown = team => team.logo ? { name: team.name, color: team.color || '', logo: team.logo } : null;
  return entry => {
    const match = matches.get(entry.id);
    if (!match || entry.pugNumber || match.status === 'rejected' || hidden.has(match.id) || match.blueTeamId === match.redTeamId) return null;
    if (match.status !== 'accepted' && (entry.blueTeamId !== match.blueTeamId || entry.redTeamId !== match.redTeamId)) return null;
    const blue = teams.get(match.blueTeamId), red = teams.get(match.redTeamId);
    return blue && red ? { blue: shown(blue), red: shown(red) } : null;
  };
};

// What staff see when they delete replays: every one, newest first.
module.exports.forStaff = entries => [...entries].sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt)))
  .map(({ id, playedAt, seconds, blueScore, redScore, pugNumber, forfeit, unfinished, league }) =>
    ({ id, playedAt, seconds: seconds || null, blueScore, redScore, pugNumber: pugNumber || null, forfeit: !!forfeit, unfinished: !!unfinished, league: !!league }));
