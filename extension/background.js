// UltraFox background (event page): Spotlight launcher + search backend, calendar feed refresh.
import { rankItems, parseQuery } from './lib/fuzzy.js';
import { parseICS, expandEvents } from './lib/ics.js';
import { safeHref, hostOf, findMeetingLink } from './lib/url.js';
import { getSettings, listNotes, flatBookmarks, getFeedCache } from './lib/store.js';
import { toPlainText } from './lib/markdown.js';
import { browserTheme } from './lib/browser-theme.js';

const HOME_URL = browser.runtime.getURL('home/home.html');
const SPOTLIGHT_URL = browser.runtime.getURL('spotlight/spotlight.html');
const FEED_ALARM = 'refresh-feeds';

// ───────────── Spotlight launcher ─────────────

browser.commands.onCommand.addListener(async (command) => {
  if (command !== 'open-spotlight') return;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab) openSpotlight(tab);
});

async function openSpotlight(tab) {
  if (tab.url?.startsWith(HOME_URL)) {
    try { await browser.tabs.sendMessage(tab.id, { type: 'toggle-spotlight' }); return; } catch { /* fall through */ }
  }
  try {
    // Firefox may report a blocked page as a per-frame error instead of rejecting.
    const [res] = await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['spotlight/overlay.js'] });
    if (!res || res.error) throw res?.error || new Error('Injection blocked');
  } catch {
    // about:, AMO, reader view, PDFs… → small centred window instead.
    const win = await browser.windows.getCurrent();
    const width = 720, height = 480;
    await browser.windows.create({
      url: `${SPOTLIGHT_URL}?mode=window&origin=${tab.id}`,
      type: 'popup', width, height,
      left: Math.round((win.left ?? 0) + ((win.width ?? width) - width) / 2),
      top: Math.round((win.top ?? 0) + ((win.height ?? height) - height) / 3),
    });
  }
}

// ───────────── Search sources (cached per session, invalidated on change) ─────────────

const cache = { bookmarks: null, notes: null };
const invalidate = (k) => () => { cache[k] = null; };
for (const ev of ['onCreated', 'onRemoved', 'onChanged', 'onMoved']) browser.bookmarks[ev]?.addListener(invalidate('bookmarks'));
browser.storage.onChanged.addListener((changes) => {
  if (Object.keys(changes).some((k) => k.startsWith('note:'))) cache.notes = null;
  if (changes.settings) { scheduleFeeds(); applyBrowserTheme(); }
});

async function bookmarkItems() {
  cache.bookmarks ??= (await flatBookmarks()).map((b) => ({
    kind: 'bookmark', id: b.id, title: b.title, subtitle: b.path ? `${b.path} · ${hostOf(b.url)}` : hostOf(b.url), url: b.url,
  }));
  return cache.bookmarks;
}
async function noteItems() {
  cache.notes ??= (await listNotes()).map((n) => ({
    kind: 'note', id: n.id, title: n.title, subtitle: toPlainText(n.body).slice(0, 120), plain: toPlainText(n.body), lastUsed: n.updated,
  }));
  return cache.notes;
}
async function tabItems() {
  const tabs = await browser.tabs.query({});
  const items = tabs.filter((t) => !t.url?.startsWith(SPOTLIGHT_URL)).map((t) => ({
    kind: 'tab', id: t.id, windowId: t.windowId, title: t.title || t.url, subtitle: hostOf(t.url) || t.url, url: t.url,
    favIconUrl: t.favIconUrl, lastUsed: t.lastAccessed,
  }));
  if (browser.tabGroups) {
    const groups = await browser.tabGroups.query({});
    for (const g of groups) {
      const count = tabs.filter((t) => t.groupId === g.id).length;
      items.push({ kind: 'group', id: g.id, windowId: g.windowId, title: g.title || 'Unnamed group', subtitle: `Tab group · ${count} tab${count === 1 ? '' : 's'}`, color: g.color });
    }
  }
  return items;
}
// Calendar events from the cached feeds, 30 days back to 60 days ahead.
async function eventItems() {
  const { feeds } = await getSettings();
  const now = Date.now(), from = now - 30 * 864e5, to = now + 60 * 864e5;
  const fmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const out = [];
  for (const feed of feeds) {
    const cache = await getFeedCache(feed.id);
    if (!cache?.events) continue;
    // One result per event: its next occurrence (or the latest past one for events that are over).
    const pick = new Map();
    for (const o of expandEvents(cache.events, from, to)) {
      const cur = pick.get(o.uid);
      const better = !cur || (cur.end < now ? o.start > cur.start : o.end >= now && o.start < cur.start);
      if (better) pick.set(o.uid, o);
    }
    for (const o of pick.values()) {
      const when = o.allDay ? dayFmt.format(o.start) : fmt.format(o.start);
      out.push({
        kind: 'event', id: `${o.uid}@${o.start}`, title: o.title || '(untitled)',
        subtitle: [when, feed.name, o.location].filter(Boolean).join(' · '),
        url: safeHref(findMeetingLink(`${o.location} ${o.description} ${o.url}`) || o.url || '') || null,
        // Upcoming events rank above past ones.
        lastUsed: o.start >= now ? now - (o.start - now) / 50 : o.start - 864e5 * 30,
      });
    }
  }
  return out;
}

