import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeState, withActive, planSwitch, fallbackWorkspace, moveInList, nextName, wsLabel, DEFAULT_WORKSPACES } from '../../extension/lib/workspaces.js';
import { parseQuery } from '../../extension/lib/fuzzy.js';

const A = { id: 'a', name: 'Home', icon: '🏠' }, B = { id: 'b', name: 'Work', icon: '💼' }, C = { id: 'c', name: 'Read', icon: '' };

test('workspaces: normalizeState repairs empty or dangling state', () => {
  const fresh = { ...DEFAULT_WORKSPACES, lastActive: {} };
  assert.deepEqual(normalizeState(undefined), fresh);
  assert.deepEqual(normalizeState({ list: [], active: 'x' }), fresh);
  assert.deepEqual(normalizeState({ list: [A, B], active: 'gone' }), { list: [A, B], active: 'a', lastActive: {} });
  assert.deepEqual(normalizeState({ list: [A, B], active: 'b', lastActive: { a: 5 } }), { list: [A, B], active: 'b', lastActive: { a: 5 } });
});

test('workspaces: switching stamps the workspace left and the one entered', () => {
  const s = { list: [A, B], active: 'a', lastActive: { a: 1, b: 2 } };
  assert.deepEqual(withActive(s, 'b', 100), { list: [A, B], active: 'b', lastActive: { a: 100, b: 100 } });
  assert.deepEqual(withActive(s, 'a', 100).lastActive, { a: 1, b: 2 }); // not a switch
});

test('workspaces: planSwitch shows the target, hides the rest, keeps pinned tabs', () => {
  const ws = { 1: 'a', 2: 'a', 3: 'b', 4: 'b', 5: 'a' };
  const tabs = [
    { id: 1, pinned: true, hidden: false, lastAccessed: 900 },        // pinned: always visible
    { id: 2, hidden: false, active: true, lastAccessed: 1000 },
    { id: 3, hidden: true, lastAccessed: 50 },
    { id: 4, hidden: true, lastAccessed: 80 },
    { id: 5, hidden: false, lastAccessed: 10 },
  ];
  const plan = planSwitch(tabs, (t) => ws[t.id], 'b');
  assert.deepEqual(plan, { show: [3, 4], hide: [2, 5], activate: 4 }); // most recently used tab of b
  assert.equal(planSwitch(tabs, (t) => ws[t.id], 'b', 3).activate, 3); // a preferred tab wins
  assert.equal(planSwitch(tabs, (t) => ws[t.id], 'b', 2).activate, 4); // …only if it's in the target
  assert.deepEqual(planSwitch(tabs, (t) => ws[t.id], 'a'), { show: [], hide: [], activate: 2 });
});

test('workspaces: planSwitch to an empty workspace asks for a new tab', () => {
  const plan = planSwitch([{ id: 1, hidden: false, lastAccessed: 5 }, { id: 2, pinned: true }], () => 'a', 'c');
  assert.deepEqual(plan, { show: [], hide: [1], activate: null });
});

test('workspaces: deleting moves tabs to the previous workspace (next for the first)', () => {
  assert.equal(fallbackWorkspace([A, B, C], 'c'), 'b');
  assert.equal(fallbackWorkspace([A, B, C], 'a'), 'b');
  assert.equal(fallbackWorkspace([A], 'a'), null); // the last one stays
  assert.equal(fallbackWorkspace([A, B], 'zz'), null);
});

test('workspaces: reorder, names and labels', () => {
  assert.deepEqual(moveInList([A, B, C], 'c', -1).map((w) => w.id), ['a', 'c', 'b']);
  assert.deepEqual(moveInList([A, B, C], 'a', -1).map((w) => w.id), ['a', 'b', 'c']); // already first
  assert.deepEqual(moveInList([A, B, C], 'c', 1).map((w) => w.id), ['a', 'b', 'c']);
  assert.equal(nextName([A]), 'Workspace 2');
  assert.equal(nextName([A, { id: 'x', name: 'Workspace 2' }]), 'Workspace 3');
  assert.equal(wsLabel(B), '💼 Work');
  assert.equal(wsLabel(C), 'Read');
});

test('workspaces: w: prefix searches workspaces', () => {
  assert.deepEqual(parseQuery('w: wor'), { kinds: ['workspace'], q: 'wor' });
});

