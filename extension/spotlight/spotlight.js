// Spotlight UI. Same page in three places: overlay iframe on web pages, overlay iframe on the
// home page (mode=overlay), and a popup window where injection is impossible (mode=window).
const params = new URLSearchParams(location.search);
const MODE = params.get('mode') || 'overlay';
const ORIGIN_TAB = params.has('origin') ? Number(params.get('origin')) : null;

const FILTERS = [
  { prefix: '', label: '' },
  { prefix: 't: ', label: 'Tabs' },
  { prefix: 'b: ', label: 'Bookmarks' },
  { prefix: 'h: ', label: 'History' },
  { prefix: 'n: ', label: 'Notes' },
  { prefix: '> ', label: 'Commands' },
  { prefix: 'w: ', label: 'Workspaces' },
  { prefix: 'a: ', label: 'Archived' },
];
const KIND_LABEL = { tab: 'Tabs', group: 'Tab groups', bookmark: 'Bookmarks', history: 'History', note: 'Notes', event: 'Events', action: 'Commands', web: 'Web', workspace: 'Workspaces', archived: 'Archived' };
const KIND_ICON = {
  tab: 'M4 6h16v12H4zM4 9h16', group: 'M3 7h7v10H3zM14 7h7v10h-7z', bookmark: 'M7 4h10v16l-5-4-5 4z',
  history: 'M12 7v5l3 2M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4', note: 'M6 4h9l3 3v13H6zM9 10h6M9 14h6',
  event: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5', action: 'M13 3 5 14h6l-1 7 8-11h-6z', web: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  workspace: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  archived: 'M4 5h16v4H4zM5 9v10h14V9M10 13h4',
};

const $q = document.getElementById('q');
const $results = document.getElementById('results');
const $scope = document.getElementById('scope');
document.body.dataset.mode = MODE;

let results = [];
let selected = 0;
let seq = 0;

function close() {
  if (MODE === 'window') window.close();
  else window.parent.postMessage('ultrafox:close', '*');
}

function svgIcon(kind, color) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.classList.add('kind-icon');
  if (color) svg.style.color = `var(--group-${color}, currentColor)`;
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', KIND_ICON[kind] || KIND_ICON.web);
  svg.append(path);
  return svg;
}

function highlighted(text, positions = []) {
  const frag = document.createDocumentFragment();
  const set = new Set(positions);
  let run = '', inMark = false;
  const flush = () => {
    if (!run) return;
    if (inMark) { const m = document.createElement('mark'); m.textContent = run; frag.append(m); }
    else frag.append(document.createTextNode(run));
    run = '';
  };
  [...text].forEach((ch, i) => {
    const mk = set.has(i);
    if (mk !== inMark) { flush(); inMark = mk; }
    run += ch;
  });
  flush();
  return frag;
}

/** Group results by kind; groups ordered by their best item. Returns flat visual order. */
function grouped(items) {
  const order = [];
  const by = new Map();
  for (const it of items) {
    const k = it.kind;
    if (!by.has(k)) { by.set(k, []); order.push(k); }
    by.get(k).push(it);
  }
  return order.map((k) => ({ kind: k, items: by.get(k) }));
}

