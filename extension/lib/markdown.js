// Markdown → AST for the subset in SPEC §4.2. Pure module; home/render.js turns the AST
// into DOM nodes with textContent only (never innerHTML).
//
// Block nodes: {type:'heading', level, children} | {type:'paragraph', children}
//   | {type:'code', lang, text} | {type:'quote', children: blocks}
//   | {type:'list', ordered, items: [{checked: null|bool, children: inline}]} | {type:'hr'}
// Inline nodes: {type:'text', text} | {type:'strong'|'em'|'del', children} | {type:'code', text}
//   | {type:'link', href, children} | {type:'wikilink', target, alias}

export function parseMarkdown(src) {
  return parseBlocks(src.replace(/\r\n?/g, '\n').split('\n'));
}

function parseBlocks(lines) {
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const fence = /^(```|~~~)\s*([\w-]*)/.exec(line);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].startsWith(fence[1])) body.push(lines[i++]);
      i++;
      blocks.push({ type: 'code', lang: fence[2] || '', text: body.join('\n') });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { blocks.push({ type: 'heading', level: h[1].length, children: parseInline(h[2].replace(/\s#+\s*$/, '')) }); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { blocks.push({ type: 'hr' }); i++; continue; }
    if (/^\s*>/.test(line)) {
      const inner = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) inner.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push({ type: 'quote', children: parseBlocks(inner) });
      continue;
    }
    const li = /^\s*([-*+]|\d+[.)])\s+/.exec(line);
    if (li) {
      const ordered = /\d/.test(li[1]);
      const items = [];
      while (i < lines.length) {
        const m = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (!m || /\d/.test(m[1]) !== ordered) break;
        let text = m[2];
        let checked = null;
        const task = /^\[([ xX])\]\s+(.*)$/.exec(text);
        if (task) { checked = task[1] !== ' '; text = task[2]; }
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) text += ' ' + lines[i++].trim();
        items.push({ checked, children: parseInline(text) });
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|~~~|\s*>|\s*([-*+]|\d+[.)])\s+)/.test(lines[i])) para.push(lines[i++].trim());
    blocks.push({ type: 'paragraph', children: parseInline(para.join(' ')) });
  }
  return blocks;
}

const INLINE_RULES = [
  { re: /^`([^`]+)`/, make: (m) => ({ type: 'code', text: m[1] }) },
  { re: /^\[\[([^\[\]|\n]+?)(?:\|([^\[\]\n]+?))?\]\]/, make: (m) => ({ type: 'wikilink', target: m[1].trim(), alias: m[2]?.trim() || null }) },
  { re: /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/, make: (m) => ({ type: 'link', href: m[2], children: parseInline(m[1]) }) },
  { re: /^(\*\*|__)(?=\S)([\s\S]*?\S)\1/, make: (m) => ({ type: 'strong', children: parseInline(m[2]) }) },
  { re: /^~~(?=\S)([\s\S]*?\S)~~/, make: (m) => ({ type: 'del', children: parseInline(m[1]) }) },
  { re: /^(\*|_)(?=\S)([\s\S]*?\S)\1(?!\1)/, make: (m) => ({ type: 'em', children: parseInline(m[2]) }) },
  { re: /^<?(https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]])>?/, make: (m) => ({ type: 'link', href: m[1], children: [{ type: 'text', text: m[1] }] }) },
];

export function parseInline(text) {
  const out = [];
  let buf = '';
  const flush = () => { if (buf) { out.push({ type: 'text', text: buf }); buf = ''; } };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    if (rest[0] === '\\' && /[\\`*_\[\]#~>-]/.test(rest[1] || '')) { buf += rest[1]; i += 2; continue; }
    let matched = false;
    if ('`[*_~<h'.includes(rest[0])) {
      for (const rule of INLINE_RULES) {
        const m = rule.re.exec(rest);
        if (m) { flush(); out.push(rule.make(m)); i += m[0].length; matched = true; break; }
      }
    }
    if (!matched) { buf += rest[0]; i++; }
  }
  flush();
  return out;
}

/** Plain text of a note (for search and snippets). */
export function toPlainText(src) {
  // One block (line) per segment, joined with " · " so lists and quotes don't run together.
  // Escaped characters (\* \[ …) are parked in the Private Use Area so the markup stripping below leaves them alone.
  return src.replace(/```[\s\S]*?```/g, '\n').split('\n')
    .map((line) => line
      .replace(/^[ \t]*(?:[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+|>[ \t]*|#{1,6}[ \t]+)/, '')
      .replace(/\\([\\`*_[\]#~>-])/g, (_, c) => String.fromCharCode(0xE000 + c.charCodeAt(0)))
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => a || t)
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~#>]/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/[-]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xE000)))
    .filter(Boolean).join(' · ');
}

/** One-line excerpt for lists: skips a leading heading (it usually repeats the title). */
export function noteExcerpt(src, max = 90) {
  const body = src.replace(/^\s*#{1,6}\s+[^\n]*\n?/, '');
  return toPlainText(body).slice(0, max);
}

/** Flatten inline markdown to segments [{ text, link?: target }] for snippets (no markup). */
export function inlineSegments(text) {
  const out = [];
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.type === 'text' || n.type === 'code') out.push({ text: n.text });
      else if (n.type === 'wikilink') out.push({ text: n.alias || n.target, link: n.target });
      else if (n.children) walk(n.children);
    }
  };
  walk(parseInline(text));
  return out;
}
