// Everything the website does for replays and live PUGs, apart from the pages. server.js only
// creates this and passes requests on. Settings (environment):
//   MHL_REPLAY_API_KEY        key the game servers send, 32+ characters. Not the mod stats key.
//   MHL_LIVE_DELAY_SECONDS    how far the live view runs behind the game, at least; default 7. When the game server writes its parts more
//                             slowly (MHL_LIVE_PART_SECONDS of the mod: 2 is good, 10 without it) the picture is as far behind as it has to be
//   MHL_LIVE_DELAY_MINUTES    the older setting, used when only this one is there
//   MHL_REPLAY_MAX_MB         size limit of all stored replays; default 5000
//   MHL_REPLAY_DROP_OLD=1     at the limit, remove the oldest PUG replays instead of refusing new ones
//   MHL_REPLAY_MIN_FREE_MB    nothing is stored when the disk has less free than this; default 2048
//   MHL_REPLAY_FOLDERS        read replays from the game servers' folders, see replay-folders.js
//   MHL_REPLAYS=off           switches all of it off
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const createReplayStore = require('./replay-store');
const createLiveGames = require('./live-games');
const playerProfiles = require('./player-profiles');
const createReplayFolders = require('./replay-folders');
const replayLists = require('./replay-lists');
const replayChat = require('./replay-chat');

const MB = 1024 * 1024, MAX_FILE = 30 * MB, MAX_PART = 4 * MB;
const positive = (value, fallback) => Number(value) > 0 ? Number(value) : fallback;

