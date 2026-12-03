// Auto-archive: tabs left idle (not active) for a while are recorded, then closed. Kept 30 days.
//   storage.local `archive` → [{ id, url, title, favIconUrl, workspace, groupTitle, archivedAt }], newest first
// Pure helpers take `now`, so the clock can be faked in tests.
import { getSettings } from './store.js';
import * as ws from './workspaces.js';

const KEY = 'archive';
export const KEEP_MS = 30 * 864e5;
const SPLIT_VIEW_ID_NONE = -1; // browser.tabs.SPLIT_VIEW_ID_NONE

// ───────────── Pure helpers ─────────────

/**
 * Archive a tab only if it's an ordinary web page nobody is looking at: not pinned, audible, active (in any window),
 * private or in a split view, and idle for `idleMs`. Only http(s) pages, since those are the ones that can be reopened
 * (this also keeps about: pages and UltraFox's own pages).
 */
export function isArchivable(tab, { now, idleMs }) {
  if (tab.pinned || tab.audible || tab.active || tab.incognito) return false;
  if (tab.splitViewId != null && tab.splitViewId !== SPLIT_VIEW_ID_NONE) return false;
  if (!/^https?:/i.test(tab.url || '')) return false;
  return !!tab.lastAccessed && now - tab.lastAccessed >= idleMs;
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
    const idleMs = s.archiveAfterHours * 3600e3;
    victims = (await browser.tabs.query({})).filter((t) => isArchivable(t, { now, idleMs }));
    if (victims.length) {
      const map = await ws.tabWorkspaces();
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
  const tab = await browser.tabs.create({ url: e.url, active: true });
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
