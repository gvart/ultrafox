// Tab-strip button popup: switch, create, rename, set an emoji, reorder and delete workspaces.
// All changes go through the background (lib/workspaces.js), which owns the tab bookkeeping.
const $list = document.getElementById('list');
const $edit = document.getElementById('edit');
const send = (msg) => browser.runtime.sendMessage(msg);
let editing = false;
let saving = Promise.resolve(); // a rename in flight when Done is clicked

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children);
  return e;
}

async function render(focusId) {
  await saving;
  const { list, active } = await send({ type: 'ws:list' });
  document.body.classList.toggle('editing', editing);
  $edit.textContent = editing ? 'Done' : 'Edit';
  $list.replaceChildren(...list.map((w, i) => (editing ? editRow(w, i, list.length) : switchRow(w, i, w.id === active))));
  if (focusId) $list.querySelector(`[data-id="${focusId}"] .name`)?.select();
}

function switchRow(w, i, isActive) {
  const btn = el('button', { type: 'button', className: 'ws' },
    el('span', { className: 'icon', textContent: w.icon || '•' }),
    el('span', { className: 'name', textContent: w.name }),
    el('span', { className: 'count', textContent: String(w.tabs) }),
    el('kbd', { textContent: i < 9 ? `⌥${i + 1}` : '' }));
  if (isActive) btn.setAttribute('aria-current', 'true');
  btn.title = `${w.tabs} tab${w.tabs === 1 ? '' : 's'}`;
  btn.addEventListener('click', async () => { await send({ type: 'ws:switch', id: w.id }); window.close(); });
  return el('li', {}, btn);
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
  const li = el('li', { className: 'edit-row' }, icon, name,
    tool('Move up', '↑', async () => { await send({ type: 'ws:move', id: w.id, delta: -1 }); render(); }, i === 0),
    tool('Move down', '↓', async () => { await send({ type: 'ws:move', id: w.id, delta: 1 }); render(); }, i === n - 1),
    tool('Delete (its tabs move to the previous workspace)', '✕', async () => { await send({ type: 'ws:delete', id: w.id }); render(); }, n === 1));
  li.dataset.id = w.id;
  return li;
}

$edit.addEventListener('click', () => { editing = !editing; render(); });
document.getElementById('new').addEventListener('click', async () => {
  const w = await send({ type: 'ws:create' });
  editing = true;
  render(w.id);
});

render();
