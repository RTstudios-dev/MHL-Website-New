// The texts for a highlight video on Instagram and TikTok. Everybody may read them (they are posted in public), admins
// change them on the admin page. {game} stands for the name of the game.
//   GET /api/auto-post   POST /api/admin/auto-post { instagram, tiktok }
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const LIMIT = 2200; // both apps take no more
const FIRST = [
  'Join us in the MHL today @mhl__official', 'Highlights from {game}', 'Watch full replays from any game + 🔴 Live PUGs 🔴 here: https://mhlwebsite.rtstudios.uk/replays',
].join('\n\n');

module.exports = function createAutoPost({ dataDir, send, readBody, isAdmin, sandboxed = () => false }) {
  const file = path.join(dataDir, 'auto-post.json');
  const texts = () => {
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') console.error('[auto-post] Could not read the texts:', error.message); }
    return Object.fromEntries(['instagram', 'tiktok'].map(key => [key, typeof saved[key] === 'string' ? saved[key] : FIRST]));
  };
  return async (req, res, p) => {
    if (p === '/api/auto-post' && req.method === 'GET') { send(res, 200, texts(), 'application/json', { 'Cache-Control': 'no-store' }); return true; }
    if (p !== '/api/admin/auto-post' || req.method !== 'POST') return false;
    const refuse = (status, error) => { send(res, status, { error }); return true; };
    if (!isAdmin(req)) return refuse(401, 'Not logged in');
    if (sandboxed()) return refuse(403, 'The texts are not part of the sandbox.');
    let body;
    try { body = JSON.parse(await readBody(req, 40000) || '{}') || {}; } catch { return refuse(400, 'Invalid request.'); }
    const next = {};
    for (const key of ['instagram', 'tiktok']) {
      if (typeof body[key] !== 'string' || body[key].length > LIMIT) return refuse(400, `A text can have up to ${LIMIT} characters.`);
      next[key] = body[key].replace(/\r\n/g, '\n').trim();
    }
    const temporary = `${file}.${process.pid}.part`;
    fs.writeFileSync(temporary, JSON.stringify(next));
    fs.renameSync(temporary, file);
    send(res, 200, next);
    return true;
  };
};
