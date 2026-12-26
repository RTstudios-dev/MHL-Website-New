// What the PUG bot posts and gives roles for: Season 2 signups, completed transfers, accepted matches and match dates.
// Only the bot can read it (bot-api.js checks its key). Pending, declined, rejected and cancelled transfer requests, their
// messages and Steam IDs never leave this file.
'use strict';
const leagueGames = require('./league-games');

// A captain without a team of their own on the signup still belongs to the team they lead.
const teamOf = data => {
  const led = new Map((data.season2Teams || []).filter(team => team.captainSignupId).map(team => [team.captainSignupId, team.id]));
  return signup => signup.team || led.get(signup.id) || '';
};

module.exports = ({ data, steamIdOf, links, captainDates, factsOf = () => null }) => {
  const signups = data.signups || [], teamId = teamOf(data);
  const names = new Map(signups.map(signup => [signup.id, signup.name]));
  const teams = new Map((data.season2Teams || []).map(team => [team.id, team.name]));
  const rounds = new Map((data.season2Rounds || []).map(round => [round.id, round.name]));
  const people = ids => (ids || []).map(id => names.get(id)).filter(Boolean);

  const transfers = (data.leagueTransferRequests || []).filter(request => request.status === 'accepted').map(request => ({
    id: request.id, type: request.type, completedAt: request.updatedAt || request.createdAt || '',
    team: teams.get(request.fromTeamId) || '',
    ...(request.type === 'trade'
      ? { otherTeam: teams.get(request.toTeamId) || '', gives: people(request.offeredPlayerIds), gets: people(request.targetPlayerIds) }
      : request.type === 'buy' ? { player: names.get(request.signupId) || '', price: request.price || 0 }
        : { player: names.get(request.playerId) || '' }),
  }));

  const fixtures = new Map((data.season2Matches || []).map(match => [match.id, match]));
  const results = (data.season2TrackedMatches || []).filter(match => match.status === 'accepted'
    && teams.has(match.blueTeamId) && teams.has(match.redTeamId)).map(match => {
    const fixture = fixtures.get(match.scheduleMatchId);
    return {
      id: match.id, acceptedAt: match.acceptedAt || '', playedAt: match.playedAt || '',
      blue: teams.get(match.blueTeamId), red: teams.get(match.redTeamId), blueScore: match.blueScore, redScore: match.redScore,
      round: fixture ? rounds.get(fixture.round) || '' : '',
      game: fixture && Number.isSafeInteger(match.scheduleGameIndex) ? match.scheduleGameIndex + 1 : 0,
    };
  });

  const schedule = [...fixtures.values()].map(match => ({
    id: match.id, date: match.date || '', a: teams.get(match.a) || '', b: teams.get(match.b) || '', round: rounds.get(match.round) || '',
    byCaptain: !!match.date && captainDates[match.id] === match.date, aId: match.a, bId: match.b,
  }));

  // results stays as older bots know it. games has everything for the posts; when it cannot be made it is left out, never sent half.
  let games;
  try { games = leagueGames({ data, factsOf }); } catch (error) { console.error('[bot] Could not list the league games:', error.message); }

  return {
    teams: [...teams].map(([id, name]) => ({ id, name })),
    // Real Season 2 signups only. discordId is there for proven links; discord is what the player typed.
    signups: signups.filter(signup => !signup.pugOnly).map(signup => ({
      id: signup.id, name: signup.name, discord: signup.discord || '', teamId: teamId(signup), discordId: (links[steamIdOf(signup)] || {}).discordId || '',
      linkedBy: (links[steamIdOf(signup)] || {}).by || '', // how the link was made (bot-api.js), '' for older links
    })),
    linked: Object.values(links).map(link => link.discordId),
    transfers, results, schedule, ...(games ? { games } : {}),
  };
};
module.exports.teamOf = teamOf;