async function historyItems(q) {
  const res = await browser.history.search({ text: q, startTime: Date.now() - 90 * 86400000, maxResults: q ? 200 : 30 });
  return res.map((h) => ({ kind: 'history', id: h.id, title: h.title || h.url, subtitle: hostOf(h.url), url: h.url, lastUsed: h.lastVisitTime, visits: h.visitCount }));
}
const ACTIONS = [
  { kind: 'action', id: 'new-note', title: 'New note', subtitle: 'Create a note on the home page' },
  { kind: 'action', id: 'new-group', title: 'New tab group', subtitle: 'Put the current tab in a new group' },
  { kind: 'action', id: 'graph', title: 'Open graph', subtitle: 'Notes and bookmarks as a graph' },
  { kind: 'action', id: 'home', title: 'Go home', subtitle: 'Notes, calendar and bookmarks' },
  { kind: 'action', id: 'settings', title: 'UltraFox settings', subtitle: 'Calendar feeds, wallpaper, backup' },
];

/** For a note that matched in its body, show the text around the match (and where it is) instead of the start. */
function noteSnippet(it, q) {
  if (it.kind !== 'note') return it;
  const { plain, ...rest } = it;
  if (!q || it.title.toLowerCase().includes(q.toLowerCase())) return rest;
  const i = plain.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return rest;
  const from = Math.max(0, plain.lastIndexOf(' ', Math.max(0, i - 40)) + 1);
  const pre = from > 0 ? '…' : '';
  const subtitle = pre + plain.slice(from, from + 120);
  return { ...rest, subtitle, subMatch: [pre.length + i - from, q.length] };
}

