// shared by the public pages: menu, loading data, render helpers
(function (root) {
  const M = root.MHL = root.MHL || {};
  const esc = M.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  M.playerPoints = (stats = {}, position = '', requirements = {}) => {
    const requirement = (key, fallback) => {
      const value = Number(requirements[key]);
      return Number.isSafeInteger(value) && value > 0 ? value : fallback;
    };
    const count = key => Number(stats[key]) || 0;
    const primary = position === 'Goalie'
      ? Math.floor(count('saves') / requirement('saves', 2))
      : Math.floor(count('goals') / requirement('goals', 1));
    return primary + Math.floor(count('assists') / requirement('assists', 1));
  };
  M.playerStatCategories = (stats = {}, points = 0, values = {}) => {
    const count = key => Number(stats[key]) || 0;
    const games = count('gamesPlayed');
    const goals = count('goals');
    const assists = count('assists');
    const saves = count('saves');
    const perGame = value => games ? (value / games).toFixed(2) : '0.00';
    const savePercentageGames = count('savePercentageGames');
    const averageSavePercentage = savePercentageGames
      ? `${(count('savePercentageTotalBasisPoints') / savePercentageGames / 100).toFixed(1)}%`
      : '—';
    const categories = [
      {
        title: 'Universal',
        items: [
          ['Points', points],
          ...(values.season2 ? [] : [['MMR', stats.pugMmr ?? '-']]), // a PUG value, not of Season 2
          ['Games played', games],
          ['Wins', count('wins')],
          ['Losses', count('losses')],
          ['Assists', assists],
          ['Assists per game', perGame(assists)],
          ['Time on ice', count('timeOnIce').toFixed(2)],
          ['Distance skated', count('distanceSkated').toFixed(2)],
        ],
      },
      {
        title: 'Skater',
        items: [
          ['Goals', goals],
          ['Volley goals', count('volleyGoals')],
          ['Game-winning goals', count('gameWinningGoals')],
          ['Goals against', count('goalsAgainst')],
          ['Blocked shots', count('blockedShots')],
          ['Hits', count('hits')],
          ['Takeaways', count('takeaways')],
          ['Giveaways', count('giveaways')],
          ['Faceoffs won', count('faceoffs')],
          ['Passes', count('passes')],
          ['Shots', count('shots')],
          ['Goal %', `${(count('shots') ? goals / count('shots') * 100 : 0).toFixed(1)}%`],
          ['Skater games', count('skaterGames')],
          ['Goals per game', perGame(goals)],
          ['Games scored in', count('gamesScoredIn')],
          ['3+ goal games', count('gamesWith3Goals')],
          ['5+ goal games', count('gamesWith5Goals')],
          ['10+ goal games', count('gamesWith10Goals')],
          ['100% goal % games', count('gamesWith100PercentGoalPercentage')],
          ...(values.skaterValue ? [['Value', values.skaterValue]] : []),
        ],
      },
      {
        title: 'Goalie',
        items: [
          ['Saves', saves],
          ['Stick saves', count('stickSaves')],
          ['Body saves', count('bodySaves')],
          ['Goalie games', count('goalieGames')],
          ['Saves per game', perGame(saves)],
          ['Average save % per game', averageSavePercentage],
          ['100% save % games', count('gamesWith100PercentSavePercentage')],
          ['10+ save games', count('gamesWith10Saves')],
          ['20+ save games', count('gamesWith20Saves')],
          ['30+ save games', count('gamesWith30Saves')],
          ...(values.goalieValue ? [['Value', values.goalieValue]] : []),
        ],
      },
    ];
    return `<div class="player-profile-stat-categories">${categories.map(category => `
      <section class="player-profile-stat-category">
        <h3>${esc(category.title)}</h3>
        <div class="player-profile-stat-grid">${category.items.map(([label, value]) => `
          <div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('')}
        </div>
      </section>`).join('')}
    </div>`;
  };

  const NAV = [
    ['/', 'Home'], ['/league', 'League'], ['/replays', 'Replays'], ['/players', 'Player Stats'], ['/news', 'News'], ['/rules', 'Rules'],
    ['/season-2-players', 'Season 2 Players'],
  ];
  const here = location.pathname.replace(/\/+$/, '') || '/';
  const sandboxUrl = value => root.MHLSandboxUrl ? root.MHLSandboxUrl(value) : value;
  const current = here.startsWith('/team/') || ['/matches', '/standings', '/teams'].includes(here) ? '/league' : here === '/match' ? '/replays' : here;
  const draftBoard = '/season-2-players';
  const cur = href => href === current ? ' aria-current="page"' : '';
  const MHL_TIER_LABELS = Object.freeze({
    pro: 'MHL Pro',
    deluxe: 'MHL Deluxe',
    elite: 'MHL Elite',
  });
  let checkingDraftTurn = false;
  // One /api/draft request at a time per page: the captain-link check and the draft-turn
  // poll share it instead of fetching the same thing twice on every page load.
  let draftRequest = null;
  let draftWatching = false; // signed-in captain: poll quickly so their turn is noticed
  let draftCaptain = false;
  M.fetchDraft = function () {
    if (!draftRequest) {
      draftRequest = fetch('/api/draft', { cache: 'no-cache' })
        .then(async response => ({ response, result: await response.json() }))
        .finally(() => { draftRequest = null; });
    }
    return draftRequest;
  };
  let notificationsEnabled = false;
  let notificationAnimationTimer = 0;
  let playerAccountRoot;
  let playerAccountMenu;

  const wordmark = '<span class="wm">M<i>H</i>L</span>';
  let steamLoginButton;

  // ---------- who is signed in ----------
  // A server that restarts or is slow is no sign-out: everything that shows whether somebody is signed in asks through here.
  M.NO_ANSWER = 'The server is not answering at the moment. You are not signed out.';
  // Asks again for about 30 seconds while there is no answer. read: makes the result of a response, and throws when it is not an answer.
  M.ask = async (url, read = response => response) => {
    const from = Date.now();
    for (let wait = 1000; ; wait *= 2) {
      try {
        const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(15000) });
        if (response.status >= 500) throw new Error(String(response.status));
        return await read(response);
      } catch (error) {
        if (Date.now() - from + wait > 32000) throw new Error(M.NO_ANSWER, { cause: error });
        await new Promise(resolve => setTimeout(resolve, wait));
      }
    }
  };
  // Only that this browser was signed in, nothing about the player. The sandbox plays other people, so it is left out there.
  const SIGNED_IN = 'mhl-signed-in';
  const wasSignedIn = () => { try { return !root.MHLSandboxUrl && localStorage.getItem(SIGNED_IN) === '1'; } catch { return false; } };
  M.rememberSignIn = signedIn => {
    if (root.MHLSandboxUrl) return;
    try { if (signedIn) localStorage.setItem(SIGNED_IN, '1'); else localStorage.removeItem(SIGNED_IN); } catch { /* not kept */ }
  };
  // The page is looked at again, the connection is back, or a minute has passed.
  const lookedAtAgain = () => new Promise(resolve => {
    const stop = new AbortController(), done = () => { if (document.hidden) return; stop.abort(); clearInterval(timer); resolve(); };
    const timer = setInterval(done, 60000);
    for (const [target, name] of [[root, 'focus'], [root, 'online'], [root, 'pageshow'], [document, 'visibilitychange']]) target.addEventListener(name, done, { signal: stop.signal });
  });
  let asked = null, silent = false;
  const whenSilent = new Set();
  // Resolves to the answer of /api/player/me, once for the page, and never to "signed out" unless the server said so. noAnswer: called each time
  // half a minute passed without one; it goes on asking afterwards.
  M.session = noAnswer => {
    if (noAnswer) { whenSilent.add(noAnswer); if (silent) noAnswer(M.NO_ANSWER); }
    return asked = asked || (async () => {
      for (;;) {
        try {
          const session = await M.ask('/api/player/me', async response => {
            const answer = await response.json();
            if (!response.ok || typeof answer.authenticated !== 'boolean') throw new Error('No answer about the sign-in.');
            return answer;
          });
          silent = false;
          M.rememberSignIn(session.authenticated);
          return session;
        } catch (error) {
          console.error('Could not check the sign-in:', error);
          silent = true;
          whenSilent.forEach(tell => tell(M.NO_ANSWER));
          await lookedAtAgain();
        }
      }
    })();
  };
  const PERSON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-4.42 0-8 2.24-8 5v1h16v-1c0-2.76-3.58-5-8-5Z"/></svg>';
  // Before the server has answered: the profile button when this browser was signed in, otherwise a figure that says neither.
  const showCheckingButton = () => {
    const known = wasSignedIn(), label = known ? 'Open your player menu' : 'Checking your sign-in';
    steamLoginButton.classList.add('is-profile');
    steamLoginButton.classList.toggle('is-checking', !known);
    steamLoginButton.setAttribute('aria-haspopup', 'true');
    steamLoginButton.setAttribute('aria-label', label);
    steamLoginButton.title = label;
    steamLoginButton.innerHTML = `<span>${PERSON}</span>`;
  };
  const showSignInButton = () => {
    steamLoginButton.classList.remove('is-profile', 'is-checking');
    steamLoginButton.removeAttribute('aria-haspopup');
    steamLoginButton.innerHTML = '<span class="steam-login-label">Sign in</span><img class="header-service-logo" src="/steam-logo.png" alt="">';
    steamLoginButton.setAttribute('aria-label', 'Sign in with Steam');
    steamLoginButton.title = 'Sign in with Steam';
  };
  const closePlayerAccountMenu = () => {
    if (!playerAccountMenu || !steamLoginButton) return;
    playerAccountMenu.hidden = true;
    steamLoginButton.setAttribute('aria-expanded', 'false');
  };
  const showSteamProfileButton = signup => {
    const name = signup && (signup.discord || signup.name) || 'Steam profile';
    steamLoginButton.classList.remove('is-checking');
    steamLoginButton.classList.add('is-profile');
    steamLoginButton.setAttribute('aria-haspopup', 'true');
    steamLoginButton.setAttribute('aria-label', `Open ${name} player menu`);
    steamLoginButton.title = `Open ${name} player menu`;
    steamLoginButton.innerHTML = signup && signup.photo
      ? `<img src="${esc(signup.photo)}" alt="">`
      : `<span>${esc(name.trim().charAt(0).toUpperCase() || 'S')}</span>`;
  };
  const updateHomeProfilePhoto = signup => {
    const photo = document.getElementById('homeProfilePhoto');
    const icon = document.getElementById('homeProfileIcon');
    if (!photo || !icon) return;
    photo.onerror = () => {
      photo.hidden = true;
      icon.hidden = false;
    };
    if (signup && signup.photo) {
      photo.src = signup.photo;
      photo.hidden = false;
      icon.hidden = true;
    } else {
      photo.removeAttribute('src');
      photo.hidden = true;
      icon.hidden = false;
    }
  };
  M.refreshPlayerTier = async function () {
    const badge = document.getElementById('playerTierBadge');
    const response = await fetch('/api/mhl-pro', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Could not load your MHL tier.');
    const result = await response.json();
    const tierLabel = result.player && MHL_TIER_LABELS[result.player.tierKey];
    if (!tierLabel) {
      badge.hidden = true;
      badge.textContent = '';
      badge.removeAttribute('title');
      badge.removeAttribute('aria-label');
      return;
    }
    badge.textContent = tierLabel;
    badge.title = tierLabel;
    badge.setAttribute('aria-label', `Player tier: ${tierLabel}`);
    badge.hidden = false;
  };
  const addCaptainScheduleLink = async () => {
    const { response, result } = await M.fetchDraft();
    if (!response.ok) throw new Error(result.error || 'Could not check team captain status.');
    if (!result.captainPanelTeamId && !result.captainTeamId) return;
    const nav = document.querySelector('.top-nav');
    for (const [href, text] of [['/transfers', 'Captain Panel']]) {
      if (nav.querySelector(`a[href="${href}"]`)) continue;
      const link = document.createElement('a');
      link.href = href;
      link.textContent = text;
      if (current === href) link.setAttribute('aria-current', 'page');
      nav.append(link);
    }
  };
  const stopNotificationAnimation = () => {
    window.clearTimeout(notificationAnimationTimer);
    notificationAnimationTimer = 0;
    const toggle = document.getElementById('notificationToggle');
    if (toggle) toggle.classList.remove('animation-enabled');
  };
  const scheduleNotificationAnimation = () => {
    const toggle = document.getElementById('notificationToggle');
    const menu = document.getElementById('notificationMenu');
    if (!toggle || !menu || !menu.hidden || !toggle.classList.contains('has-unread')
        || toggle.classList.contains('animation-enabled') || notificationAnimationTimer) return;
    notificationAnimationTimer = window.setTimeout(() => {
      notificationAnimationTimer = 0;
      if (menu.hidden && toggle.classList.contains('has-unread'))
        toggle.classList.add('animation-enabled');
    }, 10000);
  };
  M.refreshPlayerButton = async function () {
    const identity = document.getElementById('playerIdentity');
    const tierBadge = document.getElementById('playerTierBadge');
    updateHomeProfilePhoto(null);
    identity.hidden = true;
    tierBadge.hidden = true;
    tierBadge.textContent = '';
    const session = await M.session();
    if (!session.authenticated) {
      notificationsEnabled = false;
      stopNotificationAnimation();
      closePlayerAccountMenu();
      showSignInButton();
      document.getElementById('playerNotifications').hidden = true;
      return;
    }
    showSteamProfileButton(null);
    const signupResponse = await M.ask('/api/player/signup');
    if (signupResponse.status === 404) {
      notificationsEnabled = false;
      stopNotificationAnimation();
      document.getElementById('playerNotifications').hidden = true;
      return;
    }
    if (!signupResponse.ok) throw new Error('Could not load your player profile.');
    const result = await signupResponse.json();
    identity.hidden = false;
    showSteamProfileButton(result.signup);
    updateHomeProfilePhoto(result.signup);
    M.refreshPlayerTier().catch(error => console.error('Could not update the MHL tier badge:', error));
    notificationsEnabled = true;
    M.refreshNotifications().catch(error => console.error('Could not load player notifications:', error));
    addCaptainScheduleLink().catch(error => console.error('Could not check team captain status:', error));
  };
  M.refreshMhlProPanelLink = async function () {
    const response = await fetch('/api/mhl-pro/panel', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Could not check MHL Pro Panel access.');
    const data = await response.json();
    const nav = document.querySelector('.top-nav');
    let link = nav.querySelector('a[href="/mhl-pro-panel"]');
    if (!data.canAccess) {
      if (link) link.remove();
      return;
    }
    if (!link) {
      link = document.createElement('a');
      link.href = '/mhl-pro-panel';
      link.textContent = 'MHL Pro Panel';
      nav.append(link);
    }
    if (current === '/mhl-pro-panel') link.setAttribute('aria-current', 'page');
  };
  M.refreshNotifications = async function () {
    if (!notificationsEnabled) return;
    const root = document.getElementById('playerNotifications');
    const toggle = document.getElementById('notificationToggle');
    const menu = document.getElementById('notificationMenu');
    const list = document.getElementById('notificationList');
    const count = document.getElementById('notificationCount');
    const markAll = document.getElementById('markAllNotificationsRead');
    const response = await fetch('/api/player/notifications', { cache: 'no-cache' });
    const result = await response.json();
    if (response.status === 401 || response.status === 404) {
      notificationsEnabled = false;
      stopNotificationAnimation();
      root.hidden = true;
      menu.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      return;
    }
    if (!response.ok) throw new Error(result.error || 'Could not load player notifications.');
    root.hidden = false;
    const unreadCount = Number(result.unreadCount) || 0;
    count.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    count.hidden = unreadCount === 0;
    toggle.classList.toggle('has-unread', unreadCount > 0);
    if (unreadCount && menu.hidden) scheduleNotificationAnimation();
    else stopNotificationAnimation();
    toggle.setAttribute('aria-label', unreadCount
      ? `${unreadCount} unread notification${unreadCount === 1 ? '' : 's'}`
      : 'Notifications');
    markAll.hidden = unreadCount === 0;
    list.replaceChildren();
    const categories = {
      badges: 'Badge',
      pose: 'Pose',
      helmet: 'Helmet',
      torso: 'Torso',
      stick: 'Stick',
      border: 'Border',
    };
    const notifications = Array.isArray(result.notifications)
      ? result.notifications.filter(notification => !notification.read)
      : [];
    if (!notifications.length) {
      const empty = document.createElement('li');
      empty.className = 'notification-empty';
      empty.textContent = 'No unread notifications.';
      list.append(empty);
      return;
    }
    notifications.slice().reverse().forEach(notification => {
      const item = document.createElement('li');
      item.className = `notification-item${notification.read ? '' : ' unread'}`;
      const link = document.createElement('a');
      if (notification.category === 'transfers') {
        link.href = '/transfers';
        link.textContent = notification.title;
      } else {
        const query = new URLSearchParams();
        if (notification.category === 'pose') {
          query.set('focus', 'pose');
          query.set('pose', notification.componentId);
        } else {
          query.set('category', notification.category);
          query.set('item', notification.componentId);
          if (notification.poseId) query.set('pose', notification.poseId);
        }
        link.href = `/player-banner?${query.toString()}`;
        link.textContent = notification.campaignId || notification.kind === 'badge-stage'
          ? notification.title
          : `${categories[notification.category] || 'Component'} unlocked: ${notification.title}`;
      }
      if (!notification.read) {
        const indicator = document.createElement('span');
        indicator.className = 'notification-unread-indicator';
        indicator.setAttribute('aria-hidden', 'true');
        link.prepend(indicator);
      }
      const time = document.createElement('time');
      time.className = 'notification-time';
      if (notification.createdAt) {
        time.dateTime = notification.createdAt;
        const date = new Date(notification.createdAt);
        time.textContent = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
      }
      link.append(time);
      link.addEventListener('click', event => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const destination = link.href;
        const markRead = fetch('/api/player/notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: notification.id }),
        }).then(async readResponse => {
          const readResult = await readResponse.json();
          if (!readResponse.ok) throw new Error(readResult.error || 'Could not mark notification as read.');
        });
        menu.hidden = true;
        toggle.setAttribute('aria-expanded', 'false');
        stopNotificationAnimation();
        markRead.then(() => location.assign(sandboxUrl(destination))).catch(error => {
          console.error('Could not mark the player notification as read:', error);
          location.assign(sandboxUrl(destination));
        });
      });
      item.append(link);
      if (notification.description) {
        const description = document.createElement('p');
        description.className = 'notification-description';
        description.textContent = notification.description;
        item.append(description);
      }
      list.append(item);
    });
  };
  M.checkDraftTurn = async function () {
    if (current === draftBoard || current === '/schedule' || document.hidden || checkingDraftTurn) return;
    checkingDraftTurn = true;
    try {
      const { response, result } = await M.fetchDraft();
      if (!response.ok) throw new Error(result.error || 'Could not check the draft turn.');
      draftCaptain = !!result.captainTeamId;
      draftWatching = draftCaptain && !!result.active;
      if (result.active && result.captainTeamId && result.currentTeamId === result.captainTeamId) {
        location.replace(sandboxUrl(draftBoard));
      }
    } finally {
      checkingDraftTurn = false;
    }
  };
  function shell() {
    const header = document.getElementById('mtop');
    const side = document.getElementById('side');
    if (side && document.body.classList.contains('public-site')) {
      const railCurrent = href => href === here ? ' aria-current="page"' : '';
      side.innerHTML = `
        <a class="site-rail-logo" href="/" aria-label="MHL home"><img src="/logo.webp" alt="MHL"></a>
        <nav class="site-rail-nav" aria-label="Main">
          <ul>
            <li><a class="site-rail-link site-rail-search" href="/players" aria-label="Search players" title="Search players">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><span class="sr">Search players</span>
            </a></li>
            <li><a class="site-rail-link" href="/"${railCurrent('/')} aria-label="Home" title="Home">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg><span class="sr">Home</span>
            </a></li>
            <li><a class="site-rail-link" href="/standings"${railCurrent('/standings')} aria-label="Standings" title="Standings">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v4a4 4 0 0 1-8 0zM8 6H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4M12 12v5m-4 4h8m-7-4h6"/></svg><span class="sr">Standings</span>
            </a></li>
            <li><a class="site-rail-link" href="/matches"${railCurrent('/matches')} aria-label="Matches" title="Matches">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="1"/><path d="M7 3v4m10-4v4M3 10h18"/></svg><span class="sr">Matches</span>
            </a></li>
            <li><a class="site-rail-link" href="/players"${railCurrent('/players')} aria-label="Players" title="Players">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20v-1a6.5 6.5 0 0 1 13 0v1zm13-15a3.5 3.5 0 0 1 0 6.8m2 2a5.5 5.5 0 0 1 4 5.2v1h-3"/></svg><span class="sr">Players</span>
            </a></li>
            <li class="site-rail-profile-slot" id="railProfileSlot"></li>
          </ul>
        </nav>`;
      const searchLink = side.querySelector('.site-rail-search');
      searchLink.addEventListener('click', event => {
        const panel = document.querySelector('.home-player-directory');
        const input = document.getElementById('homePlayerSearch');
        if (!panel || !input) return;
        event.preventDefault();
        panel.hidden = false;
        if (input.disabled) {
          const results = document.getElementById('homePlayerSearchResults');
          results.innerHTML = '<div class="home-player-search-empty">No players are available yet.</div>';
          results.hidden = false;
        } else {
          input.focus();
        }
        panel.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
      });
      side.ownerDocument.addEventListener('keydown', event => {
        const target = event.target;
        const typing = target.isContentEditable || target.matches('input, textarea, select, [role="textbox"]');
        if (event.key === 'Escape') {
          const searchPanel = document.querySelector('.home-player-directory:not([hidden])');
          if (searchPanel && searchPanel.contains(target)) {
            searchPanel.hidden = true;
            const results = document.getElementById('homePlayerSearchResults');
            if (results) results.hidden = true;
            searchLink.focus();
            event.preventDefault();
            return;
          }
          if (!typing && target.closest('.media-card') && history.length > 1) {
            history.back();
            event.preventDefault();
          }
          return;
        }
        if (typing || event.altKey || event.ctrlKey || event.metaKey
            || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
        const card = target.closest('.media-card');
        if (!card) return;
        const rows = [...document.querySelectorAll('.media-row')]
          .map(row => [...row.querySelectorAll('.media-card')].filter(item => item.getClientRects().length));
        const rowIndex = rows.findIndex(row => row.includes(card));
        if (rowIndex < 0) return;
        const currentRow = rows[rowIndex];
        const cardIndex = currentRow.indexOf(card);
        let next;
        if (event.key === 'ArrowLeft' && cardIndex > 0) next = currentRow[cardIndex - 1];
        if (event.key === 'ArrowRight' && cardIndex < currentRow.length - 1) next = currentRow[cardIndex + 1];
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          const step = event.key === 'ArrowUp' ? -1 : 1;
          const nextRow = rows[rowIndex + step];
          if (nextRow && nextRow.length) {
            const left = card.getBoundingClientRect().left;
            next = nextRow.reduce((closest, candidate) =>
              Math.abs(candidate.getBoundingClientRect().left - left)
                < Math.abs(closest.getBoundingClientRect().left - left) ? candidate : closest);
          }
        }
        if (next) {
          event.preventDefault();
          next.focus();
          next.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' });
        }
      });
    }
    const homeShowcaseCards = document.getElementById('homeShowcaseCards');
    if (homeShowcaseCards) {
      const showcase = homeShowcaseCards.closest('.home-showcase');
      const previous = showcase.querySelector('.home-showcase-arrow-prev');
      const next = showcase.querySelector('.home-showcase-arrow-next');
      const updateShowcaseArrows = () => {
        const maxScroll = Math.max(0, homeShowcaseCards.scrollWidth - homeShowcaseCards.clientWidth);
        previous.hidden = maxScroll < 2 || homeShowcaseCards.scrollLeft < 2;
        next.hidden = maxScroll < 2 || homeShowcaseCards.scrollLeft >= maxScroll - 2;
      };
      const scrollShowcase = direction => {
        const firstCard = homeShowcaseCards.querySelector('.media-card');
        const gap = parseFloat(getComputedStyle(homeShowcaseCards).columnGap) || 0;
        const distance = firstCard
          ? firstCard.getBoundingClientRect().width + gap
          : homeShowcaseCards.clientWidth * 0.8;
        homeShowcaseCards.scrollBy({
          left: direction * distance,
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        });
      };
      const handleShowcaseArrowClick = direction => event => {
        if (event.detail !== 0) {
          const bounds = event.currentTarget.querySelector('.home-showcase-arrow-visual').getBoundingClientRect();
          const dx = Math.max(bounds.left - event.clientX, 0, event.clientX - bounds.right);
          const dy = Math.max(bounds.top - event.clientY, 0, event.clientY - bounds.bottom);
          if (dx * dx + dy * dy > 625) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        }
        scrollShowcase(direction);
      };
      previous.addEventListener('click', handleShowcaseArrowClick(-1));
      next.addEventListener('click', handleShowcaseArrowClick(1));
      document.addEventListener('click', event => {
        const target = event.target;
        if (event.detail === 0 && target && target.closest && target.closest('.home-showcase-arrow')) return;
        const point = { x: event.clientX, y: event.clientY };
        const hoverShieldEnabled = matchMedia('(hover:hover)').matches;
        let activateArrow = false;
        const clickedArrow = [previous, next].find(arrow => {
          if (arrow.hidden) return false;
          const parentBounds = arrow.offsetParent.getBoundingClientRect();
          const hitBounds = {
            left: parentBounds.left + arrow.offsetLeft,
            top: parentBounds.top + arrow.offsetTop - arrow.offsetHeight / 2,
            right: parentBounds.left + arrow.offsetLeft + arrow.offsetWidth,
            bottom: parentBounds.top + arrow.offsetTop + arrow.offsetHeight / 2,
          };
          const visualBounds = arrow.querySelector('.home-showcase-arrow-visual').getBoundingClientRect();
          const dx = Math.max(visualBounds.left - point.x, 0, point.x - visualBounds.right);
          const dy = Math.max(visualBounds.top - point.y, 0, point.y - visualBounds.bottom);
          const distanceSquared = dx * dx + dy * dy;
          const withinHitBounds = point.x >= hitBounds.left && point.x <= hitBounds.right
            && point.y >= hitBounds.top && point.y <= hitBounds.bottom;
          const withinArrowZone = hoverShieldEnabled
            ? distanceSquared <= 22500
            : withinHitBounds;
          if (!withinArrowZone) return false;
          activateArrow = distanceSquared <= 625 || (!hoverShieldEnabled && withinHitBounds);
          return true;
        });
        if (clickedArrow) {
          event.preventDefault();
          event.stopPropagation();
          if (activateArrow) clickedArrow.click();
        }
      }, true);
      homeShowcaseCards.addEventListener('scroll', updateShowcaseArrows, { passive: true });
      window.addEventListener('resize', updateShowcaseArrows);
      if ('ResizeObserver' in window) {
        const showcaseObserver = new ResizeObserver(updateShowcaseArrows);
        showcaseObserver.observe(homeShowcaseCards);
        homeShowcaseCards.querySelectorAll('.media-card').forEach(card => showcaseObserver.observe(card));
      }
      updateShowcaseArrows();
    }
    header.innerHTML = `
      <a class="top-brand" href="/" aria-label="MHL home">
        <span class="top-brand-mark">
          <img class="top-brand-logo" src="/logo.webp" alt="MHL"
            onload="this.hidden=false;this.nextElementSibling.hidden=true"
            onerror="this.hidden=true;this.nextElementSibling.hidden=false">
          ${wordmark}
        </span>
        <span class="top-brand-title"><span>Miniature</span><span>Hockey League</span></span>
      </a>
      <nav class="top-nav" aria-label="Main">${NAV.map(([h, t]) => `<a href="${h}"${cur(h)}>${t}</a>`).join('')}</nav>
      <div class="top-actions"><span id="discordSlot"></span>
        <span class="player-identity" id="playerIdentity" hidden>
          <span class="player-tier-badge" id="playerTierBadge" hidden></span>
        </span>
      </div>`;
    const notificationRoot = document.createElement('div');
    notificationRoot.className = 'player-notifications';
    notificationRoot.id = 'playerNotifications';
    notificationRoot.hidden = true;
    notificationRoot.innerHTML = `
        <button class="notification-toggle" id="notificationToggle" type="button" aria-label="Notifications" aria-expanded="false" aria-controls="notificationMenu">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>
          <span class="notification-count" id="notificationCount" hidden></span>
        </button>
        <section class="notification-menu" id="notificationMenu" aria-label="Player notifications" hidden>
          <div class="notification-menu-heading">
            <strong>Notifications</strong>
            <button type="button" id="markAllNotificationsRead" hidden>Mark all read</button>
          </div>
          <ul class="notification-list" id="notificationList"></ul>
        </section>`;
    header.insertAdjacentElement('afterend', notificationRoot);
    const positionNotifications = () => {
      notificationRoot.style.top = `${Math.ceil(header.getBoundingClientRect().bottom + 8)}px`;
    };
    positionNotifications();
    if ('ResizeObserver' in window) new ResizeObserver(positionNotifications).observe(header);
    else window.addEventListener('resize', positionNotifications);
    playerAccountRoot = document.createElement('div');
    playerAccountRoot.className = 'player-account';
    steamLoginButton = document.createElement('button');
    steamLoginButton.className = 'header-icon-link steam-login-top';
    steamLoginButton.type = 'button';
    showCheckingButton();
    steamLoginButton.setAttribute('aria-expanded', 'false');
    steamLoginButton.setAttribute('aria-controls', 'playerAccountMenu');
    playerAccountMenu = document.createElement('nav');
    playerAccountMenu.className = 'player-account-menu';
    playerAccountMenu.id = 'playerAccountMenu';
    playerAccountMenu.setAttribute('aria-label', 'Player account');
    playerAccountMenu.hidden = true;
    playerAccountMenu.innerHTML = `
      <a href="/player-login"${current === '/player-login' ? ' aria-current="page"' : ''}>Profile</a>
      <a href="/player-achievements"${current === '/player-achievements' ? ' aria-current="page"' : ''}>Achievements</a>`;
    playerAccountRoot.append(steamLoginButton, playerAccountMenu);
    const profileSlot = document.getElementById('railProfileSlot');
    if (profileSlot) profileSlot.appendChild(playerAccountRoot);
    else document.querySelector('.top-actions').appendChild(playerAccountRoot);
    steamLoginButton.addEventListener('click', () => {
      if (!steamLoginButton.classList.contains('is-profile') || steamLoginButton.classList.contains('is-checking')) {
        location.href = '/player-login';
        return;
      }
      const opening = playerAccountMenu.hidden;
      playerAccountMenu.hidden = !opening;
      steamLoginButton.setAttribute('aria-expanded', String(opening));
    });
    document.addEventListener('click', event => {
      if (!playerAccountRoot.contains(event.target))
        closePlayerAccountMenu();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape')
        closePlayerAccountMenu();
    });
    M.refreshPlayerButton().catch(error => console.error('Could not update the Steam profile button:', error));
    M.refreshMhlProPanelLink().catch(error => console.error('Could not check MHL Pro Panel access:', error));
    const notificationToggle = document.getElementById('notificationToggle');
    const notificationMenu = document.getElementById('notificationMenu');
    const closeNotifications = () => {
      notificationMenu.hidden = true;
      notificationToggle.setAttribute('aria-expanded', 'false');
      scheduleNotificationAnimation();
    };
    notificationToggle.addEventListener('click', () => {
      const opening = notificationMenu.hidden;
      notificationMenu.hidden = !opening;
      notificationToggle.setAttribute('aria-expanded', String(opening));
      if (opening) {
        stopNotificationAnimation();
        M.refreshNotifications().catch(error => console.error('Could not refresh player notifications:', error));
      } else {
        scheduleNotificationAnimation();
      }
    });
    document.getElementById('markAllNotificationsRead').addEventListener('click', async () => {
      try {
        const response = await fetch('/api/player/notifications/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ markAll: true }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not mark notifications as read.');
        await M.refreshNotifications();
      } catch (error) {
        console.error('Could not mark player notifications as read:', error);
      }
    });
    document.addEventListener('click', event => {
      if (!notificationRoot.contains(event.target)) closeNotifications();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeNotifications();
    });
    window.setInterval(() => {
      if (notificationsEnabled && !document.hidden)
        M.refreshNotifications().catch(error => console.error('Could not refresh player notifications:', error));
    }, 60000);
    document.addEventListener('visibilitychange', () => {
      if (notificationsEnabled && !document.hidden)
        M.refreshNotifications().catch(error => console.error('Could not refresh player notifications:', error));
    });
    if (current !== draftBoard) {
      const checkDraftTurn = () => M.checkDraftTurn().catch(error => console.error('Could not check the draft turn:', error));
      // Poll every 3 s only for a captain during an active draft; a captain waiting for the
      // draft to start checks every 10 s, and everyone else only every 2 minutes.
      const scheduleDraftCheck = async () => {
        await checkDraftTurn();
        window.setTimeout(scheduleDraftCheck, draftWatching ? 3000 : draftCaptain ? 10000 : 120000);
      };
      scheduleDraftCheck();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDraftTurn(); });
    }
    const main = document.getElementById('main');
    if (main) {
      const foot = document.createElement('footer');
      foot.className = 'foot';
      foot.textContent = '© ' + new Date().getFullYear() + ' Miniature Hockey League';
      main.appendChild(foot);
    }
  }
  // after load: use the logo if there is one, show discord button if a link is set
  function dress(D) {
    const brandLogo = document.querySelector('.top-brand-logo');
    const brandWordmark = document.querySelector('.top-brand-mark .wm');
    const homeLogo = document.querySelector('.home-mark-logo');
    const homeWordmark = document.querySelector('.home-mark .wm');
    const railLogo = document.querySelector('.site-rail-logo img');
    if (brandLogo) {
      if (D.hasLogo) {
        brandLogo.hidden = false;
        brandLogo.src = D.logoUrl;
        if (brandWordmark) brandWordmark.hidden = true;
      } else {
        brandLogo.hidden = true;
        if (brandWordmark) brandWordmark.hidden = false;
      }
    }
    if (homeLogo) {
      if (D.hasLogo) {
        homeLogo.hidden = false;
        homeLogo.src = D.logoUrl;
        if (homeWordmark) homeWordmark.hidden = true;
      } else {
        homeLogo.hidden = true;
        if (homeWordmark) homeWordmark.hidden = false;
      }
    }
    if (railLogo && D.hasLogo) railLogo.src = D.logoUrl;
    if (D.hasLogo) {
      if (!document.querySelector('link[rel=icon]')) document.head.insertAdjacentHTML('beforeend', `<link rel="icon" href="${esc(D.logoUrl)}">`);
    }
    const d = D.site && D.site.discord;
    const homeDiscordButton = document.getElementById('homeDiscordButton');
    if (homeDiscordButton && d) {
      homeDiscordButton.href = d;
      homeDiscordButton.target = '_blank';
      homeDiscordButton.rel = 'noopener noreferrer';
      homeDiscordButton.removeAttribute('aria-disabled');
      homeDiscordButton.removeAttribute('tabindex');
    }
    if (d) {
      document.getElementById('discordSlot').outerHTML = `<a class="header-icon-link" href="${esc(d)}" target="_blank" rel="noopener" aria-label="Join the Discord" title="Join the Discord"><img class="header-service-logo" src="/discord-logo.png" alt=""></a>`;
    }
  }

  M.load = async function () {
    const r = await fetch('/api/data');
    if (!r.ok) throw new Error('load failed');
    const D = await r.json();
    D.T = Object.fromEntries(D.teams.map(t => [t.id, t]));
    D.R = Object.fromEntries(D.rounds.map(r => [r.id, r]));
    D.table = M.compute(D);
    D.T2 = Object.fromEntries((D.season2Teams || []).map(team => [team.id, team]));
    D.R2 = Object.fromEntries((D.season2Rounds || []).map(round => [round.id, round]));
    D.season2View = {
      ...D,
      seasonKey: 'season2',
      teams: D.season2Teams || [],
      matches: D.season2Matches || [],
      rounds: D.season2Rounds || [],
      T: D.T2,
      R: D.R2,
    };
    D.season2View.table = M.compute(D.season2View);
    // player totals come from the goal logs
    const tot = M.playerTotals(D);
    D.players.forEach(p => { p.g = tot[p.id].g; p.a = tot[p.id].a; });
    D.P = Object.fromEntries(D.players.map(p => [p.id, p]));
    D.season2View.P = D.P;
    D.profiles = M.profiles(D);
    dress(D);
    return D;
  };
  M.fail = (el, what) => { el.innerHTML = M.empty('Could not load ' + what, 'Check your connection and reload the page.'); };

  // helpers
  M.badge = (t, cls = '') => !t ? '' : t.logo
    ? `<span class="badge has-logo team-logo-container ${cls}"><img class="team-logo-image" src="${esc(t.logo)}" alt=""></span>`
    : `<span class="badge ${cls}" style="--c:${esc(t.color)}" aria-hidden="true">${esc(M.code(t))}</span>`;
  M.code = t => t.short || t.name.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 3).toUpperCase() || t.name.slice(0, 3).toUpperCase();
  M.teamUrl = (t, season = 'season1') => '/team/' + encodeURIComponent(t.slug || t.id)
    + (season === 'season2' ? '?season=season2' : '');
  M.teamLink = (t, text, season = 'season1') => t
    ? `<a class="tlink" href="${M.teamUrl(t, season)}">${esc(text ?? t.name)}</a>`
    : 'Unknown team';
  // A player's name that opens the profile of the home page's player search. Without a profile it stays plain text.
  M.playerLink = (name, id) => id ? `<a class="plink" href="/?player=${encodeURIComponent(id)}">${esc(name)}</a>` : esc(name);
  M.profiles = D => new Set((D.players || []).flatMap(player => [player.id, player.signupId]).filter(Boolean));
  M.empty = (title, text) => `<div class="empty"><b>${esc(title)}</b>${esc(text)}</div>`;

  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  M.parseDate = s => {
    if (!s) return null;
    const value = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s;
    const d = new Date(value);
    return isNaN(d) ? null : d;
  };
  M.toLocalDateTimeInput = value => {
    const date = M.parseDate(value);
    if (!date) return '';
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  M.fromLocalDateTimeInput = value => {
    if (!value) return '';
    const date = new Date(value);
    return isNaN(date) ? '' : date.toISOString();
  };
  M.fmtDate = s => {
    const d = M.parseDate(s); if (!d) return 'Date to be set';
    const time = /T\d/.test(s) ? ', ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '';
    return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${time}`;
  };
  M.month = i => MONTHS[i];
  M.byDate = (x, y) => (M.parseDate(x.date) || new Date(8.64e15)) - (M.parseDate(y.date) || new Date(8.64e15));

  M.status = (m, st) => {
    if (st.decided) return { label: 'Final', cls: '' };
    if (st.started) return { label: 'In progress', cls: 'live' };
    const d = M.parseDate(m.date);
    if (!d) return { label: 'To be scheduled', cls: '' };
    return d > new Date() ? { label: 'Upcoming', cls: '' } : { label: 'Result pending', cls: '' };
  };
  M.played = (m, D) => M.state(m, M.bestOf(D, m)).decided;

  // box score for one series
  M.scoreboard = (m, D, { hideDate = false, showCountdown = false } = {}) => {
    const A = D.T[m.a], B = D.T[m.b], bestOf = M.bestOf(D, m);
    const st = M.state(m, bestOf), s = M.status(m, st), pts = M.points(st);
    const round = D.R[m.round];
    const countdownDate = showCountdown && s.label === 'Upcoming' ? M.parseDate(m.date) : null;
    const headerLabel = round ? round.name
      : hideDate && !st.decided && !showCountdown ? 'Upcoming' : M.fmtDate(m.date);
    const counted = new Set(st.counted);
    const games = M.gamesOf(m, bestOf);
    const cell = (g, side) => {
      if (!g || !counted.has(g)) return '<span class="sb-g">-</span>';
      const mine = side === 'a' ? g.as : g.bs, theirs = side === 'a' ? g.bs : g.as;
      return `<span class="sb-g${mine > theirs ? ' w' : ''}">${mine}</span>`;
    };
    const row = (t, side) => {
      const wins = side === 'a' ? st.wa : st.wb, other = side === 'a' ? st.wb : st.wa;
      const cls = st.decided ? (wins > other ? ' win' : ' lose') : '';
      return `<div class="sb-row${cls}">${M.badge(t)}<span class="sb-name">${M.teamLink(t, undefined, D.seasonKey)}</span>${Array.from({ length: bestOf }, (_, i) => cell(games[i], side)).join('')}<span class="sb-s">${st.started ? wins : '-'}</span></div>`;
    };
    const winner = st.decided ? (st.wa > st.wb ? A : B) : null;
    const playoff = round && round.playoffStage;
    const loser = st.decided ? (st.wa > st.wb ? B : A) : null;
    const foot = pts
      ? playoff
        ? `<span>${esc(M.code(winner))} win ${Math.max(st.wa, st.wb)}-${Math.min(st.wa, st.wb)}</span><span>${round.playoffStage === 'finals'
          ? `Champion: <b>${esc(M.code(winner))}</b> · Finalist: <b>${esc(M.code(loser))}</b>`
          : `Advances: <b>${esc(M.code(winner))}</b> · Eliminated: <b>${esc(M.code(loser))}</b>`}</span>`
        : `<span>${esc(M.code(winner))} win ${Math.max(st.wa, st.wb)}-${Math.min(st.wa, st.wb)}</span><span>Points <b>${esc(M.code(A))} ${pts[0]}</b>, <b>${esc(M.code(B))} ${pts[1]}</b></span>`
      : hideDate
        ? `<span>${playoff ? (round.playoffStage === 'finals' ? `Championship series · Best of ${bestOf}` : `Playoff · Best of ${bestOf} · winner advances`) : `Best of ${bestOf}`}</span>`
        : `<span>${esc(M.fmtDate(m.date))}</span><span>${playoff ? (round.playoffStage === 'finals' ? `Championship series · Best of ${bestOf}` : `Playoff · Best of ${bestOf} · winner advances`) : `Best of ${bestOf}`}</span>`;
    // who scored, one line per team, from the goal log
    const tally = side => {
      const T = new Map(), add = (p, k) => { if (!D.P[p]) return; const r = T.get(p) || { g: 0, a: 0 }; r[k]++; T.set(p, r); };
      M.goalsOf(m, bestOf).filter(x => x.t === side).forEach(x => { add(x.s, 'g'); add(x.a1, 'a'); add(x.a2, 'a'); });
      return [...T].sort((x, y) => y[1].g - x[1].g || y[1].a - x[1].a);
    };
    const line = (t, rows) => !rows.length ? '' : `<p><b>${esc(M.code(t))}</b> ${rows.map(([p, r]) =>
      M.playerLink(D.P[p].name, p) + ' ' + [r.g ? r.g + 'G' : '', r.a ? r.a + 'A' : ''].filter(Boolean).join(' ')).join(', ')}</p>`;
    const la = line(A, tally('a')), lb = line(B, tally('b'));
    const scoring = la || lb ? `<div class="sb-pl">${la}${lb}</div>` : '';
    return `<article class="sb bo${bestOf}${st.started ? '' : ' up'}" aria-label="${esc(A ? A.name : '')} against ${esc(B ? B.name : '')}">
      <div class="sb-head"><span>${esc(headerLabel)}</span><span class="st ${s.cls}"${countdownDate ? ` data-match-countdown="${countdownDate.getTime()}" data-match-date="${esc(m.date)}"` : ''}>${esc(s.label)}</span></div>
      <div class="sb-cols" aria-hidden="true"><span></span><span></span>${Array.from({ length: bestOf }, (_, i) => `<span>G${i + 1}</span>`).join('')}<span>Series</span></div>
      ${row(A, 'a')}${row(B, 'b')}
      ${scoring}<div class="sb-foot">${foot}</div></article>`;
  };

  // admin text -> paragraphs, https links clickable
  M.prose = text => String(text || '').split(/\n\s*\n/).filter(p => p.trim()).map(p =>
    '<p>' + esc(p.trim()).replace(/\n/g, '<br>').replace(/https:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`) + '</p>').join('');

  shell();
})(window);
