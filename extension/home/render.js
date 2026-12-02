// Markdown AST → DOM. Only createElement + textContent: untrusted text can never become markup.
import { parseMarkdown } from '../lib/markdown.js';
import { safeHref } from '../lib/url.js';

const el = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };

/**
 * opts.resolve(target) → { kind:'note'|'bookmark', id, url? } | null
 * opts.onWikilink(target, ref, event)
 * opts.onToggleTask(index, checked) — index counts task items in document order
 */
export function renderMarkdown(src, opts) {
  const frag = document.createDocumentFragment();
  let taskIndex = 0;

  const inline = (nodes, parent) => {
    for (const n of nodes) {
      switch (n.type) {
        case 'text': parent.append(document.createTextNode(n.text)); break;
        case 'code': { const c = el('code'); c.textContent = n.text; parent.append(c); break; }
        case 'strong': case 'em': case 'del': { const e = el(n.type === 'strong' ? 'strong' : n.type === 'em' ? 'em' : 'del'); inline(n.children, e); parent.append(e); break; }
        case 'link': {
          const href = safeHref(n.href);
          if (!href) { const s = el('span', 'unsafe-link'); s.title = 'Blocked link'; inline(n.children, s); parent.append(s); break; }
          const a = el('a');
          a.href = href;
          a.rel = 'noopener noreferrer';
          inline(n.children, a);
          parent.append(a);
          break;
        }
        case 'wikilink': {
          const ref = opts.resolve(n.target);
          const a = el('a', `wikilink ${ref ? ref.kind : 'unresolved'}`);
          a.href = ref?.kind === 'bookmark' && safeHref(ref.url) ? safeHref(ref.url) : '#';
          a.textContent = n.alias || n.target;
          a.title = ref ? (ref.kind === 'bookmark' ? ref.url : n.target) : `Create “${n.target}”`;
          a.addEventListener('click', (e) => { e.preventDefault(); opts.onWikilink(n.target, ref, e); });
          parent.append(a);
          break;
        }
      }
    }
  };

  const block = (b, parent) => {
    switch (b.type) {
      case 'heading': { const h = el(`h${b.level}`); inline(b.children, h); parent.append(h); break; }
      case 'paragraph': { const p = el('p'); inline(b.children, p); parent.append(p); break; }
      case 'hr': parent.append(el('hr')); break;
      case 'code': {
        const pre = el('pre'); const code = el('code');
        code.textContent = b.text;
        if (b.lang) code.dataset.lang = b.lang;
        pre.append(code); parent.append(pre);
        break;
      }
      case 'quote': { const q = el('blockquote'); b.children.forEach((c) => block(c, q)); parent.append(q); break; }
      case 'list': {
        const list = el(b.ordered ? 'ol' : 'ul');
        for (const item of b.items) {
          const li = el('li');
          if (item.checked !== null) {
            li.className = 'task';
            const box = el('input');
            box.type = 'checkbox';
            box.checked = item.checked;
            const idx = taskIndex++;
            box.addEventListener('change', () => opts.onToggleTask?.(idx, box.checked));
            li.append(box);
          }
          inline(item.children, li);
          list.append(li);
        }
        parent.append(list);
        break;
      }
    }
  };

  parseMarkdown(src).forEach((b) => block(b, frag));
  return frag;
}

/** Flip the nth task checkbox in markdown source. */
export function toggleTaskInSource(src, index, checked) {
  let n = -1;
  let inFence = false;
  return src.split('\n').map((line) => {
    if (/^(```|~~~)/.test(line)) inFence = !inFence;
    if (inFence) return line;
    const m = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\](\s+)/.exec(line);
    if (!m) return line;
    n++;
    return n === index ? line.replace(m[0], `${m[1]}[${checked ? 'x' : ' '}]${m[3]}`) : line;
  }).join('\n');
}
