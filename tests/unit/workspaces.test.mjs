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