function render() {
  $results.replaceChildren();
  let index = 0;
  for (const group of grouped(results)) {
    const header = document.createElement('li');
    header.className = 'group-header';
    header.setAttribute('role', 'presentation');
    header.textContent = KIND_LABEL[group.kind];
    $results.append(header);
    for (const it of group.items) {
      const i = index++;
      const li = document.createElement('li');
      li.className = 'result';
      li.id = `r${i}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === selected));
      li.dataset.index = String(i);

      const icon = document.createElement('span');
      icon.className = 'icon';
      if ((it.kind === 'tab' || it.kind === 'archived') && it.favIconUrl && /^(https?:|data:image\/)/.test(it.favIconUrl)) {
        const img = document.createElement('img');
        img.src = it.favIconUrl;
        img.alt = '';
        img.addEventListener('error', () => img.replaceWith(svgIcon('tab')));
        icon.append(img);
      } else if (it.kind === 'workspace' && it.icon) {
        icon.classList.add('emoji');
        icon.textContent = it.icon;
      } else icon.append(svgIcon(it.kind, it.color));

      const text = document.createElement('span');
      text.className = 'text';
      const title = document.createElement('span');
      title.className = 'title';
      title.append(highlighted(it.title || '', it.positions));
      const sub = document.createElement('span');
      sub.className = 'subtitle';
      if (it.subMatch) {
        const [s, n] = it.subMatch;
        sub.append(highlighted(it.subtitle, Array.from({ length: n }, (_, k) => s + k)));
      } else sub.textContent = it.subtitle || '';
      text.append(title, sub);

      const hint = document.createElement('span');
      hint.className = 'hint';
      hint.textContent = { tab: 'Switch', group: 'Open group', note: 'Open note', action: 'Run', web: 'Search', event: it.url ? 'Join call' : 'Show calendar', workspace: 'Switch', archived: 'Restore' }[it.kind] || 'Open';

      li.append(icon, text, hint);
      li.addEventListener('mousemove', () => { if (selected !== i) { selected = i; updateSelection(); } });
      li.addEventListener('click', (e) => open(i, e.metaKey || e.ctrlKey));
      $results.append(li);
    }
  }
  updateSelection();
}

function visualOrder() {
  return grouped(results).flatMap((g) => g.items);
}

function updateSelection() {
  for (const li of $results.querySelectorAll('.result')) {
    const on = Number(li.dataset.index) === selected;
    li.setAttribute('aria-selected', String(on));
    if (on) li.scrollIntoView({ block: 'nearest' });
  }
  $q.setAttribute('aria-activedescendant', results.length ? `r${selected}` : '');
  // ⌘↵ only means something for things that open a page.
  const k = visualOrder()[selected]?.kind;
  document.getElementById('hint-newtab').hidden = !k || k === 'tab' || k === 'group' || k === 'action' || k === 'workspace' || k === 'archived';
}

function currentFilter() {
  return FILTERS.find((x) => x.prefix && $q.value.startsWith(x.prefix.trim()));
}
function updateScope() {
  const f = currentFilter();
  $scope.hidden = !f;
  $scope.textContent = f ? f.label : '';
  for (const b of document.querySelectorAll('.chips button')) b.setAttribute('aria-pressed', String(f ? b.dataset.filter === f.prefix : b.dataset.filter === ''));
}
function setFilter(prefix) {
  const f = currentFilter();
  const rest = f ? $q.value.slice(f.prefix.trim().length).trimStart() : $q.value;
  $q.value = prefix + rest;
  $q.focus();
  runSearch();
}

async function runSearch() {
  const my = ++seq;
  updateScope();
  const res = await browser.runtime.sendMessage({ type: 'search', q: $q.value, originTabId: ORIGIN_TAB ?? undefined, hasSelection: await hasSelection });
  if (my !== seq) return; // a newer keystroke won
  results = res || [];
  selected = 0;
  render();
}

async function open(i, newTab) {
  const item = visualOrder()[i];
  if (!item) return;
  if (item.kind === 'action' && item.id.startsWith('capture-')) return capture(item);
  // Copying logins reads cookies of every site: asked here, while the keypress or click still counts as the user's.
  if (item.needsHosts && !(await browser.permissions.request({ origins: ['https://*/*', 'http://*/*'] }).catch(() => false))) return;
  await browser.runtime.sendMessage({ type: 'open', item, newTab, originTabId: ORIGIN_TAB ?? undefined });
  close();
}

// ───────────── Capture to Inbox ─────────────
// Asked once per open: offer "Capture selection" only when the page has selected text.
const hasSelection = browser.runtime.sendMessage({ type: 'capture-has-selection', originTabId: ORIGIN_TAB ?? undefined }).catch(() => false);

let captured = false; // the panel stays up briefly; a second Enter must not capture twice
async function capture(item) {
  if (captured) return;
  captured = true;
  const ok = await browser.runtime.sendMessage({ type: 'capture', selection: item.id === 'capture-selection', originTabId: ORIGIN_TAB ?? undefined });
  const toast = document.createElement('div');
  toast.className = 'capture-toast';
  toast.setAttribute('role', 'status');
  const tick = document.createElement('span');
  tick.textContent = ok ? '✓' : '!';
  if (!ok) tick.className = 'nothing';
  toast.append(tick, !ok ? 'Nothing to capture here' : item.id === 'capture-selection' ? 'Selection captured to Inbox' : 'Captured to Inbox');
  const panel = document.querySelector('.panel');
  panel.classList.add('captured');
  panel.append(toast);
  setTimeout(close, 1100);
}

function cycleFilter(dir) {
  const cur = FILTERS.indexOf(currentFilter());
  const next = FILTERS[((cur < 0 ? 0 : cur) + dir + FILTERS.length) % FILTERS.length];
  setFilter(next.prefix);
}
for (const b of document.querySelectorAll('.chips button')) b.addEventListener('click', () => setFilter(b.dataset.filter));

let timer = 0;
$q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(runSearch, 40); });
document.addEventListener('keydown', (e) => {
  const n = results.length;
  if (e.key === 'Escape') { e.preventDefault(); close(); }
  else if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) { e.preventDefault(); if (n) { selected = (selected + 1) % n; updateSelection(); } }
  else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) { e.preventDefault(); if (n) { selected = (selected - 1 + n) % n; updateSelection(); } }
  else if (e.key === 'Enter') { e.preventDefault(); open(selected, e.metaKey || e.ctrlKey); }
  else if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); cycleFilter(e.key === 'ArrowRight' ? 1 : -1); }
});
document.querySelector('[data-close]').addEventListener('click', close);
if (MODE === 'window') window.addEventListener('blur', () => setTimeout(close, 150));

$q.focus();
runSearch();
