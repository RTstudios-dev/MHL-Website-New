// The lists on /replays. A game opens over this page, see viewer-open.js.
(() => {
  const $ = id => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const watching = () => !!window.MHLViewer && MHLViewer.shown;

  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const get = async url => {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(response.status);
    return response.json();
  };
  const minutes = seconds => seconds < 60 ? seconds + ' s' : Math.round(seconds / 60) + ' min';
  const hour = value => new Date(value).toLocaleTimeString(undefined, { timeStyle: 'short' });
  const day = value => {
    const date = new Date(value), sameYear = date.getFullYear() === new Date().getFullYear();
    return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
  };

  // ---------- cards and rows ----------
  const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback;
  const code = team => team.short || team.name.split(/\s+/).map(word => word[0]).join('').slice(0, 3).toUpperCase();
  const badge = team => team.logo ? `<img src="${esc(team.logo)}" alt="" loading="lazy">` : `<b class="rr-code">${esc(code(team))}</b>`;
  // The pose and badges a side's top scorer has on their banner. Sizes are parts of the banner's canvas, so nothing is measured here.
  const pose = scorer => scorer && scorer.pose && scorer.pose.length ? `<span class="rr-pose" aria-hidden="true"><span>${scorer.pose.map(({ image, x, y, w, h, scale }) =>
    `<img src="${esc(image)}" alt="" loading="lazy" decoding="async" ${w ? '' : `data-scale="${Number(scale)}" `}style="left:${Number(x)}%;top:${Number(y)}%${w ? `;width:${Number(w)}%;height:${Number(h)}%` : ''}">`).join('')}</span></span>` : '';
  const badges = scorer => scorer && scorer.badges && scorer.badges.length ? `<span class="rr-badges" aria-hidden="true">${scorer.badges.map(({ image, name, level, tier, art, artScale, number }) => {
    if (!level) return `<img src="${esc(image)}" alt="" title="${esc(name)}" loading="lazy" decoding="async">`;
    const { x = 50, y = 50, scale = 100, color: ink } = number || {};
    return `<span class="player-banner-level-badge level-tier-${esc(tier)}${art ? ' has-art' : ''}" title="Level ${Number(level)}"><img src="${esc(image)}" alt="" loading="lazy" decoding="async"${art ? ` style="transform:scale(${Number(artScale) / 100})"` : ''}>
      <span style="left:${Number(x)}%;top:${Number(y)}%;font-size:max(9px,${7.5 * Number(scale) / 100}px);color:${color(ink, '#ffffff')}">${Number(level)}</span></span>`;
  }).join('')}</span>` : '';
  const count = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;
  // Goals and assists; saves only for somebody who has neither.
  const did = ({ goals, assists, saves }) => [goals && count(goals, 'goal'), assists && count(assists, 'assist'), !goals && !assists && saves && count(saves, 'save')].filter(Boolean).join(', ');
  // As in the game: a short gold bar for every period that was played and a blue one for every overtime. Nothing when the replay does not say.
  const bars = ({ periods }) => periods ? `<span class="rr-periods" aria-hidden="true">${'<i></i>'.repeat(periods.played)}${'<i class="ot"></i>'.repeat(periods.overtimes)}</span>` : '';
  const played = ({ periods }) => periods ? [count(periods.played, 'period'), periods.overtimes && count(periods.overtimes, 'overtime')].filter(Boolean).join(' and ') + ' played' : '';
  const card = game => {
    const teams = !!(game.season2 && game.blue && game.red); // a PUG is Blue against Red
    const team = side => teams ? game[side].name : side === 'blue' ? 'Blue' : 'Red';
    const pug = 'PUG' + (game.pugNumber ? ' #' + game.pugNumber : '');
    const known = Number.isInteger(game.blueScore) && Number.isInteger(game.redScore);
    const title = teams ? 'Season 2' : pug, note = game.forfeit ? 'Forfeit' : game.unfinished ? 'Not finished' : '';
    const details = [day(game.playedAt), game.seconds ? minutes(game.seconds) : '', game.shots ? count(game.shots, 'shot') : '', note].filter(Boolean).join(' · ');
    const best = side => (game.scorers || {})[side];
    const label = [`Watch ${title}: ${team('blue')} ${known ? `${game.blueScore} to ${game.redScore}` : 'against'} ${team('red')}`, game.winner ? team(game.winner) + ' won' : '', details, played(game),
      ...['blue', 'red'].map(side => best(side) ? `Best of ${team(side)}: ${best(side).name}, ${did(best(side))}` : '')].filter(Boolean).join('. ');
    const half = side => {
      const player = best(side), result = !game.winner ? '' : game.winner === side ? ' won' : ' lost';
      return `<span class="rr-half ${side}${result}"><span class="rr-team">${teams ? badge(game[side]) : ''}<b>${esc(team(side))}</b></span>
        ${pose(player) || '<span class="rr-pose"></span>'}<span class="rr-who">${player ? `<b>${MHL.playerLink(player.name, player.profile)}</b><small>${did(player)}</small>${badges(player)}` : ''}</span></span>`;
    };
    // The replay's link lies under the whole card and the names' links on top of it.
    return `<div class="rr-card${teams ? ' league' : ''}${game.winner ? ' win-' + game.winner : ''}"
      style="--blue:${color(teams && game.blue.color, '#2f6fd0')};--red:${color(teams && game.red.color, '#cf3b32')}">
      <a class="rr-open" href="/replays?id=${encodeURIComponent(game.id)}" aria-label="${esc(label)}"></a><b class="rr-title">${esc(title)}</b>
      <span class="rr-duel">${half('blue')}${half('red')}<strong class="rr-score">${known ? `${game.blueScore}<i>:</i>${game.redScore}` : '–'}</strong></span>
      <small class="rr-when">${esc(details)}${bars(game)}</small></div>`;
  };
  const empty = (title, text) => `<div class="empty rr-empty"><b>${title}</b>${text}</div>`;
  const row = (games, ranked) => `<div class="rr-row${ranked ? ' ranked' : ''}">
      <button class="rr-arrow" type="button" data-way="-1" aria-label="Scroll back" hidden>‹</button>
      <ol class="rr-track">${games.map((game, i) => `<li>${ranked ? `<span class="rr-rank" aria-hidden="true">${i + 1}</span>` : ''}${card(game)}</li>`).join('')}</ol>
      <button class="rr-arrow next" type="button" data-way="1" aria-label="Scroll on" hidden>›</button></div>`;
  // The badges take the pointer for their tooltips; a click on one still opens the replay.
  document.addEventListener('click', event => {
    const badges = event.target.closest('.rr-card .rr-badges');
    if (badges) badges.closest('.rr-card').querySelector('.rr-open').click();
  });
  // Older pictures were stored without their size: it is known once they are loaded.
  document.addEventListener('load', event => {
    const image = event.target;
    if (!image.dataset || !image.dataset.scale) return;
    image.style.width = image.naturalWidth * image.dataset.scale / 849 * 100 + '%';
    image.style.height = image.naturalHeight * image.dataset.scale / 1200 * 100 + '%';
  }, true);
  const wire = root => root.querySelectorAll('.rr-row').forEach(element => {
    const track = element.querySelector('.rr-track'), arrows = element.querySelectorAll('.rr-arrow');
    const update = () => {
      arrows[0].hidden = track.scrollLeft < 8;
      arrows[1].hidden = track.scrollLeft + track.clientWidth > track.scrollWidth - 8;
    };
    arrows.forEach(arrow => arrow.addEventListener('click', () => track.scrollBy({
      left: Number(arrow.dataset.way) * track.clientWidth * 0.8,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })));
    track.addEventListener('scroll', update, { passive: true });
    new ResizeObserver(update).observe(track);
    update();
  });

  // ---------- the lists ----------
  const LISTS = {
    last: { title: 'Last 10', none: ['No replays yet', 'Replays appear here after the next games.'] },
    mine: { title: 'Your Last 10', none: ['None of your games yet', 'Your replays appear here after the next games you play.'] },
    top30: { title: 'Top 10 <small>Most shots on goal, last 30 days</small>', ranked: true, none: ['No finished games in the last 30 days', 'Replays appear here after the next games.'] },
    history: { title: 'Match History' },
    season2: { title: 'Season 2 League Games', grid: true, none: ['No Season 2 replays yet', 'League games appear here after they are played.'] },
  };
  let lists = null, mine = null, picked = 'last'; // what the page opens with
  const FAILED = empty('Could not load the replays', 'Check your connection and reload the page.');
  // Puts a list on the page. The same list again: nothing is touched when nothing is new, else its place and the focus stay.
  const drawn = new Map();
  const put = (panel, list, html) => {
    const before = drawn.get(panel) || {};
    if (before.html === html) return;
    drawn.set(panel, { list, html });
    const track = before.list === list && panel.querySelector('.rr-track'), left = track ? track.scrollLeft : 0;
    const at = panel.contains(document.activeElement) ? document.activeElement : null;
    const same = at && (at.dataset.way ? `[data-way="${at.dataset.way}"]` : at.getAttribute('href') ? `a[href="${CSS.escape(at.getAttribute('href'))}"]` : '');
    panel.innerHTML = html;
    if (left) panel.querySelectorAll('.rr-track').forEach(element => { element.scrollLeft = left; });
    wire(panel);
    const again = same && panel.querySelector(same);
    if (again) again.focus({ preventScroll: true });
  };
  const draw = () => {
    const panel = $('picked');
    panel.hidden = !picked;
    document.querySelectorAll('#picks button').forEach(button => button.setAttribute('aria-expanded', String(button.dataset.list === picked)));
    if (!picked || picked === 'history') drawn.delete(panel);
    if (!picked) return;
    if (picked === 'history') return MHLMatchList.show(panel); // match-list.js: loads its own pages
    const { title, none, ranked, grid } = LISTS[picked];
    const source = picked === 'mine' ? mine : lists;
    let body;
    if (!source) body = '<div class="sk"></div>';
    else if (source.failed) body = FAILED;
    else if (picked === 'mine' && !mine.signedIn)
      body = `<div class="empty rr-empty"><b>Sign in to see your games</b>The last 10 games you played, once their replays are here.
        <p><a class="btn" id="signIn" href="/auth/steam?return=/replays">Sign in with Steam</a></p></div>`;
    else {
      const games = picked === 'mine' ? mine.games : lists[picked];
      body = !games.length ? empty(...none) : grid ? `<ol class="rr-grid">${games.map(game => `<li>${card(game)}</li>`).join('')}</ol>` : row(games, ranked);
    }
    put(panel, picked, `<h2>${title}</h2>${body}`);
    const signIn = $('signIn');
    if (signIn) signIn.onclick = () => { try { sessionStorage.setItem('mhl-replays-list', 'mine'); } catch { /* opens with the Last 10 */ } };
  };
  // No answer is not "signed out": it is asked again, and once more when somebody looks at the page again.
  const loadMine = () => MHL.ask('/api/replays/mine', async response => {
    const result = await response.json();
    if (!response.ok || typeof result.signedIn !== 'boolean') throw new Error('No answer about the sign-in.');
    return result;
  }).then(result => { mine = result; }, () => { mine = mine && !mine.failed ? mine : { failed: true }; }).then(draw);
  addEventListener('focus', () => { if (picked === 'mine' && mine && mine.failed) loadMine(); });
  const choose = list => {
    picked = picked === list ? '' : list;
    draw();
    if (picked === 'mine') loadMine();
    const url = new URL(location.href);
    url.search = picked ? '?list=' + picked : '';
    if (picked === 'history' && MHLMatchList.words) url.searchParams.set('q', MHLMatchList.words);
    history.replaceState(null, '', url); // so that "back" from a replay returns to the same list
  };
  $('picks').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) choose(button.dataset.list);
  });
  let loadedAt = 0;
  const load = async () => {
    loadedAt = Date.now();
    try { lists = await get('/api/replays/lists'); } catch { lists = lists && !lists.failed ? lists : { failed: true }; }
    put($('top'), 'top', '<h2>TOP 10 - Most action packed games <small>Most shots on goal</small></h2>' + (lists.failed ? FAILED
      : lists.top.length ? row(lists.top, true) : empty('The best games will be here', 'Replays appear here after the next games.')));
    draw();
    if (picked === 'mine') loadMine();
  };

  // ---------- live PUGs ----------
  let shown = '';
  const drawLive = ({ games, delaySeconds, delay }) => {
    const key = JSON.stringify([games, delay]);
    if (key === shown) return;
    shown = key;
    $('delay').textContent = `The live view runs ${delay} behind the game.`;
    const name = game => 'PUG' + (game.pugNumber ? ' #' + game.pugNumber : '');
    const period = game => game.overtime ? 'Overtime' : 'Period ' + Math.max(1, game.period);
    const opens = game => Date.parse(game.startedAt) + delaySeconds * 1000;
    // Without a picture yet it can still be opened: the viewer waits for the first part.
    const later = game => game.watchable ? '' : delaySeconds < 90 ? 'Starts in a moment' : opens(game) > Date.now() ? 'Picture from ' + hour(opens(game)) : 'Waiting for the picture';
    const facts = game => [`Blue ${game.blueScore} : ${game.redScore} Red`, period(game), later(game)].filter(Boolean).join(' · ');
    const link = game => '/replays?live=' + encodeURIComponent(game.id);
    const box = $('live'), menu = box.querySelector('.rr-live-menu'), wasOpen = !!menu && !menu.hidden;
    const focused = wasOpen ? [...menu.querySelectorAll('li>a')].indexOf(document.activeElement) : -1;
    box.classList.toggle('is-live', games.length > 0);
    box.style.setProperty('--pulse', -(performance.now() % 1800) + 'ms');
    if (!games.length) box.innerHTML = '<button class="rr-live-button" type="button" disabled>No live PUGs right now</button>';
    else if (games.length === 1) box.innerHTML = `<a class="rr-live-button" href="${link(games[0])}"><i class="rec-dot" aria-hidden="true"></i><span>LIVE · Watch ${esc(name(games[0]))}<small>${esc(facts(games[0]))}</small></span></a>`;
    else {
      box.innerHTML = `<button class="rr-live-button" type="button" aria-expanded="${wasOpen}" aria-controls="liveMenu"><i class="rec-dot" aria-hidden="true"></i><span>LIVE · ${games.length} PUGs<small>Pick one to watch</small></span><b aria-hidden="true">▾</b></button>
        <ul class="rr-live-menu" id="liveMenu"${wasOpen ? '' : ' hidden'}>${games.map(game => `<li><a href="${link(game)}"><b>${esc(name(game))}</b><span>${esc(facts(game))}</span></a>
          <small>${(game.players || []).map(player => MHL.playerLink(player.name, player.profile)).join(', ')}</small></li>`).join('')}</ul>`;
      if (focused >= 0) (box.querySelectorAll('.rr-live-menu li>a')[focused] || box.querySelector('button')).focus();
    }
  };
  const openMenu = open => {
    const menu = $('liveMenu');
    if (!menu) return;
    menu.hidden = !open;
    $('live').querySelector('button').setAttribute('aria-expanded', String(open));
  };
  $('live').addEventListener('click', event => { if (event.target.closest('button') && $('liveMenu')) openMenu($('liveMenu').hidden); });
  $('live').addEventListener('keydown', event => {
    const menu = $('liveMenu');
    if (!menu) return;
    if (event.key === 'Escape' && !menu.hidden) { openMenu(false); $('live').querySelector('button').focus(); return; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    openMenu(true);
    const links = [...menu.querySelectorAll('li>a')], at = links.indexOf(document.activeElement);
    links[at < 0 ? (step > 0 ? 0 : links.length - 1) : (at + step + links.length) % links.length].focus();
  });
  document.addEventListener('click', event => { if (!$('live').contains(event.target)) openMenu(false); });

  // A new replay shows by itself. Its goalscorers come a little later than the replay, so the lists are also asked for once a minute.
  let stored = '';
  const refresh = async () => {
    let active;
    try { active = await get('/api/replays/active'); } catch {
      if (!shown) $('live').innerHTML = '<button class="rr-live-button" type="button" disabled>Could not check for live PUGs</button>';
      if (!lists) await load();
      return;
    }
    drawLive(active);
    if (!lists || lists.failed || active.replays !== stored || Date.now() - loadedAt >= 60000) { stored = active.replays; await load(); }
  };
  let first = query.get('list');
  try { if (query.get('steam') === 'connected') first = first || sessionStorage.getItem('mhl-replays-list'); sessionStorage.removeItem('mhl-replays-list'); } catch { /* private mode */ }
  if (Object.hasOwn(LISTS, first || '') && first !== picked) choose(first); else draw();
  // Under an open game nothing is loaded or drawn again, so the page is the same when it is closed.
  const look = () => { if (!document.hidden && !watching()) refresh(); };
  addEventListener('viewerclosed', refresh);
  document.addEventListener('visibilitychange', look);
  if (!watching()) refresh();
  setInterval(look, 10000);
})();
