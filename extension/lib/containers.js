// Per-workspace logins: each workspace can own a Firefox container (contextualIdentities), so its tabs keep their own
// cookies. A workspace stores `cookieStoreId` (absent = no container, Firefox's default store) and `ownContainer: true`
// when UltraFox created that container for it (then its name follows the workspace's, and deleting the workspace
// may delete it too). Pure helpers first; the browser side is at the bottom.

export const DEFAULT_STORE = 'firefox-default';
// Optional host permissions, asked for only when copying logins (cookies.getAll sees only hosts it has access to).
export const ALL_HOSTS = ['https://*/*', 'http://*/*'];
const COLORS = ['blue', 'orange', 'green', 'purple', 'pink', 'turquoise', 'red', 'yellow'];
const ICONS = [
  ['briefcase', '💼👔🏢💻🖥️📊📈🧑‍💻👩‍💻👨‍💻'], ['vacation', '🏝️🏖️✈️🧳🌴⛱️🗺️'], ['cart', '🛒🛍️'], ['dollar', '💰💵💶💷💳🏦'],
  ['gift', '🎁🎉🎂'], ['food', '🍔🍕🍽️🍳🥗'], ['fruit', '🍎🍏🍊🍋🍓🍇'], ['pet', '🐶🐱🐾🐕🐈'], ['tree', '🌳🌲🌱🌿🍀'],
  ['chill', '🎮🎬🎧🎵🍿☕'], ['fingerprint', '🔒🔐🕵️🛡️'],
];

/** True when the workspace keeps its own (or a shared) container rather than Firefox's default logins. */
export const isContained = (w) => !!w?.cookieStoreId && w.cookieStoreId !== DEFAULT_STORE;

/** A container colour for a new workspace: the first one no other workspace's container uses, else round-robin. */
export function pickColor(usedColors, n = 0) {
  return COLORS.find((c) => !usedColors.includes(c)) || COLORS[n % COLORS.length];
}

/** The container icon closest to the workspace's emoji. */
export function iconFor(emoji) {
  const e = (emoji || '').trim();
  return (e && ICONS.find(([, list]) => list.includes(e))?.[0]) || 'circle';
}

/**
 * Should this tab be reopened in its workspace's container `store`? Returns null (leave it) or `{ url }`, where a
 * missing url means "a new tab page". Only ordinary pages are moved: http(s), the new tab page / UltraFox Home and
 * blank tabs. Pinned tabs (shown in every workspace), private tabs and privileged about: pages stay as they are.
 */
export function strayPlan(tab, store, homeUrl) {
  if (!store || store === DEFAULT_STORE || tab.incognito || tab.pinned) return null;
  if ((tab.cookieStoreId || DEFAULT_STORE) === store) return null;
  const url = tab.url || '';
  if (/^https?:/i.test(url)) return { url };
  if (url === 'about:newtab' || url === 'about:home' || url === 'about:blank' || (homeUrl && url.startsWith(homeUrl))) return {};
  return null;
}

/**
 * The container an archived tab comes back in. A contained workspace always uses its own container (any other would be
 * reopened straight away); an uncontained one gets the tab's old container back if it still exists.
 */
export function restoreStore(entryStore, wsStore, exists) {
  if (wsStore && wsStore !== DEFAULT_STORE) return wsStore;
  return entryStore && entryStore !== DEFAULT_STORE && exists(entryStore) ? entryStore : DEFAULT_STORE;
}

/** cookies.set details that recreate `c` (from cookies.getAll) in another store. */
export function cookieDetails(c, storeId) {
  const host = c.domain.replace(/^\./, '');
  const d = {
    url: `http${c.secure ? 's' : ''}://${host}${c.path || '/'}`,
    name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, storeId,
  };
  if (!c.hostOnly) d.domain = c.domain; // a domain cookie stays one; a host-only cookie must not get a domain
  if (c.sameSite) d.sameSite = c.sameSite;
  if (!c.session && c.expirationDate != null) d.expirationDate = c.expirationDate;
  if (c.firstPartyDomain) d.firstPartyDomain = c.firstPartyDomain;
  if (c.partitionKey && Object.keys(c.partitionKey).length) d.partitionKey = c.partitionKey;
  return d;
}

// ───────────── Browser side ─────────────

/** The container if it still exists, else null. */
export const getContainer = (store) => (store && store !== DEFAULT_STORE
  ? browser.contextualIdentities.get(store).catch(() => null) : Promise.resolve(null));

/** The workspace's container id if it exists, else null (no container, or one deleted in Firefox's settings). */
export async function liveStore(w) {
  return isContained(w) && (await getContainer(w.cookieStoreId)) ? w.cookieStoreId : null;
}

/** Create a container for workspace `w`; null if Firefox refuses (the workspace then simply has none). */
export async function createContainer(w, usedColors = []) {
  try {
    const c = await browser.contextualIdentities.create({ name: w.name, color: pickColor(usedColors, usedColors.length), icon: iconFor(w.icon) });
    return c.cookieStoreId;
  } catch { return null; }
}

/** Copy every cookie from one store to another once; returns how many were copied. */
export async function copyCookies(from, to) {
  const all = await browser.cookies.getAll({ storeId: from || DEFAULT_STORE, firstPartyDomain: null, partitionKey: {} }).catch(() => []);
  let n = 0;
  for (const c of all) if (await browser.cookies.set(cookieDetails(c, to)).then(() => true, () => false)) n++;
  return n;
}
