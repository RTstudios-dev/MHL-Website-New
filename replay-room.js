// Can the game servers still record? Only looks, for GET /api/bot/recording: the bot warns the staff. The two limits are the mod's own.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const MB = 1024 * 1024, LEAST_FREE = 2048 * MB, MOST = 3000 * MB;

// null, 'folder' (missing, or not one), 'rights' (Puck may not write there), 'disk' (too little free) or 'full' (too much in it).
function problemOf(folder, { fs: files = fs } = {}) {
  let own;
  try { own = files.statSync(folder); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return 'folder'; throw error; }
  if (!own.isDirectory()) return 'folder';
  // The website runs as root, so trying to write proves nothing: the folder has to belong to whom the one above it belongs to, the user Puck runs as.
  if (own.uid !== files.statSync(path.dirname(folder)).uid || (own.mode & 0o700) !== 0o700) return 'rights';
  const disk = files.statfsSync(folder);
  if (disk.bavail * disk.bsize < LEAST_FREE) return 'disk';
  let sum = 0;
  for (const name of files.readdirSync(folder)) {
    try { const file = files.lstatSync(path.join(folder, name)); if (file.isFile()) sum += file.size; } catch (error) { if (error.code !== 'ENOENT') throw error; } // the mod has just moved it
  }
  return sum >= MOST ? 'full' : null;
}

/** sources: [{ name, folder }]. What cannot be found out is no problem, only a line in the log, once. */
module.exports = function createReplayRoom(sources, options) {
  const said = new Map();
  return () => sources.map(({ name, folder }) => {
    try { const problem = problemOf(folder, options); said.delete(name); return { name, problem }; } catch (error) {
      const why = error.code || error.message;
      if (said.get(name) !== why) { said.set(name, why); console.warn(`[replay] ${name}: could not check whether it can record: ${why}`); }
      return { name, problem: null };
    }
  });
};
