// "Join server" for a PUG: the button in Discord opens /pug/<number>, and that page starts Puck on the PUG's server.
//   PUT  /api/bot/pug-servers       the bot says which PUG servers are open (bot-api.js has checked its key)
//   POST /api/pug/<number>/join     the link that starts Puck, for the players of that PUG only
// Who clicked is known by the player's own key from the bot's private message, by Discord's login (discord-login.js) or by
// their linked Steam account. Somebody who is not linked yet is linked here: one Steam sign-in, once, then Puck starts.
// Address, password and key are kept in memory only and leave the site in that one answer: never in a file, a log or a page.
'use strict';
const crypto = require('node:crypto');

const APP = 2994020; // Puck on Steam
const NUMBER = /^[A-Za-z0-9-]{1,32}$/;
const LONGEST = 255; // Steam hands no more than this to the game
const KEEP_MS = 60 * 60 * 1000; // whatever the bot says, not longer than this without a new message

// Puck reads these words, separated by one space. "+mhl 1" means nothing to it: it keeps the last "/" away from the password.
const launch = ({ address, port, password }) => `+ipAddress ${address} +port ${port}${password ? ' +password ' + password : ''} +mhl 1`;
const steamUrl = pug => `steam://run/${APP}//${launch(pug).split(' ').join('%20')}/`;

const valid = pug => !!pug && typeof pug === 'object' && NUMBER.test(pug.match) &&
  typeof pug.address === 'string' && /^[a-z0-9]([a-z0-9.-]{0,98}[a-z0-9])?$/i.test(pug.address) &&
  Number.isInteger(pug.port) && pug.port > 0 && pug.port < 65536 &&
  typeof pug.password === 'string' && /^[A-Za-z0-9]{0,64}$/.test(pug.password) &&
  typeof pug.key === 'string' && /^[0-9a-f]{32}$/.test(pug.key) &&
  Array.isArray(pug.players) && pug.players.length <= 100 && pug.players.every(id => typeof id === 'string' && /^\d{5,25}$/.test(id)) &&
  (pug.keys === undefined || (!!pug.keys && typeof pug.keys === 'object' && Object.entries(pug.keys).length <= 100 &&
    Object.entries(pug.keys).every(([id, key]) => /^\d{5,25}$/.test(id) && typeof key === 'string' && /^[0-9a-f]{32}$/.test(key)))) &&
  Number.isFinite(pug.until) && launch(pug).length <= LONGEST;

module.exports = function createPugJoin({ send, readBody, requestOrigin, playerSession, discordOf, currentSandbox, steamOf = () => '', discordHere = () => '', link = () => ({}), loginReady = () => false, allow, now = Date.now }) {
  let open = new Map(); // number -> { address, port, password, key, players, until }

  /** The whole list, each time. False, and nothing changes, when anything in it is wrong. */
  const save = pugs => {
    if (!Array.isArray(pugs) || pugs.length > 200 || !pugs.every(valid)) return false;
    open = new Map(pugs.map(({ match, address, port, password, key, keys, players, until }) =>
      [match, { address, port, password, key, keys: Object.entries(keys || {}), players: new Set(players), until: Math.min(until, now() + KEEP_MS) }]));
    return true;
  };
  const find = number => {
    for (const [match, pug] of open) if (pug.until <= now()) open.delete(match);
    return open.get(number) || null;
  };
  setInterval(() => find(''), 60 * 1000).unref();
  const sameKey = (given, key) => typeof given === 'string' && /^[0-9a-f]{32}$/.test(given) && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));

  const handle = async (req, res, pathname) => {
    const [, number] = pathname.match(/^\/api\/pug\/([^/]+)\/join$/) || [];
    if (!number) return false;
    const answer = (status, body) => { send(res, status, body, undefined, { 'Cache-Control': 'no-store' }); return true; };
    if (req.method !== 'POST') return answer(405, { error: 'Not allowed' });
    const origin = requestOrigin(req);
    if (!origin || req.headers.origin !== origin) return answer(403, { error: 'This request must come from this website.' });
    if (currentSandbox()) return answer(403, { error: 'PUG servers are not part of the sandbox.' });
    if (!allow(req)) return answer(429, { error: 'Too many attempts. Try again in a few minutes.' });
    let body = {};
    try { body = JSON.parse(await readBody(req, 1000) || '{}') || {}; } catch { /* no key */ }
    const pug = find(number);
    if (!pug) return answer(404, { error: 'This PUG is over.' });
    const player = playerSession(req), own = pug.keys.find(([, key]) => sameKey(body.key, key));
    if (!own && sameKey(body.key, pug.key)) return answer(200, { steamUrl: steamUrl(pug) }); // a bot from before the players' own keys
    const discordId = [own && own[0], player && discordOf(player.steamId), discordHere(req)].find(id => id && pug.players.has(id));
    if (!discordId) {
      const login = loginReady();
      if (!player && !discordHere(req)) return answer(401, { error: login ? 'Log in with Discord to join this PUG. You only do this once: it also links your account.' : 'Sign in with Steam to join this PUG.', login });
      return answer(403, { error: 'Only for the players of this PUG. Is it yours? ' + (login ? 'Log in with the Discord account you queued with, or use' : 'Use') + ' the link in your private message from the bot.', login });
    }
    if (!steamOf(discordId) && player && !discordOf(player.steamId)) {
      // Asked first, like for a /link code: a link that somebody else shared must not tie this Steam account to theirs.
      if (discordHere(req) !== discordId && body.link !== true) return answer(200, { steamUrl: steamUrl(pug), confirm: true });
      const { conflict } = link(player.steamId, discordId);
      return answer(200, { steamUrl: steamUrl(pug), ...(conflict ? {} : { linked: true }) });
    }
    // Never in the way: they can always join without it.
    return answer(200, { steamUrl: steamUrl(pug), ...(steamOf(discordId) || player ? {} : { ask: true }) });
  };

  return { save, handle };
};
module.exports.PAGE = /^\/pug\/[A-Za-z0-9-]{1,32}$/;
