'use strict';
// Needs a throwaway PostgreSQL; the public schema of that database is dropped.
//   TEST_DATABASE_URL=postgres://... npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { createStatsStore, connect } = require('../stats-db');
const { importData } = require('../scripts/import-stats');

const URL_ = process.env.TEST_DATABASE_URL;
const options = { skip: URL_ ? false : 'TEST_DATABASE_URL is not set' };
const ALICE = '76561198000000001';
const BOB = '76561198000000002';
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mhl-stats-'));
let pool;

before(async () => {
  if (!URL_) return;
  pool = connect(URL_);
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
});
after(async () => { if (pool) await pool.end(); });

const report = (gameId, extra = {}) => ({
  gameId, playedAt: '2026-12-12T10:00:00.000Z', target: 'pug', completed: false,
  blueScore: -1, redScore: -1,
  players: [{ steamId: ALICE, team: 'Blue', name: 'Alice' }, { steamId: BOB, team: 'Red', name: 'Bob' }],
  events: [
    { eventId: `${gameId}:goal:1`, type: 'goal', scorerSteamId: ALICE, assist1SteamId: BOB, assist2SteamId: '', volleyGoal: true, occurredAt: '2026-12-12T10:01:02.000Z' },
    { eventId: `${gameId}:save:1`, type: 'save', steamId: BOB, count: 3 },
  ],
  ...extra,
});

const rowFor = async (gameId, steamId) => (await pool.query(
  'SELECT * FROM match_players WHERE match_id = $1 AND steam_id = $2', [gameId, steamId])).rows[0];

test('a report sent twice is counted once', options, async () => {
  const store = createStatsStore({ connectionString: URL_, queueDir: temp() });
  await store.restore();
  store.record([report('g1')]);
  store.record([report('g1', { completed: true, blueScore: 2, redScore: 1 })]);
  await store.flush();

  assert.equal((await rowFor('g1', ALICE)).goals, 1);
  assert.equal((await rowFor('g1', ALICE)).volley_goals, 1);
  assert.equal((await rowFor('g1', BOB)).assists, 1);
  assert.equal((await rowFor('g1', BOB)).saves, 3);
  const found = await store.match('g1');
  assert.equal(found.completed, true);
  assert.equal(found.blue_score, 2);
  assert.equal(found.goals[0].occurred_at.toISOString(), '2026-12-12T10:01:02.000Z');
  await store.close();
});

test('reports wait on disk while the database is down', options, async () => {
  const queueDir = temp();
  const offline = createStatsStore({ connectionString: 'postgres://mhl:x@127.0.0.1:1/mhl', queueDir });
  await assert.rejects(offline.restore());
  offline.record([report('g2')]);
  await offline.close();
  assert.equal(fs.readdirSync(queueDir).filter(name => name.endsWith('.json')).length, 1);

  const online = createStatsStore({ connectionString: URL_, queueDir });
  await online.flush();
  assert.equal((await rowFor('g2', ALICE)).goals, 1);
  assert.equal(fs.readdirSync(queueDir).filter(name => name.endsWith('.json')).length, 0);
  await online.close();
});

test('a report the database refuses does not block the next one', options, async () => {
  const queueDir = temp();
  const store = createStatsStore({ connectionString: URL_, queueDir });
  await store.restore();
  store.record([report('bad', { players: [{ steamId: 'nope', team: 'Blue' }], events: [] })]);
  store.record([report('g3')]);
  await store.flush();
  assert.equal((await rowFor('g3', ALICE)).goals, 1);
  assert.equal(fs.readdirSync(path.join(queueDir, 'failed')).length, 1);
  await store.close();
});

test('lost stats come back from the database, newer local ones are kept', options, async () => {
  await pool.query('DELETE FROM site_stats_state');
  const queueDir = temp();
  const local = { signups: [{ id: 's1', steamId: ALICE }], playerStats: { s1: { goals: 4 } } };
  const first = createStatsStore({ connectionString: URL_, queueDir });
  assert.equal(await first.restore({ localData: local }), null);
  first.update(local);
  await first.close();
  const row = (await pool.query("SELECT * FROM player_season_stats WHERE signup_id = 's1'")).rows[0];
  assert.equal(row.goals, 4);
  assert.equal(row.steam_id, ALICE);

  const same = createStatsStore({ connectionString: URL_, queueDir });
  assert.equal(await same.restore({ localData: local }), null);
  await same.close();

  const lostDisk = createStatsStore({ connectionString: URL_, queueDir: temp() });
  assert.deepEqual((await lostDisk.restore({ localData: { playerStats: {} } })).playerStats, local.playerStats);
  await lostDisk.close();
});

test('history import keeps event-based rows and is repeatable', options, async () => {
  const data = {
    signups: [{ id: 's1', steamId: ALICE }],
    unclassifiedTrackedGames: [{ id: 'h1', events: report('h1').events, players: report('h1').players }],
    trackedStatGames: [{ id: 'h2', playerStats: { s1: { goals: 2, wins: 1, hits: 5 } }, playerNames: { s1: 'Alice' } }],
  };
  await importData(pool, data);
  await importData(pool, { data, assets: [] }); // the admin backup's shape
  await assert.rejects(importData(pool, { assets: [] }), /no signups list/);
  assert.equal((await rowFor('h1', ALICE)).goals, 1);
  assert.equal((await rowFor('h2', ALICE)).goals, 2);
  assert.equal((await rowFor('h2', ALICE)).result, 'win');
});

const freePort = () => new Promise(resolve => {
  const server = net.createServer().listen(0, () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});
const until = async check => {
  for (let i = 0; i < 100; i++) {
    const value = await check().catch(() => null);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Timed out');
};

test('the site stores a mod upload and serves it back without Steam IDs', options, async () => {
  await pool.query('DELETE FROM site_stats_state');
  const port = await freePort();
  const dataDir = temp();
  fs.copyFileSync(path.join(__dirname, '..', 'data.json'), path.join(dataDir, 'data.json'));
  const key = crypto.randomBytes(32).toString('hex');
  const password = crypto.randomBytes(16).toString('hex');
  const server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, DATABASE_URL: URL_, MHL_MOD_API_KEY: key, ADMIN_PASSWORD: password },
    stdio: 'ignore',
  });
  try {
    const base = `http://localhost:${port}`;
    await until(async () => (await fetch(base + '/healthz')).ok);
    const upload = await fetch(base + '/api/mod/stats', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(report('live1', { players: [] })),
    });
    assert.equal(upload.status, 200);

    const board = await until(async () => {
      const body = await (await fetch(base + '/api/stats/leaderboard')).json();
      return body.players && body.players.length ? body : null;
    });
    assert.equal(board.players.find(p => p.name && p.stats.goals === 1).stats.volleyGoals, 1);
    assert.ok(!JSON.stringify(board).includes(ALICE));
    assert.equal((await fetch(base + '/api/stats/matches')).status, 401);
    assert.equal((await until(() => rowFor('live1', ALICE))).goals, 1);
  } finally {
    server.kill();
  }
});
