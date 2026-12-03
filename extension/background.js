// UltraFox background (event page): Spotlight launcher + search backend, calendar feed refresh.
import { rankItems, parseQuery } from './lib/fuzzy.js';
import { parseICS, expandEvents } from './lib/ics.js';
import { safeHref, hostOf, findMeetingLink } from './lib/url.js';
import { getSettings, listNotes, flatBookmarks, getFeedCache, syncNoteIndex, NOTE_INDEX } from './lib/store.js';
import { toPlainText } from './lib/markdown.js';
import { browserTheme } from './lib/browser-theme.js';
import * as ws from './lib/workspaces.js';
import * as archive from './lib/archive.js';
import { ALL_HOSTS } from './lib/containers.js';
import { rememberTabIcon } from './lib/favicons.js';
import { DEFAULT_SETTINGS } from './lib/store.js';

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
  if (Object.keys(changes).some((k) => k.startsWith('note:') || k === NOTE_INDEX)) cache.notes = null;
  syncNoteIndex(changes);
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
    want('workspace') ? workspaceItems() : [],
    want('action') ? workspaceActions(originTabId) : [],
    want('archived') && (q.trim() || kinds) ? archivedItems() : [],
  ]);
  // The tab you're on is never a useful result.
  const items = sources.flat().filter((it) => (!kinds || kinds.includes(it.kind)) && !(it.kind === 'tab' && it.id === originTabId));
  await markWorkspaces(items);
  if (!q.trim() && !kinds) {
    // Empty query: a short launcher in a fixed order — recent tabs, tab groups, recent notes, a few commands.
    const seen = new Set();
    const byRecent = (a, b) => (b.lastUsed || 0) - (a.lastUsed || 0);
    return [
      ...items.filter((i) => i.kind === 'tab' && !i.otherWs).sort(byRecent).filter((t) => !seen.has(t.url) && seen.add(t.url)).slice(0, 3),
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
  const results = currentWorkspaceFirst(rankItems(q, pool, { limit: q.trim() ? 8 : 10 }).map((it) => noteSnippet(it, q.trim())));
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
  if (await openWorkspaceItem(item, originTabId)) return;
  if (item.kind === 'archived') return archive.restoreArchived(item.id);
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
import { pageToast } from './shared/toast.js';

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

// UltraFox's own pages (Home, settings) are never captured.
const ownPage = (url) => !!url?.startsWith(browser.runtime.getURL(''));

// One capture at a time, so two quick first captures don't create "Inbox" and "Inbox (2)".
// Resolves to false when there was nothing to capture.
let captureQueue = Promise.resolve();
function captureToInbox({ url, title, selection }) {
  if (ownPage(url)) return Promise.resolve(false);
  const run = captureQueue.then(async () => {
    const entry = buildEntry({ url, title, selection, date: new Date() });
    const inbox = (await listNotes()).find((n) => normTitle(n.title) === normTitle(INBOX_TITLE));
    if (inbox) await saveNote({ ...inbox, body: insertEntry(inbox.body, entry) });
    else await createNote(INBOX_TITLE, insertEntry('', entry));
    return true;
  });
  captureQueue = run.catch(() => {});
  return run;
}

async function captureTab(tab, withSelection) {
  const selection = withSelection && !ownPage(tab.url) ? await pageSelection(tab.id) : '';
  return captureToInbox({ url: tab.url, title: tab.title, selection });
}

// Feedback after a context-menu or shortcut capture. Home shows it itself (extension pages can't be scripted).
async function showPageToast(tab, ok) {
  const text = ok ? 'Captured to Inbox' : 'Nothing to capture here';
  if (ownPage(tab.url)) return browser.tabs.sendMessage(tab.id, { type: 'capture-toast', text, ok }).catch(() => {});
  try { await browser.scripting.executeScript({ target: { tabId: tab.id }, func: pageToast, args: [text, ok] }); } catch { /* privileged page: no toast */ }
}

browser.runtime.onMessage.addListener((msg, sender) => {
  const tabId = msg?.originTabId ?? sender.tab?.id;
  if (msg?.type === 'capture-has-selection') return pageSelection(tabId).then((s) => !!s.trim());
  if (msg?.type === 'capture') return browser.tabs.get(tabId).then((tab) => captureTab(tab, !!msg.selection));
  return undefined;
});

browser.commands.onCommand.addListener(async (command) => {
  if (command !== 'capture-to-inbox') return;
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  showPageToast(tab, await captureTab(tab, true));
});

// Right-clicking a link captures its target; otherwise the selection (as a quote) or the page.
browser.menus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CAPTURE_MENU || !tab) return;
  let ok;
  if (info.linkUrl) ok = await captureToInbox({ url: info.linkUrl, title: info.linkText || info.linkUrl, selection: '' });
  else if (info.selectionText && !ownPage(tab.url)) ok = await captureToInbox({ url: tab.url, title: tab.title, selection: (await pageSelection(tab.id)) || info.selectionText });
  else ok = await captureTab(tab, false);
  showPageToast(tab, ok);
});

