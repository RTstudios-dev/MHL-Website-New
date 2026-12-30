// Match History on /replays and the match pages (/match?id=). Finished games, newest first, 20 at a time.
// Who played and the score come from the games list (games.jsonl). What each player did comes from the summaries the
// game servers send at the end of a game; the stats import hands every game to record(), which keeps one short line per
// game in match-stats.jsonl. Nothing here changes the players' own stats.
// A value nobody measured is null and is never sent as 0.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const PAGE = 20, KEEP_MS = 15 * 1000;
const STEAM = /^\d{17}$/;
const playerProfiles = require('./player-profiles');
const list = value => Array.isArray(value) ? value : [];
const known = value => Number.isFinite(value) && value >= 0 ? value : null;
const PLAYER_KEYS = ['goals', 'assists', 'shots', 'hits', 'blocks', 'takeaways', 'giveaways', 'faceoffs', 'passes', 'seconds', 'saves', 'savePercent', 'goalsAgainst'];

// One finished game as the servers reported it -> the line that is kept.
const summarize = game => {
  const events = [...new Map(list(game.events).filter(event => event && event.eventId).map(event => [event.eventId, event])).values()];
  const summaries = new Map(events.filter(event => event.type === 'game' && STEAM.test(event.steamId)).map(event => [event.steamId, event]));
  const players = new Map();
  for (const player of list(game.players)) if (player && STEAM.test(player.steamId) && (player.team === 'Blue' || player.team === 'Red'))
    players.set(player.steamId, { name: String(player.name || (players.get(player.steamId) || {}).name || '').slice(0, 80), team: player.team });
  const goals = team => [...players].reduce((sum, [id, player]) => sum + (player.team === team && summaries.has(id) ? Math.max(0, summaries.get(id).goalsScored) : 0), 0);
  // Some games were counted twice while they ran. A summary with more goals than the game had is not shown at all.
  const doubtful = summaries.size > 0 && (goals('Blue') > game.blueScore || goals('Red') > game.redScore);
  // Passes are only in the events, which were also sent twice at times: they count when the goals among them add up.
  const passes = new Map(), all = events.filter(event => event.type === 'goal').length;
  if (summaries.size && all === [...summaries.values()].reduce((sum, event) => sum + Math.max(0, event.goalsScored), 0) && events.some(event => event.type === 'pass'))
    for (const event of events) {
      if (event.type === 'pass') passes.set(event.steamId, (passes.get(event.steamId) || 0) + (known(event.count) || 0));
      if (event.type === 'statAdjustment' && event.stat === 'pass') passes.set(event.steamId, (passes.get(event.steamId) || 0) - (known(event.count) || 0));
    }
  return {
    id: String(game.gameId), playedAt: String(game.playedAt || ''), blueScore: game.blueScore, redScore: game.redScore,
    ...(game.forfeit === 'Blue' || game.forfeit === 'Red' ? { forfeit: game.forfeit } : {}), ...(doubtful ? { doubtful: true } : {}),
    players: [...players].map(([steamId, player]) => {
      const event = doubtful ? null : summaries.get(steamId);
      if (!event) return { steamId, ...player };
      return {
        steamId, ...player, ...(event.role === 'goalie' ? { goalie: true } : {}),
        goals: known(event.goalsScored), assists: known(event.assists), shots: known(event.shotsInGame), hits: known(event.hits),
        blocks: known(event.blockedShots), takeaways: known(event.takeaways), giveaways: known(event.giveaways), faceoffs: known(event.faceoffs),
        passes: passes.size ? Math.max(0, passes.get(steamId) || 0) : null, seconds: known(event.timeOnIce),
        saves: known(event.savesInGame), goalsAgainst: known(event.goalsAgainst),
        savePercent: known(event.savePercentageBasisPoints) === null ? null : event.savePercentageBasisPoints / 100,
      };
    }),
  };
};

