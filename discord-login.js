// "Link my account": Discord's own login instead of a code. Discord says who somebody is and which Steam accounts they
// have connected; one that Discord has verified is linked at once, otherwise a Steam sign-in follows.
//   /auth/discord            off to Discord (?from=profile: "Connect Discord" on the player page; ?return=/pug/<number>: back to that page)
//   /auth/discord/callback   back again; the address registered in Discord's developer portal
//   /api/player/discord/login   what the player page shows next; POST picks one of several Steam accounts
// Asks for "identify" and "connections" only. The access token is used for two questions, given back and never stored;
// what waits for the next click is kept in memory for ten minutes.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');

const API = 'https://discord.com/api/v10';
const WAIT_MS = 10 * 60 * 1000;
const PAGE = '/player-login?discord=1';
const COOKIE = 'mhl_discord';
const STEAM_ID = /^7656119\d{10}$/;
const BACK = /^\/pug\/[A-Za-z0-9-]{1,32}$/; // the only pages it goes back to

// A file only the website can read, with MHL_DISCORD_CLIENT_ID= and MHL_DISCORD_CLIENT_SECRET=. Read each time: no restart needed.
const readSettings = file => {
  if (!file) return null;
  try {
    const values = Object.fromEntries(fs.readFileSync(file, 'utf8').split('\n').map(line => line.trim().split(/=(.*)/s)).filter(parts => parts.length > 1));
    const id = String(values.MHL_DISCORD_CLIENT_ID || '').trim(), secret = String(values.MHL_DISCORD_CLIENT_SECRET || '').trim();
    return /^\d{5,25}$/.test(id) && secret.length >= 20 ? { id, secret } : null;
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[discord-login] Could not read the settings:', error.code || 'error');
    return null;
  }
};

