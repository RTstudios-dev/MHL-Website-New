// Staff can delete a clip, on its own page and in the list of all.
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-delete]');
  if (!button || !confirm('Delete this clip? Its link stops working.')) return;
  button.disabled = true;
  const response = await fetch('/api/admin/clips/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: button.dataset.delete }) }).catch(() => null);
  if (!response || !response.ok) { button.disabled = false; button.textContent = 'That did not work. Try again.'; return; }
  const row = button.closest('li');
  if (row) row.remove(); else location.href = '/clips';
});
