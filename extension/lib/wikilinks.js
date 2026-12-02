// [[wikilink]] extraction, resolution, backlinks and rename. Pure module.

const LINK_RE = /\[\[([^\[\]|\n]+?)(?:\|([^\[\]\n]+?))?\]\]/g;

/** Remove fenced and inline code so links inside code are ignored. Keeps offsets stable. */
function maskCode(body) {
  return body
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(^\1[^\n]*$|(?![\s\S]))/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
}

export const normTitle = (t) => t.trim().toLowerCase();

/** All links in a markdown body: [{ target, alias, index, length }]. */
export function extractLinks(body) {
  const masked = maskCode(body);
  const out = [];
  for (const m of masked.matchAll(LINK_RE)) {
    out.push({ target: m[1].trim(), alias: m[2]?.trim() || null, index: m.index, length: m[0].length });
  }
  return out;
}

/**
 * Build the link graph.
 * notes: [{ id, title, body }], bookmarks: [{ id, title, url }]
 * Returns { resolve(target) -> {kind:'note'|'bookmark', id} | null, links: Map(noteId -> [{target, ref}]),
 *           backlinks(noteId) -> [{ from: noteId, snippet }] }
 */
export function buildLinkIndex(notes, bookmarks = []) {
  const noteByTitle = new Map(notes.map((n) => [normTitle(n.title), n]));
  const bmByTitle = new Map();
  for (const b of bookmarks) if (b.title && !bmByTitle.has(normTitle(b.title))) bmByTitle.set(normTitle(b.title), b);

  const resolve = (target) => {
    const k = normTitle(target);
    if (noteByTitle.has(k)) return { kind: 'note', id: noteByTitle.get(k).id };
    if (bmByTitle.has(k)) return { kind: 'bookmark', id: bmByTitle.get(k).id };
    return null;
  };

  const links = new Map();
  const back = new Map();
  for (const n of notes) {
    const list = extractLinks(n.body).map((l) => ({ ...l, ref: resolve(l.target) }));
    links.set(n.id, list);
    for (const l of list) {
      if (l.ref?.kind !== 'note' || l.ref.id === n.id) continue;
      if (!back.has(l.ref.id)) back.set(l.ref.id, []);
      const arr = back.get(l.ref.id);
      if (!arr.some((x) => x.from === n.id)) arr.push({ from: n.id, snippet: snippetAround(n.body, l.index, l.length) });
    }
  }
  return { resolve, links, backlinks: (id) => back.get(id) || [] };
}

export function snippetAround(body, index, length, radius = 50) {
  let lineStart = body.lastIndexOf('\n', index) + 1;
  // Skip block markers (list, task, quote, heading) so snippets read as prose.
  const marker = /^[ \t]*(?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+|>[ \t]*|#{1,6}[ \t]+)/.exec(body.slice(lineStart, index));
  if (marker) lineStart += marker[0].length;
  let lineEnd = body.indexOf('\n', index + length);
  if (lineEnd < 0) lineEnd = body.length;
  let from = Math.max(lineStart, index - radius), to = Math.min(lineEnd, index + length + radius);
  // Never cut through another [[link]]: widen the window to whole links.
  const open = body.lastIndexOf('[[', from);
  if (open >= lineStart && body.indexOf(']]', open) >= from) from = open;
  const close = body.indexOf(']]', to - 1);
  const nextOpen = body.lastIndexOf('[[', to);
  if (nextOpen > index && nextOpen < to && close >= to - 1 && close < lineEnd) to = close + 2;
  return (from > lineStart ? '…' : '') + body.slice(from, to).trim() + (to < lineEnd ? '…' : '');
}

/** Rewrite [[Old]] / [[Old|alias]] to point at newTitle (case-insensitive match). */
export function renameLinks(body, oldTitle, newTitle) {
  const old = normTitle(oldTitle);
  const links = extractLinks(body).filter((l) => normTitle(l.target) === old);
  let out = body;
  for (const l of links.reverse()) {
    const repl = `[[${newTitle}${l.alias ? `|${l.alias}` : ''}]]`;
    out = out.slice(0, l.index) + repl + out.slice(l.index + l.length);
  }
  return out;
}

/** Make a title unique against existing ones: "Title", "Title (2)", ... */
export function uniqueTitle(title, existing) {
  const taken = new Set([...existing].map(normTitle));
  if (!taken.has(normTitle(title))) return title;
  for (let i = 2; ; i++) if (!taken.has(normTitle(`${title} (${i})`))) return `${title} (${i})`;
}