async function createCaptureMenu() {
  await browser.menus.remove(CAPTURE_MENU).catch(() => {});
  browser.menus.create({ id: CAPTURE_MENU, title: 'Capture to UltraFox Inbox', contexts: ['page', 'link', 'selection'] });
}
browser.runtime.onInstalled.addListener(createCaptureMenu);
browser.runtime.onStartup.addListener(createCaptureMenu);
// ───────────── Workspaces (lib/workspaces.js) ─────────────
// Listeners are registered at top level so the event page wakes for them.

browser.tabs.onCreated.addListener(ws.onTabCreated);
browser.tabs.onUpdated.addListener(ws.onTabUpdated, { properties: ['url'] });
browser.tabs.onRemoved.addListener(ws.onTabRemoved);
browser.contextualIdentities.onRemoved.addListener(ws.onContainerRemoved);
browser.tabs.onActivated.addListener(ws.onTabActivated);
browser.windows.onRemoved.addListener(ws.onWindowRemoved);
browser.runtime.onStartup.addListener(ws.applyStored);
browser.runtime.onInstalled.addListener(ws.applyStored);

browser.commands.onCommand.addListener((command) => {
  const m = /^workspace-(\d)$/.exec(command);
  if (m) ws.switchToIndex(Number(m[1]) - 1);
});

browser.runtime.onMessage.addListener((msg) => {
  switch (msg?.type) {
    case 'ws:list': return ws.listWorkspaces();
    case 'ws:switch': return ws.switchTo(msg.id).then(() => true);
    case 'ws:create': return ws.createWorkspace(msg);
    case 'ws:duplicate': return ws.duplicateWorkspace(msg.id, msg.logins);
    case 'ws:update': return ws.updateWorkspace(msg.id, msg).then(() => true);
    case 'ws:move': return ws.moveWorkspace(msg.id, msg.delta).then(() => true);
    case 'ws:container-preview': return ws.containerPreview(msg.id, msg.choice);
    case 'ws:set-container': return ws.setContainer(msg.id, msg.choice);
    case 'ws:delete-preview': return ws.deletePreview(msg.id);
    case 'ws:delete': return ws.deleteWorkspace(msg.id, { dropContainer: !!msg.dropContainer });
    case 'ws:menus': return rebuildWorkspaceMenus().then(() => true); // e.g. a radio item left checked after Cancel
  }
  return undefined;
});

