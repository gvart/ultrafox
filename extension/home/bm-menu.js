// In-page context menu and small form dialog for the home page (glass, light + dark). Text only via textContent.

let current = null; // { el, anchor, cleanup }

/** Close the open menu; with `refocus`, focus goes back to the row or button it was opened from. */
export function closeMenu(refocus = false) {
  if (!current) return;
  const { el, anchor, cleanup } = current;
  current = null;
  cleanup();
  el.remove();
  if (refocus && anchor?.isConnected) anchor.focus();
}

export const menuOpen = () => !!current;

/**
 * Show a menu at (x, y). items: [{ label, run, danger }] or '-' for a separator.
 * Arrow keys move, Enter activates, Esc closes; outside clicks, scrolling and leaving the window close it.
 */
export function openMenu({ items, x, y, anchor, label }) {
  closeMenu();
  const el = document.createElement('div');
  el.className = 'ctx-menu';
  el.setAttribute('role', 'menu');
  if (label) el.setAttribute('aria-label', label);
  for (const item of items) {
    if (item === '-') {
      const sep = document.createElement('div'); sep.className = 'ctx-sep'; sep.setAttribute('role', 'separator');
      el.append(sep);
      continue;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ctx-item' + (item.danger ? ' danger' : '');
    b.setAttribute('role', 'menuitem');
    b.tabIndex = -1;
    b.textContent = item.label;
    b.addEventListener('click', () => { closeMenu(true); item.run(); });
    el.append(b);
  }
  const buttons = [...el.querySelectorAll('.ctx-item')];
  el.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement);
    const go = (n) => { e.preventDefault(); buttons[(n + buttons.length) % buttons.length].focus(); };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(-1);
    else if (e.key === 'Escape' || e.key === 'Tab' || (e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
  });
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  document.body.append(el);
  // Keep it on screen: flip left / up when it would run past the edge.
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.max(8, x + r.width > innerWidth - 8 ? x - r.width : x)}px`;
  el.style.top = `${Math.max(8, y + r.height > innerHeight - 8 ? y - r.height : y)}px`;

  const outside = (e) => { if (!el.contains(e.target)) closeMenu(); };
  const away = () => closeMenu();
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('scroll', away, true);
  window.addEventListener('blur', away);
  window.addEventListener('resize', away);
  current = {
    el, anchor,
    cleanup: () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('scroll', away, true);
      window.removeEventListener('blur', away);
      window.removeEventListener('resize', away);
    },
  };
  buttons[0]?.focus();
  return el;
}

/**
 * A small modal form. fields: [{ name, label, value, placeholder, readonly, hint, options: [{ value, label }] }]
 * (options makes a select). onSubmit(values) returns an error message to show, or nothing to close.
 * Resolves true when submitted, false when cancelled. Focus returns to where it was.
 */
export function openDialog({ title, message, fields = [], submit = 'Save', danger = false, onSubmit }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'uf-dialog';
    const form = document.createElement('form');
    const h = document.createElement('h2');
    h.id = 'uf-dialog-title';
    h.textContent = title;
    d.setAttribute('aria-labelledby', h.id);
    form.append(h);
    if (message) { const p = document.createElement('p'); p.className = 'msg'; p.textContent = message; form.append(p); }
    for (const f of fields) {
      const label = document.createElement('label');
      label.className = 'field';
      const span = document.createElement('span'); span.textContent = f.label;
      let input;
      if (f.options) {
        input = document.createElement('select');
        for (const o of f.options) { const opt = document.createElement('option'); opt.value = o.value; opt.textContent = o.label; input.append(opt); }
      } else {
        input = document.createElement('input');
        input.type = 'text';
        input.spellcheck = false;
        input.autocomplete = 'off';
        if (f.placeholder) input.placeholder = f.placeholder;
        if (f.readonly) input.readOnly = true;
      }
      input.name = f.name;
      input.value = f.value ?? '';
      label.append(span, input);
      if (f.hint) { const s = document.createElement('small'); s.textContent = f.hint; label.append(s); }
      form.append(label);
    }
    const err = document.createElement('p');
    err.className = 'error';
    err.setAttribute('role', 'alert');
    err.hidden = true;
    const actions = document.createElement('div');
    actions.className = 'actions';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'btn'; cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.type = 'submit'; ok.className = 'btn ' + (danger ? 'danger' : 'primary'); ok.textContent = submit;
    actions.append(cancel, ok);
    form.append(err, actions);
    d.append(form);

    let done = false;
    cancel.addEventListener('click', () => d.close());
    d.addEventListener('close', () => { d.remove(); resolve(done); });
    // A click on the backdrop (outside the box) cancels, like Esc.
    d.addEventListener('click', (e) => {
      const r = d.getBoundingClientRect();
      if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      ok.disabled = true;
      const values = Object.fromEntries(new FormData(form));
      let problem;
      try { problem = await onSubmit?.(values); } catch (ex) { problem = ex?.message || String(ex); }
      ok.disabled = false;
      if (problem) { err.textContent = problem; err.hidden = false; return; }
      done = true;
      d.close();
    });
    document.body.append(d);
    d.showModal();
    const first = form.querySelector('input:not([readonly]), select');
    (first || (danger ? cancel : ok)).focus();
    first?.select?.();
  });
}
