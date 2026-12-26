// The league games with a result, for the bot's posts: accepted games of the servers and results typed in by an admin. The score in the schedule
// counts, also when staff correct it later. Only names leave this file, never a Steam ID.
'use strict';
const isScore = value => Number.isSafeInteger(value) && value >= 0;
const nameFor = value => String(value || '').replace(/\d{17}/g, '').trim().slice(0, 80) || 'Unknown player';

// Who scored how often, most goals first. null when nothing is known, or more goals than the team has.
const tally = (names, score) => {
  const goals = new Map();
  for (const [name, count] of names) if (count > 0) goals.set(name, (goals.get(name) || 0) + count);
  const list = [...goals].map(([name, count]) => ({ name, goals: count })).sort((a, b) => b.goals - a.goals);
  const sum = list.reduce((all, one) => all + one.goals, 0);
  return sum && sum <= score ? { list, sum } : null;
};

// factsOf(gameId): what the match page knows, or null (match-history.js).
module.exports = ({ data, factsOf }) => {
  const teams = new Map((data.season2Teams || []).map(team => [team.id, team.name]));
  const rounds = new Map((data.season2Rounds || []).map(round => [round.id, round.name]));
  const fixtures = new Map((data.season2Matches || []).map(match => [match.id, match]));
  const players = new Map((data.players || []).map(player => [player.id, player.name]));
  const signups = new Map((data.signups || []).map(signup => [signup.id, signup.name]));
  for (const player of data.players || []) if (signups.has(player.signupId)) players.set(player.id, signups.get(player.signupId));
  const hidden = new Set(data.hiddenTrackedGameIds || []);
  const accepted = (data.season2TrackedMatches || []).filter(game => game && game.status === 'accepted' && teams.has(game.blueTeamId) && teams.has(game.redTeamId));

  const describe = (key, fixture, index, tracked, [aId, bId, scoreA, scoreB]) => {
    const facts = tracked ? factsOf(tracked.id) : null;
    // Which side team A played on: the game's own score says it, when it is the one that was accepted.
    const same = facts && facts.blueScore === tracked.blueScore && facts.redScore === tracked.redScore;
    const swapped = facts && !same && facts.blueScore === tracked.redScore && facts.redScore === tracked.blueScore;
    const sideA = same || swapped ? ((tracked.blueTeamId === aId) === !!same ? 'Blue' : 'Red') : '';
    const scorers = which => {
      const score = which === 'a' ? scoreA : scoreB;
      const log = fixture ? (fixture.goals || []).filter(goal => goal.g === index && goal.t === which && players.has(goal.s)).map(goal => [nameFor(players.get(goal.s)), 1]) : [];
      const side = which === 'a' ? sideA : sideA === 'Blue' ? 'Red' : 'Blue';
      const page = sideA ? facts.goals.filter(goal => goal.team === side).map(goal => [nameFor(goal.name), goal.goals]) : [];
      const [typed, counted] = [tally(log, score), tally(page, score)];
      return ((typed && (!counted || typed.sum >= counted.sum) ? typed : counted) || { list: [] }).list;
    };
    const wins = [0, 0];
    if (fixture) for (const game of (fixture.games || []).slice(0, index + 1)) if (game && isScore(game.as) && isScore(game.bs) && game.as !== game.bs) wins[game.as > game.bs ? 0 : 1]++;
    return {
      id: key, at: (tracked && (tracked.acceptedAt || tracked.playedAt)) || (fixture && fixture.date) || '',
      aId, bId, a: teams.get(aId), b: teams.get(bId), scoreA, scoreB,
      round: (fixture && rounds.get(fixture.round)) || '', game: fixture ? index + 1 : 0, series: fixture ? wins : null,
      forfeit: facts && facts.forfeit && sideA ? (facts.forfeit === sideA ? 'a' : 'b') : '',
      overtime: !!(facts && facts.overtime && !facts.forfeit),
      scorersA: scorers('a'), scorersB: scorers('b'),
      page: facts ? tracked.id : '', // the match page: /match?id=
    };
  };

  const games = [], inSchedule = new Set();
  for (const fixture of fixtures.values()) {
    if (!teams.has(fixture.a) || !teams.has(fixture.b)) continue;
    for (const [index, game] of (fixture.games || []).entries()) {
      if (!game || !isScore(game.as) || !isScore(game.bs)) continue;
      const here = accepted.filter(item => item.scheduleMatchId === fixture.id && item.scheduleGameIndex === index);
      const tracked = here.find(item => (item.blueTeamId === fixture.a ? item.blueScore === game.as && item.redScore === game.bs : item.blueScore === game.bs && item.redScore === game.as))
        || [...here].sort((a, b) => String(b.acceptedAt || '').localeCompare(String(a.acceptedAt || '')))[0] || null;
      games.push(describe(`${fixture.id}:${index}`, fixture, index, tracked, [fixture.a, fixture.b, game.as, game.bs]));
    }
    inSchedule.add(fixture.id);
  }
  // Accepted without a place in the schedule. One whose score was taken out of the schedule again has no result any more.
  for (const tracked of accepted) {
    if (inSchedule.has(tracked.scheduleMatchId) || !isScore(tracked.blueScore) || !isScore(tracked.redScore) || (!tracked.scheduleMatchId && hidden.has(tracked.id))) continue;
    games.push(describe(tracked.scheduleMatchId ? `${tracked.scheduleMatchId}:${tracked.scheduleGameIndex}` : tracked.id, null, 0, tracked,
      [tracked.blueTeamId, tracked.redTeamId, tracked.blueScore, tracked.redScore]));
  }
  return games;
};
