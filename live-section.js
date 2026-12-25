// The LIVE section on /matches and the button on the home page: which PUGs are being played now,
// and the way to finished games.
(() => {
  const section = document.getElementById('liveGames');
  const button = document.getElementById('homeWatch');
  if (!section && !button) return;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const clock = seconds => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  const hour = value => new Date(value).toLocaleTimeString(undefined, { timeStyle: 'short' });

  const card = (game, delay) => {
    const opens = Date.parse(game.startedAt) + delay * 60000;
    const side = (team, score, other) => `<div class="sb-row${score > other ? ' win' : ''}"><span></span><span class="sb-name">${team}</span><span></span><span class="sb-s">${score}</span></div>`;
    const names = team => {
      const list = (game.players || []).filter(player => player.team === team).map(player => MHL.playerLink(player.name, player.profile));
      return list.length ? `<p><b>${team}</b> ${list.join(', ')}</p>` : '';
    };
    const period = game.overtime ? 'Overtime' : 'Period ' + Math.max(1, game.period);
    return `<article class="sb live-card" style="--game-count:1;--game-width:0px">
      <div class="sb-head"><span>Since ${esc(hour(game.startedAt))}</span><span class="st">${period} · ${clock(game.clock)}</span></div>
      ${side('Blue', game.blueScore, game.redScore)}${side('Red', game.redScore, game.blueScore)}
      <div class="sb-pl">${names('Blue')}${names('Red')}</div>
      <div class="sb-foot">${game.watchable ? `<a class="btn live-watch" href="/replays?live=${encodeURIComponent(game.id)}">Watch</a>`
        : `<span>${opens > Date.now() ? 'Can be watched from ' + esc(hour(opens)) : 'The replay appears when the game ends'}</span>`}</div></article>`;
  };

  const draw = ({ games, delayMinutes }) => {
    if (button) {
      button.classList.toggle('is-live', games.length > 0);
      if (games.length) { button.href = '/replays'; button.removeAttribute('aria-disabled'); }
      else { button.removeAttribute('href'); button.setAttribute('aria-disabled', 'true'); }
      document.getElementById('homeWatchText').textContent = !games.length ? 'No live PUGs right now'
        : `LIVE · Watch ${games.length} PUG${games.length === 1 ? '' : 's'}`;
    }
    if (section) {
      section.classList.toggle('is-live', games.length > 0);
      section.innerHTML = `<div class="bh"><h2><i class="rec-dot" aria-hidden="true"></i> LIVE</h2><a class="btn line" href="/replays">Past games in 3D</a></div>`
        + (games.length
          ? `<p class="live-delay">The picture runs ${delayMinutes} minutes behind the game. The scores here are current.</p><div class="sbs">${games.map(game => card(game, delayMinutes)).join('')}</div>`
          : `<div class="empty"><b>No PUG is being played right now</b>Running games appear here. The picture runs ${delayMinutes} minutes behind the game.</div>`);
    }
  };
  let shown = false;
  const check = async () => {
    try {
      const response = await fetch('/api/replays/active', { cache: 'no-store' });
      if (!response.ok) throw new Error(response.status);
      draw(await response.json());
      shown = true;
    } catch {
      if (!shown && button) document.getElementById('homeWatchText').textContent = 'Could not check for live PUGs';
      if (!shown && section) section.innerHTML = '<div class="bh"><h2>LIVE</h2><a class="btn line" href="/replays">Past games in 3D</a></div><div class="empty"><b>Could not load the live games</b>This tries again by itself.</div>';
    }
  };
  check();
  setInterval(() => { if (!document.hidden && !(window.MHLViewer && MHLViewer.shown)) check(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
})();