// ── Switching with a tab Firefox has removed but still lists (stuck in its closing animation) ──
// Firefox lists such a tab in tabs.query / windows.getAll, but every call naming it throws "Invalid tab ID",
// and tabs.hide / tabs.show reject the whole batch.
function fakeBrowser(tabs, values) {
  const store = { workspaces: { list: [{ id: 'a', name: 'A', icon: '' }, { id: 'b', name: 'B', icon: '' }], active: 'a' } };
  const zombies = new Set();
  const live = (id) => {
    const t = tabs.find((x) => x.id === id);
    if (!t || zombies.has(id)) throw new Error(`Invalid tab ID: ${id}`);
    return t;
  };
  const select = (t) => { for (const x of tabs) x.active = x === t; t.lastAccessed = Date.now(); };
  let nextId = 100;
  const browser = {
    storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => { Object.assign(store, o); } } },
    sessions: {
      getTabValue: async (id) => { live(id); return values.get(id); },
      setTabValue: async (id, _k, v) => { live(id); values.set(id, v); },
    },
    tabs: {
      query: async () => tabs.map((t) => ({ ...t })),
      get: async (id) => ({ ...live(id) }),
      show: async (ids) => { const ts = ids.map(live); for (const t of ts) t.hidden = false; },
      hide: async (ids) => { const ts = ids.map(live); for (const t of ts) if (!t.active && !t.pinned) t.hidden = true; return ids; },
      update: async (id, { active }) => { const t = live(id); if (active) select(t); return { ...t }; },
      create: async ({ windowId, active }) => {
        const t = { id: nextId++, windowId, hidden: false, lastAccessed: 0 };
        tabs.push(t);
        if (active) select(t);
        return { ...t };
      },
    },
    windows: { getAll: async () => [{ id: 1, tabs: tabs.map((t) => ({ ...t })) }] },
    action: { setTitle: async () => {}, setIcon: async () => {} },
  };
  return { browser, zombies };
}
const shown = (tabs) => tabs.filter((t) => !t.hidden).map((t) => t.id);
let fresh = 0;
const freshModule = () => import(`../../extension/lib/workspaces.js?fresh=${fresh++}`);

test('workspaces: a closed tab Firefox still lists does not break switching (warm cache)', async () => {
  const tabs = [1, 2, 3].map((id) => ({ id, windowId: 1, hidden: false, lastAccessed: id }));
  const values = new Map([[1, 'a'], [2, 'a'], [3, 'a']]);
  const fb = fakeBrowser(tabs, values);
  globalThis.browser = fb.browser;
  const ws = await freshModule();
  await ws.tabWorkspaces();
  fb.zombies.add(3); // the user closes the last-used tab: Firefox fires onRemoved but keeps listing it
  ws.onTabRemoved(3);
  await ws.switchTo('b');
  const created = tabs.find((t) => t.id >= 100);
  assert.ok(created?.active, 'the empty workspace gets a new, active tab');
  assert.deepEqual(shown(tabs), [3, created.id], "A's live tabs are hidden");
  assert.equal(values.get(created.id), 'b');
  assert.deepEqual((await ws.listWorkspaces()).list.map((w) => w.tabs), [2, 1], 'the closed tab is not counted');
  await ws.switchTo('a');
  assert.deepEqual(shown(tabs), [1, 2, 3]);
});

test('workspaces: a closed tab Firefox still lists does not break switching (event page restarted)', async () => {
  const tabs = [1, 2, 3].map((id) => ({ id, windowId: 1, hidden: false, lastAccessed: id }));
  const values = new Map([[1, 'a'], [2, 'a']]);
  const fb = fakeBrowser(tabs, values);
  fb.zombies.add(3);
  globalThis.browser = fb.browser;
  const ws = await freshModule(); // no cache and no onRemoved seen: the rebuild has to notice
  await ws.switchTo('b');
  const created = tabs.find((t) => t.id >= 100);
  assert.ok(created?.active, 'the empty workspace gets a new, active tab');
  assert.deepEqual(shown(tabs), [3, created.id], "A's live tabs are hidden");
  await ws.switchTo('a');
  assert.deepEqual(shown(tabs), [1, 2, 3]);
  assert.ok(tabs[0].active || tabs[1].active, 'a live tab of A is active');
});

