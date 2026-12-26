// Serves what the 3D viewer shows but must not be in this public repository, from folders outside of it:
//   MHL_VIEWER_MODELS   Puck's own models of players, goalie gear, puck and goals, used with permission, and r_607's logo for the puck,
//                       and the game's font for the scoreboard
//   MHL_VIEWER_SCENES   r_607's rinks and scenery (made by assemble.py; a .gz next to a file is sent when the browser takes it)
// A folder that is not set: all of its files are a 404, and the page says that the 3D view is not available.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FOLDERS = {
  '/viewer-models/': { folder: 'MHL_VIEWER_MODELS', names: ['puck-models.glb', 'MHLlogo.png', 'NotoSans_Condensed-Bold.ttf'] },
  '/viewer-scenes/': { folder: 'MHL_VIEWER_SCENES', names: [...['stubby', 'square', 'circle'].flatMap(rink => [`${rink}.glb`, `${rink}-autumn.glb`, `${rink}-halloween.glb`]), 'night-sky.webp'] },
};

module.exports = function serveViewerFile(req, res, url, env = process.env) {
  const start = Object.keys(FOLDERS).find(s => url.startsWith(s));
  if (!start) return false;
  let name = '';
  try { name = decodeURIComponent(url.slice(start.length)); } catch { /* not a name */ }
  const folder = env[FOLDERS[start].folder], none = () => { res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('Not found'); };
  if (!folder || !FOLDERS[start].names.includes(name) || !['GET', 'HEAD'].includes(req.method)) { none(); return true; }
  const file = path.join(folder, name);
  const send = (bytes, packed) => {
    res.writeHead(200, { 'Content-Type': name.endsWith('.webp') ? 'image/webp' : name.endsWith('.png') ? 'image/png' : name.endsWith('.ttf') ? 'font/ttf' : 'model/gltf-binary', 'Content-Length': bytes.length, ...(packed ? { 'Content-Encoding': 'gzip' } : {}),
      Vary: 'Accept-Encoding', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  };
  const plain = () => fs.readFile(file, (error, bytes) => error ? none() : send(bytes, false));
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) fs.readFile(file + '.gz', (error, bytes) => error ? plain() : send(bytes, true)); else plain();
  return true;
};