// Spotlight: a Workspaces section, tabs labelled with their workspace, and workspace commands.
async function workspaceItems() {
  const { list, active } = await ws.listWorkspaces();
  return list.map((w, i) => ({
    kind: 'workspace', id: w.id, title: w.name, icon: w.icon,
    subtitle: [w.id === active ? 'Current workspace' : 'Workspace', `${w.tabs} tab${w.tabs === 1 ? '' : 's'}`, i < 9 ? `⌥${i + 1}` : ''].filter(Boolean).join(' · '),
  }));
}
async function workspaceActions(originTabId) {
  const { list, active } = await ws.getState();
  const cur = list.find((w) => w.id === active);
  const out = [
    { kind: 'action', id: 'new-workspace', title: 'New workspace', subtitle: 'Start an empty set of tabs, with fresh logins' },
    { kind: 'action', id: 'new-workspace-share', title: `New workspace sharing ${cur.name}`, subtitle: `Signed in wherever ${cur.name} is; signing in or out applies to both` },
    { kind: 'action', id: 'new-workspace-copy', needsHosts: true, title: `New workspace with a copy of ${cur.name}’s logins`,
      subtitle: 'Copies cookies once: most sites stay signed in, a few may ask again' },
  ];
  if (originTabId != null) {
    for (const w of list) {
      if (w.id !== active) out.push({ kind: 'action', id: 'move-tab-ws', ws: w.id, title: `Move tab to ${ws.wsLabel(w)}`, subtitle: 'Move the current tab to another workspace' });
    }
  }
  return out;
}
/** Tag tabs and groups from other workspaces (`otherWs`) and name the workspace in their subtitle. */
async function markWorkspaces(items) {
  if (!items.some((it) => it.kind === 'tab' || it.kind === 'group')) return;
  const [{ list, active }, map] = await Promise.all([ws.getState(), ws.tabWorkspaces()]);
  const groupWs = new Map();
  for (const t of await browser.tabs.query({})) if (t.groupId !== -1 && !groupWs.has(t.groupId)) groupWs.set(t.groupId, map.get(t.id));
  for (const it of items) {
    const id = it.kind === 'tab' ? map.get(it.id) : it.kind === 'group' ? groupWs.get(it.id) : null;
    const w = id && id !== active && list.find((x) => x.id === id);
    if (!w) continue;
    it.ws = id;
    it.otherWs = true;
    it.subtitle = `${ws.wsLabel(w)} · ${it.subtitle}`;
  }
}
/** Within the ranked results, the current workspace's tabs come before other workspaces' tabs. */
function currentWorkspaceFirst(results) {
  const at = results.flatMap((it, i) => (it.kind === 'tab' ? [i] : []));
  const tabs = at.map((i) => results[i]).sort((a, b) => (a.otherWs ? 1 : 0) - (b.otherWs ? 1 : 0));
  at.forEach((i, k) => { results[i] = tabs[k]; });
  return results;
}
/** Opens workspace results; returns true when handled. A tab or group in another workspace switches there first. */
async function openWorkspaceItem(item, originTabId) {
  if (item.kind === 'workspace') { await ws.switchTo(item.id); return true; }
  if ((item.kind === 'tab' || item.kind === 'group') && item.otherWs) await ws.switchTo(item.ws, item.kind === 'tab' ? item.id : undefined);
  const logins = { 'new-workspace': 'fresh', 'new-workspace-share': 'share', 'new-workspace-copy': 'copy' }[item.kind === 'action' && item.id];
  if (logins) {
    const w = await ws.createWorkspace({ logins, from: (await ws.getState()).active });
    await ws.switchTo(w.id);
    return true;
  }
  if (item.kind === 'action' && item.id === 'move-tab-ws' && originTabId != null) { await ws.moveTab(originTabId, item.ws); return true; }
  return false;
}

// ───────────── Auto-archive (lib/archive.js) ─────────────

