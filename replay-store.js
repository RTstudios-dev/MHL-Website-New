// Replay files sent by the game servers: <id>.mhlr plus <id>.json with what the list shows, and <id>.chat.json when somebody wrote.
// One pair per game, so there is no shared index to damage. When the folder reaches its size limit
// new replays are refused and nothing is removed. With dropOld on, the oldest PUG replays are
// removed instead, and each removal is logged. League replays are never removed.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const replaySeconds = require('./replay-length');
const replayChat = require('./replay-chat');
const { readPeriods } = require('./replay-format');

const ID = /^[0-9a-f]{32}$/;
// How many periods and overtimes were played, as the recording says: { played, overtimes }. null when it does not say.
const periodsIn = async file => {
  try {
    const list = await readPeriods(await fs.promises.readFile(file)), many = overtime => new Set(list.filter(p => !!p.overtime === overtime).map(p => p.period)).size;
    return list.length ? { played: many(false), overtimes: many(true) } : null;
  } catch { return null; }
};
const fail = (status, message) => Object.assign(new Error(message), { status });

module.exports = function createReplayStore(folder, { maxBytes, maxFileBytes, leagueIds = () => new Set(), dropOld = false, roomFor = () => true }) {
  const fileOf = (id, extension) => path.join(folder, id + extension);

  // Only this process writes here, so the folder is read once.
  let known = null;
  const list = () => all().filter(entry => !gone().has(entry.id));
  const all = () => known || (known = readFolder());

  // Replays that staff deleted: id -> when. The files stay, so that a deleted replay can come back, and so that it is
  // not copied from the game server again.
  const removedFile = path.join(folder, 'removed.json');
  let removed = null;
  const gone = () => {
    if (removed) return removed;
    try { return removed = new Map(Object.entries(JSON.parse(fs.readFileSync(removedFile, 'utf8')))); } catch (error) {
      if (error.code === 'ENOENT') return removed = new Map();
      throw error; // never shows what was deleted because the list could not be read
    }
  };
  // Resolves to false when there is no such replay.
  const setRemoved = (id, on) => {
    if (!has(id)) return false;
    const next = new Map(gone()), temporary = `${removedFile}.${process.pid}.part`;
    if (on) next.set(id, next.get(id) || new Date().toISOString()); else next.delete(id);
    fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(next)));
    fs.renameSync(temporary, removedFile);
    removed = next;
    return true;
  };
  const listRemoved = () => all().filter(entry => gone().has(entry.id)).map(entry => ({ ...entry, removedAt: gone().get(entry.id) }));
  const readFolder = () => {
    let names = [];
    try { names = fs.readdirSync(folder); } catch { return []; }
    const entries = [];
    for (const name of names) {
      const id = name.slice(0, -5);
      if (!name.endsWith('.json') || !ID.test(id)) continue;
      try {
        const entry = JSON.parse(fs.readFileSync(fileOf(id, '.json'), 'utf8'));
        entries.push({ ...entry, id, bytes: fs.statSync(fileOf(id, '.mhlr')).size });
      } catch { /* half written or removed: not listed */ }
    }
    return entries.sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt)));
  };

  const prune = keepId => {
    if (!dropOld) return;
    const entries = all();
    let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
    if (total <= maxBytes) return;
    // Staff may have made a game a league game after its replay arrived. If that list cannot be
    // read, nothing is removed this time.
    let league;
    try { league = leagueIds(); } catch (error) {
      console.error('[replay] Not removing old replays, the league games are unknown:', error.message);
      return;
    }
    for (const entry of [...entries].reverse()) {
      if (total <= maxBytes) break;
      if (entry.id === keepId || entry.league || league.has(entry.id)) continue;
      fs.rmSync(fileOf(entry.id, '.json'), { force: true });
      fs.rmSync(fileOf(entry.id, '.mhlr'), { force: true });
      fs.rmSync(fileOf(entry.id, '.chat.json'), { force: true });
      total -= entry.bytes;
      known = null;
      console.log(`[replay] Removed the PUG replay ${entry.id} of ${entry.playedAt} to stay under the size limit.`);
    }
  };

  // Streams the request to disk. Resolves to false when the game already has its replay.
  const save = async (req, id, meta) => {
    if (!ID.test(id)) throw fail(400, 'The game ID is invalid.');
    if (Number(req.headers['content-length']) > maxFileBytes) throw fail(413, 'The replay is too large.');
    fs.mkdirSync(folder, { recursive: true });
    if (fs.existsSync(fileOf(id, '.json'))) { req.resume(); return false; }
    const expected = Number(req.headers['content-length']) || 0;
    if (!roomFor(expected) || (!dropOld && all().reduce((sum, entry) => sum + entry.bytes, expected) > maxBytes))
      throw fail(507, 'The replay storage is full.');
    const temporary = fileOf(id, `.${process.pid}.${Date.now()}.part`);
    let size = 0;
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length;
        done(size > maxFileBytes ? fail(413, 'The replay is too large.') : null, chunk);
      },
    });
    try {
      await pipeline(req, limit, fs.createWriteStream(temporary));
      const start = Buffer.alloc(6);
      const handle = fs.openSync(temporary, 'r');
      try { fs.readSync(handle, start, 0, 6, 0); } finally { fs.closeSync(handle); }
      if (start.toString('latin1', 0, 4) !== 'MHLR' || start.readUInt16LE(4) !== 1)
        throw fail(422, 'This is not a replay this website can read.');
      const chat = replayChat.split(temporary);
      if (chat) fs.writeFileSync(fileOf(id, '.chat.json'), JSON.stringify(chat));
      const periods = await periodsIn(temporary);
      fs.renameSync(temporary, fileOf(id, '.mhlr'));
      fs.writeFileSync(fileOf(id, '.json'), JSON.stringify({ ...meta, seconds: replaySeconds(fileOf(id, '.mhlr')), periods }));
      known = null;
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    prune(id);
    return true;
  };

  // Replays from before the periods were kept: looked up once, newest first, one after the other with pauses, and written next to them.
  const addPeriods = async (pause = 200) => {
    for (const { id, periods } of [...all()]) {
      if (periods !== undefined) continue;
      const found = await periodsIn(fileOf(id, '.mhlr')), temporary = fileOf(id, `.json.${process.pid}.part`);
      try {
        const entry = JSON.parse(fs.readFileSync(fileOf(id, '.json'), 'utf8')); // still there, and as it is now
        fs.writeFileSync(temporary, JSON.stringify({ ...entry, periods: found }));
        fs.renameSync(temporary, fileOf(id, '.json'));
        const shown = all().find(entry => entry.id === id);
        if (shown) shown.periods = found;
      } catch { fs.rmSync(temporary, { force: true }); /* removed meanwhile, or no room: next time */ }
      await new Promise(resolve => setTimeout(resolve, pause).unref());
    }
  };

  const has = id => ID.test(id) && fs.existsSync(fileOf(id, '.json')) && fs.existsSync(fileOf(id, '.mhlr'));
  // null also for a deleted one.
  const file = id => has(id) && !gone().has(id) ? fileOf(id, '.mhlr') : null;

  // What was said in a stored game: its messages, none, or null when the recording has no chat.
  const chat = id => {
    if (!file(id)) return null;
    try { return JSON.parse(fs.readFileSync(fileOf(id, '.chat.json'), 'utf8')); } catch { return null; }
  };

  // When this folder started keeping replays: league games older than that have none to miss.
  const since = () => {
    const marker = path.join(folder, 'since');
    try { return fs.readFileSync(marker, 'utf8').trim(); } catch {
      fs.mkdirSync(folder, { recursive: true });
      const now = new Date().toISOString();
      fs.writeFileSync(marker, now);
      return now;
    }
  };

  const usage = () => ({ replays: list().length, bytes: all().reduce((sum, entry) => sum + entry.bytes, 0), maxBytes, dropOld });

  return { save, list, addPeriods, file, has, chat, since, usage, setRemoved, listRemoved };
};