// ── ⌘T in a workspace with its own container, then ⌥1 before the throwaway tab has been swapped ──
test('workspaces: a switch made while a new tab is being reopened in its container sticks', async () => {
  const HOME = 'moz-extension://uf/home/home.html';
  const store = { workspaces: { list: [{ id: 'a', name: 'A', icon: '' }, { id: 'b', name: 'B', icon: '', cookieStoreId: 'firefox-container-1' }], active: 'b' } };
  const tabs = [
    { id: 1, windowId: 1, index: 0, hidden: true, active: false, lastAccessed: 1, cookieStoreId: 'firefox-default', url: 'https://a.test/' },
    { id: 2, windowId: 1, index: 1, hidden: false, active: false, lastAccessed: 2, cookieStoreId: 'firefox-container-1', url: HOME },
  ];
  const values = new Map([[1, 'a'], [2, 'b']]);
  const live = (id) => { const t = tabs.find((x) => x.id === id); if (!t) throw new Error(`Invalid tab ID: ${id}`); return t; };
  let ws;
  // Firefox fires onActivated for every tab that becomes the selected one
  const select = (t) => { for (const x of tabs) x.active = x === t; t.lastAccessed = Date.now(); setTimeout(() => ws.onTabActivated({ tabId: t.id })); };
  let releaseCreate;
  const createGate = new Promise((r) => { releaseCreate = r; });
  let nextId = 100;
  globalThis.browser = {
    runtime: { getURL: (p) => `moz-extension://uf/${p}` },
    storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => { Object.assign(store, o); } } },
    contextualIdentities: { get: async (id) => ({ cookieStoreId: id }) },
    sessions: {
      getTabValue: async (id) => { live(id); return values.get(id); },
      setTabValue: async (id, _k, v) => { live(id); values.set(id, v); },
    },
    tabs: {
      onUpdated: { addListener() {}, removeListener() {} },
      onRemoved: { addListener() {}, removeListener() {} },
      query: async () => tabs.map((t) => ({ ...t })),
      get: async (id) => ({ ...live(id), status: 'complete' }),
      show: async (ids) => { for (const t of ids.map(live)) t.hidden = false; },
      hide: async (ids) => { for (const t of ids.map(live)) if (!t.active) t.hidden = true; return ids; },
      update: async (id, { active }) => { const t = live(id); if (active) select(t); return { ...t }; },
      remove: async (id) => { tabs.splice(tabs.indexOf(live(id)), 1); },
      create: async ({ windowId, index, active, url, cookieStoreId }) => {
        await createGate; // Firefox is slow to open the tab: the user presses ⌥1 meanwhile
        const t = { id: nextId++, windowId, index, hidden: false, lastAccessed: 0, cookieStoreId, url: url || HOME };
        tabs.push(t);
        if (active) select(t);
        return { ...t };
      },
    },
    windows: { getAll: async () => [{ id: 1, tabs: tabs.map((t) => ({ ...t })) }] },
    action: { setTitle: async () => {}, setIcon: async () => {} },
  };
  ws = await freshModule();
  await ws.tabWorkspaces();
  // ⌘T: a new tab in Firefox's default container, the one looked at, first blank, then UltraFox Home
  const blank = { id: 3, windowId: 1, index: 2, hidden: false, active: false, lastAccessed: 3, cookieStoreId: 'firefox-default', url: 'about:blank' };
  tabs.push(blank);
  for (const t of tabs) t.active = t === blank;
  await ws.onTabCreated({ ...blank });
  blank.url = HOME;
  const swap = ws.onTabUpdated(3, { url: HOME }, { ...blank });
  await new Promise((r) => setTimeout(r, 10)); // the swap is under way, waiting for Firefox to open the new tab
  const toA = ws.switchTo('a'); // ⌥1
  await new Promise((r) => setTimeout(r, 10));
  releaseCreate();
  await Promise.all([swap, toA]);
  await new Promise((r) => setTimeout(r, 20)); // Firefox's onActivated for the new tab, and whatever it sets off
  await ws.applyStored(); // runs after anything still queued, and changes nothing by itself
  const reopened = tabs.find((t) => t.id >= 100);
  assert.equal(store.workspaces.active, 'a', 'still in A');
  assert.equal(values.get(reopened?.id), 'b', 'the new tab belongs to B');
  assert.equal(reopened.cookieStoreId, 'firefox-container-1');
  assert.ok(reopened.hidden, "B's new tab is hidden in A");
  assert.ok(!tabs.some((t) => t.id === 3), 'the throwaway tab is closed');
  assert.deepEqual(shown(tabs), [1]);
});
