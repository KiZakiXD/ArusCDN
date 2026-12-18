/* ArusCDN — by @kizakixd (github.com/KiZakiXD · instagram @iamkizakixd · telegram @kizakixd) */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g,
  (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const key = () => $('#key').value.trim();
const headers = () => key() ? { authorization: `Bearer ${key()}` } : {};
$('#key').value = localStorage.getItem('arus-key') ?? '';
$('#key').addEventListener('change', () =>
  localStorage.setItem('arus-key', key()));

function human(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes, i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
}

async function upload(file) {
  $('#status').textContent = `Uploading ${file.name}...`;
  const res = await fetch(`/api/files/${encodeURIComponent(file.name)}`, {
    method: 'PUT',
    headers: { ...headers(),
      'x-arus-visibility': $('#private').checked ? 'private' : 'public' },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.status);
  $('#status').textContent =
    `${file.name} -> ${data.url}${data.deduped ? ' (deduped)' : ''}`;
}

async function refresh() {
  const q = encodeURIComponent($('#search').value.trim());
  const [filesRes, statsRes] = await Promise.all([
    fetch(`/api/files?q=${q}`, { headers: headers() }),
    fetch('/api/stats', { headers: headers() }),
  ]);
  if (!filesRes.ok) {
    $('#files').innerHTML = '<li>Enter a valid API key to list files.</li>';
    return;
  }
  const files = await filesRes.json();
  const stats = await statsRes.json().catch(() => ({}));
  $('#stats').textContent = stats.files !== undefined
    ? `${stats.files} files · ${human(stats.storedBytes)} stored · ${stats.downloads} downloads`
    : '';
  $('#files').innerHTML = files.map((f) => `
    <li><span class="grow"><b>${esc(f.name)}</b><br>
      <small>${human(f.size)} · ${esc(f.visibility)} · ${f.downloads} downloads<br>
      ${esc(f.url)}</small></span>
      <button data-copy="${esc(f.url)}">Copy link</button>
      <button class="ghost" data-rename="${f.id}">Rename</button>
      <button class="ghost" data-delete="${f.id}">Delete</button></li>`).join('')
    || '<li>No files yet.</li>';
  document.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', () => navigator.clipboard.writeText(b.dataset.copy)));
  document.querySelectorAll('[data-delete]').forEach((b) =>
    b.addEventListener('click', async () => {
      await fetch(`/api/files/${b.dataset.delete}`,
        { method: 'DELETE', headers: headers() });
      refresh();
    }));
  document.querySelectorAll('[data-rename]').forEach((b) =>
    b.addEventListener('click', async () => {
      const name = prompt('New name');
      if (!name) return;
      await fetch(`/api/files/${b.dataset.rename}`, { method: 'PATCH',
        headers: { ...headers(), 'content-type': 'application/json' },
        body: JSON.stringify({ name }) });
      refresh();
    }));
}

const drop = $('#drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', async (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  for (const file of e.dataTransfer.files) await upload(file).catch(alert);
  refresh();
});
$('#picker').addEventListener('change', async (e) => {
  for (const file of e.target.files) await upload(file).catch(alert);
  refresh();
});
$('#search').addEventListener('input', refresh);
refresh();