module.exports = function createDiscordLogin({ settingsFile, link, nameOf, send, readBody, requestOrigin, getCookie, playerSession, currentSandbox, allow }) {
  const waiting = new Map(); // cookie -> { step, expires, ... }
  const start = entry => {
    const now = Date.now();
    for (const [token, old] of waiting) if (old.expires < now) waiting.delete(token);
    if (waiting.size >= 5000) waiting.delete(waiting.keys().next().value);
    const token = crypto.randomBytes(32).toString('hex');
    waiting.set(token, { ...entry, expires: now + WAIT_MS });
    return token;
  };
  const find = req => {
    const token = getCookie(req, COOKIE), entry = token && waiting.get(token);
    return entry && entry.expires >= Date.now() ? { token, entry } : null;
  };
  const cookie = (origin, token) => `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${WAIT_MS / 1000}${origin.startsWith('https://') ? '; Secure' : ''}`;
  const go = (res, location, setCookie) => { send(res, 303, 'Going on', 'text/plain; charset=utf-8', { Location: location, 'Cache-Control': 'no-store', ...(setCookie ? { 'Set-Cookie': setCookie } : {}) }); return true; };

  const ask = async (url, options) => {
    const response = await fetch(API + url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Discord answered ${response.status} to ${url}.`); // never the body: it could repeat what was sent
    return response.json();
  };
  const form = body => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() });

  // Links and says how it went. A link that exists already is never replaced.
  const finish = (entry, steamId, steamName) => {
    const { conflict } = link(steamId, entry.discordId);
    return { step: conflict ? conflict + '-taken' : 'done', discordId: entry.discordId, discordName: entry.discordName, steamName: steamName || nameOf(steamId) || steamId };
  };

  const callback = async (req, res, url, origin) => {
    const found = find(req), state = url.searchParams.get('state') || '';
    // The answer must belong to a login this browser started: a link prepared by somebody else ends here.
    if (!found || found.entry.step !== 'login' || state !== found.token) return go(res, PAGE, cookie(origin, start({ step: 'expired' })));
    waiting.delete(found.token);
    // From a PUG's page: back there as soon as it is known who they are. That page asks for Steam if it still has to.
    const { back } = found.entry;
    const next = entry => go(res, back && ['done', 'steam', 'discord-taken'].includes(entry.step) ? back : PAGE, cookie(origin, start({ ...entry, ...(back ? { back } : {}) })));
    const code = url.searchParams.get('code');
    if (!code) return next({ step: url.searchParams.get('error') === 'access_denied' ? 'cancelled' : 'failed' });
    const settings = readSettings(settingsFile);
    if (!settings) return next({ step: 'off' });
    let user, connections;
    try {
      const secret = { client_id: settings.id, client_secret: settings.secret };
      const { access_token: token } = await ask('/oauth2/token', form({ ...secret, grant_type: 'authorization_code', code, redirect_uri: origin + '/auth/discord/callback' }));
      try {
        const headers = { Authorization: 'Bearer ' + token };
        [user, connections] = await Promise.all([ask('/users/@me', { headers }), ask('/users/@me/connections', { headers })]);
      } finally {
        fetch(API + '/oauth2/token/revoke', { ...form({ ...secret, token }), signal: AbortSignal.timeout(10000) }).catch(() => {});
      }
      if (!/^\d{5,25}$/.test(user.id) || !Array.isArray(connections)) throw new Error('Discord sent an unexpected answer.');
    } catch (error) {
      console.error('[discord-login]', error.message);
      return next({ step: 'failed' });
    }
    const entry = { discordId: user.id, discordName: String(user.username || '').slice(0, 40) };
    const accounts = new Map(connections.filter(item => item && item.type === 'steam' && item.verified === true && STEAM_ID.test(item.id))
      .map(item => [item.id, String(item.name || item.id).slice(0, 60)]));
    const player = playerSession(req), verified = accounts.size;
    // "Connect Discord" on the player page means the Steam account signed in there.
    if (player && (found.entry.profile || !verified)) accounts.set(player.steamId, accounts.get(player.steamId) || nameOf(player.steamId) || player.steamId);
    if (accounts.size === 1 && (verified || found.entry.profile)) return next(finish(entry, ...[...accounts][0]));
    // Signed in with Steam here before, but not started from the player page: maybe somebody else's computer, so it asks.
    if (accounts.size) return next({ ...entry, step: 'choose', accounts, other: !verified });
    return next({ ...entry, step: 'steam' });
  };

  const handle = async ({ req, res, pathname, url }) => {
    if (!['/auth/discord', '/auth/discord/callback', '/api/player/discord/login'].includes(pathname)) return false;
    if (currentSandbox()) { send(res, 403, { error: 'Discord linking is not part of the sandbox.' }); return true; }
    const origin = requestOrigin(req);
    if (!origin) { send(res, 503, { error: 'Discord linking requires a valid HTTPS site origin.' }); return true; }
    if (pathname === '/api/player/discord/login') {
      const found = find(req);
      if (req.method === 'POST') {
        if (req.headers.origin !== origin) { send(res, 403, { error: 'This request must come from this website.' }); return true; }
        let body = {};
        try { body = JSON.parse(await readBody(req, 1000) || '{}') || {}; } catch { /* nothing chosen */ }
        const steamId = String(body.steamId || '');
        if (!found || found.entry.step !== 'choose' || !found.entry.accounts.has(steamId)) { send(res, 409, { error: 'This took too long. Please start again.' }); return true; }
        waiting.set(found.token, { ...finish(found.entry, steamId, found.entry.accounts.get(steamId)), expires: Date.now() + WAIT_MS });
      } else if (req.method !== 'GET') { send(res, 405, { error: 'Not allowed' }); return true; }
      const entry = (find(req) || { entry: { step: 'expired' } }).entry;
      send(res, 200, { step: entry.step === 'login' ? 'expired' : entry.step, discordName: entry.discordName || '', steamName: entry.steamName || '', other: !!entry.other,
        accounts: entry.accounts ? [...entry.accounts].map(([steamId, name]) => ({ steamId, name })) : [] });
      return true;
    }
    if (req.method !== 'GET') { send(res, 405, { error: 'Not allowed' }); return true; }
    if (!allow(req)) return go(res, PAGE, cookie(origin, start({ step: 'busy' })));
    if (pathname === '/auth/discord/callback') return callback(req, res, url, origin);
    const settings = readSettings(settingsFile);
    if (!settings) return go(res, PAGE, cookie(origin, start({ step: 'off' })));
    const token = start({ step: 'login', profile: url.searchParams.get('from') === 'profile', ...(BACK.test(url.searchParams.get('return') || '') ? { back: url.searchParams.get('return') } : {}) });
    return go(res, 'https://discord.com/oauth2/authorize?' + new URLSearchParams({
      client_id: settings.id, response_type: 'code', redirect_uri: origin + '/auth/discord/callback', scope: 'identify connections', state: token,
    }), cookie(origin, token));
  };

  // The Steam sign-in that was started from here is done (server.js checked it). Where to go now?
  const steamDone = (req, steamId) => {
    const found = find(req);
    if (!found || !(found.entry.step === 'steam' || found.entry.other)) return '/player-login?steam=connected';
    waiting.set(found.token, { ...finish(found.entry, steamId), expires: Date.now() + WAIT_MS });
    return PAGE;
  };

  // The Discord account somebody has just logged in with here, for the page of a PUG.
  const whoIs = req => { const found = find(req); return found && found.entry.step !== 'login' && found.entry.discordId || ''; };

  return { handle, steamDone, whoIs, ready: () => !!readSettings(settingsFile) };
};
