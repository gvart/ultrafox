// Bookmarks panel: collapsible tree with filter and live updates.
import { safeHref, hostOf, shortHost } from '../lib/url.js';
import { flatBookmarks } from '../lib/store.js';

const COLLAPSED_KEY = 'uf-bm-collapsed';

export function initBookmarks({ onChange, openUrl }) {
  const tree = document.getElementById('bm-tree');
  const filterInput = document.getElementById('bm-filter');
  let roots = [];
  let flat = [];
  // Folders are open by default; we remember the ones the user closed.
  const collapsed = new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) || 'null') ?? []);
  const saveCollapsed = () => localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]));
  const isOpen = (node) => !collapsed.has(node.id);
  // Firefox ships a "Mozilla Firefox" folder of its own help links; hide it while it's untouched.
  const isDefaultMozillaFolder = (node) => node.title === 'Mozilla Firefox' && node.parentId === 'menu________'
    && (node.children || []).every((c) => c.url && /(^|\.)(mozilla\.org|firefox\.com)$/.test(hostOf(c.url)));

  function favicon(url) {
    const f = document.createElement('span');
    f.className = 'fav';
    const host = hostOf(url) || '?';
    f.textContent = host[0];
    let h = 0;
    for (const ch of host) h = (h * 31 + ch.charCodeAt(0)) % 360;
    f.style.setProperty('--h', String(h));
    return f;
  }

  function linkRow(node, query) {
    const href = safeHref(node.url);
    const a = document.createElement(href ? 'a' : 'span');
    a.className = 'bm-row' + (href ? '' : ' unsafe');
    if (href) {
      a.href = href;
      a.title = `${node.title}\n${node.url}`;
      a.addEventListener('click', (e) => { e.preventDefault(); openUrl(href, e.metaKey || e.ctrlKey || e.button === 1); });
    } else {
      a.title = 'Bookmarklet — runs a script, so it can only be run from the bookmarks menu or toolbar';
      a.setAttribute('aria-description', 'Bookmarklet, runs a script; not openable here');
    }
    a.setAttribute('role', 'treeitem');
    const label = document.createElement('span');
    label.className = 'label';
    const text = node.title || node.url;
    if (query) {
      const i = text.toLowerCase().indexOf(query);
      if (i >= 0) {
        label.append(text.slice(0, i));
        const m = document.createElement('mark'); m.textContent = text.slice(i, i + query.length);
        label.append(m, text.slice(i + query.length));
      } else label.textContent = text;
    } else label.textContent = text;
    const host = document.createElement('span');
    host.className = 'host';
    host.textContent = href ? shortHost(node.url) : 'bookmarklet';
    const fav = favicon(node.url);
    if (!href) fav.textContent = 'ƒ';
    a.append(fav, label, host);
    return a;
  }

  function folderNode(node, depth) {
    const li = document.createElement('li');
    li.className = 'bm-folder';
    li.setAttribute('aria-expanded', String(isOpen(node)));
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'bm-row';
    row.style.width = '100%';
    row.style.border = '0';
    row.style.background = 'none';
    row.setAttribute('role', 'treeitem');
    const chev = document.createElement('span'); chev.className = 'chev';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.setAttribute('d', 'M9 6l6 6-6 6'); svg.append(path); chev.append(svg);
    const label = document.createElement('span'); label.className = 'label'; label.textContent = node.title || 'Bookmarks';
    row.append(chev, label);
    row.addEventListener('click', () => {
      const open = li.getAttribute('aria-expanded') !== 'true';
      li.setAttribute('aria-expanded', String(open));
      if (open) collapsed.delete(node.id); else collapsed.add(node.id);
      saveCollapsed();
    });
    const ul = document.createElement('ul');
    ul.className = 'bm-children';
    ul.setAttribute('role', 'group');
    for (const c of node.children || []) {
      if (c.url) { const item = document.createElement('li'); item.append(linkRow(c)); ul.append(item); }
      else if (c.type !== 'separator') ul.append(folderNode(c, depth + 1));
    }
    li.append(row, ul);
    return li;
  }

  function render() {
    const q = filterInput.value.trim().toLowerCase();
    const ul = document.createElement('ul');
    if (q) {
      const hits = flat.filter((b) => b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q)).slice(0, 200);
      for (const b of hits) { const li = document.createElement('li'); li.append(linkRow(b, q)); ul.append(li); }
      if (!hits.length) { const li = document.createElement('li'); li.className = 'hint-text'; li.textContent = 'No matches'; ul.append(li); }
    } else {
      // Firefox's storage roots (Toolbar, Menu, Other, Mobile) are flattened: users see their own folders.
      for (const top of roots[0]?.children || []) {
        for (const c of top.children || []) {
          if (c.url) { const li = document.createElement('li'); li.append(linkRow(c)); ul.append(li); }
          else if (c.type !== 'separator' && !isDefaultMozillaFolder(c)) ul.append(folderNode(c, 0));
        }
      }
      if (!ul.children.length) { const li = document.createElement('li'); li.className = 'hint-text'; li.textContent = 'No bookmarks yet'; ul.append(li); }
    }
    tree.replaceChildren(ul);
  }

  async function load() {
    roots = await browser.bookmarks.getTree();
    flat = await flatBookmarks(roots);
    render();
    onChange?.(flat);
  }

  let t = 0;
  const reload = () => { clearTimeout(t); t = setTimeout(load, 150); };
  for (const ev of ['onCreated', 'onRemoved', 'onChanged', 'onMoved']) browser.bookmarks[ev]?.addListener(reload);
  filterInput.addEventListener('input', render);

  return { load, getFlat: () => flat };
}
