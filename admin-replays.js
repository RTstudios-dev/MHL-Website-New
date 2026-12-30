// Two tabs of the admin page. "Replays": delete a replay or bring it back; the game and its stats always stay.
// "Auto Post": the texts that go with a highlight video on Instagram and TikTok.
window.MHLAdminReplays = (() => {
  const make = (tag, props = {}, ...children) => {
    const element = Object.assign(document.createElement(tag), props);
    element.append(...children);
    return element;
  };
  const call = async (url, body) => {
    const response = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(response.status === 401 ? 'Sign in as admin again.' : answer.error || 'The website did not answer.');
    return answer;
  };
  const nameOf = game => [game.pugNumber ? 'PUG #' + game.pugNumber : game.league ? 'League game' : 'PUG', `${game.blueScore ?? '–'}:${game.redScore ?? '–'}`,
    new Date(game.playedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }), game.seconds ? `${Math.floor(game.seconds / 60)}:${String(Math.round(game.seconds % 60)).padStart(2, '0')} min` : '',
    game.forfeit ? 'Forfeit' : game.unfinished ? 'Not finished' : ''].filter(Boolean).join(' · ');

  function replays() {
    const says = make('p', { className: 'note' }), search = make('input', { type: 'search', placeholder: 'PUG number, score or date' });
    says.setAttribute('role', 'status');
    search.setAttribute('aria-label', 'Search replays');
    const there = make('div'), deleted = make('div'), many = 50;
    let state = null, shown = many;
    const row = (game, gone) => {
      const name = nameOf(game), button = make('button', { type: 'button', className: gone ? 'btn sm' : 'btn sm del', textContent: gone ? 'Restore' : 'Delete' });
      button.onclick = async () => {
        if (!gone && !confirm(`Delete this replay?\n${name}\n\nThe game and its stats stay. You can restore the replay below.`)) return;
        button.disabled = true;
        try { state = await call('/api/admin/replays', { id: game.id, removed: !gone }); draw(); says.textContent = `${gone ? 'Restored' : 'Deleted'}: ${name}`; } catch (error) {
          button.disabled = false;
          says.textContent = `Nothing was changed. ${error.message}`;
        }
      };
      return make('div', { style: 'display:flex;flex-wrap:wrap;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)' }, make('span', { style: 'flex:1 1 260px', textContent: name }),
        ...(gone ? [] : [make('a', { className: 'lnk', href: '/replays?id=' + encodeURIComponent(game.id), target: '_blank', textContent: 'Watch' })]), button);
    };
    const draw = () => {
      const words = search.value.trim().toLowerCase(), fits = game => nameOf(game).toLowerCase().includes(words);
      const list = state.replays.filter(fits), old = state.removed.filter(fits);
      there.replaceChildren(make('h3', { textContent: `Replays (${list.length})` }), ...list.slice(0, shown).map(game => row(game, false)),
        ...(list.length > shown ? [make('button', { type: 'button', className: 'btn sm', textContent: 'Show more', style: 'margin-top:12px', onclick: () => { shown += many; draw(); } })] : []));
      deleted.replaceChildren(make('h3', { textContent: `Deleted (${old.length})`, style: 'margin-top:28px' }), ...(old.length ? old.map(game => row(game, true)) : [make('p', { className: 'help', textContent: 'None.' })]));
    };
    search.oninput = () => { shown = many; if (state) draw(); };
    says.textContent = 'Loading…';
    call('/api/admin/replays').then(answer => { state = answer; says.textContent = ''; draw(); }, error => { says.textContent = error.message; });
    return make('section', {}, make('h2', { textContent: 'Replays' }), make('p', { className: 'help', textContent: 'Deleting takes a replay off the website. The game and everybody\'s stats stay.' }), search, says, there, deleted);
  }

  function autoPost() {
    const says = make('p', { className: 'note' }), fields = {}, button = make('button', { type: 'button', className: 'btn', textContent: 'Save', disabled: true });
    says.setAttribute('role', 'status');
    const area = (key, label, limit) => {
      const count = make('span', { className: 'help' }), text = fields[key] = make('textarea', { rows: 11, maxLength: limit, disabled: true, style: 'width:100%;font:inherit' });
      text.oninput = () => { count.textContent = `${text.value.length} of ${limit} characters`; };
      return make('div', { style: 'margin:18px 0' }, make('label', { style: 'display:grid;gap:8px' }, make('b', { textContent: label }), text), count);
    };
    const put = texts => { for (const key of Object.keys(fields)) { fields[key].value = texts[key]; fields[key].disabled = false; fields[key].oninput(); } button.disabled = false; };
    button.onclick = async () => {
      button.disabled = true;
      try { put(await call('/api/admin/auto-post', Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value])))); says.textContent = 'Saved.'; } catch (error) { says.textContent = `Not saved. ${error.message}`; }
      button.disabled = false;
    };
    const box = make('section', {}, make('h2', { textContent: 'Auto Post' }),
      make('p', { className: 'help', textContent: 'The text that goes with a highlight video. {game} becomes the name of the game, for example PUG #1234.' }),
      area('instagram', 'Instagram', 2200), area('tiktok', 'TikTok', 2200), button, says);
    call('/api/auto-post').then(put, error => { says.textContent = error.message; });
    return box;
  }
  return { replays, autoPost };
})();
