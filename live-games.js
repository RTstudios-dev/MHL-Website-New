// Games in progress. The game server sends a small heartbeat every 30 s and, every few seconds up to once a minute, the new part of the
// replay it is recording. The picture runs at a steady distance behind the game: the delay that is set, or more when the parts come too
// slowly for that (a part of ten seconds is ten seconds old before it is even written). Nobody gets a part before its time, and that is enforced here, never in the browser. It also keeps what each server says it is still
// waiting to send, so staff can see a missing league replay and ask for it again.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const replayChat = require('./replay-chat');

const ID = /^[0-9a-f]{32}$/;
const EXPIRES_MS = 90 * 1000;
const KEEP_PART_MS = 6 * 3600 * 1000;
const MAX_GAMES = 50;
const READY_MS = 2500;       // a part has to be in the browser before its first moment is shown: asking, loading and unpacking
const CALMER_MS = 250;       // after a late part the distance gets this much shorter with every one that is on time
const MOST_MS = 5 * 60000;   // parts later than this do not push the picture further back
const STRICT_MS = 60000;     // from this delay on it is meant as a rule: no part leaves before all of it is that old

const fail = (status, message) => Object.assign(new Error(message), { status });
const whole = (value, max) => Number.isInteger(value) && value >= 0 && value <= max ? value : 0;

