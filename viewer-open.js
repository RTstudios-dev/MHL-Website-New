// Opens a replay or a live game over the whole window, from any page that loads this file: every link to /replays?id=… or ?live=…
// does it. The page underneath stays as it is, so Esc, Back or the button lead to the same place on it. The address becomes the
// replay's own, to copy or to reload; opened directly it lies over the Replays page.
// The viewer itself (replay-viewer.js, three.js, the recording) is loaded only then.
(() => {
  const page = document.documentElement, meta = document.querySelector('meta[name=viewport]');
  let shown = null, loading = null;

  // The address of a replay, or null for anything else.
  const replayAt = address => {
    let url;
    try { url = new URL(address, location.href); } catch { return null; }
    return url.origin === location.origin && url.pathname === '/replays' && (url.searchParams.get('id') || url.searchParams.get('live')) ? url : null;
  };
  const script = src => new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = reject; document.head.append(s); });
  const load = () => loading || (loading = Promise.all([import('/replay-viewer.js'), window.MHLR || script('/replay-format.js')]).then(([module]) => module, error => { loading = null; throw error; }));

  function show(url) {
    if (shown) end();
    const root = document.createElement('div'), from = document.activeElement, title = document.title, view = meta && meta.content;
    root.className = 'rv';
    root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', '3D replay');
    root.innerHTML = '<div class="rv-main"><p class="rv-note" role="status">Loading the replay…</p><header class="rv-top"><button class="rv-back" type="button">Back</button></header></div>';
    root.querySelector('.rv-back').onclick = close;
    const early = event => { if (event.key === 'Escape' && !shown.viewer) close(); };
    addEventListener('keydown', early);
    const others = [...document.body.children].filter(e => !e.inert && e.tagName !== 'SCRIPT');
    others.forEach(e => { e.inert = true; });
    const place = [scrollX, scrollY];
    document.body.append(root);
    page.classList.add('viewer-open');
    if (meta) meta.content = view + ',viewport-fit=cover'; // up to the edges of a phone with a notch
    root.querySelector('.rv-back').focus({ preventScroll: true });
    const mine = shown = { address: url.href, viewer: null, end() {
      removeEventListener('keydown', early);
      if (mine.viewer) mine.viewer.destroy();
      root.remove();
      page.classList.remove('viewer-open');
      others.forEach(e => { e.inert = false; });
      if (meta) meta.content = view;
      document.title = title;
      scrollTo({ left: place[0], top: place[1], behavior: 'instant' });
      if (from && from.isConnected && from !== document.body) from.focus({ preventScroll: true });
    } };
    load().then(({ openReplay }) => { if (shown === mine) mine.viewer = openReplay({ root, query: url.searchParams, close }); }, () => {
      if (shown === mine) root.querySelector('.rv-note').textContent = 'Could not load the 3D viewer. Check your connection and reload the page.';
    });
  }
  const end = () => { const old = shown; shown = null; old.end(); };
  const hide = () => { if (shown) { end(); dispatchEvent(new Event('viewerclosed')); } };

  // What the address says is what is on the screen.
  function follow() {
    const url = replayAt(location.href);
    if (!url) hide(); else if (!shown || shown.address !== url.href) show(url);
  }
  function close() {
    if (history.state && history.state.replay) history.back(); // the page it was opened from
    else { history.replaceState(null, '', '/replays'); follow(); }
  }
  function open(address) {
    const url = replayAt(address);
    if (!url) return location.assign(address);
    history.pushState({ replay: true }, '', url);
    follow();
  }
  addEventListener('popstate', follow);

  const linkOf = event => { const a = event.target.closest && event.target.closest('a[href]'); return a && !a.hasAttribute('download') && !/^_(?!self)/.test(a.getAttribute('target') || '') ? replayAt(a.getAttribute('href')) : null; };
  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const url = linkOf(event);
    if (url) { event.preventDefault(); open(url.href); }
  });
  // Pointing at a replay already fetches the viewer, so that it is there sooner.
  document.addEventListener('pointerover', event => { if (!loading && linkOf(event)) load().catch(() => { /* again on the click */ }); });

  window.MHLViewer = { open, close, get shown() { return !!shown; } };
  follow();
})();
