// Everything the Discord PUG bot needs, in its own files under DATA_DIR/bot, so data.json and
// the rest of the site do not change shape:
//   links.json    Steam ID -> Discord ID, and by: how the link was made (login, code, join, signup, staff; older links do
//                 not say). Made by Discord's login (discord-login.js), by the player's own click on their signup in Discord, by a Steam sign-in plus a /link code, or by staff
//   games.json    the last finished games (who was on which side, score), for match results
//   ratings.json  PUG MMR per Discord account, as the bot last sent it
//   dates.json    Season 2 match -> the date a captain set, so the bot can tell it from an admin's planning
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CODE_MS = 10 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const MAX_GAMES = 500;
const KEEP_GAMES_MS = 2 * 24 * 3600 * 1000;
const leagueFeed = require('./league-feed');
const DISCORD_ID = /^\d{5,25}$/;

// Discord usernames are unique and lower case; signups were typed by hand. Nothing else counts as the same.
const username = typed => String(typed || '').trim().replace(/^@/, '').toLowerCase();
const USERNAME = /^[a-z0-9._]{2,32}$/;

module.exports = function createBotApi({ folder, apiKey, loginReady = () => false, signedIn = () => new Set(), savePugs = () => false, recording = () => [] }) {
  const cache = new Map();
  let mmrCache = null;
  const codes = new Map(); // code -> { discordId, discordName, expires }
  const file = name => path.join(folder, name);
  const load = (name, fallback) => {
    if (cache.has(name)) return structuredClone(cache.get(name)); // only this process writes these files
    try {
      const value = JSON.parse(fs.readFileSync(file(name), 'utf8'));
      cache.set(name, value);
      return structuredClone(value);
    } catch (error) {
      if (error.code === 'ENOENT') return fallback;
      throw error; // a damaged file is reported, never silently replaced
    }
  };
  const save = (name, value) => {
    fs.mkdirSync(folder, { recursive: true });
    const temporary = file(name + '.tmp');
    fs.writeFileSync(temporary, JSON.stringify(value));
    fs.renameSync(temporary, file(name));
    cache.set(name, value);
    mmrCache = null;
  };

  const links = () => load('links.json', {});
  const linkOf = steamId => links()[steamId] || null;

  const createCode = (discordId, discordName) => {
    const now = Date.now();
    for (const [code, entry] of codes)
      if (entry.expires < now || entry.discordId === discordId) codes.delete(code);
    if (codes.size >= 1000) codes.delete(codes.keys().next().value);
    const code = Array.from(crypto.randomBytes(8), byte => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
    codes.set(code, { discordId, discordName, expires: now + CODE_MS });
    return code;
  };
  const pending = value => {
    const code = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const entry = codes.get(code);
    return entry && entry.expires >= Date.now() ? { code, ...entry } : null;
  };

  // One Discord account per Steam account and the other way round. An existing link is never replaced: it has to be
  // removed first, by its player or by staff.
  const unlinkWhere = (all, test) => {
    for (const [steamId, link] of Object.entries(all))
      if (test(steamId, link)) delete all[steamId];
  };
  // by: 'login', 'code' and 'join' (their own link to a PUG's server plus a Steam sign-in) prove both accounts, 'signup' only that the Discord username is the one on the signup.
  const link = (steamId, discordId, by) => {
    const all = links();
    if (all[steamId]) {
      if (all[steamId].discordId !== discordId) return { conflict: 'steam' };
      if (by !== 'signup' && all[steamId].by !== by) { all[steamId].by = by; save('links.json', all); } // proven again, and better
      return {};
    }
    if (Object.values(all).some(other => other.discordId === discordId)) return { conflict: 'discord' };
    all[steamId] = { discordId, by };
    save('links.json', all);
    return {};
  };
  // The one signup with exactly this Discord username. null if there are several, if its Steam account is unknown, on
  // two signups or linked already, or if this Discord account is linked. Anybody can type any Steam ID into a signup, so
  // it only counts once its owner has signed in here with Steam, or staff have given the player a value or a team.
  const signupFor = (discordId, name, data, steamIdOf) => {
    const wanted = username(name), signups = data.signups || [], all = links();
    if (!USERNAME.test(wanted) || Object.values(all).some(entry => entry.discordId === discordId)) return null;
    const same = signups.filter(signup => username(signup.discord) === wanted);
    const steamId = same.length === 1 ? steamIdOf(same[0]) : '';
    if (!/^\d{17}$/.test(steamId) || all[steamId] || signups.filter(signup => steamIdOf(signup) === steamId).length !== 1) return null;
    const team = (data.season2Teams || []).find(item => item.id === leagueFeed.teamOf(data)(same[0]));
    if (!team && !(same[0].skaterValue > 0) && !(same[0].goalieValue > 0) && !signedIn().has(steamId)) return null;
    return { signupId: same[0].id, steamId, name: same[0].name, team: team ? team.name : '' };
  };
  const unlink = test => {
    const all = links(), before = Object.keys(all).length;
    unlinkWhere(all, test);
    const removed = before - Object.keys(all).length;
    if (removed) save('links.json', all);
    return removed;
  };

  // Finished games, from the stats import (the whole file each time) or the mod stats route. Only what is
  // new is written. receivedAt is when the website first saw the game as finished.
  let kept = null;
  const recordGames = reports => {
    try {
      if (!kept) kept = load('games.json', []);
      const ids = new Set(kept.map(game => game.gameId)), oldest = Date.now() - KEEP_GAMES_MS, fresh = [];
      for (const report of reports) {
        if (!report || report.completed !== true || !report.gameId || ids.has(report.gameId)) continue;
        if (!(Date.parse(report.playedAt) > oldest) || !(report.blueScore >= 0) || !(report.redScore >= 0)) continue;
        const sides = new Map((Array.isArray(report.players) ? report.players : [])
          .filter(player => player && /^\d{17}$/.test(player.steamId) && (player.team === 'Blue' || player.team === 'Red'))
          .map(player => [player.steamId, player.team]));
        if (!sides.size) continue;
        ids.add(report.gameId);
        fresh.push({
          gameId: String(report.gameId).slice(0, 120), playedAt: report.playedAt, receivedAt: new Date().toISOString(),
          blueScore: report.blueScore, redScore: report.redScore,
          forfeit: report.forfeit === 'Blue' || report.forfeit === 'Red' ? report.forfeit : '',
          players: [...sides].map(([steamId, team]) => ({ steamId, team })),
        });
      }
      if (!fresh.length) return;
      const next = [...kept, ...fresh].slice(-MAX_GAMES);
      save('games.json', next);
      kept = next;
    } catch (error) { console.error('[bot] Could not keep the games for the bot:', error.message); } // never stops the stats
  };

  const captainSetDate = (matchId, date) => {
    try { save('dates.json', { ...load('dates.json', {}), [matchId]: date }); }
    catch (error) { console.error('[bot] Could not keep the match date for the bot:', error.message); } // the date itself is saved already
  };

  const rating = value => Number.isFinite(value) && Math.abs(value) <= 1e6 ? value : 0;
  const saveRatings = players => {
    const all = load('ratings.json', {});
    for (const player of players.slice(0, 5000)) {
      if (!player || !DISCORD_ID.test(player.discordId)) continue;
      all[player.discordId] = {
        mmr: Number.isFinite(player.mmr) && Math.abs(player.mmr) <= 1e6 ? player.mmr : null, wins: rating(player.wins), losses: rating(player.losses),
        ties: rating(player.ties), games: rating(player.games),
      };
    }
    save('ratings.json', all);
  };
  // For the public player list: Steam ID -> MMR of the linked Discord account, once they have played.
  // It is read for every visitor, so a damaged bot file must not take the player list down.
  const mmrBySteamId = () => {
    if (mmrCache) return mmrCache;
    try {
      const ratings = load('ratings.json', {});
      return mmrCache = new Map(Object.entries(links())
        .filter(([, entry]) => ratings[entry.discordId] && ratings[entry.discordId].games > 0 && Number.isFinite(ratings[entry.discordId].mmr))
        .map(([steamId, entry]) => [steamId, ratings[entry.discordId].mmr]));
    } catch (error) {
      console.error('[bot] Could not read the PUG ratings:', error.message);
      setTimeout(() => { mmrCache = null; }, 30000).unref(); // it is asked for many times per page: look again later
      return mmrCache = new Map();
    }
  };

  // Requests from the bot. Resolves true when the request was one of them.
  const handleBot = async ({ req, res, pathname, url, send, readBody, directory, readData, steamIdOf, factsOf }) => {
    if (!pathname.startsWith('/api/bot/')) return false;
    if (apiKey.length < 32) { send(res, 503, { error: 'The bot API is not configured.' }); return true; }
    const given = Buffer.from(String(req.headers.authorization || ''));
    const wanted = Buffer.from('Bearer ' + apiKey);
    if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
      send(res, 401, { error: 'A valid bot API key is required.' });
      return true;
    }
    const route = req.method + ' ' + pathname;
    let body = {};
    try { if (req.method !== 'GET') body = JSON.parse(await readBody(req, 500_000) || '{}') || {}; } catch { send(res, 400, { error: 'Invalid request.' }); return true; }
    if (route === 'GET /api/bot/recording') send(res, 200, { servers: recording() }); // can the game servers record? see replay-room.js
    else if (route === 'POST /api/bot/link-code') {
      if (!DISCORD_ID.test(body.discordId)) send(res, 400, { error: 'The Discord ID is invalid.' });
      else send(res, 200, {
        code: createCode(body.discordId, String(body.discordName || '').slice(0, 60)),
        expiresInSeconds: CODE_MS / 1000, login: loginReady(),
      });
    } else if (route === 'POST /api/bot/link-suggestion' || route === 'POST /api/bot/link-signup') {
      // Asked by the bot when somebody joins the queue; the second one only after their click on "Yes, that's me". The
      // username is the one Discord has for them at that moment.
      const linked = Object.values(links()).some(entry => entry.discordId === body.discordId);
      const match = DISCORD_ID.test(body.discordId) ? signupFor(body.discordId, body.username, readData(), steamIdOf) : null;
      const shown = match && { signupId: match.signupId, name: match.name, team: match.team };
      if (route.endsWith('suggestion')) send(res, 200, { linked, login: loginReady(), match: shown });
      else if (!match || match.signupId !== body.signupId || link(match.steamId, body.discordId, 'signup').conflict) send(res, 409, { error: 'This signup cannot be linked any more.', login: loginReady() });
      else send(res, 200, shown);
    } else if (route === 'POST /api/bot/staff-link') {
      const steamId = String(body.steamId || ''), all = links();
      if (!DISCORD_ID.test(body.discordId) || !/^7656119\d{10}$/.test(steamId)) send(res, 400, { error: 'The Discord ID or the Steam ID is invalid.' });
      else if (all[steamId] && all[steamId].discordId !== body.discordId) send(res, 409, { error: 'That Steam account is linked to somebody else.', discordId: all[steamId].discordId });
      else {
        unlinkWhere(all, (_, entry) => entry.discordId === body.discordId);
        all[steamId] = { discordId: body.discordId, by: 'staff' };
        save('links.json', all);
        send(res, 200, { ok: true });
      }
    } else if (route === 'POST /api/bot/unlink') {
      send(res, 200, { removed: unlink((_, entry) => entry.discordId === body.discordId) });
    } else if (route === 'GET /api/bot/players') {
      const { teams, lookup } = directory();
      send(res, 200, { teams, login: loginReady(), players: Object.entries(links()).map(([steamId, entry]) =>
        ({ discordId: entry.discordId, steamId, ...lookup(steamId) })) });
    } else if (route === 'GET /api/bot/league') {
      send(res, 200, leagueFeed({ data: readData(), steamIdOf, links: links(), captainDates: load('dates.json', {}), factsOf }));
    } else if (route === 'GET /api/bot/games') {
      const since = Date.parse(url.searchParams.get('since') || '') || 0;
      send(res, 200, { games: (kept || (kept = load('games.json', []))).filter(game => Date.parse(game.receivedAt) >= since) });
    } else if (route === 'PUT /api/bot/mmr') {
      if (!Array.isArray(body.players)) send(res, 400, { error: 'No players.' });
      else { saveRatings(body.players); send(res, 200, { ok: true }); }
    } else if (route === 'PUT /api/bot/pug-servers') {
      if (savePugs(body.pugs)) send(res, 200, { ok: true, personal: true }); // personal: every player's own key is understood
      else send(res, 400, { error: 'The list of PUG servers is invalid.' }); // says nothing about what is in it
    } else send(res, 404, { error: 'Not found' });
    return true;
  };

  // Requests from a signed-in player on the website (the caller has checked the sign-in and origin).
  const playerStatus = steamId => ({ linked: !!linkOf(steamId), login: loginReady() });

  const handlePlayer = async ({ req, res, pathname, send, readBody, playerSession, currentSandbox, requestOrigin, allow }) => {
    if (pathname !== '/api/player/discord' || (req.method !== 'GET' && req.method !== 'POST')) return false;
    const answer = (status, body) => { send(res, status, body); return true; };
    const player = playerSession(req);
    if (!player) return answer(401, { error: 'Sign in with Steam first.' });
    if (apiKey.length < 32) return answer(503, { error: 'Discord linking is not set up.' });
    if (currentSandbox()) return answer(403, { error: 'Discord linking is not part of the sandbox.' });
    if (req.method === 'GET') return answer(200, playerStatus(player.steamId));
    const origin = requestOrigin(req);
    if (!origin || req.headers.origin !== origin) return answer(403, { error: 'This request must come from this website.' });
    if (!allow()) return answer(429, { error: 'Too many attempts. Try again in a few minutes.' });
    let body = {};
    try { body = JSON.parse(await readBody(req, 1_000) || '{}') || {}; } catch { /* no code */ }
    if (body.action === 'unlink') {
      unlink(id => id === player.steamId);
      return answer(200, playerStatus(player.steamId));
    }
    const entry = pending(body.code);
    if (!entry) return answer(404, { error: 'That code is wrong or has expired. Use /link in Discord for a new one.' });
    // Asked first, so nobody links a stranger's account by typing a code they were sent.
    if (body.confirm !== true) return answer(200, { confirm: entry.discordName });
    const { conflict } = link(player.steamId, entry.discordId, 'code');
    if (conflict) return answer(409, { error: conflict === 'steam' ? 'Your Steam account is linked to another Discord account. Unlink it first.'
      : 'That Discord account is linked to another Steam account. Use /unlink in Discord first.' });
    codes.delete(entry.code);
    return answer(200, playerStatus(player.steamId));
  };

  return {
    handleBot, handlePlayer, link, discordOf: steamId => (linkOf(steamId) || {}).discordId || '',
    steamOf: discordId => (Object.entries(links()).find(([, link]) => link.discordId === discordId) || [])[0] || '', recordGames, captainSetDate, mmrBySteamId,
  };
};
