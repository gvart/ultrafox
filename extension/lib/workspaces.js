// Workspaces (Zen-style): separate sets of tabs; one is active, in every normal window at once.
//   storage.local `workspaces` → { list: [{ id, name, icon }], active, lastActive: { [id]: time it was last switched to or away from } }
// Each tab's workspace id lives on the tab itself (sessions.setTabValue 'ws'), so it survives restarts,
// where tab ids change. The in-memory map is only a cache: the event page can be unloaded at any time.
// Pinned tabs stay visible in every workspace. Private windows are never touched.
import { newId } from './store.js';

const KEY = 'workspaces';
const TAB_KEY = 'ws';
export const DEFAULT_WORKSPACES = { list: [{ id: 'home', name: 'Home', icon: '🏠' }], active: 'home' };

// ───────────── Pure helpers ─────────────

/** Repair a stored state: at least one workspace, and `active` names one of them. */
export function normalizeState(s) {
  const list = Array.isArray(s?.list) && s.list.length ? s.list : DEFAULT_WORKSPACES.list;
  return { list, active: list.some((w) => w.id === s?.active) ? s.active : list[0].id, lastActive: s?.lastActive || {} };
}

/** Make `id` active, stamping both the workspace left and the one entered (auto-archive counts idle time from there). */
export function withActive(state, id, now = Date.now()) {
  if (id === state.active) return { ...state, lastActive: { ...state.lastActive } };
  return { ...state, active: id, lastActive: { ...state.lastActive, [state.active]: now, [id]: now } };
}

/**
 * Plan a switch inside one window. Returns tab ids to show and hide, and the tab to activate:
 * `preferTabId` if it belongs to the target, else the target's most recently used tab, else null (open a new tab).
 */
export function planSwitch(tabs, wsOf, target, preferTabId) {
  const members = tabs.filter((t) => !t.pinned && wsOf(t) === target);
  const recent = members.reduce((a, t) => (!a || (t.lastAccessed || 0) > (a.lastAccessed || 0) ? t : a), null);
  const pick = members.find((t) => t.id === preferTabId) || recent;
  return {
    show: members.filter((t) => t.hidden).map((t) => t.id),
    hide: tabs.filter((t) => !t.pinned && !t.hidden && wsOf(t) !== target).map((t) => t.id),
    activate: pick ? pick.id : null,
  };
}

/** Where a deleted workspace's tabs go: the workspace before it (the next one when it's first). */
export function fallbackWorkspace(list, id) {
  const i = list.findIndex((w) => w.id === id);
  if (i < 0) return null;
  return list[i > 0 ? i - 1 : 1]?.id ?? null;
}

