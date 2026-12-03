// Workspaces (Zen-style): separate sets of tabs; one is active, in every normal window at once.
//   storage.local `workspaces` → { list: [{ id, name, icon, cookieStoreId?, ownContainer? }], active,
//                                    lastActive: { [id]: time it was last switched to or away from } }
// A workspace with a `cookieStoreId` keeps its tabs in that Firefox container (own logins; lib/containers.js).
// Each tab's workspace id lives on the tab itself (sessions.setTabValue 'ws'), so it survives restarts,
// where tab ids change. The in-memory map is only a cache: the event page can be unloaded at any time.
// Pinned tabs stay visible in every workspace. Private windows are never touched.
import { newId } from './store.js';
import { DEFAULT_STORE, isContained, strayPlan, iconFor, liveStore, getContainer, createContainer, copyCookies } from './containers.js';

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
// Reopening tabs in their workspace's container (lib/containers.js):
const forced = new Set(); // tabs this module opened: createIn assigns them, their onCreated must not guess
const ownCreates = new Set(); // tabs.create calls in flight; onCreated waits for them so `forced` is filled first
const reopening = new Set(); // tab ids being replaced, so a second event can't reopen them twice
const creating = new Map(); // tab id → its onTabCreated still running
const fresh = new Set(); // new tabs still on about:blank: their first real URL decides (⌘T and external links look alike until then)
const homeUrl = () => browser.runtime.getURL('home/home.html');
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

/** Open a tab through tabs.create and put it in workspace `ws` before its own onCreated can guess one. */
async function createIn(ws, props) {
  const p = browser.tabs.create(props).then((t) => { forced.add(t.id); return t; });
  ownCreates.add(p);
  try {
    const t = await p;
    await assign(t.id, ws);
    return t;
  } finally { ownCreates.delete(p); }
}

/** The tab as soon as it has stopped loading (at most ~1.5 s), or null if it's gone. */
function settled(tabId) {
  return new Promise((resolve) => {
    const done = (t) => {
      clearTimeout(timer);
      browser.tabs.onUpdated.removeListener(onStatus);
      browser.tabs.onRemoved.removeListener(onGone);
      resolve(t);
    };
    const onStatus = (id, change, t) => { if (change.status === 'complete') done(t); };
    const onGone = (id) => { if (id === tabId) done(null); };
    const timer = setTimeout(() => browser.tabs.get(tabId).then(done, () => done(null)), 1500);
    browser.tabs.onUpdated.addListener(onStatus, { tabId, properties: ['status'] });
    browser.tabs.onRemoved.addListener(onGone);
    browser.tabs.get(tabId).then((t) => { if (t.status === 'complete') done(t); }, () => done(null));
  });
}

/**
 * Replace `tab` by the same page in container `store`, in the same place (index, tab group, visibility), then close it.
 * Tabs that aren't the one being looked at come back unloaded (discarded), so reopening a workspace doesn't load every tab.
 * `queued`: the caller already runs in the switching queue (see serial); otherwise opening the new tab joins it.
 */
async function reopenIn(tab, ws, store, url, queued = true) {
  if (reopening.has(tab.id)) return null;
  reopening.add(tab.id);
  try {
    // Opening the new tab must not interleave with a switch (⌥1 pressed while ⌘T's tab is being swapped): made active in
    // a workspace that is no longer shown, it would switch right back there.
    const open = async () => {
      const { active } = await getState();
      const props = { windowId: tab.windowId, index: tab.index, cookieStoreId: store, active: !!tab.active && ws === active };
      if (tab.pinned) props.pinned = true;
      if (url) {
        props.url = url;
        if (!props.active && !tab.pinned) Object.assign(props, { discarded: true, title: tab.title || url });
      }
      return createIn(ws, props);
    };
    const t = await (queued ? open() : serial(open));
    // An address typed into the old new-tab page meanwhile is still loading there: let it settle, then carry it over.
    // (Hiding the old tab meanwhile would take the focus out of the address bar.)
    if (!url) {
      const old = await settled(tab.id);
      if (old && /^https?:/i.test(old.url)) await browser.tabs.update(t.id, { url: old.url }).catch(() => {});
    }
    if (tab.groupId != null && tab.groupId !== -1) await browser.tabs.group({ groupId: tab.groupId, tabIds: [t.id] }).catch(() => {});
    if (ws !== (await getState()).active && !tab.pinned) await browser.tabs.hide([t.id]).catch(() => {});
    await browser.tabs.remove(tab.id).catch(() => {});
    return t;
  } catch { return null; } finally { reopening.delete(tab.id); }
}