module.exports = function createMatchHistory({ dataDir, gameLog, readData, steamIdOf, replays, send, allowPublic, limitKey, sandboxed = () => false }) {
  const file = path.join(dataDir, 'match-stats.jsonl');
  const read = name => { try { return fs.readFileSync(name, 'utf8'); } catch { return ''; } };
  const parsed = text => text.split('\n').flatMap(line => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });

  let stats = null; // id -> [the kept line, what is in it]
  const kept = () => {
    if (!stats) stats = new Map(parsed(read(file)).map(game => [game.id, [JSON.stringify(game), game]]));
    return stats;
  };
  const keep = game => {
    const line = JSON.stringify(game), old = kept().get(game.id);
    if (old && old[0] === line) return '';
    stats.set(game.id, [line, game]);
    return line + '\n';
  };
  // Called by the stats import with whole games, again and again: only what is new or different is written.
  const record = games => {
    try {
      const lines = list(games).filter(game => game && game.completed && game.blueScore >= 0 && game.redScore >= 0).map(game => {
        const old = kept().get(String(game.gameId)), next = summarize(game);
        return keep(old && old[1].pugNumber ? { ...next, pugNumber: old[1].pugNumber } : next);
      }).join('');
      if (lines) { fs.appendFileSync(file, lines); ready = null; }
    } catch (error) {
      stats = null;
      console.error('[matches] Could not keep the stats of the last games:', error.message);
    }
  };

  // The games list, one entry per finished game. Read again only when the file has changed.
  let logged = { key: '', games: new Map() };
  const loggedGames = () => {
    let key = '';
    try { const { size, mtimeMs } = fs.statSync(gameLog); key = size + ':' + mtimeMs; } catch { return new Map(); }
    if (key === logged.key) return logged.games;
    const games = new Map();
    for (const entry of parsed(read(gameLog))) {
      let game = games.get(entry.gameId);
      if (!game) games.set(entry.gameId, game = { id: entry.gameId, playedAt: entry.playedAt || entry.receivedAt, completed: false, blueScore: -1, redScore: -1, people: new Map() });
      game.completed = game.completed || entry.completed;
      if (entry.blueScore >= 0) game.blueScore = entry.blueScore;
      if (entry.redScore >= 0) game.redScore = entry.redScore;
      for (const player of list(entry.players)) {
        const old = game.people.get(player.steamId) || {};
        game.people.set(player.steamId, { steamId: player.steamId, name: player.name || old.name || '', team: player.team || old.team || '' });
      }
    }
    logged = { key, games };
    return games;
  };

  // Everything visitors can see, made at most once in 15 seconds however many of them there are.
  let ready = null;
  const prepare = () => {
    const testing = sandboxed(); // staff trying things out: their data stays theirs
    if (!testing && ready && Date.now() - ready.made < KEEP_MS) return ready;
    const data = readData(), hidden = new Set(list(data.hiddenTrackedGameIds));
    const teams = new Map(list(data.season2Teams).map(team => [team.id, team]));
    const league = new Map(list(data.season2TrackedMatches)
      .filter(match => match && match.status !== 'rejected' && teams.has(match.blueTeamId) && teams.has(match.redTeamId)).map(match => [match.id, match]));
    const names = new Map(list(data.signups).map(signup => [steamIdOf(signup), signup.name]));
    const profiles = playerProfiles(data, steamIdOf);
    const recordings = new Map(replays().map(entry => [entry.id, entry]));
    const team = id => { const { name, short, color, logo } = teams.get(id); return { name, short: short || '', color: color || '', logo: logo || '' }; };
    const games = new Map([...loggedGames()].filter(([, game]) => game.completed && game.blueScore >= 0 && game.redScore >= 0));
    let numbers = '';
    for (const [id, [, game]] of kept()) games.set(id, game);
    const all = [...games.values()].filter(game => !hidden.has(game.id)).map(game => {
      const recording = recordings.get(game.id), match = league.get(game.id), sides = match || recording || {};
      // The number is only in the replay, which may be removed one day. It stays with the stats.
      if (recording && recording.pugNumber && kept().has(game.id) && !game.pugNumber) numbers += keep(game = { ...game, pugNumber: recording.pugNumber });
      const pugNumber = game.pugNumber || (recording && recording.pugNumber) || 0, forfeit = game.forfeit || (recording && recording.forfeit) || '';
      const both = teams.has(sides.blueTeamId) && teams.has(sides.redTeamId);
      const players = (game.people ? [...game.people.values()] : game.players)
        .map(({ steamId, name, ...rest }) => ({ name: String(names.get(steamId) || name || 'Unknown player').slice(0, 80), profile: profiles.get(steamId) || '', gameName: name || '', ...rest }));
      const entry = {
        id: game.id, playedAt: game.playedAt, blueScore: game.blueScore, redScore: game.redScore, replay: !!recording,
        ...(pugNumber ? { pugNumber } : {}), ...(match ? { season2: true } : {}), ...(forfeit ? { forfeit } : {}),
        ...(both ? { blue: team(sides.blueTeamId), red: team(sides.redTeamId) } : {}),
      };
      return { entry, players, doubtful: !!game.doubtful, overtime: !!(recording && recording.periods && recording.periods.overtimes > 0),
        text: [...players.map(player => player.name), ...(both ? [entry.blue.name, entry.blue.short, entry.red.name, entry.red.short] : [])].join('\n').toLowerCase() };
    }).sort((a, b) => String(b.entry.playedAt).localeCompare(String(a.entry.playedAt)));
    if (numbers && !testing) try { fs.appendFileSync(file, numbers); } catch (error) { stats = null; console.error('[matches] Could not keep PUG numbers:', error.message); }
    const made = { made: Date.now(), all, byId: new Map(all.map(item => [item.entry.id, item])) };
    return testing ? made : ready = made;
  };

  const find = (all, words) => {
    if (!words) return all;
    const number = /^(?:pug)?\s*#?\s*(\d{1,8})$/.exec(words), text = words.startsWith('#') ? null : words;
    return all.filter(item => (number && item.entry.pugNumber === Number(number[1])) || (text && item.text.includes(text)));
  };
  const lineUp = (item, side, key = 'name') => item.players.filter(player => player.team === side).map(player => player[key]);

  // The bars: a stat is there only when it is known for every player of both teams.
  const teamStats = ({ entry, players }) => {
    const sides = ['Blue', 'Red'].map(side => players.filter(player => player.team === side));
    const total = key => sides.every(side => side.length && side.every(player => player[key] !== null && player[key] !== undefined))
      ? sides.map(side => side.reduce((sum, player) => sum + player[key], 0)) : null;
    const bars = [{ key: 'goals', label: 'Goals', blue: entry.blueScore, red: entry.redScore }];
    const add = (key, label, pair, percent) => { if (pair) bars.push({ key, label, blue: pair[0], red: pair[1], ...(percent ? { percent } : {}) }); };
    const share = (part, whole) => part.every((value, i) => whole[i] > 0 && value <= whole[i]) ? part.map((value, i) => Math.round(value / whole[i] * 1000) / 10) : null;
    const score = [entry.blueScore, entry.redScore], shots = total('shots'), saves = total('saves');
    const shotsFit = shots && !entry.forfeit && shots.every((value, i) => value >= score[i]);
    add('shots', 'Shots on goal', shotsFit && shots);
    add('shooting', 'Goals per shot', shotsFit && share(score, shots), true);
    add('saves', 'Saves', saves);
    // of what came at the goal: saved, or in
    add('savePercent', 'Save percentage', saves && !entry.forfeit && share(saves, saves.map((value, i) => value + score[1 - i])), true);
    for (const [key, label] of [['passes', 'Passes'], ['hits', 'Hits'], ['blocks', 'Blocked shots'], ['takeaways', 'Takeaways'], ['giveaways', 'Giveaways'], ['faceoffs', 'Faceoffs won']]) add(key, label, total(key));
    return bars;
  };

  // Resolves to true when the request was for this module. A problem here cannot reach the rest of the website.
  const handle = (req, res, p, url) => {
    if (!(p === '/api/matches' || p.startsWith('/api/matches/')) || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
    try {
      if (!allowPublic(limitKey('matches', req), 240, 60 * 1000)) { send(res, 429, { error: 'Too many requests. Try again shortly.' }); return true; }
      const { all, byId } = prepare(), answer = (code, body) => send(res, code, body, 'application/json', { 'Cache-Control': 'public, max-age=15' });
      if (p === '/api/matches') {
        const found = find(all, String(url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 60));
        const from = Math.min(found.length, Math.max(0, Math.floor(Number(url.searchParams.get('from')) || 0)));
        answer(200, { total: found.length, from, games: found.slice(from, from + PAGE).map(item => ({ ...item.entry, bluePlayers: lineUp(item, 'Blue'), redPlayers: lineUp(item, 'Red'),
          blueProfiles: lineUp(item, 'Blue', 'profile'), redProfiles: lineUp(item, 'Red', 'profile') })) }); // in the order of the names, '' without a profile
        return true;
      }
      const item = byId.get(p.slice('/api/matches/'.length));
      if (!item) { answer(404, { error: 'That game is not in the match history.' }); return true; }
      const players = item.players.filter(player => player.team).map(player => {
        const known = PLAYER_KEYS.filter(key => player[key] !== null && player[key] !== undefined);
        // gameName: the name in the replay, where the website shows another one
        return { name: player.name, team: player.team, ...(player.gameName && player.gameName !== player.name ? { gameName: player.gameName } : {}), ...(player.profile ? { profile: player.profile } : {}), ...(player.goalie ? { goalie: true } : {}), ...Object.fromEntries(known.map(key => [key, player[key]])) };
      });
      const hasStats = players.some(player => PLAYER_KEYS.some(key => key in player));
      answer(200, { ...item.entry, players, hasStats, ...(item.doubtful ? { doubtful: true } : {}), teamStats: hasStats ? teamStats(item) : [] });
    } catch (error) {
      console.error('[matches]', p, error.message);
      if (res.headersSent) res.destroy(); else send(res, 500, { error: 'The match history is not available right now.' });
    }
    return true;
  };
  // The best player of each side, for the replay cards: most goals, then points, then saves. Null when the stats do not
  // say it for sure: nobody ahead of the others, or goals without a scorer that could make somebody else the best.
  const value = { goals: p => p.goals || 0, points: p => (p.goals || 0) + (p.assists || 0), saves: p => p.saves || 0 };
  const order = (a, b) => value.goals(b) - value.goals(a) || value.points(b) - value.points(a) || value.saves(b) - value.saves(a);
  const bestOf = (game, side) => {
    const score = side === 'Blue' ? game.blueScore : game.redScore, players = game.players.filter(player => player.team === side);
    const [best, next] = [...players].sort(order), unowned = score - players.reduce((sum, player) => sum + value.goals(player), 0);
    if (!best || (next && !order(best, next)) || (score > 0 && unowned >= value.goals(best))) return null;
    if (value.goals(best)) return best;
    // no goals: a player whose assists or saves nobody measured could be the better one
    return value.points(best) + value.saves(best) > 0 && players.every(player => Number.isFinite(player.assists) && Number.isFinite(player.saves)) ? best : null;
  };
  const topScorers = id => {
    const game = (kept().get(id) || [])[1];
    return game && !game.doubtful ? { blue: bestOf(game, 'Blue'), red: bestOf(game, 'Red') } : { blue: null, red: null };
  };
  // Shots on goal of both teams, for the Top 10 of the replays. null: not recorded for everybody, or not to be trusted.
  const shots = id => {
    const game = (kept().get(id) || [])[1];
    return game && !game.doubtful && game.players.length && game.players.every(player => Number.isFinite(player.shots)) ? game.players.reduce((sum, player) => sum + player.shots, 0) : null;
  };
  // For the bot's result posts (league-games.js): the score by side, who forfeited, overtime (only the replay knows) and the goals. null: no match page.
  const facts = id => {
    const item = prepare().byId.get(id);
    return item ? { blueScore: item.entry.blueScore, redScore: item.entry.redScore, forfeit: item.entry.forfeit || '', overtime: item.overtime,
      goals: item.doubtful ? [] : item.players.filter(player => player.goals > 0).map(({ name, team, goals }) => ({ name, team, goals })) } : null;
  };
  return { handle, record, topScorers, facts, shots };
};
module.exports.summarize = summarize;
