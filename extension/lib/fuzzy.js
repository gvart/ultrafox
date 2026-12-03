// Fuzzy subsequence scoring and multi-source ranking for Spotlight. Pure module.

/**
 * Score how well `query` matches `text` (higher is better), or -1 for no match.
 * Every query char must appear in order. Bonuses: prefix, word boundary, contiguous run.
 * Returns { score, positions } so the UI can highlight matched characters.
 */
export function fuzzyMatch(query, text) {
  const q = query.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!q) return { score: 0, positions: [] };
  const t = text.toLowerCase();

  // Fast path: substring match is always at least as good as a scattered match.
  const sub = t.indexOf(q);
  if (sub >= 0) {
    const boundary = sub === 0 || /[\s\-_/.:|]/.test(t[sub - 1]);
    const score = 100 + q.length * 10 + (sub === 0 ? 60 : 0) + (boundary ? 30 : 0) - Math.min(sub, 40) - t.length * 0.1;
    return { score, positions: Array.from({ length: q.length }, (_, k) => sub + k) };
  }

  // Words in any order: every query word must be a substring.
  const words = q.split(' ');
  if (words.length > 1 && words.every((w) => t.includes(w))) {
    const positions = [];
    for (const w of words) { const at = t.indexOf(w); for (let k = 0; k < w.length; k++) positions.push(at + k); }
    return { score: 60 + q.length * 6 - t.length * 0.1, positions: positions.sort((a, b) => a - b) };
  }

  const qq = q.replace(/ /g, '');
  let score = 0, ti = 0, run = 0;
  const positions = [];
  for (const ch of qq) {
    const at = t.indexOf(ch, ti);
    if (at < 0) return { score: -1, positions: [] };
    const boundary = at === 0 || /[\s\-_/.:|]/.test(t[at - 1]);
    run = at === ti && positions.length ? run + 1 : 0;
    score += 1 + (boundary ? 8 : 0) + run * 5 - Math.min(at - ti, 10) * 0.5;
    positions.push(at);
    ti = at + 1;
  }
  if (qq.length >= 3 && score < qq.length * 2) return { score: -1, positions: [] }; // too scattered
  return { score: score - t.length * 0.05, positions };
}

export const SOURCE_WEIGHT = { action: 25, workspace: 22, tab: 20, group: 18, note: 15, event: 12, bookmark: 10, archived: 8, history: 0, web: -1000 };

/**
 * Rank items from all sources together.
 * item: { kind, title, subtitle?, url?, lastUsed?, visits? }
 * Returns top `limit` items with { score, positions } added, best first.
 */
export function rankItems(query, items, { limit = 8, now = Date.now() } = {}) {
  const ranked = [];
  const seenUrls = new Set();
  for (const it of items) {
    const m1 = fuzzyMatch(query, it.title || '');
    const m2 = it.subtitle ? fuzzyMatch(query, it.subtitle) : { score: -1 };
    const best = m1.score >= m2.score - 20 ? m1 : { score: m2.score - 20, positions: [] };
    if (best.score < 0 && query.trim()) continue;
    let score = best.score + (SOURCE_WEIGHT[it.kind] ?? 0);
    if (it.lastUsed) score += Math.max(0, 15 - (now - it.lastUsed) / 86400000); // recency, ~2 weeks
    if (it.visits) score += Math.min(10, Math.log2(1 + it.visits) * 2);
    ranked.push({ ...it, score, positions: best === m1 ? m1.positions : [] });
  }
  ranked.sort((a, b) => b.score - a.score);
  const out = [];
  for (const r of ranked) {
    // A URL already shown as a tab or bookmark shouldn't repeat as history.
    if (r.url && (r.kind === 'history' || r.kind === 'bookmark') && seenUrls.has(r.url)) continue;
    if (r.url) seenUrls.add(r.url);
    out.push(r);
    if (out.length >= limit) break;
  }
  return out;
}

/** Parse source prefixes: "t: foo" → { kinds: ['tab','group'], q: 'foo' }; "> new" → actions. */
export function parseQuery(raw) {
  const map = { t: ['tab', 'group'], b: ['bookmark'], h: ['history'], n: ['note'], e: ['event'], w: ['workspace'], a: ['archived'] };
  let m = /^\s*([tbhnewa]):\s*(.*)$/s.exec(raw);
  if (m) return { kinds: map[m[1]], q: m[2] };
  m = /^\s*>\s*(.*)$/s.exec(raw);
  if (m) return { kinds: ['action'], q: m[1] };
  return { kinds: null, q: raw };
}
