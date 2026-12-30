// Clips that players share from the 3D viewer. The browser makes the film; here it is only kept and shown.
// server.js passes requests on, like for the replays. Settings (environment):
//   MHL_CLIPS_MAX_MB          size limit of all clips; default 2000. Then new ones are refused, nothing is removed.
//   MHL_CLIPS_PER_DAY         how many a player may share in 24 hours; default 10
//   MHL_CLIPS=off             no more sharing; what is there stays
//   MHL_REPLAY_MIN_FREE_MB    as for the replays: nothing is kept when the disk has less free than this
// <id>.mp4, <id>.jpg and <id>.json in DATA_DIR/clips. Of a deleted clip the .json stays: it still counts for the day.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const checkFilm = require('./clip-check');

const MB = 1024 * 1024, MAX_FILE = 25 * MB, MAX_POSTER = MB / 2, DAY = 24 * 60 * 60 * 1000;
const ID = /^[0-9a-f]{16}$/, GAME = /^[0-9a-f]{32}$/;
const positive = (value, fallback) => Number(value) > 0 ? Number(value) : fallback;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fail = (status, message) => Object.assign(new Error(message), { status });

module.exports = function createClips({ dataDir, env, send, readBody, playerSession, isAdmin, requestOrigin, allowPublic, limitKey, countEgress = () => {}, nameOf, gameOf, sandboxed = () => false }) {
  const folder = path.join(dataDir, 'clips'), off = env.MHL_CLIPS === 'off';
  const maxBytes = positive(env.MHL_CLIPS_MAX_MB, 2000) * MB, perDay = positive(env.MHL_CLIPS_PER_DAY, 10), minFree = positive(env.MHL_REPLAY_MIN_FREE_MB, 2048) * MB;
  const fileOf = (id, extension) => path.join(folder, id + extension);
  const roomFor = bytes => { try { const disk = fs.statfsSync(dataDir); return disk.bavail * disk.bsize - bytes > minFree; } catch { return true; } };

  // Only this process writes here, so the folder is read once.
  let known = null;
  const all = () => {
    if (known) return known;
    let names = [];
    try { names = fs.readdirSync(folder); } catch { /* none yet */ }
    const list = new Map();
    for (const name of names) {
      const id = name.slice(0, -5);
      if (name.endsWith('.part')) fs.rmSync(path.join(folder, name), { force: true }); // left by a stop in the middle of an upload
      if (name.endsWith('.json') && ID.test(id)) try { list.set(id, { ...JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8')), id }); } catch { /* damaged: not shown */ }
    }
    return known = list;
  };
  const there = id => { const clip = ID.test(id) ? all().get(id) : null; return clip && !clip.deleted ? clip : null; };
  const used = () => [...all().values()].reduce((sum, c) => sum + (c.deleted ? 0 : c.bytes), 0);
  const today = steamId => [...all().values()].filter(c => c.steamId === steamId && Date.parse(c.at) > Date.now() - DAY).length;
  const save = clip => { const { id, ...rest } = clip; fs.writeFileSync(fileOf(id, '.json.new'), JSON.stringify(rest)); fs.renameSync(fileOf(id, '.json.new'), fileOf(id, '.json')); all().set(id, clip); };

  const sending = new Map(); // player: bytes on their way
  async function upload(req, res, url) {
    // Whoever is still sending does not hear an answer when the line is cut, so for a signed-in player the rest is taken and thrown away first.
    let listen = false;
    const refuse = async (status, message) => {
      if (listen && Number(req.headers['content-length']) <= MAX_FILE + MAX_POSTER) await new Promise(done => { const timer = setTimeout(done, 20000); req.on('end', done).on('close', done).on('error', done).once('close', () => clearTimeout(timer)).resume(); });
      return send(res, status, { error: message }, 'application/json', { Connection: 'close' });
    };
    const player = playerSession(req);
    listen = !!player;
    if (off || sandboxed()) return refuse(503, 'Sharing clips is switched off.');
    if (!allowPublic(limitKey('clips', req), 30, 10 * 60 * 1000)) return refuse(429, 'Too many requests. Try again shortly.');
    if (!player) return refuse(401, 'Sign in with Steam to share clips.');
    // A page of another website cannot send this type without asking first, and is told no.
    if (req.headers['content-type'] !== 'application/x-mhl-clip') return refuse(415, 'That is not a clip.');
    const size = Number(req.headers['content-length']), poster = Number(url.searchParams.get('poster')), game = String(url.searchParams.get('game') || ''), from = Number(url.searchParams.get('from'));
    if (!Number.isSafeInteger(size) || size <= 0) return refuse(411, 'The size of the clip is missing.');
    if (!Number.isSafeInteger(poster) || poster < 100 || poster > MAX_POSTER || poster >= size || !Number.isSafeInteger(from) || from < 0) return refuse(400, 'Invalid request.');
    if (size - poster > MAX_FILE) return refuse(413, 'A clip can have at most 25 MB.');
    if (!GAME.test(game) || !gameOf(game)) return refuse(404, 'The game of this clip was not found.');
    if (sending.size >= 4) return refuse(503, 'Many clips are being uploaded right now. Try again in a minute.'); // they are held in memory
    if (sending.has(player.steamId)) return refuse(429, 'Another clip of yours is still being uploaded.');
    if (today(player.steamId) >= perDay) return refuse(429, `You can share ${perDay} clips a day.`);
    const coming = [...sending.values()].reduce((sum, b) => sum + b, 0);
    if (used() + coming + size > maxBytes || !roomFor(coming + size)) return refuse(507, 'There is no room for more clips right now.');

    sending.set(player.steamId, size);
    const id = crypto.randomBytes(8).toString('hex'), part = fileOf(id, '.part');
    try {
      const chunks = [];
      let have = 0;
      for await (const chunk of req) { have += chunk.length; if (have > size) throw fail(413, 'The clip is larger than announced.'); chunks.push(chunk); }
      if (have !== size) throw fail(400, 'The clip did not arrive completely.');
      const body = Buffer.concat(chunks), picture = body.subarray(0, poster), film = body.subarray(poster), found = checkFilm(film);
      if (!found) throw fail(422, 'Only clips made in the 3D viewer can be shared: MP4, H.264, 5 to 30 seconds.');
      if (picture.readUInt16BE(0) !== 0xffd8 || picture.readUInt16BE(poster - 2) !== 0xffd9) throw fail(422, 'The picture of the clip cannot be read.');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(part, film); fs.renameSync(part, fileOf(id, '.mp4')); fs.writeFileSync(fileOf(id, '.jpg'), picture);
      save({ id, game, from, seconds: Math.round(found.seconds * 10) / 10, width: found.width, height: found.height, bytes: size, steamId: player.steamId, at: new Date().toISOString() });
    } catch (error) { for (const e of ['.part', '.mp4', '.jpg']) fs.rmSync(fileOf(id, e), { force: true }); throw error; } finally { sending.delete(player.steamId); }
    return send(res, 200, { id, url: `${requestOrigin(req)}/clip/${id}`, left: Math.max(0, perDay - today(player.steamId)) });
  }

  function file(req, res, id, extension) {
    const clip = there(id), name = clip && fileOf(id, extension);
    let size;
    try { size = fs.statSync(name).size; } catch { return send(res, 404, 'Not found', 'text/plain; charset=utf-8'); }
    // Short, so that a deleted clip is soon gone everywhere.
    const headers = { 'Content-Type': extension === '.mp4' ? 'video/mp4' : 'image/jpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let start = 0, end = size - 1, code = 200;
    if (range && (range[1] || range[2])) {
      if (range[1]) { start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2])); } else start = Math.max(0, size - Number(range[2]));
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      code = 206; headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = end - start + 1;
    countEgress(req, headers['Content-Length']);
    res.writeHead(code, headers);
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(name, { start, end }).on('error', () => res.destroy()).pipe(res);
  }

  const page = (title, head, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><meta name="theme-color" content="#111013">${head}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/site.css"><link rel="stylesheet" href="/clips.css"></head><body><div class="app"><aside class="side" id="side"></aside><div><header class="mtop" id="mtop"></header><main class="main" id="main">${body}</main></div></div>
<nav class="tabbar" id="tabbar" aria-label="Main"></nav><div class="more" id="more" hidden></div><script src="/standings.js"></script><script src="/site.js"></script><script src="/clips-page.js"></script></body></html>`;
  const day = at => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const NEVER = { 'Cache-Control': 'no-store' };

  function show(req, res, id) {
    const clip = there(id);
    if (!clip) return send(res, 404, page('Clip | MHL', '<meta name="robots" content="noindex">', '<div class="cl"><h1>This clip is not here any more</h1><p><a class="btn" href="/replays">MHL Replays</a></p></div>'), 'text/html; charset=utf-8', NEVER);
    const game = gameOf(clip.game), by = nameOf(clip.steamId), title = game ? game.title : 'MHL clip', about = `${clip.seconds} seconds${by ? `, shared by ${by}` : ''}`;
    const origin = requestOrigin(req), film = `${origin}/clips/${id}.mp4`, og = (name, value) => `<meta property="og:${name}" content="${esc(value)}">`;
    const head = [og('type', 'video.other'), og('site_name', 'MHL'), og('title', title), og('description', about), og('url', `${origin}/clip/${id}`), og('image', `${origin}/clips/${id}.jpg`), og('image:width', clip.width), og('image:height', clip.height),
      og('video', film), ...(film.startsWith('https:') ? [og('video:secure_url', film)] : []), og('video:type', 'video/mp4'), og('video:width', clip.width), og('video:height', clip.height),
      '<meta name="twitter:card" content="player">', `<meta name="twitter:player" content="${esc(film)}">`, `<meta name="twitter:player:width" content="${clip.width}">`, `<meta name="twitter:player:height" content="${clip.height}">`].join('\n');
    return send(res, 200, page(`${title} | MHL`, head, `<div class="cl"><h1>${esc(title)}</h1><p class="cl-by">${by ? `Shared by ${esc(by)}, ` : ''}${esc(day(clip.at))}</p>
<video src="/clips/${id}.mp4" poster="/clips/${id}.jpg" width="${clip.width}" height="${clip.height}" controls autoplay muted loop playsinline></video>
<p class="cl-do">${game ? `<a class="btn" href="/replays?id=${clip.game}&amp;t=${clip.from}">Watch the game in 3D</a>` : ''}<a class="btn line" href="/clips/${id}.mp4" download="mhl-clip-${id}.mp4">Download</a>${isAdmin(req) ? `<button class="btn line" type="button" data-delete="${id}">Delete this clip</button><a href="/clips">All clips</a>` : ''}</p></div>`), 'text/html; charset=utf-8', NEVER);
  }
  // Only for staff: everything there is, the newest first.
  function overview(req, res) {
    if (!isAdmin(req)) return send(res, 303, 'Sign in', 'text/plain; charset=utf-8', { Location: '/admin' });
    const list = [...all().values()].filter(c => !c.deleted).sort((a, b) => b.at.localeCompare(a.at)), mb = bytes => (bytes / MB).toFixed(1) + ' MB';
    return send(res, 200, page('Clips | MHL', '<meta name="robots" content="noindex">', `<div class="cl"><h1>Clips</h1><p class="cl-by">${list.length} clips, ${mb(used())} of ${mb(maxBytes)}</p><ul class="cl-list">${list.map(c => {
      const game = gameOf(c.game);
      return `<li><a href="/clip/${c.id}"><img src="/clips/${c.id}.jpg" alt="" loading="lazy" width="${c.width}" height="${c.height}"><b>${esc(game ? game.title : 'Game not found')}</b></a><span>${esc(nameOf(c.steamId) || 'Unknown player')} · ${esc(day(c.at))} · ${c.seconds} s · ${mb(c.bytes)}</span><button class="btn line" type="button" data-delete="${c.id}">Delete</button></li>`;
    }).join('')}</ul></div>`), 'text/html; charset=utf-8', NEVER);
  }
  async function remove(req, res) {
    if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
    let id = '';
    try { id = String((JSON.parse(await readBody(req, 1000)) || {}).id || ''); } catch { /* not found below */ }
    const clip = there(id);
    if (!clip) return send(res, 404, { error: 'That clip was not found.' });
    save({ ...clip, bytes: 0, deleted: new Date().toISOString() });
    for (const e of ['.mp4', '.jpg']) fs.rmSync(fileOf(id, e), { force: true });
    return send(res, 200, { ok: true });
  }

  // Resolves to true when the request was for this module. It never throws.
  async function handle(req, res, p, url) {
    const get = req.method === 'GET' || req.method === 'HEAD', post = req.method === 'POST';
    const media = /^\/clips\/([0-9a-f]{16})(\.mp4|\.jpg)$/.exec(p), one = /^\/clip\/([^/]{1,40})$/.exec(p);
    const what = get && media ? () => file(req, res, media[1], media[2]) : get && one ? () => show(req, res, one[1]) : get && p === '/clips' ? () => overview(req, res)
      : post && p === '/api/clips' ? () => upload(req, res, url) : post && p === '/api/admin/clips/delete' ? () => remove(req, res)
      : get && p === '/api/clips/account' ? () => { const player = playerSession(req); return send(res, 200, { on: !off, signedIn: !!player, left: player ? Math.max(0, perDay - today(player.steamId)) : 0 }, 'application/json', { 'Cache-Control': 'private, no-store' }); } : null;
    if (!what) return false;
    try { await what(); } catch (error) {
      if (!error.status) console.error('[clips]', p, error.message);
      if (res.headersSent) res.destroy(); else send(res, error.status || 500, { error: error.status ? error.message : 'Clips are not available right now.' }, 'application/json', { Connection: 'close' });
    }
    return true;
  }
  return { handle };
};
