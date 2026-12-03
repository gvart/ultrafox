// Bookmarks panel: collapsible tree with filter and live updates; right-click (or Shift+F10) to add, edit and delete.
import { safeHref, hostOf, shortHost, bookmarkUrl } from '../lib/url.js';
import { flatBookmarks } from '../lib/store.js';
import { FAVICONS_KEY, iconSources } from '../lib/favicons.js';
import { openMenu, openDialog, menuOpen } from './bm-menu.js';
import { pageToast } from '../shared/toast.js';

const COLLAPSED_KEY = 'uf-bm-collapsed';
const TOOLBAR = 'toolbar_____';
const isScript = (url) => /^\s*(javascript|data):/i.test(url || '');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Icon loads that worked / failed this session, so re-renders neither flicker nor ask again.
const okIcons = new Set();
const failedIcons = new Set();

export function initBookmarks({ onChange, openUrl }) {
  const tree = document.getElementById('bm-tree');
  const filterInput = document.getElementById('bm-filter');
  let roots = [];
  let flat = [];
  let icons = {};
  const byId = new Map();
  let focusId = null; // row to focus after the next render (a new or edited bookmark)
  // Folders are open by default; we remember the ones the user closed.
  const collapsed = new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) || 'null') ?? []);
  const saveCollapsed = () => localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]));
  const isOpen = (node) => !collapsed.has(node.id);
  // Firefox ships a "Mozilla Firefox" folder of its own help links; hide it while it's untouched.
  const isDefaultMozillaFolder = (node) => node.title === 'Mozilla Firefox' && node.parentId === 'menu________'
    && (node.children || []).every((c) => c.url && /(^|\.)(mozilla\.org|firefox\.com)$/.test(hostOf(c.url)));

  // The site's own icon over a coloured letter; the letter stays if no icon loads.
  function favicon(url) {
    const f = document.createElement('span');
    f.className = 'fav';
    const host = hostOf(url) || '?';
    f.textContent = host[0];
    let h = 0;
    for (const ch of host) h = (h * 31 + ch.charCodeAt(0)) % 360;
    f.style.setProperty('--h', String(h));
    const sources = iconSources(url, icons).filter((s) => !failedIcons.has(s));
    if (!sources.length) return f;
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    let i = 0;
    const tryNext = () => {
      failedIcons.add(sources[i]);
      if (++i < sources.length) img.src = sources[i];
      else { img.remove(); f.classList.remove('has-icon'); }
    };
    img.addEventListener('load', () => {
      if (img.naturalWidth === 1 && img.naturalHeight === 1) return tryNext(); // tracking-pixel style "no icon"
      okIcons.add(img.src);
      f.classList.add('has-icon');
    });
    img.addEventListener('error', tryNext);
    img.src = sources[0];
    if (okIcons.has(img.src)) f.classList.add('has-icon');
    f.append(img);
    return f;
  }

  function linkRow(node, query) {
    const href = safeHref(node.url);
    const a = document.createElement(href ? 'a' : 'span');
    a.className = 'bm-row' + (href ? '' : ' unsafe');
    a.dataset.id = node.id;
    if (href) {
      a.href = href;
      a.title = `${node.title}\n${node.url}`;
      a.addEventListener('click', (e) => { e.preventDefault(); openUrl(href, e.metaKey || e.ctrlKey || e.button === 1); });
    } else if (isScript(node.url)) {
      a.tabIndex = 0;
      a.title = 'Bookmarklet — runs a script, so it can only be run from the bookmarks menu or toolbar';
      a.setAttribute('aria-description', 'Bookmarklet, runs a script; not openable here');
    } else {
      a.tabIndex = 0;
      a.title = `${node.title}\n${node.url}\nFirefox doesn’t let this page open it`;
      a.setAttribute('aria-description', 'Not openable from this page');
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
    host.textContent = href ? shortHost(node.url) : isScript(node.url) ? 'bookmarklet' : (node.url.split(':')[0] + ':');
    const fav = favicon(node.url);
    if (isScript(node.url)) fav.textContent = 'ƒ';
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
    row.dataset.id = node.id;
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
    // Keep keyboard focus on the same bookmark across live reloads.
    const active = document.activeElement;
    const keep = focusId || (tree.contains(active) && active.dataset.id) || null;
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
      if (!ul.children.length) {
        const li = document.createElement('li'); li.className = 'hint-text';
        li.textContent = 'No bookmarks yet. Right-click here or use + to add one.';
        ul.append(li);
      }
    }
    tree.replaceChildren(ul);
    if (keep && (focusId || active === document.body || !active?.isConnected)) {
      tree.querySelector(`[data-id="${CSS.escape(keep)}"]`)?.focus();
    }
    focusId = null;
  }

  async function load() {
    const iconsRead = browser.storage.local.get(FAVICONS_KEY); // in parallel with the tree
    roots = await browser.bookmarks.getTree();
    byId.clear();
    const walk = (n) => { byId.set(n.id, n); (n.children || []).forEach(walk); };
    roots.forEach(walk);
    flat = await flatBookmarks(roots);
    icons = (await iconsRead)[FAVICONS_KEY] || {};
    render();
    onChange?.(flat);
  }

  // ── Adding, editing and deleting ──

  /** Folders to file a bookmark in, indented by depth; Firefox's roots by their own names. */
  function folderOptions() {
    const out = [];
    const walk = (n, depth) => {
      if (n.url || n.type === 'separator') return;
      if (n.id === 'mobile______' && !n.children?.length) return;
      if (isDefaultMozillaFolder(n)) return;
      out.push({ value: n.id, label: ' '.repeat(depth) + (n.title || 'Bookmarks') });
      for (const c of n.children || []) walk(c, depth + 1);
    };
    for (const top of roots[0]?.children || []) walk(top, 0);
    return out;
  }

  const reveal = (folderId) => { if (collapsed.delete(folderId)) saveCollapsed(); };

  function newBookmark(parentId) {
    return openDialog({
      title: 'New bookmark',
      fields: [
        { name: 'title', label: 'Name', placeholder: 'Optional' },
        { name: 'url', label: 'Address', placeholder: 'example.com' },
        { name: 'parentId', label: 'Folder', options: folderOptions(), value: parentId },
      ],
      submit: 'Add',
      onSubmit: async ({ title, url, parentId: folder }) => {
        const v = bookmarkUrl(url);
        if (v.error) return v.error;
        const made = await browser.bookmarks.create({ parentId: folder, title: title.trim() || hostOf(v.url) || v.url, url: v.url });
        reveal(folder);
        focusId = made.id;
      },
    });
  }

  function newFolder(parentId) {
    return openDialog({
      title: 'New folder',
      fields: [
        { name: 'title', label: 'Name', value: 'New folder' },
        { name: 'parentId', label: 'In', options: folderOptions(), value: parentId },
      ],
      submit: 'Create',
      onSubmit: async ({ title, parentId: folder }) => {
        if (!title.trim()) return 'Give the folder a name.';
        const made = await browser.bookmarks.create({ parentId: folder, title: title.trim(), type: 'folder' });
        reveal(folder);
        focusId = made.id;
      },
    });
  }

  function editBookmark(node) {
    const script = isScript(node.url);
    return openDialog({
      title: 'Edit bookmark',
      fields: [
        { name: 'title', label: 'Name', value: node.title },
        { name: 'url', label: 'Address', value: node.url, readonly: script, hint: script ? 'A bookmarklet’s script can’t be changed here.' : '' },
        { name: 'parentId', label: 'Folder', options: folderOptions(), value: node.parentId },
      ],
      onSubmit: async ({ title, url, parentId }) => {
        const changes = {};
        if (title.trim() !== node.title) changes.title = title.trim();
        if (!script && url.trim() !== node.url) {
          const v = bookmarkUrl(url);
          if (v.error) return v.error;
          changes.url = v.url;
        }
        if (Object.keys(changes).length) await browser.bookmarks.update(node.id, changes);
        if (parentId && parentId !== node.parentId) { await browser.bookmarks.move(node.id, { parentId }); reveal(parentId); }
        focusId = node.id;
      },
    });
  }

  function renameFolder(node) {
    return openDialog({
      title: 'Rename folder',
      fields: [{ name: 'title', label: 'Name', value: node.title }],
      onSubmit: async ({ title }) => {
        if (!title.trim()) return 'Give the folder a name.';
        if (title.trim() !== node.title) await browser.bookmarks.update(node.id, { title: title.trim() });
        focusId = node.id;
      },
    });
  }

  async function remove(node) {
    const [fresh] = await browser.bookmarks.get(node.id);
    const label = fresh.title || fresh.url;
    const restore = { parentId: fresh.parentId, index: fresh.index, title: fresh.title, ...(fresh.url ? { url: fresh.url } : { type: 'folder' }) };
    if (!fresh.url) {
      const [sub] = await browser.bookmarks.getSubTree(node.id);
      let marks = 0, folders = 0;
      const count = (n) => { for (const c of n.children || []) { if (c.url) marks++; else if (c.type !== 'separator') { folders++; count(c); } } };
      count(sub);
      if (marks || folders) {
        const what = [marks && plural(marks, 'bookmark'), folders && plural(folders, 'folder')].filter(Boolean).join(' and ');
        const ok = await openDialog({
          title: `Delete “${label}”?`,
          message: `This deletes the folder and the ${what} in it.`,
          submit: 'Delete',
          danger: true,
          onSubmit: () => browser.bookmarks.removeTree(node.id).then(() => {}),
        });
        if (ok) pageToast(`Deleted “${label}”`);
        return;
      }
    }
    await browser.bookmarks.remove(node.id);
    pageToast(`Deleted “${label}”`, true, {
      label: 'Undo',
      run: async () => { focusId = (await browser.bookmarks.create(restore)).id; },
    });
  }

  async function copyLink(node) {
    await navigator.clipboard.writeText(node.url);
    pageToast('Link copied');
  }

  function itemsFor(row) {
    const node = row && byId.get(row.dataset.id);
    if (!node) {
      return [
        { label: 'New bookmark…', run: () => newBookmark(TOOLBAR) },
        { label: 'New folder…', run: () => newFolder(TOOLBAR) },
      ];
    }
    if (!node.url) {
      return [
        { label: 'New bookmark…', run: () => newBookmark(node.id) },
        { label: 'New folder…', run: () => newFolder(node.id) },
        { label: 'Rename…', run: () => renameFolder(node) },
        '-',
        { label: 'Delete', danger: true, run: () => remove(node) },
      ];
    }
    const href = safeHref(node.url);
    return [
      ...(href ? [{ label: 'Open in new tab', run: () => openUrl(href, true) }] : []),
      { label: 'Edit…', run: () => editBookmark(node) },
      { label: 'Copy link', run: () => copyLink(node) },
      '-',
      { label: 'Delete', danger: true, run: () => remove(node) },
    ];
  }

  function showMenu(row, x, y, anchor) {
    const node = row && byId.get(row.dataset.id);
    openMenu({ items: itemsFor(row), x, y, anchor: anchor || row, label: node ? (node.title || node.url) : 'Bookmarks' });
  }

  let keyOpenedAt = 0;
  tree.addEventListener('keydown', (e) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
    e.preventDefault();
    keyOpenedAt = Date.now();
    const row = e.target.closest('.bm-row');
    const r = (row || tree).getBoundingClientRect();
    showMenu(row, r.left + 20, row ? r.bottom + 2 : r.top + 8, row || tree);
  });
  tree.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (Date.now() - keyOpenedAt < 400 && menuOpen()) return; // the key already opened it
    const row = e.target.closest('.bm-row');
    // From the keyboard Firefox may fire contextmenu without a pointer position: anchor to the row.
    if (e.mozInputSource === 6 || (e.clientX === 0 && e.clientY === 0)) {
      const r = (row || tree).getBoundingClientRect();
      showMenu(row, r.left + 20, row ? r.bottom + 2 : r.top + 8, row || tree);
    } else showMenu(row, e.clientX, e.clientY, row || tree);
  });
  const addBtn = document.getElementById('bm-add');
  addBtn.addEventListener('click', () => {
    const r = addBtn.getBoundingClientRect();
    openMenu({ items: itemsFor(null), x: r.left, y: r.bottom + 4, anchor: addBtn, label: 'Add to bookmarks' });
  });

  let t = 0;
  const reload = () => { clearTimeout(t); t = setTimeout(load, 150); };
  for (const ev of ['onCreated', 'onRemoved', 'onChanged', 'onMoved']) browser.bookmarks[ev]?.addListener(reload);
  filterInput.addEventListener('input', render);

  return { load, getFlat: () => flat };
}