async function search(raw, originTabId, hasSelection) {
  const { kinds, q } = parseQuery(raw);
  const want = (k) => !kinds || kinds.includes(k);
  const sources = await Promise.all([
    want('tab') || want('group') ? tabItems() : [],
    want('note') ? noteItems() : [],
    want('bookmark') ? bookmarkItems() : [],
    want('history') && q.trim() ? historyItems(q.trim()) : [],
    want('event') && q.trim() ? eventItems() : [],
    want('action') ? [...ACTIONS, ...captureActions(hasSelection)] : [],
  ]);
  // The tab you're on is never a useful result.
  const items = sources.flat().filter((it) => (!kinds || kinds.includes(it.kind)) && !(it.kind === 'tab' && it.id === originTabId));
  if (!q.trim() && !kinds) {
    // Empty query: a short launcher in a fixed order — recent tabs, tab groups, recent notes, a few commands.
    const seen = new Set();
    const byRecent = (a, b) => (b.lastUsed || 0) - (a.lastUsed || 0);
    return [
      ...items.filter((i) => i.kind === 'tab').sort(byRecent).filter((t) => !seen.has(t.url) && seen.add(t.url)).slice(0, 3),
      ...items.filter((i) => i.kind === 'group').slice(0, 4),
      ...items.filter((i) => i.kind === 'note').sort(byRecent).slice(0, 2).map((it) => noteSnippet(it, '')),
      ...items.filter((i) => i.id === 'capture-selection'),
      ...ACTIONS.filter((a) => ['new-note', 'graph'].includes(a.id)),
    ];
  }
  let pool = items;
  if (!q.trim()) {
    // Empty query: a few recent tabs (one per URL), groups and commands — not every open tab.
    const seen = new Set();
    const recent = items.filter((i) => i.kind === 'tab').sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0))
      .filter((t) => !seen.has(t.url) && seen.add(t.url)).slice(0, kinds ? 20 : 3);
    const recentNotes = kinds ? [] : items.filter((i) => i.kind === 'note').sort((a, b) => b.lastUsed - a.lastUsed).slice(0, 2);
    pool = [...recent, ...recentNotes, ...items.filter((i) => i.kind === 'group' || i.kind === 'action' || (kinds && i.kind !== 'tab'))];
  }
  const results = rankItems(q, pool, { limit: q.trim() ? 8 : 10 }).map((it) => noteSnippet(it, q.trim()));
  if (q.trim() && !kinds) results.push({ kind: 'web', id: 'web', title: `Search the web for “${q.trim()}”`, subtitle: 'Default search engine', query: q.trim() });
  return results;
}

// ───────────── Opening results ─────────────

async function openHome(hash, tabId, newTab) {
  const url = `${HOME_URL}${hash}`;
  if (newTab || tabId == null) return browser.tabs.create({ url });
  return browser.tabs.update(tabId, { url, active: true });
}

async function openItem(item, { originTabId, newTab }) {
  switch (item.kind) {
    case 'tab':
      await browser.tabs.update(item.id, { active: true });
      await browser.windows.update(item.windowId, { focused: true });
      return;
    case 'group': {
      await browser.tabGroups.update(item.id, { collapsed: false });
      const [first] = await browser.tabs.query({ groupId: item.id });
      if (first) { await browser.tabs.update(first.id, { active: true }); await browser.windows.update(first.windowId, { focused: true }); }
      return;
    }
    case 'bookmark':
    case 'history': {
      const url = safeHref(item.url);
      if (!url) return;
      if (newTab || originTabId == null) await browser.tabs.create({ url });
      else await browser.tabs.update(originTabId, { url, active: true });
      return;
    }
    case 'note': return openHome(`#note=${encodeURIComponent(item.id)}`, originTabId, newTab);
    case 'event':
      if (item.url) return newTab || originTabId == null ? browser.tabs.create({ url: item.url }) : browser.tabs.update(originTabId, { url: item.url, active: true });
      return openHome('', originTabId, newTab);
    case 'web':
      if (newTab || originTabId == null) {
        const t = await browser.tabs.create({ url: 'about:blank' });
        return browser.search.search({ query: item.query, tabId: t.id });
      }
      return browser.search.search({ query: item.query, tabId: originTabId });
    case 'action':
      if (item.id === 'new-note') return openHome('#new', originTabId, newTab);
      if (item.id === 'graph') return openHome('#graph', originTabId, newTab);
      if (item.id === 'home') return openHome('', originTabId, newTab);
      if (item.id === 'settings') return browser.runtime.openOptionsPage();
      if (item.id === 'new-group' && originTabId != null) return browser.tabs.group({ tabIds: [originTabId] });
  }
}

browser.runtime.onMessage.addListener((msg, sender) => {
  switch (msg?.type) {
    case 'search': return search(msg.q || '', msg.originTabId ?? sender.tab?.id, !!msg.hasSelection);
    case 'open': {
      const originTabId = msg.originTabId ?? sender.tab?.id;
      return openItem(msg.item, { originTabId, newTab: !!msg.newTab }).then(() => true);
    }
    case 'refresh-feeds': return refreshFeeds().then(() => true);
    case 'apply-theme': return applyBrowserTheme(msg.dark).then(() => true);
  }
  return undefined;
});

