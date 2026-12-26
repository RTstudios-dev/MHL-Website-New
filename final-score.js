// The final score of a Season 2 game for its two teams, from the list of reported games (games.jsonl). Goals of players do not add up to it: goals
// before the counting began, own goals and goals of unknown players are missing there.
'use strict';

// Game id -> { blueScore, redScore, sides: Map(steamId -> 'Blue' | 'Red') } of every finished game in the text of games.jsonl. only: just this game.
const readFinalScores = (text, only = '') => {
  const games = new Map();
  for (const line of String(text || '').split('\n')) {
    if (!line || (only && !line.includes(only))) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || !entry.completed || !(entry.blueScore >= 0) || !(entry.redScore >= 0) || (only && entry.gameId !== only)) continue;
    const sides = new Map((Array.isArray(entry.players) ? entry.players : []).filter(p => p && (p.team === 'Blue' || p.team === 'Red')).map(p => [p.steamId, p.team]));
    games.set(entry.gameId, { blueScore: entry.blueScore, redScore: entry.redScore, sides });
  }
  return games;
};

// { blue, red }: the goals of blueTeamId and of redTeamId. teamOf(steamId): a player's team. null when it is not certain which team was on which side.
const finalScoreFor = (game, blueTeamId, redTeamId, teamOf) => {
  if (!game) return null;
  let same = 0, swapped = 0;
  for (const [steamId, side] of game.sides) {
    const team = teamOf(steamId);
    if (team !== blueTeamId && team !== redTeamId) continue;
    if ((team === blueTeamId) === (side === 'Blue')) same++; else swapped++;
  }
  if (same === swapped) return null;
  return same > swapped ? { blue: game.blueScore, red: game.redScore } : { blue: game.redScore, red: game.blueScore };
};

module.exports = { readFinalScores, finalScoreFor };
