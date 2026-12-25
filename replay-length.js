// How long a replay is, from the time stamps in front of its blocks. Only those few bytes are read, never the
// recording itself.
'use strict';
const fs = require('node:fs');

module.exports = function replaySeconds(file) {
  let handle;
  try {
    handle = fs.openSync(file, 'r');
    const size = fs.fstatSync(handle).size;
    const bytes = (at, length) => {
      const buffer = Buffer.alloc(length);
      return at + length <= size && fs.readSync(handle, buffer, 0, length, at) === length ? buffer : null;
    };
    const first = bytes(0, 10);
    if (!first || first.toString('latin1', 0, 4) !== 'MHLR' || first.readInt32LE(6) < 0) return null;
    let at = 10 + first.readInt32LE(6), reached = 0;
    for (let block; (block = bytes(at, 13)) && block.readInt32LE(1) >= 0 && at + 13 + block.readInt32LE(1) <= size; at += 13 + block.readInt32LE(1))
      reached = Math.max(reached, block.readInt32LE(9));
    return reached > 0 ? Math.round(reached / 1000) : null;
  } catch { return null; } finally { if (handle !== undefined) fs.closeSync(handle); }
};
