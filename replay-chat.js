// The public chat in recordings. The mod writes it as blocks of their own (type 2, Replay/Format/MhlrFile.cs) after the
// block of play they belong to. What visitors can download never has them: a finished file is split when it arrives, into
// <id>.mhlr and <id>.chat.json, and a live game is sent without them. The chat has its own address, so what staff
// hide is gone at once, also for somebody whose browser kept the recording.
// chat-hidden.json in the replay folder: { "<id>": { all: the whole game, messages: [their numbers] } }
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const CHAT = 2, MAX_BLOCK = 1024 * 1024, MAX_MESSAGES = 5000;
const TEAMS = { 1: 'blue', 2: 'red' };
// Nothing that could break a line or turn the reading direction round. The rest is up to the page, which shows it as text.
const clean = (text, most) => [...text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ').trim()].slice(0, most).join('');

// One block to messages. A damaged one has none.
const decode = (packed, startMs) => {
  try {
    const raw = zlib.gunzipSync(packed, { maxOutputLength: MAX_BLOCK }), list = [];
    let at = 0;
    const uint = () => { let v = 0, scale = 1; for (let i = 0; i < 10; i++) { const b = raw[at++]; if (b === undefined) throw new Error('ends early'); v += (b & 0x7f) * scale; if (b < 0x80) return v; scale *= 128; } throw new Error('damaged'); };
    const int = () => { const v = uint(); return v % 2 ? -(v + 1) / 2 : v / 2; };
    const string = () => { const size = uint(); if (at + size > raw.length) throw new Error('ends early'); at += size; return raw.toString('utf8', at - size, at); };
    for (let left = Math.min(uint(), MAX_MESSAGES); left > 0; left--) {
      const m = { n: uint(), ms: startMs + int(), team: TEAMS[int()] || '', number: int(), name: clean(string(), 32), text: clean(string(), 128) };
      if (m.text) list.push(m);
    }
    return list;
  } catch { return []; }
};

const readAt = (handle, at, length) => { const b = Buffer.alloc(length); return fs.readSync(handle, b, 0, length, at) === length ? b : null; };

// Takes the chat out of a finished recording. Returns its messages, or null when it has none; then the file stays as it is.
const split = file => {
  const handle = fs.openSync(file, 'r');
  let kept = null;
  try {
    const size = fs.fstatSync(handle).size, first = readAt(handle, 0, 10);
    if (!first) return null;
    const blocks = [];
    let at = 10 + first.readInt32LE(6);
    for (let head; at + 13 <= size && (head = readAt(handle, at, 13)); at += 13 + head.readInt32LE(1)) {
      if (head.readInt32LE(1) < 0 || at + 13 + head.readInt32LE(1) > size) break;
      blocks.push({ type: head[0], at, size: 13 + head.readInt32LE(1), start: head.readInt32LE(5) });
    }
    const chats = blocks.filter(block => block.type === CHAT);
    if (!chats.length) return null;
    const messages = chats.flatMap(block => block.size > MAX_BLOCK ? [] : decode(readAt(handle, block.at + 13, block.size - 13), block.start)).slice(0, MAX_MESSAGES);
    kept = file + '.new';
    const out = fs.openSync(kept, 'w');
    try {
      const copy = (from, to) => { while (from < to) { const part = readAt(handle, from, Math.min(1 << 20, to - from)); if (!part) throw new Error('The replay could not be read.'); fs.writeSync(out, part); from += part.length; } };
      let from = 0;
      for (const chat of chats) { copy(from, chat.at); from = chat.at + chat.size; }
      copy(from, size);
    } finally { fs.closeSync(out); }
    fs.renameSync(kept, file);
    return messages;
  } catch (error) { if (kept) fs.rmSync(kept, { force: true }); throw error; } finally { fs.closeSync(handle); }
};

// What staff have hidden.
const createHidden = folder => {
  const file = path.join(folder, 'chat-hidden.json');
  let known = null;
  const all = () => {
    if (known) return known;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return known = {}; throw error; }
    return known = JSON.parse(text); // unreadable: an error, so that nothing hidden is shown by mistake
  };
  return {
    of: id => { const h = Object.hasOwn(all(), id) ? all()[id] : {}; return { all: !!h.all, messages: new Set(h.messages || []) }; },
    // message: its number, or null for the chat of the whole game. The single ones stay hidden when the game is shown again.
    set(id, message, hidden) {
      const now = this.of(id);
      if (message === null) now.all = hidden; else if (hidden) now.messages.add(message); else now.messages.delete(message);
      const next = { ...all() };
      if (now.all || now.messages.size) next[id] = { all: now.all, messages: [...now.messages] }; else delete next[id];
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(file + '.new', JSON.stringify(next));
      fs.renameSync(file + '.new', file);
      known = next;
    },
  };
};

module.exports = { CHAT, decode, split, createHidden };
