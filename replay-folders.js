// Reads replays straight from the game servers' folders when website and servers share a machine, so the
// servers need no key and no upload. It only reads there: files are copied into the website's own folder.
//   <id>.mhlr       a finished replay; its <id>.json is complete before the file gets this name
//   <id>.recording  the game being played, only ever appended to
//   live.json       the running game: id, score, players; rewritten every 10 s, the recording grows more often (MHL_LIVE_PART_SECONDS of the mod)
// Setting: MHL_REPLAY_FOLDERS=server1=/path/one;server2=/path/two
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const createReplayRoom = require('./replay-room');

const ID = /^[0-9a-f]{32}$/;
const STALE_MS = 60 * 1000;
const BEAT_MS = 20 * 1000; // what live.json says is passed on when it has changed, and this often
const PART = 4 * 1024 * 1024;

const parse = text => String(text || '').split(';').map(item => item.trim()).filter(Boolean).map(item => {
  const at = item.indexOf('=');
  return { name: item.slice(0, at).trim(), folder: item.slice(at + 1).trim() };
}).filter(({ name, folder }) => /^[\w-]{1,40}$/.test(name) && path.isAbsolute(folder));

module.exports = function createReplayFolders({ setting, store, live, describe, beat, maxFileBytes, onReplay = () => {}, liveMs = 1000, finishedMs = 20000 }) {
  const sources = parse(setting).map(source => ({ ...source, running: null, checked: 0, told: '', toldAt: 0 }));
  const said = new Map();
  // Each problem once, not every few seconds.
  const complain = (key, message) => { if (said.get(key) !== message) { said.set(key, message); console.warn(`[replay] ${key}: ${message}`); } };

  // Links are not followed: a folder a game server writes to must not lead to other files.
  const open = file => {
    const handle = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const stat = fs.fstatSync(handle);
    if (stat.isFile()) return { handle, stat };
    fs.closeSync(handle);
    throw new Error('not a normal file');
  };
  const readJson = file => {
    let opened;
    try { opened = open(file); } catch { return null; }
    try {
      if (opened.stat.size > 200_000) return null;
      const value = JSON.parse(fs.readFileSync(opened.handle, 'utf8'));
      return value && typeof value === 'object' ? { value, changed: opened.stat.mtimeMs } : null;
    } catch { return null; } finally { fs.closeSync(opened.handle); } // cut off: read again next time
  };

  const finished = async source => {
    let names;
    try { names = fs.readdirSync(source.folder); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      // Not a problem: a server gets its folder when recording is switched on for it.
      if (!source.missing) console.log(`[replay] ${source.name}: no replay folder yet (${source.folder}). It is read as soon as it is there.`);
      source.missing = true;
      return;
    }
    if (source.missing) { source.missing = false; console.log(`[replay] ${source.name}: the replay folder is there now.`); }
    for (const name of names) {
      const id = name.slice(0, -5);
      if (!name.endsWith('.mhlr') || !ID.test(id) || store.has(id)) continue;
      const details = readJson(path.join(source.folder, id + '.json'));
      if (!details) { complain(`${source.name} ${id}`, 'has no readable details yet'); continue; }
      try {
        const { handle, stat } = open(path.join(source.folder, name));
        const stream = fs.createReadStream(null, { fd: handle });
        stream.headers = { 'content-length': stat.size };
        try { await store.save(stream, id, describe(details.value).meta); } finally { stream.destroy(); }
        live.done(id);
        onReplay();
        console.log(`[replay] Copied the replay ${id} from ${source.name}.`);
      } catch (error) { complain(`${source.name} ${id}`, error.message); }
    }
  };

  const running = source => {
    const now = readJson(path.join(source.folder, 'live.json'));
    const id = now && Date.now() - now.changed < STALE_MS && ID.test(now.value.gameId) ? now.value.gameId : null;
    if (source.running && source.running !== id && !fs.existsSync(path.join(source.folder, source.running + '.mhlr'))
        && !store.has(source.running)) beat({ gameId: source.running, ended: true });
    source.running = id;
    if (!id || store.has(id)) return;
    // The game server is this machine, so both have the same clock. The time in the file is as old as the file and would only be wrong.
    const { serverNow, ...body } = now.value, told = id + now.changed;
    if (source.told !== told || Date.now() - source.toldAt > BEAT_MS) { beat(body); source.told = told; source.toldAt = Date.now(); }
    let have = live.have(id);
    let opened;
    try { opened = open(path.join(source.folder, id + '.recording')); } catch { return; } // just finished
    try {
      const size = Math.min(opened.stat.size, maxFileBytes);
      while (have < size) {
        const bytes = Buffer.alloc(Math.min(PART, size - have));
        const got = fs.readSync(opened.handle, bytes, 0, bytes.length, have);
        if (!got || (!have && got < 4)) break;
        const added = live.append(id, have, bytes.subarray(0, got));
        if (!added.ok) break;
        have = added.size;
      }
    } finally { fs.closeSync(opened.handle); }
  };

  let busy = false;
  const check = async () => {
    if (busy) return;
    busy = true;
    for (const source of sources) {
      try {
        let all = false; // most rounds look only at the running game: they do not show that a problem is over
        if (Date.now() - source.checked >= finishedMs || (source.running && !readJson(path.join(source.folder, 'live.json')))) {
          source.checked = Date.now();
          await finished(source);
          all = true;
        }
        running(source);
        if (all) said.delete(source.name);
      } catch (error) { complain(source.name, `cannot read ${source.folder}: ${error.code || error.message}`); }
    }
    busy = false;
  };
  if (sources.length) {
    console.log('[replay] Reading replays from ' + sources.map(source => source.name).join(', ') + '.');
    setInterval(check, liveMs).unref();
    check();
  }
  return { check, names: sources.map(source => source.name), room: createReplayRoom(sources.map(({ name, folder }) => ({ name, folder }))) };
};
