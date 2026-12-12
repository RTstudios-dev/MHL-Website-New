'use strict';
// One-time import of the match history in an existing data.json into PostgreSQL.
//
//   DATABASE_URL=postgres://... node scripts/import-stats.js /path/to/data.json
//   (the backup downloaded from the admin page works too)
//
// Current season totals need no import: the site copies them to the database when it first
// starts with DATABASE_URL set. Safe to run more than once. It does not change the JSON file.

const fs = require('fs');
const { connect, migrate, recordReport, inTransaction } = require('../stats-db');

const STEAM_ID = /^\d{17}$/;
const profileId = signup => (/\/profiles\/(\d{17})/.exec(signup.steam || '') || [])[1] || signup.steamId;

const importData = async (pool, file) => {
  // Accepts data.json itself or the admin page's backup, which keeps it under "data".
  const data = file && file.data && !file.signups ? file.data : file;
  if (!data || !Array.isArray(data.signups))
    throw new Error('This is not a data.json or a site backup: it has no signups list.');
  await migrate(pool);
  const counts = { reports: 0, summaries: 0, skipped: 0 };

  // Games that still have their individual events.
  const reports = [];
  for (const match of data.season2TrackedMatches || [])
    reports.push(...(match.reports || (match.report ? [match.report] : [])));
  for (const game of data.unclassifiedTrackedGames || []) {
    reports.push({
      gameId: game.id, playedAt: game.playedAt, target: 'pug', completed: false,
      players: game.players || [], events: game.events || [],
    });
  }
  for (const report of reports) {
    try {
      await inTransaction(pool, db => recordReport(db, report));
      counts.reports++;
    } catch (error) {
      console.error(`Skipped game ${report.gameId}: ${error.message}`);
      counts.skipped++;
    }
  }

  // Older games that only kept totals per player. Never overwrites rows built from events.
  const steamIds = new Map((data.signups || []).map(signup => [signup.id, String(profileId(signup) || '')]));
  for (const game of data.trackedStatGames || []) {
    try {
      await inTransaction(pool, async db => {
        await db.query(`
          INSERT INTO matches (id, played_at, target, completed) VALUES ($1, $2, $3, true)
          ON CONFLICT (id) DO UPDATE SET completed = true`,
        [game.id, game.playedAt || null, ['season2', 'both'].includes(game.target) ? game.target : 'pug']);
        for (const [signupId, stats] of Object.entries(game.playerStats || {})) {
          const steamId = steamIds.get(signupId);
          if (!STEAM_ID.test(steamId || '')) continue;
          const {
            goals = 0, volleyGoals = 0, assists = 0, saves = 0, stickSaves = 0, bodySaves = 0,
            passes = 0, shots = 0, wins = 0, losses = 0, ...summary
          } = stats;
          await db.query('INSERT INTO players (steam_id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [steamId, (game.playerNames || {})[signupId] || '']);
          await db.query(`
            INSERT INTO match_players (match_id, steam_id, result, goals, volley_goals, assists, saves,
              stick_saves, body_saves, passes, shots, summary)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT DO NOTHING`,
          [game.id, steamId, wins ? 'win' : losses ? 'loss' : null, goals, volleyGoals, assists, saves,
            stickSaves, bodySaves, passes, shots, JSON.stringify(summary)]);
        }
      });
      counts.summaries++;
    } catch (error) {
      console.error(`Skipped game ${game.id}: ${error.message}`);
      counts.skipped++;
    }
  }
  return counts;
};

module.exports = { importData };

if (require.main === module) {
  const [file] = process.argv.slice(2);
  if (!file || !process.env.DATABASE_URL) {
    console.error('Usage: DATABASE_URL=postgres://... node scripts/import-stats.js <data.json>');
    process.exit(2);
  }
  const pool = connect(process.env.DATABASE_URL);
  importData(pool, JSON.parse(fs.readFileSync(file, 'utf8')))
    .then(counts => console.log(`Imported ${counts.reports} event report(s) and ${counts.summaries} game summaries; skipped ${counts.skipped}.`))
    .catch(error => { console.error('Import failed: ' + error.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
