import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isContained, pickColor, iconFor, strayPlan, restoreStore, cookieDetails, DEFAULT_STORE } from '../../extension/lib/containers.js';

const HOME = 'moz-extension://abc/home/home.html';
const WORK = 'firefox-container-4';

test('containers: which workspaces keep their own logins', () => {
  assert.equal(isContained({ id: 'home', name: 'Home' }), false); // the default, and every workspace made before containers
  assert.equal(isContained({ cookieStoreId: DEFAULT_STORE }), false);
  assert.equal(isContained({ cookieStoreId: WORK }), true);
  assert.equal(isContained(undefined), false);
});

test('containers: colour and icon follow the workspace', () => {
  assert.equal(pickColor([]), 'blue');
  assert.equal(pickColor(['blue', 'orange']), 'green');
  const all = ['blue', 'orange', 'green', 'purple', 'pink', 'turquoise', 'red', 'yellow'];
  assert.equal(pickColor(all, 9), 'orange'); // all taken: round-robin
  assert.equal(iconFor('💼'), 'briefcase');
  assert.equal(iconFor('🏝️'), 'vacation');
  assert.equal(iconFor(''), 'circle');
  assert.equal(iconFor('🦄'), 'circle');
});

test('containers: a tab in the wrong container is reopened, keeping its URL', () => {
  const tab = (o) => ({ id: 1, url: 'https://mail.google.com/', cookieStoreId: DEFAULT_STORE, ...o });
  assert.deepEqual(strayPlan(tab(), WORK, HOME), { url: 'https://mail.google.com/' });
  assert.deepEqual(strayPlan(tab({ url: 'http://127.0.0.1:8000/x' }), WORK, HOME), { url: 'http://127.0.0.1:8000/x' });
  // New tab pages and blank tabs come back as a new tab page (no URL).
  for (const url of ['about:newtab', 'about:home', 'about:blank', HOME, HOME + '#note=1']) assert.deepEqual(strayPlan(tab({ url }), WORK, HOME), {}, url);
  // Another container, not the workspace's: reopened too.
  assert.deepEqual(strayPlan(tab({ cookieStoreId: 'firefox-container-9' }), WORK, HOME), { url: 'https://mail.google.com/' });
});

test('containers: tabs that stay where they are', () => {
  const tab = (o) => ({ id: 1, url: 'https://example.com/', cookieStoreId: DEFAULT_STORE, ...o });
  assert.equal(strayPlan(tab({ cookieStoreId: WORK }), WORK, HOME), null); // already right (e.g. opened from a Work tab)
  assert.equal(strayPlan(tab(), null, HOME), null); // workspace without a container
  assert.equal(strayPlan(tab(), DEFAULT_STORE, HOME), null);
  assert.equal(strayPlan(tab({ pinned: true }), WORK, HOME), null); // pinned tabs are shared by all workspaces
  assert.equal(strayPlan(tab({ incognito: true, cookieStoreId: 'firefox-private' }), WORK, HOME), null);
  for (const url of ['about:preferences', 'about:addons', 'moz-extension://abc/options/options.html', 'file:///tmp/a.html', 'view-source:https://x.y/']) {
    assert.equal(strayPlan(tab({ url }), WORK, HOME), null, url);
  }
  assert.equal(strayPlan(tab({ cookieStoreId: undefined }), WORK, HOME)?.url, 'https://example.com/'); // no store reported = default
});

test('containers: archived tabs come back in the right container', () => {
  const exists = (s) => s === WORK || s === 'firefox-container-7';
  assert.equal(restoreStore(WORK, WORK, exists), WORK);
  assert.equal(restoreStore(DEFAULT_STORE, WORK, exists), WORK); // contained workspace: always its own
  assert.equal(restoreStore('firefox-container-7', null, exists), 'firefox-container-7'); // uncontained: the tab's own, if it exists
  assert.equal(restoreStore('firefox-container-99', null, exists), DEFAULT_STORE); // …else Firefox's default
  assert.equal(restoreStore(undefined, null, exists), DEFAULT_STORE); // archived before containers
});

test('containers: copying a cookie keeps what makes it the same cookie', () => {
  const base = { name: 'SID', value: 'v', path: '/', secure: true, httpOnly: true, sameSite: 'lax', session: false, expirationDate: 2e9, storeId: DEFAULT_STORE, firstPartyDomain: '' };
  // A domain cookie (.google.com) stays a domain cookie.
  assert.deepEqual(cookieDetails({ ...base, domain: '.google.com', hostOnly: false }, WORK), {
    url: 'https://google.com/', name: 'SID', value: 'v', path: '/', secure: true, httpOnly: true, storeId: WORK,
    domain: '.google.com', sameSite: 'lax', expirationDate: 2e9,
  });
  // A host-only cookie gets no domain, so it stays host-only.
  const host = cookieDetails({ ...base, domain: 'mail.google.com', hostOnly: true, path: '/mail' }, WORK);
  assert.equal(host.url, 'https://mail.google.com/mail');
  assert.equal('domain' in host, false);
  // Not secure → http URL; a session cookie stays a session cookie (no expiry).
  const plain = cookieDetails({ ...base, domain: '127.0.0.1', hostOnly: true, secure: false, session: true, expirationDate: undefined, sameSite: 'no_restriction' }, WORK);
  assert.equal(plain.url, 'http://127.0.0.1/');
  assert.equal('expirationDate' in plain, false);
  assert.equal(plain.sameSite, 'no_restriction');
  // First-party isolation and partitioned (CHIPS) cookies keep their keys.
  const fpi = cookieDetails({ ...base, domain: 'a.com', hostOnly: true, firstPartyDomain: 'b.com', partitionKey: { topLevelSite: 'https://b.com' } }, WORK);
  assert.equal(fpi.firstPartyDomain, 'b.com');
  assert.deepEqual(fpi.partitionKey, { topLevelSite: 'https://b.com' });
  assert.equal('partitionKey' in cookieDetails({ ...base, domain: 'a.com', hostOnly: true, partitionKey: {} }, WORK), false);
});
