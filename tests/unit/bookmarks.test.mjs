import { test } from 'node:test';
import assert from 'node:assert/strict';
import { iconHost, keepableIcon, rememberIcon, iconSources, MAX_DATA_URI, MAX_BYTES } from '../../extension/lib/favicons.js';
import { bookmarkUrl } from '../../extension/lib/url.js';

const DAY = 864e5;

test('favicons: only http(s) pages have a host, and the port is kept', () => {
  assert.equal(iconHost('https://github.com/a?b'), 'github.com');
  assert.equal(iconHost('http://127.0.0.1:8834/x'), '127.0.0.1:8834');
  for (const u of ['javascript:alert(1)', 'file:///tmp/a', 'about:config', 'moz-extension://x/home.html', 'data:text/html,x', 'nonsense', null]) {
    assert.equal(iconHost(u), null, String(u));
  }
});

test('favicons: http(s) icons and small data: images are kept, nothing else', () => {
  assert.equal(keepableIcon('https://github.githubassets.com/favicon.svg'), true);
  assert.equal(keepableIcon('data:image/png;base64,AAAA'), true);
  assert.equal(keepableIcon('data:image/png;base64,' + 'A'.repeat(MAX_DATA_URI)), false);
  for (const i of ['', null, 'chrome://branding/content/icon32.png', 'moz-extension://x/icon.svg', 'data:text/html,<b>', 'javascript:1']) {
    assert.equal(keepableIcon(i), false, String(i));
  }
});

test('favicons: remember per host, skip unchanged writes, refresh daily', () => {
  const now = 1_000 * DAY;
  const a = rememberIcon({}, 'https://github.com/x', 'https://github.com/fav.svg', now);
  assert.deepEqual(a, { 'github.com': { icon: 'https://github.com/fav.svg', t: now } });
  assert.equal(rememberIcon(a, 'https://github.com/y', 'https://github.com/fav.svg', now + 1000), null);
  assert.equal(rememberIcon(a, 'https://github.com/y', 'https://github.com/fav.svg', now + DAY)['github.com'].t, now + DAY);
  assert.equal(rememberIcon(a, 'https://github.com/y', 'https://github.com/new.png', now + 1)['github.com'].icon, 'https://github.com/new.png');
  assert.equal(rememberIcon(a, 'about:blank', 'https://x/fav.ico', now), null);
  assert.equal(rememberIcon(a, 'https://x.org/', 'chrome://global/skin/icons/info.svg', now), null);
  assert.equal(rememberIcon(undefined, 'https://x.org/', 'https://x.org/i.png', now)['x.org'].icon, 'https://x.org/i.png');
});

test('favicons: the least recently seen hosts go past the cap', () => {
  let map = {};
  for (let i = 0; i < 5; i++) map = rememberIcon(map, `https://h${i}.com/`, `https://h${i}.com/i.png`, i, 3) || map;
  assert.deepEqual(Object.keys(map).sort(), ['h2.com', 'h3.com', 'h4.com']);
});

test('favicons: the map stays under its byte budget, oldest hosts first; oversized old icons are dropped', () => {
  assert.equal(MAX_DATA_URI, 4 * 1024);
  const icon = (i) => 'data:image/png;base64,' + String(i).padStart(4, '0') + 'A'.repeat(3000);
  let map = {};
  for (let i = 0; i < 10; i++) map = rememberIcon(map, `https://h${i}.com/`, icon(i), i, 500, 10_000) || map;
  const left = Object.keys(map).sort();
  assert.deepEqual(left, ['h7.com', 'h8.com', 'h9.com']);
  assert.ok(Object.entries(map).reduce((n, [h, v]) => n + h.length + v.icon.length, 0) <= 10_000);
  // a cache written under the old 32 KB limit sheds its big icons on the next write
  const old = { 'big.com': { icon: 'data:image/png;base64,' + 'A'.repeat(20_000), t: 1 }, 'ok.com': { icon: 'https://ok.com/i.png', t: 2 } };
  assert.deepEqual(Object.keys(rememberIcon(old, 'https://new.com/', 'https://new.com/i.png', 3)).sort(), ['new.com', 'ok.com']);
  assert.equal(MAX_BYTES, 1024 * 1024);
});

test('favicons: remembered icon first, then the origin’s /favicon.ico; nothing for other schemes', () => {
  const map = { 'github.com': { icon: 'https://github.githubassets.com/favicon.svg', t: 1 } };
  assert.deepEqual(iconSources('https://github.com/a/b', map), ['https://github.githubassets.com/favicon.svg', 'https://github.com/favicon.ico']);
  assert.deepEqual(iconSources('http://127.0.0.1:8834/p', {}), ['http://127.0.0.1:8834/favicon.ico']);
  assert.deepEqual(iconSources('https://x.org/', { 'x.org': { icon: 'https://x.org/favicon.ico', t: 1 } }), ['https://x.org/favicon.ico']);
  for (const u of ['javascript:alert(1)', 'file:///a', 'about:config', 'mailto:a@b.c']) assert.deepEqual(iconSources(u, map), [], u);
});

test('bookmark form: addresses are checked, bare domains get https, scripts are refused', () => {
  assert.deepEqual(bookmarkUrl(' https://example.com/a '), { url: 'https://example.com/a' });
  assert.deepEqual(bookmarkUrl('example.com/docs'), { url: 'https://example.com/docs' });
  assert.deepEqual(bookmarkUrl('localhost:3000'), { url: 'https://localhost:3000/' });
  assert.deepEqual(bookmarkUrl('http://127.0.0.1:8080/x'), { url: 'http://127.0.0.1:8080/x' });
  assert.deepEqual(bookmarkUrl('file:///Users/me/a.html'), { url: 'file:///Users/me/a.html' });
  assert.deepEqual(bookmarkUrl('about:config'), { url: 'about:config' });
  assert.deepEqual(bookmarkUrl('mailto:a@b.c'), { url: 'mailto:a@b.c' });
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x']) {
    assert.match(bookmarkUrl(bad).error, /Scripts/, bad);
  }
  assert.match(bookmarkUrl('').error, /Enter/);
  assert.match(bookmarkUrl('not a url').error, /look like/);
  assert.match(bookmarkUrl('chrome://settings').error, /chrome:/);
});