module.exports = function createLiveGames({ folder, maxFileBytes, roomFor = () => true }) {
  const games = new Map(); // id -> what the last heartbeat said
  const servers = new Map(); // server name -> { seen, files }
  const resend = new Set(); // game IDs staff asked for again
  const partOf = id => path.join(folder, id + '.part');
  const sizeOf = id => { try { return fs.statSync(partOf(id)).size; } catch { return 0; } };
  const drop = id => { games.delete(id); indexes.delete(id); fs.rmSync(partOf(id), { force: true }); };

  const tidy = (now = Date.now()) => {
    for (const [id, game] of games) if (now - game.seen > KEEP_PART_MS) { games.delete(id); indexes.delete(id); }
    let names = [];
    try { names = fs.readdirSync(folder); } catch { return; }
    for (const name of names) {
      try {
        if (name.endsWith('.part') && now - fs.statSync(path.join(folder, name)).mtimeMs > KEEP_PART_MS)
          fs.rmSync(path.join(folder, name), { force: true });
      } catch { /* already gone */ }
    }
  };
  tidy();

  const current = (id, now = Date.now()) => {
    const game = games.get(id);
    return game && now - game.seen <= EXPIRES_MS ? game : null;
  };

  // league is decided by the caller, from the rosters. Once a league game, always one, unless it turns out to have a PUG number.
  const heartbeat = (body, league, players = []) => {
    const id = String(body.gameId || '');
    if (!ID.test(id)) throw fail(400, 'The game ID is invalid.');
    if (body.ended) { drop(id); return { have: 0 }; }
    const now = Date.now();
    const previous = games.get(id);
    if (!previous && games.size >= MAX_GAMES) tidy(now);
    if (!previous && games.size >= MAX_GAMES) throw fail(429, 'Too many games in progress.');
    const sent = Number(body.serverNow), pugNumber = whole(body.pugNumber, 99999999) || (previous && previous.pugNumber) || 0;
    games.set(id, {
      seen: now,
      startedAt: Number.isFinite(Date.parse(body.playedAt)) ? new Date(body.playedAt).toISOString()
        : (previous && previous.startedAt) || new Date(now).toISOString(),
      league: !pugNumber && (league || !!(previous && previous.league)),
      blueScore: whole(body.blueScore, 999), redScore: whole(body.redScore, 999),
      period: whole(body.period, 99), clock: whole(body.clock, 3600), overtime: body.overtime === true, players,
      pugNumber,
      // The replay's times come from the game server's clock, which may differ from this one.
      skew: Number.isFinite(sent) && sent > 0 ? now - sent : 0,
    });
    return { have: sizeOf(id) };
  };

  // Appends the next part of a running game's replay. offset must be what is already here.
  const append = (id, offset, bytes) => {
    if (!current(id)) throw fail(404, 'No heartbeat for this game.');
    const size = sizeOf(id);
    if (offset !== size) return { ok: false, size };
    if (size + bytes.length > maxFileBytes) throw fail(413, 'The replay is too large.');
    if (!size && bytes.toString('latin1', 0, 4) !== 'MHLR') throw fail(422, 'This is not a replay.');
    if (!roomFor(bytes.length)) throw fail(507, 'No room for live games.');
    fs.mkdirSync(folder, { recursive: true });
    fs.appendFileSync(partOf(id), bytes);
    arrived(id);
    return { ok: true, size: size + bytes.length };
  };

  // Where each chunk of a part file ends and which moment it reaches, read once per chunk. A viewer
  // asks every few seconds and must not make the server read the whole file each time.
  const indexes = new Map(); // id -> { size, head, start, chunks: [[end, reachesMs, type, start, startMs]] }
  const indexOf = id => {
    const size = sizeOf(id);
    let index = indexes.get(id);
    if (index && index.size === size) return index;
    if (!index || index.size > size) index = { size: 0, head: 0, start: 0, chunks: [] };
    let handle;
    try { handle = fs.openSync(partOf(id), 'r'); } catch { indexes.delete(id); return index; }
    const bytes = (at, length) => {
      const buffer = Buffer.alloc(length);
      return fs.readSync(handle, buffer, 0, length, at) === length ? buffer : null;
    };
    try {
      if (!index.head) {
        const first = size >= 10 ? bytes(0, 10) : null;
        const length = first && first.toString('latin1', 0, 4) === 'MHLR' ? first.readInt32LE(6) : -1;
        const header = length >= 0 && length <= 65536 && size >= 10 + length ? bytes(10, length) : null;
        if (header) {
          // i32 game build, a length-prefixed mod version, then i64 recording start.
          let i = 4, text = 0, shift = 0, byte;
          do { byte = header[i++]; text |= (byte & 0x7f) << shift; shift += 7; } while (byte & 0x80 && shift < 28);
          if (i + text + 8 <= length) {
            index.start = Number(header.readBigInt64LE(i + text));
            index.head = 10 + length;
          }
        }
      }
      let at = index.chunks.length ? index.chunks[index.chunks.length - 1][0] : index.head;
      while (index.head && at + 13 <= size) {
        const chunk = bytes(at, 13);
        if (!chunk || chunk.readInt32LE(1) < 0 || at + 13 + chunk.readInt32LE(1) > size) break;
        const from = at;
        at += 13 + chunk.readInt32LE(1);
        index.chunks.push([at, chunk.readInt32LE(9), chunk[0], from, chunk.readInt32LE(5)]);
      }
      index.size = size;
      indexes.set(id, index);
    } finally { fs.closeSync(handle); }
    return index;
  };
  // How late the parts are: the age of the first moment of a part when it came is the least distance at which nobody has to wait for it.
  // It follows a late part at once and forgets it slowly.
  const arrived = id => {
    const index = indexOf(id), game = games.get(id), data = index.chunks.filter(([, , type]) => type !== replayChat.CHAT), last = data[data.length - 1];
    if (!game || !index.head || !last || index.paced === last[3]) return;
    const span = Math.max(0, last[1] - last[4]), first = index.paced === undefined;
    index.paced = last[3]; index.span = span;
    // What was there already when this started says nothing about how long it took.
    const needed = Math.min(MOST_MS, (first ? span + 1000 : Math.max(span, Date.now() - index.start - game.skew - last[4])) + READY_MS);
    index.needed = Math.max(needed, (index.needed || 0) - CALMER_MS);
  };
  // behind: how far behind the game the picture is. hold: how old the end of a part has to be before anybody gets it.
  const pace = (id, delayMs) => {
    const { needed = 0, span = 0 } = indexOf(id), lead = span + READY_MS;
    if (delayMs >= STRICT_MS) return { behind: Math.max(delayMs + lead, needed), hold: delayMs };
    const behind = Math.max(delayMs, needed);
    return { behind, hold: Math.max(0, behind - lead) };
  };
  // How far the part file may be read: the header and every whole chunk that is old enough.
  const visibleEnd = (id, game, delayMs, now) => {
    const index = indexOf(id), { hold } = pace(id, delayMs);
    let end = 0;
    for (const [at, reaches] of index.chunks) {
      if (index.start + game.skew + reaches + hold > now) break;
      end = at;
    }
    return end;
  };

  // For viewers: the bytes after `from` that may be shown by now, and moment: where in the recording the picture is now, in milliseconds. null when there is no such game.
  const read = (id, from, delayMs) => {
    const game = ID.test(id) ? current(id) : null;
    if (!game || game.league) return null;
    const now = Date.now(), end = visibleEnd(id, game, delayMs, now), moment = Math.round(now - indexOf(id).start - game.skew - pace(id, delayMs).behind);
    if (end <= from) return { bytes: Buffer.alloc(0), next: from, moment };
    const bytes = Buffer.alloc(end - from);
    const handle = fs.openSync(partOf(id), 'r');
    try { fs.readSync(handle, bytes, 0, bytes.length, from); } finally { fs.closeSync(handle); }
    // The chat has its own address. next still counts the bytes of the file.
    const parts = [];
    let at = from;
    for (const [stop, , type, start] of indexOf(id).chunks) {
      if (type !== replayChat.CHAT || stop <= from || start >= end) continue;
      if (start > at) parts.push(bytes.subarray(at - from, start - from));
      at = Math.max(at, stop);
    }
    if (at < end) parts.push(bytes.subarray(at - from));
    return { bytes: parts.length === 1 ? parts[0] : Buffer.concat(parts), next: end, moment };
  };

  // What was said in a running game, as old as the picture. delayMs 0: everything, for staff. null when there is no such game.
  const chat = (id, delayMs) => {
    const game = ID.test(id) ? current(id) : null;
    if (!game || game.league) return null;
    const end = delayMs ? visibleEnd(id, game, delayMs, Date.now()) : Infinity, list = [];
    const blocks = indexOf(id).chunks.filter(([stop, , type]) => type === replayChat.CHAT && stop <= end);
    if (!blocks.length) return list;
    const handle = fs.openSync(partOf(id), 'r');
    try {
      for (const [stop, , , start, startMs] of blocks) {
        const packed = Buffer.alloc(stop - start - 13);
        fs.readSync(handle, packed, 0, packed.length, start + 13);
        list.push(...replayChat.decode(packed, startMs));
      }
    } finally { fs.closeSync(handle); }
    return list;
  };

  // For the public list. League games are not shown live.
  const active = delayMs => {
    const now = Date.now();
    return [...games.keys()].map(id => [id, current(id, now)]).filter(([, game]) => game && !game.league)
      .map(([id, game]) => ({
        id, startedAt: game.startedAt, blueScore: game.blueScore, redScore: game.redScore,
        period: game.period, clock: game.clock, overtime: game.overtime,
        players: game.players, ...(game.pugNumber ? { pugNumber: game.pugNumber } : {}),
        watchable: visibleEnd(id, game, delayMs, now) > 0, behindSeconds: Math.round(pace(id, delayMs).behind / 1000),
      }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  };

  // What one game server still holds. The answer lists what staff asked it to send again.
  const queueReport = body => {
    const name = String(body.server || '').slice(0, 60) || 'game server';
    const files = (Array.isArray(body.files) ? body.files.slice(0, 200) : [])
      .filter(file => file && ID.test(file.gameId))
      .map(file => ({
        gameId: file.gameId,
        playedAt: Number.isFinite(Date.parse(file.playedAt)) ? new Date(file.playedAt).toISOString() : '',
        matchType: file.matchType === 'league' || file.matchType === 'pug' ? file.matchType : '',
        error: String(file.error || '').slice(0, 160),
        refused: file.refused === true,
      }));
    if (files.length) servers.set(name, { seen: Date.now(), files });
    else servers.delete(name);
    if (servers.size > 100) servers.delete(servers.keys().next().value);
    const wanted = files.filter(file => resend.has(file.gameId)).map(file => file.gameId);
    for (const id of wanted) resend.delete(id);
    return { resend: wanted };
  };
  const waiting = () => [...servers].flatMap(([server, entry]) =>
    entry.files.map(file => ({ ...file, server, seen: new Date(entry.seen).toISOString() })));
  const askAgain = id => {
    if (!waiting().some(file => file.gameId === id)) return false;
    resend.add(id);
    return true;
  };
  // The website has this replay now.
  const done = id => {
    drop(id);
    resend.delete(id);
    for (const entry of servers.values()) entry.files = entry.files.filter(file => file.gameId !== id);
  };

  return { heartbeat, append, have: sizeOf, read, chat, active, queueReport, waiting, askAgain, done };
};