module.exports = function createReplayRoutes({ dataDir, env, readData, send, readBody, allowPublic, limitKey, safeEq, countEgress, steamIdOf, playerSession = () => null, scorersOf = null, shotsOf = () => null, onReplay = () => {}, sandboxed = () => false, isAdmin = () => false }) {
  const apiKey = String(env.MHL_REPLAY_API_KEY || '').trim();
  const off = env.MHL_REPLAYS === 'off';
  const folder = path.join(dataDir, 'replays');
  const minFree = positive(env.MHL_REPLAY_MIN_FREE_MB, 2048) * MB;
  // How far behind the game the live picture is at least. MHL_LIVE_DELAY_MINUTES is the older setting and still counts when only it is there.
  const delayMs = env.MHL_LIVE_DELAY_SECONDS === undefined && env.MHL_LIVE_DELAY_MINUTES !== undefined ? positive(env.MHL_LIVE_DELAY_MINUTES, 5) * 60 * 1000 : positive(env.MHL_LIVE_DELAY_SECONDS, 7) * 1000;
  const inWords = seconds => seconds < 90 ? `about ${seconds} seconds` : `about ${Math.round(seconds / 60)} minutes`;
  // Replays must never take the space data.json needs.
  const roomFor = bytes => {
    try { const disk = fs.statfsSync(dataDir); return disk.bavail * disk.bsize - bytes > minFree; } catch { return true; }
  };
  const leagueIds = data => new Set((data.season2TrackedMatches || []).map(game => game.id));
  const store = createReplayStore(folder, {
    maxBytes: positive(env.MHL_REPLAY_MAX_MB, 5000) * MB, maxFileBytes: MAX_FILE,
    dropOld: env.MHL_REPLAY_DROP_OLD === '1', leagueIds: () => leagueIds(readData()), roomFor,
  });
  if (!off) setTimeout(() => store.addPeriods().catch(error => console.error('[replay] periods', error.message)), 3000).unref();
  const hiddenChat = replayChat.createHidden(folder);
  const live = createLiveGames({ folder: path.join(folder, 'live'), maxFileBytes: MAX_FILE, roomFor });

  // Two sides that each come mostly from one, different, league team are a league game. Without a
  // declared type a doubtful game counts as one: it is not shown live and its replay is not removed.
  const teamsOf = (data, players) => {
    const teams = new Set((data.season2Teams || []).map(team => team.id));
    const teamBySteamId = new Map((data.signups || []).filter(s => teams.has(s.team)).map(s => [steamIdOf(s), s.team]));
    const side = name => {
      const members = players.filter(player => player.team === name);
      const counts = new Map();
      for (const { steamId } of members) {
        const team = teamBySteamId.get(steamId);
        if (team) counts.set(team, (counts.get(team) || 0) + 1);
      }
      const best = [...counts].sort((a, b) => b[1] - a[1])[0];
      return best && best[1] >= 2 && best[1] * 2 >= members.length ? best[0] : '';
    };
    const blueTeamId = side('Blue'), redTeamId = side('Red');
    return blueTeamId && redTeamId && blueTeamId !== redTeamId ? { blueTeamId, redTeamId } : null;
  };
  // What a game server says about a game, reduced to what the public may see.
  // A game with a PUG number is a PUG, whoever plays in it: the game servers do not say the type. This is only about replays and
  // the live view; which game counts for Season 2 is decided elsewhere, from the stats.
  const describe = (data, sent) => {
    const pug = Number.isInteger(sent.pugNumber) && sent.pugNumber > 0 && sent.pugNumber < 1e8;
    const players = (Array.isArray(sent.players) ? sent.players.slice(0, 40) : [])
      .filter(player => player && /^\d{17}$/.test(player.steamId) && (player.team === 'Blue' || player.team === 'Red'));
    const teams = pug || sent.matchType === 'pug' ? null : teamsOf(data, players);
    const score = value => Number.isInteger(value) && value >= 0 && value < 1000 ? value : null;
    const names = new Map((data.signups || []).map(s => [steamIdOf(s), s.name])), profiles = playerProfiles(data, steamIdOf);
    return {
      meta: {
        playedAt: Number.isFinite(Date.parse(sent.playedAt)) ? new Date(sent.playedAt).toISOString() : new Date().toISOString(),
        ...(sent.finished === false ? { unfinished: true } : {}),
        league: !pug && (sent.matchType === 'league' || !!teams),
        blueTeamId: (teams && teams.blueTeamId) || '', redTeamId: (teams && teams.redTeamId) || '',
        blueScore: score(sent.blueScore), redScore: score(sent.redScore),
        ...(sent.forfeit === 'Blue' || sent.forfeit === 'Red' ? { forfeit: sent.forfeit } : {}),
        ...(pug ? { pugNumber: sent.pugNumber } : {}),
        steamIds: [...new Set(players.map(player => player.steamId))], // for "Your Last 10"; never sent to visitors
      },
      players: players.map(player => ({
        team: player.team, name: String(names.get(player.steamId) || player.name || 'Player').slice(0, 40),
        ...(profiles.has(player.steamId) ? { profile: profiles.get(player.steamId) } : {}),
      })),
    };
  };
  const folders = off ? null : createReplayFolders({
    setting: env.MHL_REPLAY_FOLDERS, store, live, maxFileBytes: MAX_FILE, onReplay,
    describe: sent => describe(readData(), sent),
    beat: body => { const { meta, players } = describe(readData(), body); return live.heartbeat(body, meta.league, players); },
  });
  const fromHeader = header => {
    try { return JSON.parse(Buffer.from(String(header || ''), 'base64').toString('utf8')) || {}; } catch { return {}; }
  };
  const keyError = req => {
    if (apiKey.length < 32) return [503, 'Replays are not configured.'];
    const authorization = String(req.headers.authorization || '');
    const key = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    return !key || key.length > 256 || !safeEq(key, apiKey) ? [401, 'A valid replay key is required.'] : null;
  };
  const binary = (req, res, headers, body) => {
    countEgress(req, body ? body.length : headers['Content-Length']);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', ...headers });
  };

  const fromGameServer = async (req, res, p, url) => {
    if (!allowPublic(limitKey('mod-replays', req), 600, 60 * 1000))
      return send(res, 429, { error: 'Too many requests. Try again shortly.' });
    const refused = keyError(req);
    if (refused) return send(res, refused[0], { error: refused[1] }, 'application/json', { Connection: 'close' });
    const id = String(url.searchParams.get('gameId') || '');
    if (p === '/api/mod/replay') {
      const { meta } = describe(readData(), fromHeader(req.headers['x-mhl-replay-meta']));
      const saved = await store.save(req, id, meta);
      live.done(id);
      onReplay();
      return send(res, 200, { saved: true, duplicate: !saved });
    }
    if (p === '/api/mod/replay-live') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_PART) return send(res, 413, { error: 'That part is too large.' }, 'application/json', { Connection: 'close' });
        chunks.push(chunk);
      }
      const added = live.append(id, Number(url.searchParams.get('offset')), Buffer.concat(chunks));
      return send(res, added.ok ? 200 : 409, { have: added.size });
    }
    let body;
    try { body = JSON.parse(await readBody(req, 100_000) || '{}') || {}; } catch { return send(res, 400, { error: 'Invalid request.' }); }
    if (p === '/api/mod/replay-queue') return send(res, 200, live.queueReport(body));
    const { meta, players } = describe(readData(), body);
    return send(res, 200, live.heartbeat(body, meta.league, players));
  };

  // The lists, made at most once in 15 seconds however many visitors there are. A new or removed replay shows at once.
  let made = { key: '' };
  // Another text as soon as a replay was added or removed.
  const stateOf = entries => entries.length + ':' + entries.reduce((last, entry) => entry.playedAt > last ? entry.playedAt : last, '');
  const lists = () => {
    const entries = store.list(), key = stateOf(entries);
    const testing = sandboxed(); // staff trying things out: their data stays theirs
    if (!testing && made.key === key && Date.now() - made.at < 15000) return made.lists;
    const data = readData(), scorers = new Map();
    const scorer = id => {
      if (!scorers.has(id)) scorers.set(id, scorersOf ? scorersOf(data, id) : null);
      return scorers.get(id);
    };
    const all = replayLists(data, entries, Date.now(), scorer, shotsOf);
    const fresh = { of: all.of, visitors: { top: all.top(), top30: all.top30(), last: all.last(), season2: all.season2() } };
    if (!testing) made = { key, at: Date.now(), lists: fresh };
    return fresh;
  };

  // What was said in a game. Staff get all of it, also what is not old enough yet, with what is hidden marked.
  const chatOf = (id, staff) => {
    const said = live.chat(id, staff ? 0 : delayMs) || store.chat(id);
    if (!said) return { recorded: false, messages: [] };
    const hidden = hiddenChat.of(id);
    if (staff) return { recorded: true, hidden: hidden.all, messages: said.map(m => hidden.messages.has(m.n) ? { ...m, hidden: true } : m) };
    return { recorded: true, messages: hidden.all ? [] : said.filter(m => !hidden.messages.has(m.n)) };
  };
  // Staff delete a replay, and can bring it back. Only the replay: the game and its statistics stay.
  const forCleaning = async (req, res) => {
    if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
    const answer = () => send(res, 200, { replays: replayLists.forStaff(store.list()), removed: replayLists.forStaff(store.listRemoved()) }, 'application/json', { 'Cache-Control': 'private, no-store' });
    if (req.method !== 'POST') return answer();
    if (sandboxed()) return send(res, 403, { error: 'Replays are not part of the sandbox.' });
    let body;
    try { body = JSON.parse(await readBody(req, 1000) || '{}') || {}; } catch { return send(res, 400, { error: 'Invalid request.' }); }
    const id = String(body.id || '');
    if (!/^[0-9a-f]{32}$/.test(id) || typeof body.removed !== 'boolean') return send(res, 400, { error: 'Choose a replay.' });
    if (!store.setRemoved(id, body.removed)) return send(res, 404, { error: 'That replay does not exist any more.' });
    made = { key: '' };
    console.log(`[replay] Staff ${body.removed ? 'deleted' : 'restored'} the replay ${id}.`);
    return answer();
  };
  const forStaff = async (req, res, url) => {
    if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
    if (req.method !== 'POST') return send(res, 200, chatOf(String(url.searchParams.get('id') || ''), true), 'application/json', { 'Cache-Control': 'private, no-store' });
    let body;
    try { body = JSON.parse(await readBody(req, 2000) || '{}') || {}; } catch { return send(res, 400, { error: 'Invalid request.' }); }
    const message = body.message === undefined || body.message === null ? null : body.message, id = String(body.id || '');
    if (!/^[0-9a-f]{32}$/.test(id) || typeof body.hidden !== 'boolean' || !(message === null || Number.isSafeInteger(message) && message > 0)) return send(res, 400, { error: 'Choose a message or a game.' });
    if (!chatOf(id, true).recorded) return send(res, 404, { error: 'That game has no chat.' });
    hiddenChat.set(id, message, body.hidden);
    return send(res, 200, chatOf(id, true), 'application/json', { 'Cache-Control': 'private, no-store' });
  };

  const forViewers = (req, res, p, url) => {
    if (p === '/api/replays/chat') return send(res, 200, chatOf(String(url.searchParams.get('id') || ''), false), 'application/json', { 'Cache-Control': 'no-store' });
    if (p === '/api/replays/active') {
      // replays: a page that is open sees by it that there is a new replay, also of a game that was never in this list.
      // delayMinutes: for pages that were opened before there were seconds
      const games = off ? [] : live.active(delayMs), seconds = games.length ? Math.max(...games.map(game => game.behindSeconds)) : Math.round(delayMs / 1000);
      return send(res, 200, { delayMinutes: Math.round(seconds / 6) / 10, delaySeconds: seconds, delay: inWords(seconds), replays: stateOf(store.list()), games }, 'application/json', { 'Cache-Control': 'no-store' });
    }
    if (p === '/api/replays') {
      const sure = replayLists.sureTeams(readData());
      return send(res, 200, { replays: store.list().map(entry => {
        const { blueTeamId, redTeamId, steamIds, ...shown } = entry, teams = sure(entry);
        return { ...shown, ...(teams ? { teams } : {}) };
      }) });
    }
    if (p === '/api/replays/lists') return send(res, 200, lists().visitors);
    if (p === '/api/replays/mine') {
      const player = playerSession(req);
      return send(res, 200, player ? { signedIn: true, games: lists().of(player.steamId) } : { signedIn: false, games: [] },
        'application/json', { 'Cache-Control': 'private, no-store' });
    }
    if (p.startsWith('/api/live/')) {
      const id = p.slice('/api/live/'.length, -'.mhlr'.length);
      const from = Number(url.searchParams.get('from') || 0);
      const part = Number.isSafeInteger(from) && from >= 0 ? live.read(id, from, delayMs) : null;
      // Not an error status: browsers would log one for every game that ends while it is watched.
      if (!part) return send(res, 200, { ended: true, replay: !!store.file(id) }, 'application/json', { 'Cache-Control': 'no-store', 'X-MHL-Ended': '1' });
      binary(req, res, { 'Content-Length': part.bytes.length, 'Cache-Control': 'no-store', 'X-MHL-Next': part.next, 'X-MHL-Live': part.moment }, part.bytes);
      return res.end(req.method === 'HEAD' ? undefined : part.bytes);
    }
    const file = store.file(p.slice('/replays/'.length, -'.mhlr'.length));
    if (!file) return send(res, 404, { error: 'That replay is not available.' });
    // A finished replay never changes.
    binary(req, res, { 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'public, max-age=86400' });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  };

  const MOD = new Set(['/api/mod/replay', '/api/mod/replay-live', '/api/mod/replay-queue', '/api/mod/live']);
  const isViewer = p => ['/api/replays', '/api/replays/chat', '/api/replays/active', '/api/replays/lists', '/api/replays/mine'].includes(p)
    || ((p.startsWith('/api/live/') || p.startsWith('/replays/')) && p.endsWith('.mhlr'));

  // Resolves to true when the request was for this module. It never throws, so a replay problem
  // cannot reach the rest of the website.
  const handle = async (req, res, p, url) => {
    const mod = MOD.has(p) && req.method === 'POST';
    const cleaning = p === '/api/admin/replays', staff = cleaning || p === '/api/admin/replay-chat';
    if (!mod && !staff && !(isViewer(p) && (req.method === 'GET' || req.method === 'HEAD'))) return false;
    try {
      if (off && mod) send(res, 503, { error: 'Replays are switched off.' }, 'application/json', { Connection: 'close' });
      else if (mod) await fromGameServer(req, res, p, url);
      else if (cleaning) await forCleaning(req, res);
      else if (staff) await forStaff(req, res, url);
      else forViewers(req, res, p, url);
    } catch (error) {
      if (!error.status) console.error('[replay]', p, error.message);
      if (res.headersSent) res.destroy();
      else send(res, error.status || 500, { error: error.status ? error.message : 'Replays are not available right now.' },
        'application/json', { Connection: 'close' });
    }
    return true;
  };
  return { handle, store, live, recording: () => folders ? folders.room() : [] };
};
