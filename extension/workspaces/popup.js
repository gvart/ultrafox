// Tab-strip button popup: switch, create, rename, set an emoji, reorder, duplicate and delete workspaces, and choose
// each one's logins (its own container, none, or another workspace's). All changes go through the background
// (lib/workspaces.js), which owns the tab bookkeeping. The button's right-click menu hands it rename, delete and login
// changes through storage.session `wsIntent`.
const $list = document.getElementById('list');
const $edit = document.getElementById('edit');
const $logins = document.getElementById('new-logins');
const send = (msg) => browser.runtime.sendMessage(msg);
const ALL_HOSTS = ['https://*/*', 'http://*/*'];
const COPY_NOTE = 'Copies cookies once: most sites stay signed in; a few that keep logins in site storage may ask again.';
let editing = false;
let saving = Promise.resolve(); // a rename in flight when Done is clicked
let data = { list: [], containers: [] };

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children);
  return e;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A small dot in the container's colour; an empty ring for "Firefox's logins". */
function dot(w) {
  const d = el('span', { className: 'dot' });
  if (w.container) {
    d.style.background = w.container.colorCode;
    d.title = w.container.own ? `Own logins (container “${w.container.name}”)` : `Shares the logins of container “${w.container.name}”`;
  } else {
    d.classList.add('none');
    d.title = 'Firefox’s logins (no container)';
  }
  return d;
}

async function render(focusId) {
  await saving;
  data = await send({ type: 'ws:list' });
  const { list, active } = data;
  document.body.classList.toggle('editing', editing);
  $edit.textContent = editing ? 'Done' : 'Edit';
  $list.replaceChildren(...list.map((w, i) => (editing ? editRow(w, i, list.length) : switchRow(w, i, w.id === active))));
  if (focusId) $list.querySelector(`[data-id="${focusId}"] .name`)?.select();
  // How a new workspace's logins start: fresh, or shared with / copied from an existing one.
  const keep = $logins.value;
  $logins.replaceChildren(el('option', { value: 'fresh', textContent: 'Fresh logins' }),
    ...list.flatMap((w) => [
      el('option', { value: `share:${w.id}`, textContent: `Share ${w.name}’s logins` }),
      el('option', { value: `copy:${w.id}`, textContent: `Copy ${w.name}’s logins` }),
    ]));
  $logins.value = [...$logins.options].some((o) => o.value === keep) ? keep : 'fresh';
}

function switchRow(w, i, isActive) {
  const btn = el('button', { type: 'button', className: 'ws' },
    el('span', { className: 'icon', textContent: w.icon || '•' }),
    el('span', { className: 'name', textContent: w.name }),
    dot(w),
    el('span', { className: 'count', textContent: String(w.tabs) }),
    el('kbd', { textContent: i < 9 ? `⌥${i + 1}` : '' }));
  if (isActive) btn.setAttribute('aria-current', 'true');
  btn.title = plural(w.tabs, 'tab');
  btn.addEventListener('click', async () => { await send({ type: 'ws:switch', id: w.id }); window.close(); });
  return el('li', {}, btn);
}

/** Login choices for workspace `w`: its own container, none, or any other container (shared). */
function containerSelect(w) {
  const own = w.container?.own;
  const sel = el('select', { className: 'logins' });
  sel.setAttribute('aria-label', `Logins for ${w.name}`);
  sel.append(el('option', { value: 'own', textContent: own ? 'Own logins' : 'Own logins (new container)' }),
    el('option', { value: 'none', textContent: 'No container' }));
  const named = new Map(data.list.filter((x) => x.id !== w.id && x.container).map((x) => [x.container.cookieStoreId, `Share ${x.name}’s logins`]));
  for (const c of data.containers) {
    if (own && c.cookieStoreId === w.container.cookieStoreId) continue;
    sel.append(el('option', { value: c.cookieStoreId, textContent: named.get(c.cookieStoreId) || `Container: ${c.name}` }));
  }
  sel.value = own ? 'own' : w.container?.cookieStoreId || 'none';
  sel.addEventListener('change', () => changeContainer(w, sel.value));
  return sel;
}

