// What /api/stats-import does with a server's pending file before anything is counted. The file holds
// every report since the server began and comes again whenever it changes, so all of this must be safe
// to repeat. It never touches the file itself.
//   - a report marked listOnly is put on the games list but not counted, as /api/mod/stats does
//   - every game goes on the games list (games.jsonl); a line that is already there is not written again
//   - a report that is not valid is skipped and logged; the others are imported
'use strict';

module.exports = function createStatsImport({ normalize, logGame, readGameLog, appendGameLog, gamesFinished = () => {}, warn = console.warn }) {
  let known = null; // the lines of games.jsonl without the time they were received
  const warned = new Set();
  const keyOf = line => {
    try { const { receivedAt, ...entry } = JSON.parse(line); return JSON.stringify(entry); } catch { return ''; }
  };
  const list = value => Array.isArray(value) ? value : [];

  // One line per game, not per report: a game is sent in about 14 reports, and /api/games reads every line.
  const listGames = reports => {
    if (!known) known = new Set(readGameLog().split('\n').map(keyOf));
    const games = new Map();
    for (const report of reports) {
      const game = games.get(report.gameId) || { gameId: report.gameId, playedAt: report.playedAt, completed: false, blueScore: -1, redScore: -1, players: [], names: [], events: [] };
      games.set(report.gameId, game);
      if (report.forfeit) game.forfeit = report.forfeit;
      if (report.completed === true || !game.completed) {
        if (report.blueScore >= 0) game.blueScore = report.blueScore;
        if (report.redScore >= 0) game.redScore = report.redScore;
      }
      game.completed = game.completed || report.completed === true;
      game.players.push(...list(report.players));
      game.names.push(...list(report.names));
      game.events.push(...list(report.events));
    }
    gamesFinished([...games.values()]);
    const lines = [];
    for (const game of [...games.values()].sort((a, b) => String(a.playedAt || '').localeCompare(String(b.playedAt || ''))))
      logGame(game, line => {
        const key = keyOf(line);
        if (!known.has(key)) lines.push([key, line]);
      });
    if (!lines.length) return;
    appendGameLog(lines.map(([, line]) => line).join(''));
    for (const [key] of lines) known.add(key);
  };

  // The same answer as normalizeStatsReports, plus "note": what was skipped, for the import log.
  return rawReports => {
    if (!Array.isArray(rawReports) || rawReports.length > 10_000) return normalize(rawReports);
    const count = [], games = [], skipped = [];
    for (const [index, report] of rawReports.entries()) {
      const { error } = normalize([report]);
      // A report without events is fine next to others; it can still carry a final score.
      if (error && error !== 'The stats payload contains no events.') {
        const id = String((report && report.gameId) || 'no game ID').replace(/[^\w.:-]/g, '?').slice(0, 60);
        skipped.push(`report ${index + 1} (${id}): ${error}`);
        continue;
      }
      games.push(report);
      if (report.listOnly !== true) count.push(report);
    }
    for (const text of skipped) {
      if (warned.has(text)) continue;
      if (warned.size > 1000) warned.clear();
      warned.add(text);
      warn('[stats-import] Skipped ' + text);
    }
    if (rawReports.length && !games.length) return { error: 'No valid report in the file. ' + skipped[0] };
    try { listGames(games); } catch (error) {
      known = null;
      console.error('[games] Could not list the imported games:', error.message); // the stats still count; tried again with the next file
    }
    const normalized = count.some(report => report.events.length) ? normalize(count) : { reports: [] };
    if (normalized.error) return normalized;
    return { ...normalized, note: skipped.length ? `Skipped ${skipped.length} invalid: ${skipped.join('; ')}` : '' };
  };
};
