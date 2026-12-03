import { getSettings, saveSettings, listNotes, importNotes, newId } from '../lib/store.js';
import { createZip, safeFileName } from '../lib/zip.js';
import { installFor, INSTALL_DOCS, MENU_GROUPS } from '../lib/browser-theme.js';

const $ = (id) => document.getElementById(id);
const IS_MAC = navigator.platform.startsWith('Mac');
const prettyShortcut = (s) => IS_MAC
  ? s.replace('MacCtrl+', '⌃').replace('Alt+', '⌥').replace('Shift+', '⇧').replace('Command+', '⌘').replace('Ctrl+', '⌘')
  : s;
const ACCENTS = [['Periwinkle', '#7c9cff'], ['Violet', '#9a6bff'], ['Rose', '#f05d94'], ['Amber', '#f2a12c'], ['Mint', '#2fb68f'], ['Ocean', '#2a9df4'], ['Graphite', '#6b7280']];
// Swatches show each preset's identity (same in light and dark); the presets themselves live in shared/wallpapers.css.
const WALLPAPERS = {
  aurora: 'linear-gradient(135deg, #a5b8ff, #f3b6e6 55%, #9fe3d8)',
  dusk: 'linear-gradient(135deg, #ffcfa8, #b49cff)',
  mist: 'linear-gradient(135deg, #e3e9ee, #aab4be)',
  ocean: 'linear-gradient(135deg, #78c6ff, #7cf0d0)',
  graphite: 'linear-gradient(135deg, #5a5f86, #15151d)',
};

const statusTimers = new WeakMap();
/** Inline status that fades out after a few seconds (errors stay until the next action). */
function status(el, text, error = false) {
  el.textContent = text;
  el.classList.toggle('error', error);
  el.classList.remove('fade');
  clearTimeout(statusTimers.get(el));
  if (!error) statusTimers.set(el, setTimeout(() => el.classList.add('fade'), 4000));
}

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ── feeds ──
const originPattern = (u) => `${u.protocol}//${u.hostname}/*`;

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
function relTime(t) {
  const s = Math.round((t - Date.now()) / 1000);
  if (s > -45) return 'just now';
  if (s > -3600) return rtf.format(Math.round(s / 60), 'minute');
  if (s > -86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}
let knownFeedUrls = new Set();

let feedsRender = 0;
async function renderFeeds() {
  const my = ++feedsRender; // concurrent renders (storage events) must not interleave rows
  const { feeds } = await getSettings();
  knownFeedUrls = new Set(feeds.map((f) => f.url));
  const caches = await browser.storage.local.get(feeds.map((f) => 'feed:' + f.id));
  if (my !== feedsRender) return;
  const list = $('feeds');
  list.replaceChildren();
  for (const f of feeds) {
    const cache = caches['feed:' + f.id];
    const li = document.createElement('li');
    const dot = document.createElement('span'); dot.className = 'dot'; dot.style.background = f.color;
    const meta = document.createElement('div'); meta.className = 'meta';
    const name = document.createElement('b'); name.textContent = f.name;
    const sub = document.createElement('small');
    if (cache?.error) { sub.className = 'err'; sub.textContent = `Last refresh failed: ${cache.error}`; }
    else if (cache?.fetchedAt) sub.textContent = `${cache.events.length} events · updated ${relTime(cache.fetchedAt)}`;
    else sub.textContent = 'Waiting for first refresh…';
    meta.append(name, sub);
    const del = document.createElement('button'); del.type = 'button'; del.className = 'remove'; del.textContent = 'Remove';
    del.setAttribute('aria-label', `Remove ${f.name}`);
    del.addEventListener('click', () => removeFeed(f.id));
    li.append(dot, meta, del);
    list.append(li);
  }
}

$('feed-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const st = $('feed-status');
  let u;
  try {
    u = new URL($('feed-url').value.trim().replace(/^webcal:/i, 'https:'));
    if (!/^https?:$/.test(u.protocol)) throw new Error();
  } catch { return status(st, 'That doesn’t look like an http(s) or webcal link.', true); }
  if (knownFeedUrls.has(u.href)) return status(st, 'That calendar is already added.', true);
  // permissions.request must run synchronously inside the click/submit handler.
  browser.permissions.request({ origins: [originPattern(u)] }).then(async (granted) => {
    if (!granted) return status(st, `UltraFox needs permission to read ${u.hostname} to fetch the calendar.`, true);
    const { feeds } = await getSettings();
    const feed = { id: newId(), name: $('feed-name').value.trim() || u.hostname, url: u.href, color: $('feed-color').value };
    await saveSettings({ feeds: [...feeds, feed] });
    $('feed-form').reset();
    status(st, 'Added. Fetching…');
    await browser.runtime.sendMessage({ type: 'refresh-feeds' });
    const cache = (await browser.storage.local.get('feed:' + feed.id))['feed:' + feed.id];
    status(st, cache?.error ? `Added, but the first fetch failed: ${cache.error}` : `Added ${feed.name} · ${cache?.events.length ?? 0} events.`, !!cache?.error);
    renderFeeds();
  });
});

