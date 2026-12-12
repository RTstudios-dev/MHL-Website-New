'use strict';
// PostgreSQL storage for game stats.
//
// The website keeps serving from memory and data.json. This module makes PostgreSQL the durable
// copy: incoming reports go to a disk queue and are written to the database in the background, so
// a request never waits for it and nothing is lost while it is down.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// The parts of data.json that are game stats.
const STATE_KEYS = [
  'playerStats', 'season2PlayerStats', 'modStatEventIds', 'season2ModStatEventIds',
  'trackedStatGames', 'trackedGameReports', 'trackedGameSequence', 'season2TrackedMatches',
  'unclassifiedTrackedGames', 'trackedStatsMigrationVersion', 'playerAchievementProgress',
];
const COUNTERS = ['goals', 'volley_goals', 'assists', 'saves', 'stick_saves', 'body_saves', 'passes', 'shots'];
const STAT_COUNTER = {
  save: 'saves', stickSave: 'stick_saves', bodySave: 'body_saves', pass: 'passes', shots: 'shots',
};
const SORTS = new Set(['goals', 'assists', 'saves', 'wins', 'games_played']);
const MIGRATIONS = path.join(__dirname, 'migrations');

const pickState = data => Object.fromEntries(
  STATE_KEYS.filter(key => data[key] !== undefined).map(key => [key, data[key]]));

const writeAtomically = (file, content) => {
  const temp = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, file);
};

const inTransaction = async (pool, work) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
};

const migrate = pool => inTransaction(pool, async db => {
  await db.query('SELECT pg_advisory_xact_lock(727274)');
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query('SELECT name FROM schema_migrations')).rows.map(row => row.name));
  for (const name of fs.readdirSync(MIGRATIONS).filter(file => file.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    await db.query(fs.readFileSync(path.join(MIGRATIONS, name), 'utf8'));
    await db.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
  }
});