const ARCHIVE_ALARM = 'archive-tabs';
const scheduleArchive = (delayInMinutes = 15) => browser.alarms.create(ARCHIVE_ALARM, { delayInMinutes, periodInMinutes: 15 });
browser.alarms.onAlarm.addListener((a) => { if (a.name === ARCHIVE_ALARM) archive.runArchive(); });
browser.runtime.onStartup.addListener(() => { archive.markSessionStart(); scheduleArchive(); });
browser.runtime.onInstalled.addListener(() => { archive.markSessionStart(); scheduleArchive(); });
browser.storage.onChanged.addListener(({ settings }) => {
  if (!settings?.newValue) return;
  const [a, b] = [{ ...DEFAULT_SETTINGS, ...settings.oldValue }, { ...DEFAULT_SETTINGS, ...settings.newValue }];
  // Turning it on or changing the idle time applies within seconds.
  if (a.autoArchive !== b.autoArchive || a.archiveAfterHours !== b.archiveAfterHours) scheduleArchive(0.1);
});

browser.runtime.onMessage.addListener((msg) => {
  switch (msg?.type) {
    case 'archive:restore': return archive.restoreArchived(msg.id);
    case 'archive:delete': return archive.deleteArchived(msg.id).then(() => true);
  }
  return undefined;
});

const archivedRel = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
async function archivedItems() {
  const [list, { list: spaces }] = await Promise.all([archive.getArchive(), ws.getState()]);
  const now = Date.now();
  return list.map((e) => {
    const ago = e.archivedAt - now;
    const when = ago > -36e5 ? archivedRel.format(Math.round(ago / 6e4), 'minute')
      : ago > -864e5 ? archivedRel.format(Math.round(ago / 36e5), 'hour') : archivedRel.format(Math.round(ago / 864e5), 'day');
    const w = spaces.find((x) => x.id === e.workspace);
    return {
      kind: 'archived', id: e.id, title: e.title, url: e.url, favIconUrl: e.favIconUrl, lastUsed: e.archivedAt,
      subtitle: [`Archived ${when}`, hostOf(e.url), ws.wsLabel(w)].filter(Boolean).join(' · '),
    };
  });
}

// ───────────── Workspace menus: the tab-strip button's right-click menu and "Move to workspace" on tabs ─────────────
// Own ids start with "ws-" and are rebuilt whenever workspaces change (never menus.removeAll: capture has an item too).
// The button's menu allows only a few top-level items (ACTION_MENU_TOP_LEVEL_LIMIT = 6), so lists are submenus.
const WS_MENUS = ['ws-switch', 'ws-new', 'ws-rename', 'ws-logins', 'ws-delete', 'ws-move'];
let wsMenuQueue = Promise.resolve();
const menu = (props) => new Promise((resolve) => browser.menus.create(props, resolve));

