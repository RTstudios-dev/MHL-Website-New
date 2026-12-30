// The page behind "Join server" in Discord, see pug-join.js. It starts Puck by itself, once for each click in Discord.
// What is after the # is the key from the bot's private message: it never reaches the server's log, and goes out of the
// address bar before anything else happens. The browser keeps it, and whether Puck was started, with this one entry of its
// history: so a page that is loaded again, gone back to or restored still has its button, but does not start Puck again.
(() => {
  const $ = id => document.getElementById(id), path = location.pathname.replace(/\/+$/, ''), number = path.split('/').pop();
  const kept = history.state && history.state.pug === number ? history.state : { pug: number, key: '', started: false };
  if (/^#[0-9a-f]{32}$/.test(location.hash)) Object.assign(kept, { key: location.hash.slice(1), started: false });
  // Signing in leaves this page and comes back as a new entry: the key waits in this tab. Coming back is still the same click.
  const store = 'mhl-pug-' + number;
  let link = false; // they said yes to linking: by the sign-in this page asked for, or by the button
  try {
    const waiting = sessionStorage.getItem(store);
    link = sessionStorage.getItem(store + '-link') !== null; sessionStorage.removeItem(store + '-link');
    if (waiting !== null && !kept.started) { if (!kept.key && /^[0-9a-f]{32}$/.test(waiting)) kept.key = waiting; sessionStorage.removeItem(store); }
  } catch { /* the page works without it */ }
  const leave = () => { try { sessionStorage.setItem(store, kept.key); } catch { /* then they sign in, and are known by that */ } };
  const keep = () => history.replaceState(kept, '', path);
  keep();
  $('pugTitle').textContent = 'Join PUG #' + number;
  $('pugStart').textContent = 'Join Server - PUG #' + number;
  const show = (text, ...buttons) => {
    $('pugState').textContent = text;
    for (const id of ['pugStart', 'pugDiscord', 'pugSignIn', 'pugLink', 'pugSkip', 'pugAgain', 'pugHelp']) $(id).hidden = !buttons.includes(id);
  };
  // Said once in this browser, the first time that it is going to ask.
  const tip = () => {
    try { if (localStorage.getItem('mhl-steam-tip')) return; localStorage.setItem('mhl-steam-tip', '1'); } catch { /* then it is said each time */ }
    $('pugTip').hidden = false;
  };
  let linked = '';
  const started = () => show(linked + "Puck opened but you didn't join? Wait until you see the main menu, then click again.", 'pugStart', 'pugHelp');
  // The page is there in a moment. Not longer than a second in any case.
  const loaded = new Promise(done => { if (document.readyState === 'complete') return done(); addEventListener('load', () => setTimeout(done), { once: true }); setTimeout(done, 1000); });
  let skip = false, asked = false;
  const join = async () => {
    show('Looking for the server…');
    let response, result;
    try {
      response = await fetch('/api/pug/' + encodeURIComponent(number) + '/join', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(kept.key ? { key: kept.key } : {}), ...(link ? { link: true } : {}) }) });
      result = await response.json();
    } catch { return show('The website did not answer.', 'pugAgain', 'pugHelp'); }
    $('pugSignIn').href = '/auth/steam?return=' + encodeURIComponent(path);
    $('pugDiscord').href = '/auth/discord?return=' + encodeURIComponent(path);
    asked = !!result.ask;
    if (response.ok && result.confirm && !skip && !kept.started)
      return show('First time here? Link your Steam account to your Discord account, once. Only do this if the link came from your own private message.', 'pugLink', 'pugSkip');
    if (response.ok && result.ask && !skip && !kept.started)
      return show('First time here? Sign in with Steam once. That links your account, and Puck starts right after it.', 'pugSignIn', 'pugSkip');
    if (response.ok && /^steam:\/\/run\//.test(result.steamUrl)) {
      $('pugStart').href = result.steamUrl;
      if (kept.started) return show('Press Join Server to join the server.', 'pugStart', 'pugHelp');
      if (result.linked) linked = 'Your Steam account is linked to your Discord account now. Not right? Undo it on your player page. ';
      show(linked + 'Starting Puck and joining the server…', 'pugStart', 'pugHelp');
      tip();
      await loaded; // opened earlier, it would stop the page from loading
      kept.started = true; keep();
      location.href = result.steamUrl;
      started();
      return;
    }
    show(result.error || 'Something went wrong.', ...(response.status === 401 ? [result.login ? 'pugDiscord' : 'pugSignIn'] : response.status === 403 && result.login ? ['pugDiscord'] : response.status === 404 || response.status === 403 ? [] : ['pugAgain']));
  };
  $('pugStart').addEventListener('click', () => { kept.started = true; keep(); started(); });
  $('pugAgain').addEventListener('click', join);
  $('pugLink').addEventListener('click', () => { link = true; join(); });
  $('pugSignIn').addEventListener('click', () => { if (asked) try { sessionStorage.setItem(store + '-link', '1'); } catch { /* then the page asks */ } });
  $('pugSkip').addEventListener('click', () => { skip = true; join(); });
  for (const id of ['pugSignIn', 'pugDiscord']) $(id).addEventListener('click', leave);
  join();
})();