function editRow(w, i, n) {
  const icon = el('input', { className: 'icon-input', value: w.icon || '', maxLength: 8, placeholder: '🙂', title: 'Emoji (⌃⌘Space opens the picker)' });
  icon.setAttribute('aria-label', `Icon for ${w.name}`);
  const name = el('input', { className: 'name', value: w.name, maxLength: 40 });
  name.setAttribute('aria-label', 'Name');
  const save = () => (saving = send({ type: 'ws:update', id: w.id, name: name.value, icon: icon.value }));
  icon.addEventListener('change', save);
  name.addEventListener('change', save);
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save().then(() => { editing = false; render(); }); } });
  const tool = (label, text, onClick, disabled = false) => {
    const b = el('button', { type: 'button', className: 'tool', textContent: text, disabled, title: label });
    b.setAttribute('aria-label', `${label}: ${w.name}`);
    b.addEventListener('click', onClick);
    return b;
  };
  const meta = el('div', { className: 'meta' }, dot(w), containerSelect(w));
  if (!w.container) {
    const give = el('button', { type: 'button', className: 'link small', textContent: 'Give it its own logins', title: 'Give this workspace its own logins (a new container)' });
    give.addEventListener('click', () => changeContainer(w, 'own'));
    meta.append(give);
  }
  const li = el('li', { className: 'edit-item' },
    el('div', { className: 'edit-row' }, icon, name,
      tool('Move up', '↑', async () => { await send({ type: 'ws:move', id: w.id, delta: -1 }); render(); }, i === 0),
      tool('Move down', '↓', async () => { await send({ type: 'ws:move', id: w.id, delta: 1 }); render(); }, i === n - 1),
      tool('Duplicate (an empty workspace; choose its logins)', '⧉', () => duplicate(w)),
      tool('Delete (its tabs move to the previous workspace)', '✕', () => remove(w), n === 1)),
    meta);
  li.dataset.id = w.id;
  return li;
}

/**
 * An inline confirmation under workspace `w`'s row (popups can't use window.confirm). The safe button comes first
 * and has the focus. Resolves to the checkbox state (or true) when confirmed, null when cancelled.
 */
function confirmBox(w, { text, ok, check, extra, onOk }) {
  const li = $list.querySelector(`[data-id="${w.id}"]`);
  li.querySelector('.confirm')?.remove();
  return new Promise((resolve) => {
    const box = el('div', { className: 'confirm', role: 'group' }, el('p', { textContent: text }));
    if (extra) box.append(extra);
    let cb = null;
    if (check) {
      cb = el('input', { type: 'checkbox' });
      box.append(el('label', { className: 'check' }, cb, ` ${check}`));
    }
    const cancel = el('button', { type: 'button', className: 'btn', textContent: 'Cancel' });
    const go = el('button', { type: 'button', className: 'btn primary', textContent: ok });
    box.append(el('div', { className: 'actions' }, cancel, go));
    li.append(box);
    cancel.addEventListener('click', () => { box.remove(); resolve(null); });
    // onOk runs inside the click itself (Firefox shows permission prompts only then); its result is what resolves.
    go.addEventListener('click', () => { box.remove(); const v = cb ? cb.checked : true; resolve(onOk ? onOk(v) : v); });
    cancel.focus();
  });
}

const containerLabel = (w, choice) => (choice === 'own' ? `${w.name}’s own container`
  : `${data.list.find((x) => x.container?.cookieStoreId === choice && x.id !== w.id)?.name || data.containers.find((c) => c.cookieStoreId === choice)?.name}’s container`);