async function buildWorkspaceMenus() {
  await Promise.all(WS_MENUS.map((id) => browser.menus.remove(id).catch(() => {})));
  const { list, active } = await ws.listWorkspaces();
  const cur = list.find((w) => w.id === active);
  const action = { contexts: ['action'] };
  await menu({ ...action, id: 'ws-switch', title: 'Switch to' });
  for (const [i, w] of list.entries()) {
    await menu({ ...action, id: `ws-switch:${w.id}`, parentId: 'ws-switch', type: 'radio', checked: w.id === active, title: `${ws.wsLabel(w)}${i < 9 ? `   ⌥${i + 1}` : ''}` });
  }
  await menu({ ...action, id: 'ws-new', title: 'New workspace' });
  await menu({ ...action, id: 'ws-new:fresh', parentId: 'ws-new', title: 'With fresh logins' });
  await menu({ ...action, id: 'ws-new:share', parentId: 'ws-new', title: `Sharing ${cur.name}’s logins` });
  await menu({ ...action, id: 'ws-new:copy', parentId: 'ws-new', title: `With a copy of ${cur.name}’s logins` });
  await menu({ ...action, id: 'ws-rename', title: `Rename ${cur.name}…` });
  await menu({ ...action, id: 'ws-logins', title: 'Logins' });
  const store = cur.container?.cookieStoreId;
  await menu({ ...action, id: 'ws-logins:own', parentId: 'ws-logins', type: 'radio', checked: !!cur.container?.own,
    title: cur.container?.own ? 'Its own logins' : 'Give this workspace its own logins' });
  await menu({ ...action, id: 'ws-logins:none', parentId: 'ws-logins', type: 'radio', checked: !store, title: 'No container (Firefox’s logins)' });
  const shared = new Set();
  for (const w of list) {
    const c = w.container?.cookieStoreId;
    if (w.id === active || !c || shared.has(c)) continue;
    shared.add(c);
    await menu({ ...action, id: `ws-logins:${c}`, parentId: 'ws-logins', type: 'radio',
      checked: !cur.container?.own && store === c, title: `Share ${ws.wsLabel(w)}’s logins` });
  }
  await menu({ ...action, id: 'ws-delete', title: `Delete ${cur.name}…`, enabled: list.length > 1 });
  await menu({ id: 'ws-move', title: 'Move to workspace', contexts: ['tab'] });
  for (const w of list) {
    if (w.id !== active) await menu({ id: `ws-move:${w.id}`, parentId: 'ws-move', title: ws.wsLabel(w), contexts: ['tab'] });
  }
  if (list.length > 1) await menu({ id: 'ws-move-sep', parentId: 'ws-move', type: 'separator', contexts: ['tab'] });
  await menu({ id: 'ws-move:new', parentId: 'ws-move', title: 'New workspace', contexts: ['tab'] });
}
const rebuildWorkspaceMenus = () => { wsMenuQueue = wsMenuQueue.then(buildWorkspaceMenus).catch(() => {}); return wsMenuQueue; };
browser.runtime.onInstalled.addListener(rebuildWorkspaceMenus);
browser.runtime.onStartup.addListener(rebuildWorkspaceMenus);
browser.storage.onChanged.addListener((ch) => { if (ch.workspaces) rebuildWorkspaceMenus(); });
browser.contextualIdentities.onUpdated.addListener(rebuildWorkspaceMenus);

/**
 * Hand an action that needs a text field or a confirmation to the popup, which opens in edit mode and acts on the
 * current workspace. Both calls happen right away: Firefox opens the popup only while handling the user's click.
 */
function popupIntent(intent) {
  browser.storage.session.set({ wsIntent: { ...intent, at: Date.now() } });
  // If it doesn't open, drop the intent, so a later ordinary open doesn't act on it (the popup also ignores old ones).
  return browser.action.openPopup().catch(() => browser.storage.session.remove('wsIntent'));
}

async function onWorkspaceMenu(info, tab) {
  const [kind, arg] = String(info.menuItemId).split(':');
  if (!kind.startsWith('ws-')) return;
  switch (kind) {
    case 'ws-rename': return popupIntent({ action: 'rename' });
    case 'ws-delete': return popupIntent({ action: 'delete' });
    case 'ws-logins': return popupIntent({ action: 'container', choice: arg }); // shows how many tabs reopen, if any
  }
  // Asked first, while Firefox still counts this as the user's click.
  const hosts = kind === 'ws-new' && arg === 'copy' ? browser.permissions.request({ origins: ALL_HOSTS }) : null;
  const { active } = await ws.getState();
  switch (kind) {
    case 'ws-switch': return ws.switchTo(arg);
    case 'ws-new': {
      if (hosts && !(await hosts)) return;
      const w = await ws.createWorkspace({ logins: arg, from: active });
      return ws.switchTo(w.id);
    }
    case 'ws-move':
      if (tab) await ws.moveTab(tab.id, arg === 'new' ? (await ws.createWorkspace()).id : arg);
  }
}
browser.menus.onClicked.addListener(onWorkspaceMenu);

// ───────────── Site icons for the home page's bookmarks (lib/favicons.js) ─────────────
browser.tabs.onUpdated.addListener(rememberTabIcon, { properties: ['favIconUrl'] });
