// Reads the mod's .mhlr replay files (Replay/Format/MhlrFile.cs) in the browser or in Node 18+.
// Layout: "MHLR", u16 version, i32 header length, header; then chunks of
// u8 type, i32 payload length, i32 start ms, i32 end ms, gzip payload.
(function (root) {
  'use strict';
  const VERSION = 1, DATA_CHUNK = 1, MAX_ITEMS = 1_000_000, MAX_GAP_MS = 500;
  const BODY = 1, STICK = 2, PUCK = 3;
  const POSITION_SCALE = 512, ROTATION_SCALE = 4095;
  const utf8 = new TextDecoder();

  class Reader {
    constructor(bytes) { this.b = bytes; this.i = 0; }
    byte() {
      if (this.i >= this.b.length) throw new Error('Replay ends early.');
      return this.b[this.i++];
    }
    take(n) {
      if (n < 0 || this.i + n > this.b.length) throw new Error('Replay ends early.');
      const part = this.b.subarray(this.i, this.i + n);
      this.i += n;
      return part;
    }
    // LEB128. Multiplication, not shifts: values go past 32 bits.
    uint() {
      let v = 0, scale = 1;
      for (let i = 0; i < 10; i++) {
        const b = this.byte();
        v += (b & 0x7f) * scale;
        if (b < 0x80) return v;
        scale *= 128;
      }
      throw new Error('Damaged number in replay.');
    }
    int() { const v = this.uint(); return v % 2 ? -(v + 1) / 2 : v / 2; }
    count() {
      const v = this.uint();
      if (v > MAX_ITEMS) throw new Error('Damaged count in replay.');
      return v;
    }
    // .NET BinaryWriter strings and numbers, used in the file header.
    netString() { return utf8.decode(this.take(this.uint())); }
    string() { return utf8.decode(this.take(this.count())); }
    view(n) { const p = this.take(n); return new DataView(p.buffer, p.byteOffset, n); }
    u16() { return this.view(2).getUint16(0, true); }
    i32() { return this.view(4).getInt32(0, true); }
    i64() { return Number(this.view(8).getBigInt64(0, true)); }
  }

  async function gunzip(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function column(r, length) {
    const second = r.byte() === 2;
    const values = new Int32Array(length);
    let previous = 0, step = 0;
    for (let i = 0; i < length; i++) {
      let d = r.int();
      if (second) d += step;
      previous += d;
      step = d;
      values[i] = previous;
    }
    return values;
  }

  function decodeChunk(raw, startMs) {
    const r = new Reader(raw);
    const chunk = { ms: [], players: [], events: [], tracks: [] };
    const frames = r.count();
    if (frames > 0) chunk.ms.push(startMs);
    for (let i = 1; i < frames; i++) chunk.ms.push(chunk.ms[i - 1] + r.int());

    for (let i = r.count(); i > 0; i--) {
      const player = {
        clientId: r.uint(), team: r.int(), role: r.int(), handedness: r.int(), number: r.int(),
        name: r.string(), idHash: r.string(),
      };
      for (let c = r.count(); c > 0; c--) r.int(); // cosmetics, not drawn here
      chunk.players.push(player);
    }
    for (let i = r.count(); i > 0; i--) {
      const event = { frame: r.count(), kind: r.byte(), data: [] };
      for (let d = r.count(); d > 0; d--) event.data.push(r.int());
      chunk.events.push(event);
    }
    for (let i = r.count(); i > 0; i--) {
      const track = { kind: r.byte(), key: r.count(), player: r.int(), first: r.count(), length: r.count() };
      track.channels = r.byte();
      const needed = track.kind === BODY ? 11 : 7;
      if (track.channels < needed || track.first + track.length > frames
          || track.player >= chunk.players.length || (track.kind !== PUCK && track.player < 0))
        throw new Error('Damaged replay track.');
      chunk.tracks.push(track);
    }
    for (const track of chunk.tracks) {
      track.columns = [];
      for (let c = 0; c < track.channels; c++) track.columns.push(column(r, track.length));
    }
    return chunk;
  }

  // One object's life joined across chunks, and the game state over time. Chunks can be added as
  // they arrive (live view), without going through the earlier ones again.
  function assembler(header) {
    const segments = [], states = [], goals = [];
    const open = new Map();
    let duration = 0;
    const add = chunk => {
      if (chunk.ms.length) duration = Math.max(duration, chunk.ms[chunk.ms.length - 1]);
      for (const t of chunk.tracks) {
        if (!t.length) continue;
        const startMs = chunk.ms[t.first];
        const player = t.player >= 0 ? chunk.players[t.player] : null;
        let s = open.get(t.key);
        if (!s || s.kind !== t.kind || startMs - s.ms[s.ms.length - 1] > MAX_GAP_MS
            || (player && s.player && (player.team !== s.player.team || player.role !== s.player.role))) {
          s = { kind: t.kind, key: t.key, player, ms: [], values: [] };
          open.set(t.key, s);
          segments.push(s);
        }
        for (let i = 0; i < t.length; i++) {
          s.ms.push(chunk.ms[t.first + i]);
          s.values.push(t.columns.map(c => c[i]));
        }
      }
      const names = new Map(chunk.players.map(p => [p.clientId, p.name]));
      for (const e of chunk.events) {
        const at = chunk.ms[Math.min(e.frame, chunk.ms.length - 1)];
        if (e.kind === 1) {
          const [phase, period, blue, red, overtime, clock] = e.data;
          states.push({ ms: at, phase, period, blue, red, overtime: !!overtime, clock });
        } else if (e.kind === 2) {
          const [team, scorer, assist, assist2] = e.data;
          const who = id => (id ? names.get(id - 1) || '' : '');
          goals.push({ ms: at, team, scorer: who(scorer), assists: [who(assist), who(assist2)].filter(Boolean) });
        }
      }
    };
    // A goal is where a score goes up. The game announces each goal twice, so the names come from
    // the first announcement near that moment.
    const result = () => {
    const markers = [];
    let blue = 0, red = 0;
    for (const state of states) {
      for (const [team, value, before] of [['blue', state.blue, blue], ['red', state.red, red]]) {
        if (value <= before) continue;
        const near = goals.find(g => Math.abs(g.ms - state.ms) < 2000);
        markers.push({ ms: near ? Math.min(near.ms, state.ms) : state.ms, team,
          scorer: near ? near.scorer : '', assists: near ? near.assists : [], blue: state.blue, red: state.red });
      }
      blue = state.blue;
      red = state.red;
    }
    return { header, duration, segments, states, goals: markers };
    };
    return { add, result };
  }

  // The file header, and the reader left at the first chunk.
  function readHeader(r) {
    if (utf8.decode(r.take(4)) !== 'MHLR') throw new Error('Not an .mhlr replay.');
    const version = r.u16();
    if (version !== VERSION) throw new Error('Replay format ' + version + ' is not supported.');
    const length = r.i32();
    if (length < 0 || length > 65536) throw new Error('Damaged replay header.');
    const h = new Reader(r.take(length));
    return { gameBuild: h.i32(), modVersion: h.netString(), recordedUnixMs: h.i64(), rate: h.i32(), rink: h.netString() };
  }

  async function readChunks(r, add) {
    while (r.b.length - r.i >= 13) {
      const type = r.byte(), size = r.i32(), startMs = r.i32();
      r.i32(); // end ms
      if (size < 0 || size > r.b.length - r.i) break; // cut off while being written
      const packed = r.take(size);
      if (type === DATA_CHUNK) add(decodeChunk(await gunzip(packed), startMs));
    }
  }

  // Takes a replay in parts: first the header with some chunks, then whole chunks. push() resolves
  // to everything received so far.
  function createReader() {
    let whole = null;
    return {
      async push(buffer) {
        const r = new Reader(new Uint8Array(buffer));
        if (!whole) whole = assembler(readHeader(r));
        await readChunks(r, whole.add);
        return whole.result();
      },
    };
  }

  const read = buffer => createReader().push(buffer);

  // Position and rotation of a segment at a time, or null when the object is not there.
  function poseAt(segment, ms, out) {
    const times = segment.ms;
    if (ms < times[0] || ms > times[times.length - 1] + 60) return null;
    let low = 0, high = times.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (times[middle] <= ms) low = middle; else high = middle - 1;
    }
    const a = segment.values[low];
    const b = segment.values[Math.min(low + 1, times.length - 1)];
    const span = times[Math.min(low + 1, times.length - 1)] - times[low];
    const f = span > 0 && span < MAX_GAP_MS ? Math.min(1, (ms - times[low]) / span) : 0;
    // A jump of several metres between samples is a respawn, not motion.
    const jump = Math.hypot(b[0] - a[0], b[2] - a[2]) > 4 * POSITION_SCALE;
    const mix = i => a[i] + (b[i] - a[i]) * (jump ? 0 : f);
    for (let i = 0; i < 3; i++) out.position[i] = mix(i) / POSITION_SCALE;
    let norm = 0;
    for (let i = 0; i < 4; i++) {
      out.rotation[i] = mix(3 + i) / ROTATION_SCALE;
      norm += out.rotation[i] * out.rotation[i];
    }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < 4; i++) out.rotation[i] /= norm;
    return out;
  }

  const api = { read, createReader, poseAt, BODY, STICK, PUCK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MHLR = api;
})(typeof window === 'undefined' ? globalThis : window);
