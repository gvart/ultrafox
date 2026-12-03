// Merge two edits of the same note body (the editor's and one made elsewhere, e.g. a capture). Pure module.

/** The single changed region between base and s: { start, end } in base, replaced by text. */
function span(base, s) {
  let p = 0;
  while (p < base.length && p < s.length && base[p] === s[p]) p++;
  let q = 0;
  while (q < base.length - p && q < s.length - p && base[base.length - 1 - q] === s[s.length - 1 - q]) q++;
  return { start: p, end: base.length - q, text: s.slice(p, s.length - q) };
}

/**
 * Three-way merge that never drops either side. When the two changes touch different parts of base,
 * both are applied. Otherwise "mine" is kept and the lines only "theirs" added are put back on top.
 */
export function mergeEdits(base, mine, theirs) {
  if (mine === base || mine === theirs) return theirs;
  if (theirs === base) return mine;
  const a = span(base, mine), b = span(base, theirs);
  if (a.end <= b.start || b.end <= a.start) {
    // Apply the later change first so the earlier one's offsets stay valid.
    const [later, earlier] = a.start > b.start || (a.start === b.start && a.end > a.start) ? [a, b] : [b, a];
    let out = base;
    for (const d of [later, earlier]) out = out.slice(0, d.start) + d.text + out.slice(d.end);
    return out;
  }
  const known = new Set([...base.split('\n'), ...mine.split('\n')]);
  const added = theirs.split('\n').filter((l) => l.trim() && !known.has(l));
  return added.length ? `${added.join('\n')}\n\n${mine}` : mine;
}
