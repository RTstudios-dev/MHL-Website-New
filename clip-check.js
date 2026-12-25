// Looks into an MP4: is it one like the viewer makes? One H.264 track, 5 to 30 seconds, nothing else in it.
// Returns { seconds, width, height } or null. It never throws.
'use strict';
const TOP = new Set(['ftyp', 'moov', 'mdat', 'free']);

const boxes = (b, from, to) => {
  const list = [];
  for (let at = from; at < to;) {
    if (at + 8 > to) return null;
    const size = b.readUInt32BE(at);
    if (size < 8 || at + size > to) return null;
    list.push({ name: b.toString('latin1', at + 4, at + 8), from: at + 8, to: at + size });
    at += size;
  }
  return list;
};
module.exports = b => {
  try {
    const top = boxes(b, 0, b.length), inside = (box, name, skip = 0) => boxes(b, box.from + skip, box.to).filter(x => x.name === name), one = (list) => { if (list.length !== 1) throw new Error('not one'); return list[0]; };
    if (!top || top[0].name !== 'ftyp' || top.some(x => !TOP.has(x.name))) return null;
    one(top.filter(x => x.name === 'mdat'));
    const moov = one(top.filter(x => x.name === 'moov')), head = one(inside(moov, 'mvhd')), track = one(inside(moov, 'trak'));
    if (b[head.from] !== 0) return null;
    const mdia = one(inside(track, 'mdia')), stbl = one(inside(one(inside(mdia, 'minf')), 'stbl')), entry = one(boxes(b, one(inside(stbl, 'stsd')).from + 8, one(inside(stbl, 'stsd')).to));
    if (entry.name !== 'avc1') return null;
    const seconds = b.readUInt32BE(head.from + 16) / b.readUInt32BE(head.from + 12), width = b.readUInt16BE(entry.from + 24), height = b.readUInt16BE(entry.from + 26);
    return seconds >= 4.9 && seconds <= 30.1 && width >= 320 && width <= 1920 && height >= 180 && height <= 1920 ? { seconds, width, height } : null;
  } catch { return null; }
};