async function removeFeed(id) {
  const { feeds } = await getSettings();
  const gone = feeds.find((f) => f.id === id);
  const rest = feeds.filter((f) => f.id !== id);
  await saveSettings({ feeds: rest });
  await browser.storage.local.remove('feed:' + id);
  if (gone) {
    const origin = originPattern(new URL(gone.url));
    if (!rest.some((f) => originPattern(new URL(f.url)) === origin)) browser.permissions.remove({ origins: [origin] }).catch(() => {});
  }
  renderFeeds();
}

// ── look ──
async function renderLook() {
  const s = await getSettings();
  const wp = $('wallpaper');
  if (s.wallpaper === 'custom' && s.customWallpaper?.startsWith('data:image/') && !/["\\\n]/.test(s.customWallpaper)) {
    wp.removeAttribute('data-wallpaper');
    wp.style.setProperty('--wallpaper', `url("${s.customWallpaper}")`);
  } else {
    wp.style.removeProperty('--wallpaper');
    wp.dataset.wallpaper = s.wallpaper || 'aurora';
  }
  document.documentElement.style.setProperty('--uf-accent', s.accent);
  const sw = $('wallpapers');
  sw.replaceChildren();
  for (const [id, preview] of Object.entries(WALLPAPERS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(s.wallpaper === id));
    b.setAttribute('aria-label', id[0].toUpperCase() + id.slice(1));
    b.title = id[0].toUpperCase() + id.slice(1);
    b.dataset.wallpaper = id;
    b.style.background = preview;
    b.addEventListener('click', async () => { await saveSettings({ wallpaper: id }); renderLook(); });
    sw.append(b);
  }
  if (s.customWallpaper?.startsWith("data:image/") && !/["\\\n]/.test(s.customWallpaper)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(s.wallpaper === 'custom'));
    b.setAttribute('aria-label', 'Your image');
    b.style.background = `center / cover url("${s.customWallpaper}")`;
    b.addEventListener('click', async () => { await saveSettings({ wallpaper: 'custom' }); renderLook(); });
    sw.append(b);
  }
  const acc = $('accents');
  acc.replaceChildren();
  for (const [name, color] of ACCENTS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'accent';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(s.accent.toLowerCase() === color));
    b.setAttribute('aria-label', name);
    b.title = name;
    b.style.background = color;
    b.addEventListener('click', async () => { await saveSettings({ accent: color }); renderLook(); });
    acc.append(b);
  }
  $('accent').value = s.accent;
  for (const cb of document.querySelectorAll('[data-panel]')) cb.checked = s.panels[cb.dataset.panel];
  $('tint-browser').checked = s.tintBrowser !== false;
}

$('wallpaper-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  // Downscale to keep storage small.
  const img = await createImageBitmap(file);
  const scale = Math.min(1, 2560 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  await saveSettings({ wallpaper: 'custom', customWallpaper: c.toDataURL('image/jpeg', 0.85) });
  renderLook();
});
$('accent').addEventListener('change', async (e) => { await saveSettings({ accent: e.target.value }); renderLook(); });
$('tint-browser').addEventListener('change', (e) => saveSettings({ tintBrowser: e.target.checked }));
browser.runtime.getPlatformInfo().then(({ os }) => {
  const { command, shell } = installFor(os);
  $('install-cmd').textContent = command;
  $('install-shell').textContent = shell;
});
$('install-docs').href = INSTALL_DOCS;
$('copy-install').addEventListener('click', async (e) => {
  await navigator.clipboard.writeText($('install-cmd').textContent);
  e.target.textContent = 'Copied';
  setTimeout(() => { e.target.textContent = 'Copy'; }, 2500);
});
// Right-click menu groups the theme hides: each comes back with a pref the add-on can't set itself.
for (const g of MENU_GROUPS) {
  const li = document.createElement('li');
  const text = document.createElement('div');
  text.className = 'meta';
  const b = document.createElement('b'); b.textContent = g.title;
  const small = document.createElement('small'); small.textContent = g.desc;
  text.append(b, small);
  const code = document.createElement('code'); code.textContent = g.pref;
  const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = 'Copy';
  btn.setAttribute('aria-label', `Copy ${g.pref}`);
  btn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(g.pref);
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = 'Copy'; }, 2500);
  });
  li.append(text, code, btn);
  $('menu-groups').append(li);
}
for (const cb of document.querySelectorAll('[data-panel]')) {
  cb.addEventListener('change', async () => {
    const { panels } = await getSettings();
    saveSettings({ panels: { ...panels, [cb.dataset.panel]: cb.checked } });
  });
}