/** Reopen the tab in its workspace's container if it isn't in it (and is a page that can move). Returns the new tab. */
async function fixContainer(tab, ws, queued = true) {
  const w = (await getState()).list.find((x) => x.id === ws);
  if (!isContained(w)) return null;
  const store = await liveStore(w);
  const plan = store && strayPlan(tab, store, homeUrl());
  return plan ? reopenIn(tab, ws, store, plan.url, queued) : null;
}

/** New tabs join the active workspace; tabs opened from a tab inherit its workspace; restored tabs keep theirs. */
export function onTabCreated(tab) {
  if (tab.incognito) return undefined;
  // Its first URL can arrive while this is still working out the workspace: onTabUpdated waits for it.
  const run = tabCreated(tab).finally(() => creating.delete(tab.id));
  creating.set(tab.id, run);
  return run;
}
async function tabCreated(tab) {
  if (ownCreates.size) await Promise.allSettled([...ownCreates]);
  if (forced.delete(tab.id)) return; // opened by createIn, which assigns it
  const { list, active } = await getState();
  const known = (id) => list.some((w) => w.id === id);
  // Undo-close and session restore put the saved value back before this runs.
  let ws = await browser.sessions.getTabValue(tab.id, TAB_KEY).catch(() => undefined);
  if (!known(ws) && tab.openerTabId != null) ws = (await tabWorkspaces()).get(tab.openerTabId);
  if (!known(ws)) ws = active;
  await assign(tab.id, ws).catch(() => {});
  // A contained workspace keeps its tabs in its container. A tab opened from one of its tabs already is (Firefox passes the
  // container on); ⌘T, + and links from other apps aren't. Those start as about:blank, so their first URL decides.
  if (!isContained(list.find((w) => w.id === ws))) return;
  if (!tab.url || tab.url === 'about:blank') fresh.add(tab.id);
  else await fixContainer(tab, ws, false);
}

/** A fresh tab's first URL: reopen it in its workspace's container with that URL. Later navigations are left alone. */
export async function onTabUpdated(tabId, change, tab) {
  if (!change.url || change.url === 'about:blank') return;
  await creating.get(tabId);
  if (!fresh.delete(tabId)) return;
  const ws = (await tabWorkspaces()).get(tabId);
  if (ws) await fixContainer(tab, ws, false);
}

