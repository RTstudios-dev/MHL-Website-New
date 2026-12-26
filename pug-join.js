// "Join server" for a PUG: the button in Discord opens /pug/<number>, and that page starts Puck on the PUG's server.
//   PUT  /api/bot/pug-servers       the bot says which PUG servers are open (bot-api.js has checked its key)
//   POST /api/pug/<number>/join     the link that starts Puck, for the players of that PUG only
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
  Number.isFinite(pug.until) && launch(pug).length <= LONGEST;

module.exports = function createPugJoin({ send, readBody, requestOrigin, playerSession, discordOf, currentSandbox, allow, now = Date.now }) {
  let open = new Map(); // number -> { address, port, password, key, players, until }

  /** The whole list, each time. False, and nothing changes, when anything in it is wrong. */
  const save = pugs => {
    if (!Array.isArray(pugs) || pugs.length > 200 || !pugs.every(valid)) return false;
    open = new Map(pugs.map(({ match, address, port, password, key, players, until }) =>
      [match, { address, port, password, key, players: new Set(players), until: Math.min(until, now() + KEEP_MS) }]));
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
    if (sameKey(body.key, pug.key)) return answer(200, { steamUrl: steamUrl(pug) });
    const player = playerSession(req);
    if (!player) return answer(401, { error: 'Sign in with Steam to join this PUG.' });
    const discordId = discordOf(player.steamId);
    if (!discordId || !pug.players.has(discordId)) return answer(403, { error: 'Only for the players of this PUG. No linked account? Use the link in your private message from the bot.' });
    return answer(200, { steamUrl: steamUrl(pug) });
  };

  return { save, handle };
};
module.exports.PAGE = /^\/pug\/[A-Za-z0-9-]{1,32}$/;