/** Move a workspace up (-1) or down (+1) in the list. */
export function moveInList(list, id, delta) {
  const i = list.findIndex((w) => w.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

export function nextName(list) {
  for (let n = list.length + 1; ; n++) if (!list.some((w) => w.name === `Workspace ${n}`)) return `Workspace ${n}`;
}

export const wsLabel = (w) => (w ? [w.icon, w.name].filter(Boolean).join(' ') : '');

// ───────────── Browser side ─────────────

let cache = null; // Map tabId → workspace id
// Tabs Firefox has already removed but still lists in tabs.query / windows.getAll (e.g. one stuck in its closing
// animation): every call naming them throws "Invalid tab ID", so they're left out of everything.
const gone = new Set();
/** Tabs that still exist for the tabs API. */
export const liveTabs = (tabs) => tabs.filter((t) => !gone.has(t.id));
let queue = Promise.resolve();
/** Run state-changing work one at a time, so ⌥1 ⌥2 pressed quickly can't interleave. */
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

export async function getState() {
  return normalizeState((await browser.storage.local.get(KEY))[KEY]);
}
const saveState = (s) => browser.storage.local.set({ [KEY]: s });

/** tabId → workspace id for every normal tab. Tabs with no (or an unknown) workspace join the active one. */
export async function tabWorkspaces() {
  if (cache) return cache;
  const { list, active } = await getState();
  const map = new Map();
  const tabs = await browser.tabs.query({});
  await Promise.all(liveTabs(tabs).filter((t) => !t.incognito).map(async (t) => {
    let ws;
    try { ws = await browser.sessions.getTabValue(t.id, TAB_KEY); } catch { gone.add(t.id); return; } // only a gone tab rejects
    if (!list.some((w) => w.id === ws)) { ws = active; await browser.sessions.setTabValue(t.id, TAB_KEY, ws).catch(() => {}); }
    map.set(t.id, ws);
  }));
  cache = map;
  return map;
}

async function assign(tabId, ws) {
  await browser.sessions.setTabValue(tabId, TAB_KEY, ws);
  cache?.set(tabId, ws);
}

/** New tabs join the active workspace; tabs opened from a tab inherit its workspace; restored tabs keep theirs. */
export async function onTabCreated(tab) {
  if (tab.incognito) return;
  const { list, active } = await getState();
  const known = (id) => list.some((w) => w.id === id);
  // Undo-close and session restore put the saved value back before this runs.
  let ws = await browser.sessions.getTabValue(tab.id, TAB_KEY).catch(() => undefined);
  if (!known(ws) && tab.openerTabId != null) ws = (await tabWorkspaces()).get(tab.openerTabId);
  if (!known(ws)) ws = active;
  await assign(tab.id, ws).catch(() => {});
}

export function onTabRemoved(tabId) {
  cache?.delete(tabId);
  gone.add(tabId);
}

/** Activating a tab from another workspace (URL-bar "Switch to tab", undo close…) switches to that workspace. */
export function onTabActivated({ tabId }) {
  return serial(async () => {
    const tab = await browser.tabs.get(tabId).catch(() => null);
    if (!tab?.active || tab.incognito || tab.pinned) return; // stale event: a later switch already moved on
    const ws = (await tabWorkspaces()).get(tabId);
    const state = await getState();
    if (!ws || ws === state.active || !state.list.some((w) => w.id === ws)) return;
    await saveState(withActive(state, ws));
    await applyActive(ws, tabId);
  });
}

/** Show or hide tabs in one call; if one of them is gone (the whole call throws), do the rest one by one. */
async function eachTab(fn, ids) {
  if (!ids.length) return;
  await fn(ids).catch(() => Promise.all(ids.map((tabId) => fn([tabId]).catch(() => gone.add(tabId)))));
}

/** Show the active workspace's tabs and hide the rest, in every normal window. */
async function applyActive(id, preferTabId) {
  const map = await tabWorkspaces();
  const wins = await browser.windows.getAll({ populate: true, windowTypes: ['normal'] });
  for (const win of wins) {
    if (win.incognito) continue;
    const plan = planSwitch(liveTabs(win.tabs), (t) => map.get(t.id) ?? id, id, preferTabId);
    await eachTab((ids) => browser.tabs.show(ids), plan.show);
    // Hidden tabs can't be active: activate first, then hide.
    const activated = plan.activate != null && await browser.tabs.update(plan.activate, { active: true }).then(() => true, () => false);
    if (!activated) { const t = await browser.tabs.create({ windowId: win.id, active: true }); await assign(t.id, id); }
    await eachTab((ids) => browser.tabs.hide(ids), plan.hide);
  }
  await updateButton();
}

/**
 * Firefox closes a window when its last *visible* tab closes, taking other workspaces' hidden tabs with it.
 * When a window that showed a single tab next to hidden ones goes away, bring it back from the session and drop
 * only that one tab. Firefox reports a deliberate close of such a window identically (same events, same session entry),
 * so it comes back too, minus the tab that was showing. Quitting doesn't record closed windows, so it never restores.
 */
export async function onWindowRemoved() {
  const since = Date.now() - 3000;
  let win = null;
  // The session store records the closed window a moment after the event.
  for (let i = 0; i < 20 && !win; i++) {
    const [entry] = await browser.sessions.getRecentlyClosed({ maxResults: 1 });
    if (entry?.window && entry.lastModified >= since) win = entry.window;
    else await new Promise((r) => setTimeout(r, 100));
  }
  if (!win || win.incognito || (win.type && win.type !== 'normal')) return;
  // Outside macOS, closing the last window quits Firefox: never fight that.
  if ((await browser.runtime.getPlatformInfo()).os !== 'mac' && !(await browser.windows.getAll({ windowTypes: ['normal'] })).length) return;
  const shownAt = win.tabs.map((t, i) => (t.hidden ? -1 : i)).filter((i) => i >= 0);
  if (shownAt.length !== 1 || win.tabs[shownAt[0]].pinned || !win.tabs.some((t) => t.hidden)) return;
  const restored = (await browser.sessions.restore(win.sessionId))?.window;
  const closed = restored?.tabs[shownAt[0]];
  if (!closed) return;
  await serial(async () => {
    const { active } = await getState();
    const t = await browser.tabs.create({ windowId: restored.id, active: true });
    await assign(t.id, active);
    await browser.tabs.remove(closed.id);
    await applyActive(active);
  });
}

/** Re-apply the stored active workspace (startup, install, reload). */
export const applyStored = () => serial(async () => applyActive((await getState()).active));

export const switchTo = (id, preferTabId) => serial(async () => {
  const state = await getState();
  if (!state.list.some((w) => w.id === id)) return;
  await saveState(withActive(state, id));
  await applyActive(id, preferTabId);
});

export async function switchToIndex(i) {
  const { list } = await getState();
  if (list[i]) await switchTo(list[i].id);
}

export async function listWorkspaces() {
  const [state, map] = await Promise.all([getState(), tabWorkspaces()]);
  const tabs = liveTabs(await browser.tabs.query({ pinned: false }));
  const count = (id) => tabs.filter((t) => !t.incognito && (map.get(t.id) ?? state.active) === id).length;
  return { active: state.active, list: state.list.map((w) => ({ ...w, tabs: count(w.id) })) };
}

export const createWorkspace = ({ name, icon } = {}) => serial(async () => {
  const s = await getState();
  const w = { id: newId(), name: name?.trim() || nextName(s.list), icon: icon?.trim() || '' };
  await saveState({ ...s, list: [...s.list, w] });
  return w;
});

export const updateWorkspace = (id, { name, icon }) => serial(async () => {
  const s = await getState();
  const list = s.list.map((w) => (w.id !== id ? w : {
    ...w,
    ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 40) } : {}),
    ...(typeof icon === 'string' ? { icon: icon.trim().slice(0, 8) } : {}),
  }));
  await saveState({ ...s, list });
  await updateButton();
});

