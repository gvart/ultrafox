import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isArchivable, pickIdle, makeRecord, prune, KEEP_MS } from '../../extension/lib/archive.js';
import { parseQuery } from '../../extension/lib/fuzzy.js';

const H = 3600e3;
const now = Date.UTC(2026, 11, 3, 12);
const idle = { id: 7, url: 'https://example.com/a', title: 'A', lastAccessed: now - 13 * H, splitViewId: -1 };
const opts = { now, idleMs: 12 * H };

test('archive: idle web tabs are archived after the threshold, not before', () => {
  assert.equal(isArchivable(idle, opts), true);
  assert.equal(isArchivable({ ...idle, lastAccessed: now - 11 * H }, opts), false);
  assert.equal(isArchivable({ ...idle, lastAccessed: now - 12 * H }, opts), true); // exactly at the threshold
  assert.equal(isArchivable(idle, { now: now - 2 * H, idleMs: 12 * H }), false); // the clock is injectable
  assert.equal(isArchivable({ ...idle, lastAccessed: undefined }, opts), false);
});

test('archive: never pinned, audible, active, private, split-view or non-web tabs', () => {
  for (const patch of [{ pinned: true }, { audible: true }, { active: true }, { incognito: true }, { splitViewId: 3 },
    { url: 'about:preferences' }, { url: 'moz-extension://abc/home/home.html' }, { url: 'file:///tmp/x.html' }]) {
    assert.equal(isArchivable({ ...idle, ...patch }, opts), false, JSON.stringify(patch));
  }
  assert.equal(isArchivable({ ...idle, splitViewId: undefined }, opts), true); // older Firefox: no split view field
});

test('archive: idle time only counts while Firefox runs and since the workspace was last visited', () => {
  const tabs = [
    { ...idle, id: 1, lastAccessed: now - 20 * H },   // in "home"
    { ...idle, id: 2, lastAccessed: now - 20 * H },   // in "work"
  ];
  const wsOf = (t) => (t.id === 1 ? 'home' : 'work');
  const pick = (o) => pickIdle(tabs, { now, idleMs: 12 * H, wsOf, ...o }).map((t) => t.id);
  // Closed overnight, started a minute ago: nothing goes at startup.
  assert.deepEqual(pick({ startedAt: now - 60e3 }), []);
  // Running for 13 h, but "work" was visited an hour ago: only home's tab goes.
  assert.deepEqual(pick({ startedAt: now - 13 * H, lastActive: { home: now - 13 * H, work: now - H } }), [1]);
  // A real 12 h of idling in this session, in both workspaces.
  assert.deepEqual(pick({ startedAt: now - 15 * H, lastActive: { home: now - 12 * H, work: now - 14 * H } }), [1, 2]);
  // A tab used after the workspace was entered counts from its own last use.
  assert.deepEqual(pickIdle([{ ...idle, lastAccessed: now - 2 * H }], { now, idleMs: 12 * H, startedAt: now - 30 * H }), []);
});

test('archive: record keeps what restoring needs', () => {
  const r = makeRecord({ ...idle, favIconUrl: 'https://example.com/favicon.ico' }, { now, workspace: 'work', groupTitle: 'Dev' });
  assert.deepEqual(r, { id: `${now.toString(36)}-7`, url: idle.url, title: 'A', favIconUrl: 'https://example.com/favicon.ico', workspace: 'work', groupTitle: 'Dev', cookieStoreId: 'firefox-default', archivedAt: now });
  assert.equal(makeRecord({ ...idle, cookieStoreId: 'firefox-container-3' }, { now }).cookieStoreId, 'firefox-container-3');
  assert.equal(makeRecord({ ...idle, favIconUrl: 'data:image/png;base64,' + 'x'.repeat(9000) }, { now }).favIconUrl, '');
  assert.equal(makeRecord({ ...idle, title: '' }, { now }).title, idle.url);
});

test('archive: entries older than 30 days are pruned', () => {
  const list = [{ id: 'new', archivedAt: now - H }, { id: 'edge', archivedAt: now - KEEP_MS + 1 }, { id: 'old', archivedAt: now - KEEP_MS }];
  assert.deepEqual(prune(list, now).map((e) => e.id), ['new', 'edge']);
});

test('archive: a: prefix searches the archive', () => {
  assert.deepEqual(parseQuery('a: docs'), { kinds: ['archived'], q: 'docs' });
});
