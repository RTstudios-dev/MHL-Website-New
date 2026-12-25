(() => {
  const overlay = document.getElementById('homePresentOverlay');
  const gift = document.getElementById('gift');
  const message = document.getElementById('homePresentMessage');
  const status = document.getElementById('homePresentStatus');
  const title = document.getElementById('homePresentTitle');
  const reveal = document.getElementById('homePresentReveal');
  const preview = document.getElementById('homePresentPreview');
  const editorLink = document.getElementById('homePresentEditorLink');
  if (!overlay || !gift || !message || !status || !title || !reveal || !preview || !editorLink) return;

  let present = null;
  let opening = false;
  let claimed = false;
  let previousFocus = null;

  const reset = () => {
    gift.removeEventListener('animationend', shakeFinished);
    gift.hidden = false;
    gift.classList.remove('shake', 'open');
    gift.disabled = false;
    gift.setAttribute('aria-label', 'Open your Christmas present');
    opening = false;
    claimed = false;
    present = null;
    preview.removeAttribute('src');
    preview.hidden = true;
    editorLink.hidden = true;
    reveal.hidden = true;
    title.hidden = true;
    message.hidden = false;
    message.textContent = 'Click to open';
    status.textContent = '';
    message.classList.remove('error');
    document.body.style.overflow = '';
  };

  const close = () => {
    overlay.hidden = true;
    reset();
    if (previousFocus && previousFocus.isConnected) previousFocus.focus();
  };

  const claimPresent = async () => {
    const openingPresent = present;
    try {
      const response = await fetch('/api/player/christmas-present/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: openingPresent.id }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not open this present.');
      claimed = true;
      if (overlay.hidden) return;
      title.textContent = openingPresent.message || 'A Christmas present for you';
      title.hidden = false;
      gift.hidden = true;
      preview.src = openingPresent.previewImage;
      preview.hidden = false;
      editorLink.href = result.editorUrl;
      editorLink.hidden = false;
      reveal.hidden = false;
      message.hidden = true;
      status.textContent = `Unlocked: ${openingPresent.rewardName}`;
      gift.setAttribute('aria-label', 'Opened Christmas present');
    } catch (error) {
      if (overlay.hidden) return;
      gift.classList.remove('shake', 'open');
      gift.disabled = false;
      gift.setAttribute('aria-label', 'Open your Christmas present');
      opening = false;
      message.textContent = error.message || 'Could not open this present. Try again.';
      status.textContent = message.textContent;
      message.classList.add('error');
    }
  };

  const shakeFinished = event => {
    if (event.target !== gift || event.animationName !== 'home-present-shake') return;
    gift.removeEventListener('animationend', shakeFinished);
    gift.classList.remove('shake');
    gift.classList.add('open');
    claimPresent();
  };

  gift.addEventListener('click', () => {
    if (opening || claimed || !present) return;
    opening = true;
    gift.disabled = true;
    message.textContent = 'Opening your present…';
    message.classList.remove('error');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      gift.classList.add('open');
      claimPresent();
      return;
    }
    gift.classList.add('shake');
    gift.addEventListener('animationend', shakeFinished);
  });
  overlay.addEventListener('click', event => {
    if (event.target === overlay) close();
  });
  document.addEventListener('keydown', event => {
    if (!overlay.hidden && event.key === 'Escape') close();
  });

  fetch('/api/player/christmas-present', { cache: 'no-store' })
    .then(async response => {
      if (response.status === 401 || response.status === 404) return null;
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not check for a present.');
      return result.present || null;
    })
    .then(result => {
      if (!result) return;
      present = result;
      previousFocus = document.activeElement;
      overlay.hidden = false;
      document.body.style.overflow = 'hidden';
      gift.focus();
    })
    .catch(error => console.error('Could not load a Christmas present:', error));
})();