// ── tabs: workspaces ──
async function renderWorkspaces() {
  const { list, active } = await browser.runtime.sendMessage({ type: 'ws:list' });
  $('ws-list').replaceChildren(...list.map((w) => {
    const li = document.createElement('li');
    const dot = document.createElement('span');
    dot.className = w.container ? 'dot' : 'dot none';
    if (w.container) dot.style.background = w.container.colorCode;
    dot.title = w.container ? `Logins: container “${w.container.name}”` : 'Firefox’s logins (no container)';
    li.append(dot, `${w.icon ? w.icon + ' ' : ''}${w.name} · ${w.tabs}`);
    if (w.id === active) li.className = 'active';
    return li;
  }));
  // Workspaces without a container of their own (e.g. made before workspaces had their own logins).
  $('ws-logins').replaceChildren(...list.filter((w) => !w.container).map((w) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Give this workspace its own logins';
    btn.addEventListener('click', async () => {
      const { reopen, pinned } = await browser.runtime.sendMessage({ type: 'ws:container-preview', id: w.id, choice: 'own' });
      const text = `Reopens ${reopen} tab${reopen === 1 ? '' : 's'} of ${w.name} in its own new container — you’ll be signed out on those sites.`
        + (pinned ? ' Pinned tabs are shared by all workspaces and stay as they are.' : '');
      if (reopen && !confirm(text)) return;
      await browser.runtime.sendMessage({ type: 'ws:set-container', id: w.id, choice: 'own' });
    });
    li.append(`${w.icon ? w.icon + ' ' : ''}${w.name} uses Firefox’s logins`, btn);
    return li;
  }));
}
browser.storage.onChanged.addListener((ch) => { if (ch.workspaces) renderWorkspaces(); });

// ── tabs: auto-archive ──
async function renderArchiveSettings() {
  const s = await getSettings();
  $('auto-archive').checked = s.autoArchive;
  $('archive-after').value = String(s.archiveAfterHours);
  $('archive-after').disabled = !s.autoArchive;
}
$('auto-archive').addEventListener('change', async (e) => { await saveSettings({ autoArchive: e.target.checked }); renderArchiveSettings(); });
$('archive-after').addEventListener('change', (e) => saveSettings({ archiveAfterHours: Number(e.target.value) }));

const dateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
async function renderArchive() {
  const { archive = [] } = await browser.storage.local.get('archive');
  $('archive-count').textContent = archive.length ? `(${archive.length})` : '';
  const list = $('archive-list');
  if (!archive.length) {
    const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'Nothing archived yet.';
    return list.replaceChildren(li);
  }
  list.replaceChildren(...archive.map((e) => {
    const li = document.createElement('li');
    const meta = document.createElement('div'); meta.className = 'meta';
    const title = document.createElement('b'); title.textContent = e.title;
    const sub = document.createElement('small');
    let host = '';
    try { host = new URL(e.url).hostname; } catch { /* keep empty */ }
    sub.textContent = `${host} · ${dateFmt.format(e.archivedAt)}${e.groupTitle ? ` · ${e.groupTitle}` : ''}`;
    meta.append(title, sub);
    const restore = document.createElement('button'); restore.type = 'button'; restore.textContent = 'Restore';
    restore.setAttribute('aria-label', `Restore ${e.title}`);
    restore.addEventListener('click', () => browser.runtime.sendMessage({ type: 'archive:restore', id: e.id }));
    const del = document.createElement('button'); del.type = 'button'; del.className = 'remove'; del.textContent = 'Delete';
    del.setAttribute('aria-label', `Delete ${e.title} from the archive`);
    del.addEventListener('click', () => browser.runtime.sendMessage({ type: 'archive:delete', id: e.id }));
    li.append(meta, restore, del);
    return li;
  }));
}
browser.storage.onChanged.addListener((ch) => {
  if (ch.archive) renderArchive();
  if (ch.settings) renderArchiveSettings();
});

// ── notes & backup ──
$('export-md').addEventListener('click', async () => {
  const notes = await listNotes();
  if (!notes.length) return status($('backup-status'), 'No notes to export yet.');
  const used = new Set();
  const files = notes.map((n) => {
    let name = safeFileName(n.title);
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${safeFileName(n.title)} (${i})`;
    used.add(name.toLowerCase());
    return { name: `${name}.md`, text: n.body, date: new Date(n.updated) };
  });
  download(`ultrafox-notes-${new Date().toISOString().slice(0, 10)}.zip`, new Blob([createZip(files)], { type: 'application/zip' }));
  status($('backup-status'), `Exported ${files.length} notes.`);
});

$('import-md').addEventListener('change', async (e) => {
  const items = await Promise.all([...e.target.files].map(async (f) => ({ title: f.name.replace(/\.(md|markdown|txt)$/i, ''), body: await f.text() })));
  const n = await importNotes(items);
  status($('backup-status'), `Imported ${n} note${n === 1 ? '' : 's'}.`);
  e.target.value = '';
});

$('backup').addEventListener('click', async () => {
  const all = await browser.storage.local.get(null);
  const data = Object.fromEntries(Object.entries(all).filter(([k]) => k === 'settings' || k.startsWith('note:')));
  download(`ultrafox-backup-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify({ ultrafox: 1, data }, null, 2)], { type: 'application/json' }));
});

$('restore').addEventListener('change', async (e) => {
  const st = $('backup-status');
  try {
    const parsed = JSON.parse(await e.target.files[0].text());
    if (parsed?.ultrafox !== 1 || typeof parsed.data !== 'object') throw new Error('Not an UltraFox backup');
    const entries = Object.entries(parsed.data).filter(([k, v]) =>
      (k === 'settings' && typeof v === 'object') ||
      (k.startsWith('note:') && typeof v?.title === 'string' && typeof v?.body === 'string'));
    const noteCount = entries.filter(([k]) => k.startsWith('note:')).length;
    if (!confirm(`Restore ${noteCount} notes and settings? Notes with the same id are overwritten.`)) return;
    await browser.storage.local.set(Object.fromEntries(entries));
    status(st, `Restored ${noteCount} notes.`);
    renderFeeds(); renderLook();
  } catch (err) {
    status(st, `Couldn’t restore: ${err.message}`, true);
  } finally {
    e.target.value = '';
  }
});

browser.commands.getAll().then((cmds) => {
  const c = cmds.find((x) => x.name === 'open-spotlight');
  $('shortcut').textContent = c?.shortcut ? prettyShortcut(c.shortcut) : 'not set';
});

renderFeeds();
renderLook();
renderWorkspaces();
renderArchiveSettings();
renderArchive();
browser.storage.onChanged.addListener((ch) => { if (Object.keys(ch).some((k) => k.startsWith('feed:'))) renderFeeds(); });
