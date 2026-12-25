// One finished game. Shows only what was measured: a stat nobody recorded is left out, never shown as 0.
(async () => {
  const box = document.getElementById('match');
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
  const say = (title, text) => { box.innerHTML = `<div class="empty"><b>${title}</b>${text}</div>`; };
  const id = new URLSearchParams(location.search).get('id') || '';
  let game;
  try {
    const response = await fetch('/api/matches/' + encodeURIComponent(id));
    if (response.status === 404) return say('Game not found', 'It is not in the match history.');
    if (!response.ok) throw new Error(response.status);
    game = await response.json();
  } catch { return say('Could not load the game', 'Check your connection and reload the page.'); }

  const title = game.pugNumber ? 'PUG #' + game.pugNumber : game.season2 ? 'Season 2 game' : game.blue ? 'League game' : 'PUG';
  const team = which => game[which] ? game[which].name : which === 'blue' ? 'Blue' : 'Red';
  const date = new Date(game.playedAt);
  const facts = [isNaN(date) ? '' : date.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }), game.season2 && game.pugNumber ? 'Season 2' : '', game.forfeit ? `${team(game.forfeit.toLowerCase())} forfeited` : ''].filter(Boolean);
  document.title = `${title}: ${team('blue')} ${game.blueScore} : ${game.redScore} ${team('red')} | MHL`;
  box.style.setProperty('--blue', color(game.blue && game.blue.color, '#2f6fd0'));
  box.style.setProperty('--red', color(game.red && game.red.color, '#cf3b32'));

  const side = which => {
    const own = game[which + 'Score'], other = game[which === 'blue' ? 'redScore' : 'blueScore'], logo = game[which] && game[which].logo;
    return `<div class="mp-team ${which}">${logo ? `<img src="${esc(logo)}" alt="">` : ''}<h2>${esc(team(which))}</h2><small>${own > other ? 'Win' : own < other ? 'Loss' : 'Tie'}</small></div>`;
  };
  const head = `<header class="mp-head"><h1>${esc(title)}</h1><p>${facts.map(esc).join(' · ')}</p></header>
    <div class="mp-score">${side('blue')}<strong aria-label="Final score ${game.blueScore} to ${game.redScore}">${game.blueScore}<i>:</i>${game.redScore}<small>Final score</small></strong>${side('red')}</div>
    ${game.replay ? `<p class="mp-watch"><a class="btn" href="/replays?id=${encodeURIComponent(game.id)}">Watch 3D replay</a></p>`
      : '<p class="mp-note">There is no 3D replay of this game. Games played before replays were added have none.</p>'}`;

  // ---------- team bars ----------
  const shown = (value, percent) => percent ? value.toFixed(1) + '%' : String(value);
  const bars = game.teamStats.length > 1 ? `<section class="mp-block"><h2>Team stats</h2><dl class="mp-bars">${game.teamStats.map(({ label, blue, red, percent }) => {
    const sum = blue + red, share = sum ? blue / sum * 100 : 50;
    return `<div><dd class="${blue > red ? 'lead' : ''}">${shown(blue, percent)}</dd><dt>${esc(label)}</dt><dd class="${red > blue ? 'lead' : ''}">${shown(red, percent)}</dd>
      <span class="mp-bar${sum ? '' : ' none'}" aria-hidden="true"><i style="width:${share}%"></i></span></div>`;
  }).join('')}</dl></section>` : '';

  // ---------- line-ups ----------
  const clock = seconds => Math.floor(seconds / 60) + ':' + String(Math.round(seconds) % 60).padStart(2, '0');
  const COLUMNS = [['goals', 'G', 'Goals'], ['assists', 'A', 'Assists'], ['points', 'P', 'Points'], ['shots', 'SOG', 'Shots on goal'], ['passes', 'PAS', 'Passes'], ['hits', 'HIT', 'Hits'], ['blocks', 'BLK', 'Blocked shots'],
    ['takeaways', 'TA', 'Takeaways'], ['giveaways', 'GV', 'Giveaways'], ['faceoffs', 'FO', 'Faceoffs won'], ['saves', 'SV', 'Saves'], ['savePercent', 'SV%', 'Save percentage'], ['goalsAgainst', 'GA', 'Goals against'], ['seconds', 'TOI', 'Time on ice']];
  const GOALIE_ONLY = new Set(['saves', 'savePercent', 'goalsAgainst']);
  const value = (player, key) => {
    if (GOALIE_ONLY.has(key) && !player.goalie) return undefined;
    if (key === 'points') return player.goals === undefined || player.assists === undefined ? undefined : player.goals + player.assists;
    return player[key];
  };
  const columns = COLUMNS.filter(([key]) => game.players.some(player => value(player, key) !== undefined));
  const cell = (player, key) => {
    const v = value(player, key);
    if (v === undefined) return '<td class="none"><span aria-label="not recorded">–</span></td>';
    return `<td${v ? '' : ' class="zero"'}>${key === 'savePercent' ? v.toFixed(1) + '%' : key === 'seconds' ? clock(v) : v}</td>`;
  };
  const lineUp = which => {
    const players = game.players.filter(player => player.team.toLowerCase() === which).sort((a, b) => (a.goalie ? 1 : 0) - (b.goalie ? 1 : 0) || (value(b, 'points') || 0) - (value(a, 'points') || 0));
    if (!players.length) return `<section class="mp-block mp-lineup ${which}"><h2>${esc(team(which))}</h2><p class="mp-note">The line-up was not recorded.</p></section>`;
    if (!columns.length) return `<section class="mp-block mp-lineup ${which}"><h2>${esc(team(which))}</h2><ul>${players.map(player => `<li>${MHL.playerLink(player.name, player.profile)}</li>`).join('')}</ul></section>`;
    return `<section class="mp-block mp-lineup ${which}"><h2>${esc(team(which))}</h2><div class="mp-scroll" tabindex="0" role="region" aria-label="Stats of ${esc(team(which))}"><table>
      <thead><tr><th scope="col">Player</th>${columns.map(([, short, long]) => `<th scope="col"><abbr title="${long}">${short}</abbr></th>`).join('')}</tr></thead>
      <tbody>${players.map(player => `<tr><th scope="row"><span>${MHL.playerLink(player.name, player.profile)}</span>${player.goalie ? '<small>Goalie</small>' : ''}</th>${columns.map(([key]) => cell(player, key)).join('')}</tr>`).join('')}</tbody></table></div></section>`;
  };
  const missing = game.doubtful ? 'The player stats of this game do not match its final score, so they are not shown.'
    : !game.hasStats ? 'There are no player stats for this game.' : '';
  box.innerHTML = head + (missing ? `<p class="mp-note">${missing}</p>` : '') + bars + `<div class="mp-lineups">${lineUp('blue')}${lineUp('red')}</div>`
    + (columns.length ? `<p class="mp-key">${columns.map(([, short, long]) => `<span><b>${short}</b> ${long}</span>`).join('')}<span><b>–</b> not recorded</span></p>` : '');
  // The shot map comes from its own file, so nothing in it can hold up or break the page above.
  import('/match-maps.js').then(maps => maps.showShots(document.getElementById('shotMap'), game)).catch(error => console.error('[shot map]', error));
})();
