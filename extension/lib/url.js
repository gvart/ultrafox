// URL safety for rendering untrusted links. Pure module.

const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'file:', 'ftp:']);

/** Return a normalised href if it is safe to make clickable, else null. */
export function safeHref(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url.trim());
    return SAFE_SCHEMES.has(u.protocol) ? u.href : null;
  } catch {
    return null;
  }
}

// Addresses a bookmark may be given from the home page: anything safeHref opens, plus about: pages. Never scripts.
const BOOKMARK_SCHEMES = new Set([...SAFE_SCHEMES, 'about:']);

/** Check an address typed into the bookmark form. "example.com/x" becomes https://example.com/x. → { url } | { error } */
export function bookmarkUrl(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return { error: 'Enter an address.' };
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(raw) || /^(about|mailto|javascript|data|vbscript|blob):/i.test(raw);
  let u;
  try { u = new URL(hasScheme ? raw : `https://${raw}`); } catch { return { error: 'That doesn’t look like an address.' }; }
  if (!BOOKMARK_SCHEMES.has(u.protocol)) {
    return { error: /^(javascript|data|vbscript|blob):$/.test(u.protocol) ? 'Scripts can’t be saved as bookmarks here.' : `${u.protocol} addresses aren’t supported.` };
  }
  if ((u.protocol === 'http:' || u.protocol === 'https:') && (!u.hostname || /\s/.test(raw))) return { error: 'That doesn’t look like an address.' };
  return { url: u.href };
}

/** Hostname for display ("" for non-web URLs). */
export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** Find the first video-call link in free text (agenda "Join" button). */
/** Registrable-looking domain for display: developer.mozilla.org → mozilla.org, bbc.co.uk stays. */
export function shortHost(url) {
  const h = hostOf(url);
  const parts = h.split('.');
  if (parts.length <= 2 || /^\d+$/.test(parts.at(-1))) return h;
  const n = parts.at(-1).length === 2 && parts.at(-2).length <= 3 ? 3 : 2;
  return parts.slice(-n).join('.');
}

export function findMeetingLink(text) {
  const m = /https:\/\/(?:meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|teams\.live\.com|[\w.-]*webex\.com|whereby\.com|meet\.jit\.si)\/[^\s<>"]+/i.exec(text || '');
  return m ? m[0] : null;
}
