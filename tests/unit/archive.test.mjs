import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isArchivable, makeRecord, prune, KEEP_MS } from '../../extension/lib/archive.js';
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

test('archive: record keeps what restoring needs', () => {
  const r = makeRecord({ ...idle, favIconUrl: 'https://example.com/favicon.ico' }, { now, workspace: 'work', groupTitle: 'Dev' });
  assert.deepEqual(r, { id: `${now.toString(36)}-7`, url: idle.url, title: 'A', favIconUrl: 'https://example.com/favicon.ico', workspace: 'work', groupTitle: 'Dev', archivedAt: now });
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
