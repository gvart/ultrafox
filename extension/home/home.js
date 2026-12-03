// Home page bootstrap: clock, wallpaper, panels, view switching, Spotlight overlay.
import { getSettings, saveSettings } from '../lib/store.js';
import { installFor, INSTALL_DOCS } from '../lib/browser-theme.js';
import { initBookmarks } from './bookmarks.js';
import { initNotes } from './notes.js';
import { initCalendar } from './calendar.js';
import { initGraph } from './graph.js';

const $ = (id) => document.getElementById(id);
// Load timing, read by tests/e2e/perf.py: uf:clock, uf:settings, uf:<panel> when each panel is filled, uf:done, uf:painted.
const mark = (name) => performance.mark('uf:' + name);

async function openUrl(url, newTab) {
  if (newTab) await browser.tabs.create({ url, active: false });
  else location.href = url;
}

// ── clock ──
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
function tickClock() {
  const now = new Date();
  $('time').textContent = timeFmt.format(now);
  $('date').textContent = dateFmt.format(now);
}
tickClock();
mark('clock');
setInterval(tickClock, 10000);

// ── settings → look ──
async function applySettings() {
  const s = await getSettings();
  const wp = $('wallpaper');
  if (s.wallpaper === 'custom' && s.customWallpaper?.startsWith('data:image/')) {
    wp.removeAttribute('data-wallpaper');
    wp.style.setProperty('--wallpaper', `url("${s.customWallpaper.replace(/["\\\n]/g, '')}")`);
  } else {
    wp.style.removeProperty('--wallpaper');
    wp.dataset.wallpaper = s.wallpaper || 'aurora';
  }
  document.documentElement.style.setProperty('--uf-accent', s.accent);
  document.body.toggleAttribute('data-hide-bookmarks', !s.panels.bookmarks);
  document.body.toggleAttribute('data-hide-calendar', !s.panels.calendar);
  $('bookmarks-panel').hidden = !s.panels.bookmarks;
  $('calendar-panel').hidden = !s.panels.calendar;
}

// ── panels ──
let bookmarks = null;
const notes = initNotes({ getBookmarks: () => bookmarks?.getFlat() || [], openUrl });
bookmarks = initBookmarks({ openUrl, onChange: () => { notes.bookmarksChanged(); graph.refresh(); } });
const calendar = initCalendar();
document.getElementById('graph-fit').addEventListener('click', () => graph.fit());
const graph = initGraph({
  getNotes: notes.getNotes,
  getIndex: notes.getIndex,
  getBookmarks: () => bookmarks.getFlat(),
  openNote: (id) => { setView('dashboard'); notes.openNote(id); },
  openUrl,
});

// ── views ──
function setView(v) {
  document.body.dataset.view = v;
  for (const b of document.querySelectorAll('.dock [data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
  $('graph-view').hidden = v !== 'graph';
  if (v === 'graph') { graph.show(); history.replaceState(null, '', '#graph'); } else graph.hide();
}
for (const b of document.querySelectorAll('.dock [data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
for (const el of document.querySelectorAll('[data-open-settings]')) {
  el.addEventListener('click', (e) => { e.preventDefault(); browser.runtime.openOptionsPage(); });
}

// ── Spotlight (same UI as on web pages, in an iframe) ──
function toggleSpotlight() {
  const existing = $('spotlight-host');
  if (existing) { existing.remove(); return; }
  const host = document.createElement('div');
  host.id = 'spotlight-host';
  const f = document.createElement('iframe');
  f.id = 'spotlight-frame';
  f.src = '../spotlight/spotlight.html?mode=overlay';
  host.append(f);
  document.body.append(host);
  f.addEventListener('load', () => { host.dataset.ready = ''; f.focus(); });
}
window.addEventListener('message', (e) => {
  if (e.data === 'ultrafox:close' && e.source === $('spotlight-frame')?.contentWindow) $('spotlight-host').remove();
});
$('search-trigger').addEventListener('click', toggleSpotlight);
browser.runtime.onMessage.addListener((msg) => { if (msg?.type === 'toggle-spotlight') toggleSpotlight(); });
// Typing anywhere on the empty page starts a search, like Spotlight.
document.addEventListener('keydown', (e) => {
  const t = e.target;
  const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t.isContentEditable;
  if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key === '/') { e.preventDefault(); toggleSpotlight(); }
});

browser.commands?.getAll?.().then((cmds) => {
  const c = cmds.find((x) => x.name === 'open-spotlight');
  const mac = navigator.platform.startsWith('Mac');
  if (c?.shortcut) $('shortcut-hint').textContent = mac ? c.shortcut.replace('MacCtrl+', '⌃').replace('Alt+', '⌥').replace('Shift+', '⇧').replace('Command+', '⌘').replace('Ctrl+', '⌘') : c.shortcut;
  else $('shortcut-hint').textContent = '/';
});

browser.storage.onChanged.addListener((changes) => { if (changes.settings) applySettings(); });

// Firefox's own colours follow the OS light/dark switch; the background can't watch it, so pages report it.
const darkMq = matchMedia('(prefers-color-scheme: dark)');
const reportScheme = () => browser.runtime.sendMessage({ type: 'apply-theme', dark: darkMq.matches }).catch(() => {});
darkMq.addEventListener('change', reportScheme);

// "Finish the look": the userChrome.css theme can't come from an add-on, so offer the one-line installer.
async function initThemeHint() {
  const s = await getSettings();
  const card = $('theme-hint');
  const { command, shell } = installFor((await browser.runtime.getPlatformInfo()).os);
  card.hidden = !!s.themeHintDismissed;
  $('theme-hint-cmd').textContent = command;
  card.querySelector('.theme-hint-shell').textContent = shell;
  $('theme-hint-docs').href = INSTALL_DOCS;
  $('theme-hint-copy').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText(command);
    e.target.textContent = `Copied — paste it in ${shell}`;
    setTimeout(() => { e.target.textContent = 'Copy command'; }, 3000);
  });
  $('theme-hint-done').addEventListener('click', async () => {
    card.hidden = true;
    await saveSettings({ themeHintDismissed: true });
  });
}

// ── start ──
(async () => {
  await applySettings();
  mark('settings');
  reportScheme();
  initThemeHint();
  await bookmarks.load();
  mark('bookmarks');
  await notes.start(location.hash);
  mark('notes');
  await calendar.load();
  mark('calendar');
  if (location.hash === '#graph') { setView('graph'); mark('graph'); }
  mark('done');
  requestAnimationFrame(() => requestAnimationFrame(() => mark('painted')));
})();

// Capture to Inbox: the context menu or ⌥⇧K used on this page (background can't inject a toast into extension pages).
import { pageToast } from '../shared/toast.js';
browser.runtime.onMessage.addListener((msg) => { if (msg?.type === 'capture-toast') pageToast(msg.text, msg.ok); });
