// The page behind "Join server" in Discord, see pug-join.js. It starts Puck by itself, once for each click in Discord.
// What is after the # is the key from the bot's private message: it never reaches the server's log, and goes out of the
// address bar before anything else happens. The browser keeps it, and whether Puck was started, with this one entry of its
// history: so a page that is loaded again, gone back to or restored still has its button, but does not start Puck again.
(() => {
  const $ = id => document.getElementById(id), path = location.pathname.replace(/\/+$/, ''), number = path.split('/').pop();
  const kept = history.state && history.state.pug === number ? history.state : { pug: number, key: '', started: false };
  if (/^#[0-9a-f]{32}$/.test(location.hash)) Object.assign(kept, { key: location.hash.slice(1), started: false });
  const keep = () => history.replaceState(kept, '', path);
  keep();
  $('pugTitle').textContent = 'Join PUG #' + number;
  $('pugStart').textContent = 'Join Server - PUG #' + number;
  const show = (text, ...buttons) => {
    $('pugState').textContent = text;
    for (const id of ['pugStart', 'pugSignIn', 'pugAgain', 'pugHelp']) $(id).hidden = !buttons.includes(id);
  };
  // Said once in this browser, the first time that it is going to ask.
  const tip = () => {
    try { if (localStorage.getItem('mhl-steam-tip')) return; localStorage.setItem('mhl-steam-tip', '1'); } catch { /* then it is said each time */ }
    $('pugTip').hidden = false;
  };
  const started = () => show("Puck opened but you didn't join? Wait until you see the main menu, then click again.", 'pugStart', 'pugHelp');
  // The page is there in a moment. Not longer than a second in any case.
  const loaded = new Promise(done => { if (document.readyState === 'complete') return done(); addEventListener('load', () => setTimeout(done), { once: true }); setTimeout(done, 1000); });
  const join = async () => {
    show('Looking for the server…');
    let response, result;
    try {
      response = await fetch('/api/pug/' + encodeURIComponent(number) + '/join', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(kept.key ? { key: kept.key } : {}) });
      result = await response.json();
    } catch { return show('The website did not answer.', 'pugAgain', 'pugHelp'); }
    if (response.ok && /^steam:\/\/run\//.test(result.steamUrl)) {
      $('pugStart').href = result.steamUrl;
      if (kept.started) return show('Press Join Server to join the server.', 'pugStart', 'pugHelp');
      show('Starting Puck and joining the server…', 'pugStart', 'pugHelp');
      tip();
      await loaded; // opened earlier, it would stop the page from loading
      kept.started = true; keep();
      location.href = result.steamUrl;
      started();
      return;
    }
    $('pugSignIn').href = '/auth/steam?return=' + encodeURIComponent(path);
    show(result.error || 'Something went wrong.', ...(response.status === 401 ? ['pugSignIn'] : response.status === 404 || response.status === 403 ? [] : ['pugAgain']));
  };
  $('pugStart').addEventListener('click', () => { kept.started = true; keep(); started(); });
  $('pugAgain').addEventListener('click', join);
  join();
})();