// ───────────── Calendar feeds ─────────────

export async function refreshFeeds() {
  const { feeds } = await getSettings();
  await Promise.all(feeds.map(async (feed) => {
    const key = 'feed:' + feed.id;
    const prev = (await browser.storage.local.get(key))[key];
    try {
      const url = feed.url.replace(/^webcal:/i, 'https:');
      const res = await fetch(url, { cache: 'no-cache', credentials: 'omit' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const events = parseICS(await res.text());
      await browser.storage.local.set({ [key]: { events, fetchedAt: Date.now(), error: null } });
    } catch (e) {
      await browser.storage.local.set({ [key]: { events: prev?.events || [], fetchedAt: prev?.fetchedAt || null, error: String(e.message || e) } });
    }
  }));
}

function scheduleFeeds() {
  browser.alarms.create(FEED_ALARM, { periodInMinutes: 30, delayInMinutes: 0.1 });
}
browser.alarms.onAlarm.addListener((a) => { if (a.name === FEED_ALARM) refreshFeeds(); });
browser.runtime.onStartup.addListener(scheduleFeeds);
browser.runtime.onInstalled.addListener(scheduleFeeds);

// ───────────── Firefox's own colours (browser.theme) ─────────────
// Applied on startup and on settings changes; pages report OS light/dark switches (an event page can't watch them).
let lastDark = null;
async function applyBrowserTheme(dark) {
  if (typeof dark === 'boolean') lastDark = dark;
  const s = await getSettings();
  if (!s.tintBrowser) return browser.theme.reset();
  const isDark = lastDark ?? matchMedia('(prefers-color-scheme: dark)').matches;
  return browser.theme.update(browserTheme(s, isDark));
}
browser.runtime.onStartup.addListener(() => applyBrowserTheme());
browser.runtime.onInstalled.addListener(() => applyBrowserTheme());

// ───────────── Capture to Inbox (SPEC §5.1) ─────────────
// Spotlight actions, a context-menu item and the capture-to-inbox command append to the "Inbox" note.
import { createNote, saveNote } from './lib/store.js';
import { normTitle } from './lib/wikilinks.js';
import { INBOX_TITLE, buildEntry, insertEntry } from './lib/capture.js';

const CAPTURE_MENU = 'capture-to-inbox';

function captureActions(hasSelection) {
  return [
    ...(hasSelection ? [{ kind: 'action', id: 'capture-selection', title: 'Capture selection to Inbox', subtitle: 'Quote the selected text in your Inbox note' }] : []),
    { kind: 'action', id: 'capture-page', title: 'Capture to Inbox', subtitle: 'Add a link to this page to your Inbox note' },
  ];
}

/** Selected text in the tab's top frame; "" when there is none or the page can't be scripted. */
async function pageSelection(tabId) {
  try {
    const [res] = await browser.scripting.executeScript({ target: { tabId }, func: () => getSelection().toString() });
    return res && !res.error ? res.result || '' : '';
  } catch { return ''; }
}

// One capture at a time, so two quick first captures don't create "Inbox" and "Inbox (2)".
let captureQueue = Promise.resolve();
function captureToInbox({ url, title, selection }) {
  const run = captureQueue.then(async () => {
    const entry = buildEntry({ url, title, selection, date: new Date() });
    const inbox = (await listNotes()).find((n) => normTitle(n.title) === normTitle(INBOX_TITLE));
    if (inbox) await saveNote({ ...inbox, body: insertEntry(inbox.body, entry) });
    else await createNote(INBOX_TITLE, insertEntry('', entry));
  });
  captureQueue = run.catch(() => {});
  return run;
}

async function captureTab(tab, withSelection) {
  const selection = withSelection ? await pageSelection(tab.id) : '';
  await captureToInbox({ url: tab.url, title: tab.title, selection });
}

// Small confirmation on the page itself (context menu and shortcut). Styled through CSSOM like overlay.js.
function pageToast(text) {
  const ID = 'ultrafox-capture-toast';
  document.getElementById(ID)?.remove();
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const el = document.createElement('div');
  el.id = ID;
  el.setAttribute('role', 'status');
  const tick = document.createElement('span');
  tick.textContent = '✓';
  el.append(tick, document.createTextNode(text));
  const set = (node, styles) => { for (const [k, v] of Object.entries(styles)) node.style.setProperty(k, v, 'important'); };
  set(el, {
    position: 'fixed', top: '18px', left: '50%', 'z-index': '2147483647', display: 'flex', 'align-items': 'center', gap: '8px',
    margin: '0', padding: '8px 16px 8px 10px', 'border-radius': '999px', 'pointer-events': 'none',
    font: '500 13px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif', 'letter-spacing': 'normal',
    color: dark ? '#f2f3f7' : '#1d1f26',
    background: dark ? 'rgba(36, 38, 46, 0.92)' : 'rgba(255, 255, 255, 0.94)',
    border: `1px solid ${dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)'}`,
    'box-shadow': '0 10px 30px rgba(0, 0, 0, 0.18), 0 1px 3px rgba(0, 0, 0, 0.12)',
    'backdrop-filter': 'blur(20px) saturate(1.6)',
    opacity: '0', transform: still ? 'translateX(-50%)' : 'translate(-50%, -6px)',
    transition: still ? 'none' : 'opacity 160ms ease, transform 160ms ease',
  });
  set(tick, {
    display: 'grid', 'place-items': 'center', width: '18px', height: '18px', 'border-radius': '50%',
    background: '#5b7cf0', color: '#fff', 'font-size': '11px', 'font-weight': '700',
  });
  (document.body || document.documentElement).appendChild(el);
  requestAnimationFrame(() => requestAnimationFrame(() => set(el, { opacity: '1', transform: 'translateX(-50%)' })));
  setTimeout(() => {
    set(el, { opacity: '0' });
    setTimeout(() => el.remove(), still ? 0 : 200);
  }, 1500);
}
async function showPageToast(tabId, text) {
  try { await browser.scripting.executeScript({ target: { tabId }, func: pageToast, args: [text] }); } catch { /* privileged page: no toast */ }
}

browser.runtime.onMessage.addListener((msg, sender) => {
  const tabId = msg?.originTabId ?? sender.tab?.id;
  if (msg?.type === 'capture-has-selection') return pageSelection(tabId).then((s) => !!s.trim());
  if (msg?.type === 'capture') return browser.tabs.get(tabId).then((tab) => captureTab(tab, !!msg.selection)).then(() => true);
  return undefined;
});

browser.commands.onCommand.addListener(async (command) => {
  if (command !== 'capture-to-inbox') return;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  await captureTab(tab, true);
  showPageToast(tab.id, 'Captured to Inbox');
});

// Right-clicking a link captures its target; otherwise the selection (as a quote) or the page.
browser.menus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CAPTURE_MENU || !tab) return;
  if (info.linkUrl) await captureToInbox({ url: info.linkUrl, title: info.linkText || info.linkUrl, selection: '' });
  else if (info.selectionText) await captureToInbox({ url: tab.url, title: tab.title, selection: (await pageSelection(tab.id)) || info.selectionText });
  else await captureTab(tab, false);
  showPageToast(tab.id, 'Captured to Inbox');
});

async function createCaptureMenu() {
  await browser.menus.remove(CAPTURE_MENU).catch(() => {});
  browser.menus.create({ id: CAPTURE_MENU, title: 'Capture to UltraFox Inbox', contexts: ['page', 'link', 'selection'] });
}
browser.runtime.onInstalled.addListener(createCaptureMenu);
browser.runtime.onStartup.addListener(createCaptureMenu);
