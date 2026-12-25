// Match History on /replays: finished games, newest first, 20 at a time, with a search.
(() => {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
  const when = value => {
    const date = new Date(value);
    return isNaN(date) ? '' : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + date.toLocaleTimeString(undefined, { timeStyle: 'short' });
  };
  const nameOf = game => game.pugNumber ? 'PUG #' + game.pugNumber : game.season2 ? 'Season 2' : game.blue ? 'League game' : 'PUG';
  const side = (game, which) => {
    const team = game[which], own = game[which + 'Score'], other = game[which === 'blue' ? 'redScore' : 'blueScore'], players = game[which + 'Players'], profiles = game[which + 'Profiles'] || [];
    return `<div class="mh-side${own > other ? ' won' : ''}"><h4>${esc(team ? team.name : which === 'blue' ? 'Blue' : 'Red')}</h4>
      ${players.length ? `<ul>${players.map((name, i) => `<li>${MHL.playerLink(name, profiles[i])}</li>`).join('')}</ul>` : '<p>Line-up not recorded</p>'}</div>`;
  };
  const card = game => {
    const name = nameOf(game), id = encodeURIComponent(game.id), note = [game.pugNumber && game.season2 ? 'Season 2' : '', game.forfeit ? 'Forfeit' : ''].filter(Boolean).join(' · ');
    return `<li class="mh-card" style="--blue:${color(game.blue && game.blue.color, '#2f6fd0')};--red:${color(game.red && game.red.color, '#cf3b32')}">
      <header><b>${esc(name)}</b><time datetime="${esc(game.playedAt)}">${esc(when(game.playedAt))}</time>${note ? `<em>${note}</em>` : ''}</header>
      <div class="mh-game">${side(game, 'blue')}<strong aria-label="Final score ${game.blueScore} to ${game.redScore}">${game.blueScore}<i>:</i>${game.redScore}</strong>${side(game, 'red')}</div>
      <footer>${game.replay ? `<a class="btn" href="/replays?id=${id}">Watch 3D replay</a>` : ''}<a class="btn line" href="/match?id=${id}">Match page</a></footer></li>`;
  };

  let games = [], total = null, failed = false, busy = 0, asked = 0;
  const api = window.MHLMatchList = { words: new URLSearchParams(location.search).get('q') || '', show };
  const fill = panel => {
    const results = panel.querySelector('#mhResults');
    if (!results) return;
    const count = panel.querySelector('#mhCount'), more = panel.querySelector('#mhMore');
    count.textContent = total === null ? '' : total === 1 ? '1 game' : total + ' games';
    if (failed) results.innerHTML = '<li class="empty rr-empty"><b>Could not load the games</b>Check your connection and try again.</li>';
    else if (total === null) results.innerHTML = '<li class="sk"></li><li class="sk"></li>';
    else if (!total) results.innerHTML = api.words ? '<li class="empty rr-empty"><b>No game found</b>Search for a player, a team or a PUG number.</li>'
      : '<li class="empty rr-empty"><b>No finished games yet</b>Games appear here after they are played.</li>';
    else for (const game of games.slice(results.querySelectorAll('.mh-card').length)) results.insertAdjacentHTML('beforeend', card(game));
    more.hidden = !failed && (total === null || games.length >= total);
    more.textContent = failed ? 'Try again' : 'Show more games';
    more.disabled = busy > 0;
  };
  const load = async (panel, fresh) => {
    const request = ++asked;
    if (fresh) { games = []; total = null; }
    failed = false; busy++;
    if (fresh) fill(panel);
    try {
      const response = await fetch(`/api/matches?from=${games.length}${api.words ? '&q=' + encodeURIComponent(api.words) : ''}`);
      if (!response.ok) throw new Error(response.status);
      const answer = await response.json();
      if (request !== asked) return;
      const seen = new Set(games.map(game => game.id)); // a game may have ended since the last page
      if (!games.length) panel.querySelector('#mhResults').innerHTML = '';
      games.push(...answer.games.filter(game => !seen.has(game.id)));
      total = answer.total;
    } catch { if (request === asked) failed = !games.length; } finally { busy--; if (request === asked) fill(panel); }
  };
  function show(panel) {
    if (panel.querySelector('#mhResults')) return; // the page redraws its lists now and then; this one keeps its place
    panel.innerHTML = `<h2>Match History <small id="mhCount" aria-live="polite"></small></h2>
      <form class="mh-search" role="search"><input id="mhSearch" type="search" maxlength="60" autocomplete="off" placeholder="Player, team or PUG number" aria-label="Search by player, team or PUG number" value="${esc(api.words)}"></form>
      <ol class="mh-list" id="mhResults"></ol><p class="mh-more"><button class="btn line" id="mhMore" type="button" hidden>Show more games</button></p>`;
    const input = panel.querySelector('#mhSearch');
    let timer = 0;
    const search = () => {
      clearTimeout(timer);
      if (api.words === input.value.trim()) return;
      api.words = input.value.trim();
      const url = new URL(location.href);
      if (api.words) url.searchParams.set('q', api.words); else url.searchParams.delete('q');
      history.replaceState(null, '', url);
      load(panel, true);
    };
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 350); });
    panel.querySelector('form').addEventListener('submit', event => { event.preventDefault(); search(); });
    panel.querySelector('#mhMore').addEventListener('click', () => load(panel, failed));
    load(panel, true);
  }
})();