// Adds one normalized report. Safe to run again: only events not seen before change any counter.
const recordReport = async (db, report) => {
  const events = report.events || [];
  const names = new Map();
  const teams = new Map();
  for (const player of report.players || []) {
    names.set(player.steamId, player.name || '');
    teams.set(player.steamId, player.team);
  }
  const ids = new Set(names.keys());
  for (const e of events) {
    for (const id of [e.steamId, e.scorerSteamId, e.assist1SteamId, e.assist2SteamId])
      if (id) ids.add(id);
  }

  // Sorted so that two writers lock the same rows in the same order.
  await db.query(`
    INSERT INTO players (steam_id, name)
    SELECT id, name FROM unnest($1::text[], $2::text[]) AS p(id, name)
    ON CONFLICT (steam_id) DO UPDATE SET
      name = CASE WHEN EXCLUDED.name <> '' THEN EXCLUDED.name ELSE players.name END,
      last_seen = now()`,
  [[...ids].sort(), [...ids].sort().map(id => names.get(id) || '')]);

  await db.query(`
    INSERT INTO matches (id, played_at, target, completed, blue_score, red_score)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (id) DO UPDATE SET
      played_at = COALESCE(matches.played_at, EXCLUDED.played_at),
      target = CASE WHEN matches.target = EXCLUDED.target THEN matches.target ELSE EXCLUDED.target END,
      completed = matches.completed OR EXCLUDED.completed,
      blue_score = CASE WHEN EXCLUDED.blue_score >= 0 THEN EXCLUDED.blue_score ELSE matches.blue_score END,
      red_score = CASE WHEN EXCLUDED.red_score >= 0 THEN EXCLUDED.red_score ELSE matches.red_score END`,
  [report.gameId, report.playedAt || null, report.target || 'pug', !!report.completed,
    report.blueScore ?? -1, report.redScore ?? -1]);

  const rows = events.map(e => ({
    event_id: e.eventId,
    type: e.type,
    steam_id: e.type === 'goal' ? e.scorerSteamId : e.steamId,
    assist1: e.assist1SteamId || null,
    assist2: e.assist2SteamId || null,
    amount: e.count || 1,
    occurred_at: e.occurredAt || null,
  }));
  const inserted = new Set((await db.query(`
    INSERT INTO match_events (event_id, match_id, type, steam_id, assist1_steam_id, assist2_steam_id, amount, occurred_at)
    SELECT event_id, $1, type, steam_id, assist1, assist2, amount, occurred_at
    FROM jsonb_to_recordset($2::jsonb) AS r(event_id text, type text, steam_id text, assist1 text,
      assist2 text, amount integer, occurred_at timestamptz)
    ON CONFLICT (event_id) DO NOTHING
    RETURNING event_id`, [report.gameId, JSON.stringify(rows)])).rows.map(row => row.event_id));

  const totals = new Map();
  const totalsFor = steamId => {
    if (!totals.has(steamId)) {
      totals.set(steamId, {
        steam_id: steamId, team: teams.get(steamId) || null, result: null, summary: null,
        ...Object.fromEntries(COUNTERS.map(key => [key, 0])),
      });
    }
    return totals.get(steamId);
  };
  for (const id of teams.keys()) totalsFor(id);
  for (const e of events) {
    if (!inserted.has(e.eventId)) continue;
    inserted.delete(e.eventId); // a repeat inside one report counts once
    if (e.type === 'goal') {
      totalsFor(e.scorerSteamId).goals += 1;
      if (e.volleyGoal) totalsFor(e.scorerSteamId).volley_goals += 1;
      for (const id of new Set([e.assist1SteamId, e.assist2SteamId]))
        if (id && id !== e.scorerSteamId) totalsFor(id).assists += 1;
    } else if (STAT_COUNTER[e.type]) {
      totalsFor(e.steamId)[STAT_COUNTER[e.type]] += e.count;
    } else if (e.type === 'statAdjustment') {
      totalsFor(e.steamId)[STAT_COUNTER[e.stat]] -= e.count;
    } else if (e.type === 'win' || e.type === 'loss') {
      totalsFor(e.steamId).result = e.type;
    } else if (e.type === 'game') {
      const { eventId, type, steamId, ...summary } = e;
      totalsFor(steamId).summary = summary;
    }
  }
  if (!totals.size) return;

  await db.query(`
    INSERT INTO match_players (match_id, steam_id, team, result, summary, ${COUNTERS.join(', ')})
    SELECT $1, steam_id, team, result, summary, ${COUNTERS.join(', ')}
    FROM jsonb_to_recordset($2::jsonb) AS r(steam_id text, team text, result text, summary jsonb,
      ${COUNTERS.map(key => key + ' integer').join(', ')})
    ORDER BY steam_id
    ON CONFLICT (match_id, steam_id) DO UPDATE SET
      team = COALESCE(EXCLUDED.team, match_players.team),
      result = COALESCE(EXCLUDED.result, match_players.result),
      summary = COALESCE(EXCLUDED.summary, match_players.summary),
      ${COUNTERS.map(key => `${key} = match_players.${key} + EXCLUDED.${key}`).join(', ')}`,
  [report.gameId, JSON.stringify([...totals.values()])]);
};

const saveState = (pool, { revision, state, steamIds }) => inTransaction(pool, async db => {
  await db.query(`
    INSERT INTO site_stats_state (id, revision, state) VALUES (1, $1, $2)
    ON CONFLICT (id) DO UPDATE SET revision = $1, state = $2, updated_at = now()`,
  [revision, JSON.stringify(state)]);

  const rows = [];
  for (const [season, key] of [['pug', 'playerStats'], ['season2', 'season2PlayerStats']]) {
    for (const [signupId, stats] of Object.entries(state[key] || {}))
      rows.push({ season_id: season, signup_id: signupId, steam_id: steamIds[signupId] || null, stats });
  }
  await db.query('DELETE FROM player_season_stats');
  await db.query(`
    INSERT INTO player_season_stats (season_id, signup_id, steam_id, stats)
    SELECT season_id, signup_id, steam_id, stats FROM jsonb_to_recordset($1::jsonb)
      AS r(season_id text, signup_id text, steam_id text, stats jsonb)`, [JSON.stringify(rows)]);
});