export function onTabRemoved(tabId) {
  cache?.delete(tabId);
  fresh.delete(tabId);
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

/** `{ cookieStoreId }` for a new tab in workspace `id`, or nothing when it has no (living) container. */
async function storeProp(id) {
  const store = await liveStore((await getState()).list.find((w) => w.id === id));
  return store ? { cookieStoreId: store } : {};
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
    if (!activated) await createIn(id, { windowId: win.id, active: true, ...(await storeProp(id)) });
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
    await createIn(active, { windowId: restored.id, active: true, ...(await storeProp(active)) });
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

const allContainers = () => browser.contextualIdentities?.query({}).catch(() => []) ?? Promise.resolve([]);

/** Workspaces with tab counts and their container (`container`: null when none), plus every container for pickers. */
export async function listWorkspaces() {
  const [state, map, containers] = await Promise.all([getState(), tabWorkspaces(), allContainers()]);
  const tabs = liveTabs(await browser.tabs.query({ pinned: false }));
  const count = (id) => tabs.filter((t) => !t.incognito && (map.get(t.id) ?? state.active) === id).length;
  const info = (w) => {
    const c = isContained(w) && containers.find((x) => x.cookieStoreId === w.cookieStoreId);
    return c ? { cookieStoreId: c.cookieStoreId, name: c.name, color: c.color, colorCode: c.colorCode, own: !!w.ownContainer } : null;
  };
  return {
    active: state.active,
    list: state.list.map((w) => ({ ...w, tabs: count(w.id), container: info(w) })),
    containers: containers.map(({ cookieStoreId, name, colorCode }) => ({ cookieStoreId, name, colorCode })),
  };
}

/** Colours of the containers UltraFox made, so a new one gets a different colour. */
async function usedColors(list) {
  const own = new Set(list.filter((w) => w.ownContainer).map((w) => w.cookieStoreId));
  return (await allContainers()).filter((c) => own.has(c.cookieStoreId)).map((c) => c.color);
}

/** A new container of its own for workspace `w` (nothing if Firefox refuses: the workspace then has none). */
async function ownContainerFor(w, list) {
  const store = await createContainer(w, await usedColors(list));
  return store ? { cookieStoreId: store, ownContainer: true } : {};
}

/**
 * Create a workspace. How its logins start (`logins`):
 *   'fresh' (default) — its own new, empty container;
 *   'share' — the same container as workspace `from` (none, if that one has none): signing in or out applies to both;
 *   'copy'  — its own new container with a one-time copy of `from`'s cookies (needs the optional host permissions).
 */
export async function createWorkspace({ name, icon, logins = 'fresh', from } = {}) {
  const { list } = await getState();
  const w = { id: newId(), name: name?.trim().slice(0, 40) || nextName(list), icon: icon?.trim().slice(0, 8) || '' };
  const src = list.find((x) => x.id === from);
  // The container (and a copy of many cookies) is made outside the queue, so switching isn't held up meanwhile.
  if (logins === 'share') {
    const store = src && await liveStore(src);
    if (store) w.cookieStoreId = store;
  } else {
    Object.assign(w, await ownContainerFor(w, list));
    if (logins === 'copy' && w.cookieStoreId) await copyCookies((src && await liveStore(src)) || DEFAULT_STORE, w.cookieStoreId);
  }
  return serial(async () => {
    const s = await getState();
    if (!name?.trim() && s.list.some((x) => x.name === w.name)) { // another one was created meanwhile
      w.name = nextName(s.list);
      if (w.ownContainer) await browser.contextualIdentities.update(w.cookieStoreId, { name: w.name }).catch(() => {});
    }
    await saveState({ ...s, list: [...s.list, w] });
    return w;
  });
}

/** A new, empty workspace named after `id` ("Work copy"); its logins start as `logins` says, relative to `id`. */
export async function duplicateWorkspace(id, logins = 'fresh') {
  const src = (await getState()).list.find((w) => w.id === id);
  if (!src) return null;
  return createWorkspace({ name: `${src.name} copy`, icon: src.icon, logins, from: id });
}

/** Tabs of workspace `id` that moving it to container `store` would reopen ('new': a container that doesn't exist yet). */
async function tabsToReopen(id, store) {
  const map = await tabWorkspaces();
  return liveTabs(await browser.tabs.query({})).filter((t) => map.get(t.id) === id && strayPlan(t, store, homeUrl()));
}

/** Reopen every tab of workspace `id` that isn't in its container. */
async function rehomeWorkspace(id) {
  const store = await liveStore((await getState()).list.find((x) => x.id === id));
  if (!store) return;
  for (const t of await tabsToReopen(id, store)) await reopenIn(t, id, store, strayPlan(t, store, homeUrl()).url);
}

/**
 * What setting workspace `id`'s logins to `choice` would do: how many of its tabs reopen, signed out, in the new
 * container. `choice`: 'own' (a new container of its own), 'none' (Firefox's default logins), or a container id.
 */
export async function containerPreview(id, choice) {
  if (choice === 'none' || choice === DEFAULT_STORE) return { reopen: 0, pinned: 0 };
  const pinned = (await browser.tabs.query({ pinned: true })).filter((t) => !t.incognito).length; // never reopened
  return { reopen: (await tabsToReopen(id, choice === 'own' ? 'new' : choice)).length, pinned };
}

/** Set workspace `id`'s logins (see containerPreview); its tabs that aren't in the new container reopen in it. */
export const setContainer = (id, choice) => serial(async () => {
  const s = await getState();
  const w = s.list.find((x) => x.id === id);
  if (!w) return false;
  let patch;
  if (choice === 'own') patch = await ownContainerFor(w, s.list);
  else if (choice === 'none' || choice === DEFAULT_STORE) patch = {};
  else if (await getContainer(choice)) patch = { cookieStoreId: choice };
  else return false;
  const { cookieStoreId, ownContainer, ...rest } = w;
  await saveState({ ...s, list: s.list.map((x) => (x.id === id ? { ...rest, ...patch } : x)) });
  await rehomeWorkspace(id);
  return true;
});

/** A container was deleted (e.g. in Firefox's settings): workspaces that used it go back to no container. */
export const onContainerRemoved = ({ contextualIdentity: c }) => serial(async () => {
  const s = await getState();
  if (!s.list.some((w) => w.cookieStoreId === c.cookieStoreId)) return;
  await saveState({ ...s, list: s.list.map((w) => {
    if (w.cookieStoreId !== c.cookieStoreId) return w;
    const { cookieStoreId, ownContainer, ...rest } = w;
    return rest;
  }) });
});

export const updateWorkspace = (id, { name, icon }) => serial(async () => {
  const s = await getState();
  const list = s.list.map((w) => (w.id !== id ? w : {
    ...w,
    ...(typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 40) } : {}),
    ...(typeof icon === 'string' ? { icon: icon.trim().slice(0, 8) } : {}),
  }));
  await saveState({ ...s, list });
  // A container UltraFox made for this workspace keeps its name (and icon) in step.
  const w = list.find((x) => x.id === id);
  if (w?.ownContainer && isContained(w)) {
    await browser.contextualIdentities.update(w.cookieStoreId, { name: w.name, icon: iconFor(w.icon) }).catch(() => {});
  }
  await updateButton();
});

