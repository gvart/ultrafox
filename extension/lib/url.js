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