const loadState = async pool => {
  const { rows } = await pool.query('SELECT revision, state FROM site_stats_state WHERE id = 1');
  return rows.length ? { revision: Number(rows[0].revision), state: rows[0].state } : null;
};

const connect = connectionString => {
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 5000, statement_timeout: 30000 });
  pool.on('error', error => console.error('[stats-db] Idle connection failed: ' + error.message));
  return pool;
};

// Data the database will never accept, as opposed to the database being unavailable.
const isBadData = error => /^(22|23)/.test(String(error.code || ''));

const createStatsStore = ({ connectionString, queueDir, debounceMs = 3000, maxRetryMs = 60000 }) => {
  const pool = connect(connectionString);
  const failedDir = path.join(queueDir, 'failed');
  const revisionFile = path.join(queueDir, 'revision');
  fs.mkdirSync(failedDir, { recursive: true });

  let revision = Number(fs.existsSync(revisionFile) ? fs.readFileSync(revisionFile, 'utf8') : 0) || 0;
  const bootRevision = revision;
  let stateHash = '';
  let pendingState = null;
  let reconciled = false; // may we overwrite the database's copy?
  let restoreRefused = false;
  let started = false; // nothing is taken from the site before restore() has had its turn
  let ready = null;
  let timer = null;
  let flushing = null;
  let retryMs = debounceMs;
  let sequence = 0;
  let closed = false;

  const ensureReady = () => ready || (ready = migrate(pool).catch(error => { ready = null; throw error; }));

  const schedule = delay => {
    if (closed || timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, delay);
    timer.unref();
  };

  const saveRevision = () => writeAtomically(revisionFile, String(revision));
  const hasStats = state => ['playerStats', 'season2PlayerStats'].some(key => Object.keys(state[key] || {}).length)
    || (state.trackedStatGames || []).length > 0;

  // Called once before the site starts serving. Returns the stats to put back into data.json,
  // or null to keep what data.json has.
  const restore = async ({ localData = {}, overwriteFromJson = false } = {}) => {
    started = true;
    await ensureReady();
    const stored = await loadState(pool);
    reconciled = true;
    if (!stored || overwriteFromJson) return null;
    // data.json wins when it is at least as new, unless it has lost its stats altogether.
    const lost = !hasStats(localData) && hasStats(stored.state);
    if (stored.revision <= revision && !lost) return null;
    revision = stored.revision;
    saveRevision();
    stateHash = crypto.createHash('sha1').update(JSON.stringify(pickState(stored.state))).digest('hex');
    return stored.state;
  };

  // Queues reports for the history tables. Only disk access, so callers never wait for the database.
  const record = reports => {
    if (!reports.length) return;
    const name = `${Date.now()}-${String(sequence++).padStart(6, '0')}-${crypto.randomBytes(3).toString('hex')}.json`;
    writeAtomically(path.join(queueDir, name), JSON.stringify(reports));
    schedule(debounceMs);
  };

  // Notes the current stats after data.json has been written.
  const update = data => {
    if (!started) return;
    const state = pickState(data);
    const hash = crypto.createHash('sha1').update(JSON.stringify(state)).digest('hex');
    if (hash === stateHash) return;
    stateHash = hash;
    revision = Math.max(Date.now(), revision + 1);
    // Until the database has been seen, a restart must still be able to prefer its copy.
    if (reconciled) saveRevision();
    const steamIds = {};
    for (const signup of data.signups || []) {
      const id = String(signup.steamId || '') || (/\/profiles\/(\d{17})/.exec(signup.steam || '') || [])[1];
      if (/^\d{17}$/.test(id || '')) steamIds[signup.id] = id;
    }
    pendingState = { revision, state: JSON.parse(JSON.stringify(state)), steamIds };
    schedule(debounceMs);
  };

  const drain = async () => {
    await ensureReady();
    for (const name of fs.readdirSync(queueDir).filter(file => file.endsWith('.json')).sort()) {
      const file = path.join(queueDir, name);
      try {
        const reports = JSON.parse(fs.readFileSync(file, 'utf8'));
        await inTransaction(pool, async db => {
          for (const report of reports) await recordReport(db, report);
        });
        fs.unlinkSync(file);
      } catch (error) {
        if (!(error instanceof SyntaxError) && !isBadData(error)) throw error;
        console.error('[stats-db] Set aside a report the database rejected: ' + name + ': ' + error.message);
        fs.renameSync(file, path.join(failedDir, name));
      }
    }

    if (!pendingState) return;
    if (!reconciled) {
      // The database was unreachable at startup. If it is ahead of the data.json we started
      // from, writing now would destroy the newer stats.
      const stored = await loadState(pool);
      if (stored && stored.revision > bootRevision) {
        if (!restoreRefused)
          console.error('[stats-db] The database has newer stats than data.json had at startup. Restart to restore them.');
        restoreRefused = true;
        return;
      }
      reconciled = true;
      saveRevision();
    }
    const saving = pendingState;
    await saveState(pool, saving);
    if (pendingState === saving) pendingState = null;
  };

  const flush = () => flushing || (flushing = drain()
    .then(() => { retryMs = debounceMs; })
    .catch(error => {
      console.error(`[stats-db] Database unavailable, retrying in ${Math.round(retryMs / 1000)} s: ${error.message}`);
      schedule(retryMs);
      retryMs = Math.min(retryMs * 2, maxRetryMs);
    })
    .finally(() => { flushing = null; }));

  const leaderboard = async ({ season, sort, limit }) => (await pool.query(`
    SELECT signup_id, stats FROM player_season_stats
    WHERE season_id = $1 ORDER BY ${SORTS.has(sort) ? sort : 'goals'} DESC, signup_id LIMIT $2`,
  [season, limit])).rows;

  const playerSeasons = async signupId => (await pool.query(
    'SELECT season_id, stats FROM player_season_stats WHERE signup_id = $1', [signupId])).rows;

  const matches = async ({ limit, offset }) => (await pool.query(`
    SELECT id, played_at, target, completed, blue_score, red_score FROM matches
    ORDER BY played_at DESC NULLS LAST, id LIMIT $1 OFFSET $2`, [limit, offset])).rows;

  const match = async id => {
    const found = await pool.query(
      'SELECT id, played_at, target, completed, blue_score, red_score FROM matches WHERE id = $1', [id]);
    if (!found.rows.length) return null;
    const players = await pool.query(`
      SELECT m.steam_id, p.name, m.team, m.result, m.summary, ${COUNTERS.map(key => 'm.' + key).join(', ')}
      FROM match_players m JOIN players p USING (steam_id) WHERE m.match_id = $1 ORDER BY m.team, p.name`, [id]);
    const events = await pool.query(`
      SELECT type, steam_id, assist1_steam_id, assist2_steam_id, occurred_at, recorded_at
      FROM match_events WHERE match_id = $1 AND type = 'goal'
      ORDER BY COALESCE(occurred_at, recorded_at), event_id`, [id]);
    return { ...found.rows[0], players: players.rows, goals: events.rows };
  };

  const close = async () => {
    closed = true;
    clearTimeout(timer);
    timer = null;
    if (flushing) await flushing;
    await flush();
    await pool.end();
  };

  return { restore, record, update, flush, close, leaderboard, playerSeasons, matches, match };
};

module.exports = { STATE_KEYS, createStatsStore, connect, migrate, recordReport, saveState, loadState, inTransaction, pickState };