export const moveWorkspace = (id, delta) => serial(async () => {
  const s = await getState();
  await saveState({ ...s, list: moveInList(s.list, id, delta) });
});

/** Its own container, if deleting workspace `id` may delete it too (UltraFox made it and no other workspace uses it). */
function droppableContainer(list, id) {
  const w = list.find((x) => x.id === id);
  return w?.ownContainer && isContained(w) && !list.some((x) => x.id !== id && x.cookieStoreId === w.cookieStoreId) ? w.cookieStoreId : null;
}

/** What deleting workspace `id` would do: where its tabs go, how many reopen there, and whether to ask about its container. */
export async function deletePreview(id) {
  const s = await getState();
  const to = s.list.find((w) => w.id === fallbackWorkspace(s.list, id));
  if (!to) return null;
  const store = await liveStore(to);
  const container = droppableContainer(s.list, id);
  return {
    to: wsLabel(to),
    reopen: store ? (await tabsToReopen(id, store)).length : 0,
    container: !!(container && await getContainer(container)),
  };
}

/**
 * Delete a workspace. Its tabs move to the previous workspace and are never closed (in a contained one they reopen in its
 * container). With `dropContainer`, its own container goes too, with its cookies; tabs still in it reopen without it first.
 */
export const deleteWorkspace = (id, { dropContainer = false } = {}) => serial(async () => {
  const s = await getState();
  const to = fallbackWorkspace(s.list, id);
  if (!to) return false; // the last workspace can't go
  const doomed = dropContainer ? droppableContainer(s.list, id) : null;
  const map = await tabWorkspaces();
  for (const [tabId, ws] of [...map]) if (ws === id) await assign(tabId, to).catch(() => {});
  const next = { ...withActive(s, s.active === id ? to : s.active), list: s.list.filter((w) => w.id !== id) };
  delete next.lastActive[id];
  await saveState(next);
  await rehomeWorkspace(to);
  if (doomed) {
    for (const t of liveTabs(await browser.tabs.query({ cookieStoreId: doomed }))) {
      const ws = map.get(t.id) === id ? to : (map.get(t.id) ?? next.active);
      const plan = strayPlan({ ...t, pinned: false }, 'new', homeUrl());
      if (plan) await reopenIn(t, ws, (await liveStore(next.list.find((w) => w.id === ws))) || DEFAULT_STORE, plan.url);
    }
    await browser.contextualIdentities.remove(doomed).catch(() => {});
  }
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
  // In a contained workspace it reopens in that container, at the same URL.
  const moved = await fixContainer({ ...tab, groupId: -1 }, wsId);
  await applyActive(wsId, moved?.id ?? tabId);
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