export const moveWorkspace = (id, delta) => serial(async () => {
  const s = await getState();
  await saveState({ ...s, list: moveInList(s.list, id, delta) });
});

/** Delete a workspace. Its tabs move to the previous workspace — tabs are never closed. */
export const deleteWorkspace = (id) => serial(async () => {
  const s = await getState();
  const to = fallbackWorkspace(s.list, id);
  if (!to) return false; // the last workspace can't go
  const map = await tabWorkspaces();
  for (const [tabId, ws] of [...map]) if (ws === id) await assign(tabId, to).catch(() => {});
  const next = { ...withActive(s, s.active === id ? to : s.active), list: s.list.filter((w) => w.id !== id) };
  delete next.lastActive[id];
  await saveState(next);
  await applyActive(next.active);
  return true;
});

/** Move a tab to another workspace and follow it there. Leaves its tab group, so a group never spans workspaces. */
export const moveTab = (tabId, wsId) => serial(async () => {
  const s = await getState();
  if (!s.list.some((w) => w.id === wsId)) return;
  const tab = await browser.tabs.get(tabId);
  if (tab.groupId != null && tab.groupId !== -1) await browser.tabs.ungroup(tabId);
  await assign(tabId, wsId);
  await saveState(withActive(s, wsId));
  await applyActive(wsId, tabId);
});

// ── tab-strip button: the active workspace's emoji as the icon, its name as the title ──

function emojiIcon(icon) {
  const out = {};
  for (const size of [16, 32]) {
    const c = new OffscreenCanvas(size, size);
    const ctx = c.getContext('2d');
    ctx.font = `${Math.round(size * 0.82)}px system-ui, "Apple Color Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#7a7f99';
    ctx.fillText(icon, size / 2, size / 2 + size * 0.06);
    out[size] = ctx.getImageData(0, 0, size, size);
  }
  return out;
}

export async function updateButton() {
  const { list, active } = await getState();
  const w = list.find((x) => x.id === active);
  await browser.action.setTitle({ title: w.name });
  if (w.icon) await browser.action.setIcon({ imageData: emojiIcon(w.icon) });
  else await browser.action.setIcon({ path: 'icons/icon.svg' });
}