async function changeContainer(w, choice) {
  if (choice === 'own' && w.container?.own) return;
  const { reopen, pinned } = await send({ type: 'ws:container-preview', id: w.id, choice });
  if (reopen) {
    const text = `Reopens ${plural(reopen, 'tab')} in ${containerLabel(w, choice)} — you’ll be signed out on those sites.`
      + (pinned ? ' Pinned tabs are shared by all workspaces and stay as they are.' : '');
    if (!(await confirmBox(w, { text, ok: 'Reopen' }))) return render();
  }
  await send({ type: 'ws:set-container', id: w.id, choice });
  render();
}

/** Delete `w`. Asks first when tabs would reopen or its container could go too, and always when `ask` (from the menu). */
async function remove(w, ask = false) {
  const p = await send({ type: 'ws:delete-preview', id: w.id });
  if (!p) return;
  let drop = false;
  if (ask || p.reopen || p.container) {
    const text = `Delete ${w.name}? Its tabs move to ${p.to}.` + (p.reopen ? ` ${plural(p.reopen, 'tab')} reopen in its container — signed out on those sites.` : '');
    const ok = await confirmBox(w, { text, ok: 'Delete', check: p.container ? 'Also delete its logins (cookies)' : null });
    if (ok === null) return;
    drop = p.container ? ok : false;
  }
  await send({ type: 'ws:delete', id: w.id, dropContainer: drop });
  render();
}

function duplicate(w) {
  const sel = el('select', { className: 'logins' },
    el('option', { value: 'fresh', textContent: 'Fresh logins' }),
    el('option', { value: 'share', textContent: `Share ${w.name}’s logins` }),
    el('option', { value: 'copy', textContent: `Copy ${w.name}’s logins` }));
  sel.setAttribute('aria-label', 'Logins of the copy');
  const note = el('p', { className: 'note', hidden: true, textContent: COPY_NOTE });
  sel.addEventListener('change', () => { note.hidden = sel.value !== 'copy'; });
  const extra = el('div', {}, sel, note);
  // Copying reads every site's cookies: the permission is asked on the Duplicate click itself.
  const onOk = () => (sel.value === 'copy' ? browser.permissions.request({ origins: ALL_HOSTS }).catch(() => false) : true);
  confirmBox(w, { text: `A new, empty workspace “${w.name} copy”, with:`, ok: 'Duplicate', extra, onOk }).then(async (ok) => {
    if (!ok) return;
    const copy = await send({ type: 'ws:duplicate', id: w.id, logins: sel.value });
    render(copy?.id);
  });
}

$edit.addEventListener('click', () => { editing = !editing; render(); });
$logins.addEventListener('change', () => { document.getElementById('new-note').hidden = !$logins.value.startsWith('copy:'); });
document.getElementById('new').addEventListener('click', async () => {
  const [logins, from] = $logins.value.split(':');
  // Copying reads every site's cookies: Firefox asks for that while this click is being handled.
  if (logins === 'copy' && !(await browser.permissions.request({ origins: ALL_HOSTS }).catch(() => false))) return;
  const w = await send({ type: 'ws:create', logins, from });
  editing = true;
  render(w.id);
});

// From the button's right-click menu: rename, delete or change the logins of the current workspace. Only an intent
// from the last few seconds counts: one the popup didn't open for must not act on a later, ordinary open.
async function runIntent() {
  const { wsIntent: intent } = await browser.storage.session.get('wsIntent');
  if (intent) await browser.storage.session.remove('wsIntent');
  if (!intent || Date.now() - (intent.at || 0) > 5000) return render();
  editing = true;
  await render();
  const w = data.list.find((x) => x.id === data.active);
  if (intent.action === 'rename') $list.querySelector(`[data-id="${w.id}"] .name`)?.select();
  if (intent.action === 'delete') await remove(w, true);
  if (intent.action === 'container' && !(intent.choice === 'own' && w.container?.own)) {
    const { reopen } = await send({ type: 'ws:container-preview', id: w.id, choice: intent.choice });
    await changeContainer(w, intent.choice);
    if (!reopen) window.close();
  }
  send({ type: 'ws:menus' }); // the menu ticked its radio item already; after Cancel it must show the real choice again
}
runIntent();
