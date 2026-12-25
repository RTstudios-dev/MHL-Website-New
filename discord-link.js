// Linking Discord and Steam on the player page: what comes after Discord's login, "Connect Discord", "Unlink", and the
// code from /link for when the login cannot be used.
(async () => {
  const $ = id => document.getElementById(id);
  const call = async (body, path = '/api/player/discord') => {
    const response = await fetch(path, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : { cache: 'no-store' });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(result.error || 'Something went wrong.'), { status: response.status });
    return result;
  };

  // ---------- back from Discord ----------
  const button = (text, action, line) => {
    const made = document.createElement(typeof action === 'string' ? 'a' : 'button');
    made.className = 'btn' + (line ? ' line' : '');
    made.textContent = text;
    if (typeof action === 'string') made.href = action; else { made.type = 'button'; made.addEventListener('click', action); }
    return made;
  };
  const STEAM = '/auth/steam?return=/link-discord';
  const again = () => button('Try again', '/auth/discord');
  const showStep = ({ step, discordName, steamName, accounts, other }) => {
    const who = discordName ? 'Discord account "' + discordName + '"' : 'Discord account';
    const [text, buttons = [], bad = true] = {
      done: ['Done. Your ' + who + ' is linked to the Steam account "' + steamName + '". You can close this page.', [], false],
      choose: ['Which Steam account belongs to your ' + who + '?', [...accounts.map(account => button(account.name, () => choose(account.steamId))),
        ...(other ? [button('Another Steam account', STEAM, true)] : [])], false],
      steam: ['One step left: Discord has no verified Steam account for your ' + who + '. Sign in with Steam to finish.', [button('Sign in with Steam', STEAM)], false],
      'steam-taken': ['The Steam account "' + steamName + '" is linked to another Discord account. If it is yours, sign in with Steam here and press Unlink, or ask staff.'],
      'discord-taken': ['Your ' + who + ' is linked to another Steam account. Use /unlink in Discord first, then try again.', [again()]],
      cancelled: ['You cancelled the Discord login. Nothing was linked.', [again()]],
      failed: ['Discord did not answer as expected. Nothing was linked.', [again()]],
      busy: ['Too many attempts. Wait a few minutes.'],
      off: ['The Discord login is not set up yet. Use /link in Discord: it gives you a code to enter here after signing in with Steam.'],
    }[step] || ['This took too long. Please start again.', [again()]];
    $('discordStepText').className = 'steam-link ' + (bad ? 'off' : 'on');
    $('discordStepText').textContent = text;
    $('discordStepButtons').replaceChildren(...buttons);
    $('discordStep').classList.toggle('open', step === 'steam' || step === 'choose'); // hides the page's own Steam button, which would not link
    $('discordStep').hidden = false;
  };
  const choose = async steamId => {
    try { showStep(await call({ steamId }, '/api/player/discord/login')); await profile(); }
    catch (error) { $('discordStepText').className = 'steam-link off'; $('discordStepText').textContent = error.message; $('discordStepButtons').replaceChildren(again()); }
  };
  const asked = new URLSearchParams(location.search);
  if (asked.has('discord') || asked.has('steam')) {
    const next = await call(null, '/api/player/discord/login').catch(() => ({ step: 'failed' }));
    if (asked.has('discord') || next.step === 'steam') showStep(next); // the Steam sign-in failed or was another one: still to do
  }

  // ---------- the signed-in player ----------
  let state = {};
  const show = (message, bad) => {
    $('discordState').className = 'steam-link ' + (bad || !state.linked ? 'off' : 'on');
    $('discordState').textContent = message || (state.linked ? '✓ Discord linked' : '✗ Discord not linked');
    $('discordConnect').hidden = state.linked || !state.login;
    $('discordUnlink').hidden = !state.linked;
    $('discordCodeBox').hidden = state.linked;
    if (!state.login) $('discordCodeBox').open = true;
    $('discordLink').hidden = false;
  };
  async function profile() {
    try { state = await call(); } catch { return; } // signed out: nothing to show
    show();
  }
  await profile();
  $('discordForm').addEventListener('submit', async event => {
    event.preventDefault();
    const code = $('discordCode').value.trim();
    try {
      const { confirm: name } = await call({ code });
      if (!window.confirm('Link the Discord account "' + name + '" to your Steam account?\n\nOnly continue if that is YOUR Discord account.')) return;
      state = await call({ code, confirm: true });
      show();
    } catch (error) { show(error.message, true); }
  });
  $('discordUnlink').addEventListener('click', async () => {
    if (!window.confirm('Unlink your Discord account?')) return;
    try { state = await call({ action: 'unlink' }); show(); } catch (error) { show(error.message, true); }
  });
})();
