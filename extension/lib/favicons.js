// Site icons for the home page's bookmarks, asked of each site itself (no third-party favicon service).
//   storage.local `favicons` → { [host]: { icon, t } }: the icon an open tab last showed for that host (host keeps the port).
// The pure helpers are unit-tested; rememberTabIcon runs in the background on tabs.onUpdated.

export const FAVICONS_KEY = 'favicons';
// The home page reads the whole map on every new tab, so it stays small: 16/32 px icons fit in 4 KB, bigger ones fall back
// to <origin>/favicon.ico (HTTP-cached anyway), and the map as a whole stays under ~1 MB.
export const MAX_HOSTS = 500;
export const MAX_DATA_URI = 4 * 1024;
export const MAX_BYTES = 1024 * 1024;
const DAY = 864e5;

const webUrl = (url) => {
  try { const u = new URL(url); return u.protocol === 'http:' || u.protocol === 'https:' ? u : null; } catch { return null; }
};

/** Cache key for a page or bookmark URL: its host (with port), or null for anything that isn't http(s). */
export function iconHost(url) {
  return webUrl(url)?.host || null;
}

/** Is a tab's favIconUrl worth keeping? http(s) icons, and small data: images. */
export function keepableIcon(icon) {
  if (typeof icon !== 'string' || !icon) return false;
  if (icon.startsWith('data:image/')) return icon.length <= MAX_DATA_URI;
  return !!webUrl(icon);
}

/**
 * The map after a tab on `pageUrl` showed `icon`, or null when nothing needs writing.
 * Seen-again icons only refresh their timestamp once a day; past MAX_HOSTS or MAX_BYTES the least recently seen hosts go
 * (and icons that are no longer keepable, e.g. data: icons stored under an older, larger limit).
 */
export function rememberIcon(map, pageUrl, icon, now, max = MAX_HOSTS, maxBytes = MAX_BYTES) {
  const host = iconHost(pageUrl);
  if (!host || !keepableIcon(icon)) return null;
  const cur = map?.[host];
  if (cur?.icon === icon && now - cur.t < DAY) return null;
  const next = { ...map, [host]: { icon, t: now } };
  const size = (h) => h.length + next[h].icon.length;
  for (const h of Object.keys(next)) if (!keepableIcon(next[h]?.icon)) delete next[h];
  const hosts = Object.keys(next);
  let bytes = hosts.reduce((n, h) => n + size(h), 0);
  hosts.sort((a, b) => next[a].t - next[b].t); // least recently seen first
  for (let i = 0, left = hosts.length; i < hosts.length && (left > max || bytes > maxBytes); i++, left--) {
    bytes -= size(hosts[i]);
    delete next[hosts[i]];
  }
  return next;
}

/** Icon sources to try for a bookmark, best first: the remembered icon, then the site's own /favicon.ico. */
export function iconSources(url, map) {
  const u = webUrl(url);
  if (!u) return [];
  const remembered = map?.[u.host]?.icon;
  const ico = `${u.origin}/favicon.ico`;
  return remembered && remembered !== ico ? [remembered, ico] : [ico];
}

// Background: remember icons from open tabs. Writes are chained so quick events don't overwrite each other.
let queue = Promise.resolve();
export function rememberTabIcon(tabId, changeInfo, tab) {
  if (!changeInfo.favIconUrl || tab.incognito) return;
  queue = queue.then(async () => {
    const map = (await browser.storage.local.get(FAVICONS_KEY))[FAVICONS_KEY] || {};
    const next = rememberIcon(map, tab.url, changeInfo.favIconUrl, Date.now());
    if (next) await browser.storage.local.set({ [FAVICONS_KEY]: next });
  }).catch(() => {});
}
