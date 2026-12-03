// Auto-archive: tabs left idle (not active) for a while are recorded, then closed. Kept 30 days.
//   storage.local `archive` → [{ id, url, title, favIconUrl, workspace, groupTitle, cookieStoreId, archivedAt }], newest first
//   storage.session `startedAt` → when this browser session began (survives event-page restarts, not browser restarts)
// Idle time only counts while Firefox runs and since the tab's workspace was last visited:
//   idle = now − max(tab.lastAccessed, startedAt, workspaces.lastActive[tab's workspace])
// Pure helpers take `now`, so the clock can be faked in tests.
import { getSettings } from './store.js';
import * as ws from './workspaces.js';
import { DEFAULT_STORE, restoreStore } from './containers.js';

const KEY = 'archive';
export const KEEP_MS = 30 * 864e5;
const SPLIT_VIEW_ID_NONE = -1; // browser.tabs.SPLIT_VIEW_ID_NONE

// ───────────── Pure helpers ─────────────

/**
 * Archive a tab only if it's an ordinary web page nobody is looking at: not pinned, audible, active (in any window),
 * private or in a split view, and idle for `idleMs` since `since` (or its last use, whichever is later). Only http(s)
 * pages, since those are the ones that can be reopened (this also keeps about: pages and UltraFox's own pages).
 */
export function isArchivable(tab, { now, idleMs, since = 0 }) {
  if (tab.pinned || tab.audible || tab.active || tab.incognito) return false;
  if (tab.splitViewId != null && tab.splitViewId !== SPLIT_VIEW_ID_NONE) return false;
  if (!/^https?:/i.test(tab.url || '')) return false;
  return !!tab.lastAccessed && now - Math.max(tab.lastAccessed, since) >= idleMs;
}

/** The tabs to archive now. `wsOf(tab)` names its workspace; `lastActive` is when each workspace was last switched to or from. */
export function pickIdle(tabs, { now, idleMs, startedAt = 0, lastActive = {}, wsOf = () => null }) {
  return tabs.filter((t) => isArchivable(t, { now, idleMs, since: Math.max(startedAt, lastActive[wsOf(t)] || 0) }));
}

export function makeRecord(tab, { now, workspace = null, groupTitle = '' }) {
  const icon = tab.favIconUrl || '';
  return {
    id: `${now.toString(36)}-${tab.id}`,
    url: tab.url,
    title: tab.title || tab.url,
    // Small data: icons and http(s) icons only; storage stays small.
    favIconUrl: /^https?:/i.test(icon) || (icon.startsWith('data:image/') && icon.length < 8000) ? icon : '',
    workspace,
    groupTitle,
    cookieStoreId: tab.cookieStoreId || DEFAULT_STORE,
    archivedAt: now,
  };
}

/** Drop entries older than 30 days. */
export function prune(list, now) {
  return list.filter((e) => now - e.archivedAt < KEEP_MS);
}

// ───────────── Browser side ─────────────

let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

/** Call when the browser session starts (runtime.onStartup / onInstalled). */
export const markSessionStart = (now = Date.now()) => browser.storage.session.set({ startedAt: now });

async function sessionStart(now) {
  const { startedAt } = await browser.storage.session.get('startedAt');
  if (startedAt) return startedAt;
  await markSessionStart(now); // unknown (e.g. storage.session was cleared): count from now, never archive early
  return now;
}

export async function getArchive() {
  return (await browser.storage.local.get(KEY))[KEY] || [];
}

/** One pass: prune old entries, archive idle tabs (record first, then close). */
export const runArchive = ({ now = Date.now() } = {}) => serial(async () => {
  const s = await getSettings();
  const kept = prune(await getArchive(), now);
  let victims = [];
  let added = [];
  if (s.autoArchive) {
    const [startedAt, { lastActive }, map] = await Promise.all([sessionStart(now), ws.getState(), ws.tabWorkspaces()]);
    victims = pickIdle(ws.liveTabs(await browser.tabs.query({})), { now, idleMs: s.archiveAfterHours * 3600e3, startedAt, lastActive, wsOf: (t) => map.get(t.id) });
    if (victims.length) {
      const groups = browser.tabGroups ? await browser.tabGroups.query({}) : [];
      added = victims.map((t) => makeRecord(t, { now, workspace: map.get(t.id) ?? null, groupTitle: groups.find((g) => g.id === t.groupId)?.title || '' }));
    }
  }
  await browser.storage.local.set({ [KEY]: [...added, ...kept] });
  if (victims.length) await browser.tabs.remove(victims.map((t) => t.id));
});

export const deleteArchived = (id) => serial(async () => {
  await browser.storage.local.set({ [KEY]: (await getArchive()).filter((e) => e.id !== id) });
});

/** Reopen an archived tab in its workspace (and its tab group, if one with that name is there), and forget it. */
export const restoreArchived = (id) => serial(async () => {
  const list = await getArchive();
  const e = list.find((x) => x.id === id);
  if (!e) return false;
  const state = await ws.getState();
  const target = state.list.some((w) => w.id === e.workspace) ? e.workspace : state.active;
  if (target !== state.active) await ws.switchTo(target);
  // Back in its container (a contained workspace always uses its own; see restoreStore).
  const containers = await browser.contextualIdentities.query({}).catch(() => []);
  const wsStore = (await ws.getState()).list.find((w) => w.id === target)?.cookieStoreId;
  const cookieStoreId = restoreStore(e.cookieStoreId, containers.some((c) => c.cookieStoreId === wsStore) ? wsStore : null, (s) => containers.some((c) => c.cookieStoreId === s));
  const tab = await browser.tabs.create({ url: e.url, active: true, cookieStoreId });
  if (e.groupTitle && browser.tabGroups) {
    const map = await ws.tabWorkspaces();
    const inWindow = await browser.tabs.query({ windowId: tab.windowId });
    const groups = await browser.tabGroups.query({ windowId: tab.windowId, title: e.groupTitle });
    const group = groups.find((g) => inWindow.some((t) => t.groupId === g.id && map.get(t.id) === target));
    if (group) await browser.tabs.group({ groupId: group.id, tabIds: [tab.id] });
  }
  // Forget it only once the tab is back.
  await browser.storage.local.set({ [KEY]: (await getArchive()).filter((x) => x.id !== id) });
  return true;
});
