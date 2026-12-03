// Notes panel: list, editor/preview, [[ autocomplete, backlinks.
import { listNotes, getNote, createNote, saveNote, deleteNote, NOTE_INDEX } from '../lib/store.js';
import { mergeEdits } from '../lib/merge.js';
import { buildLinkIndex } from '../lib/wikilinks.js';
import { fuzzyMatch } from '../lib/fuzzy.js';
import { noteExcerpt, inlineSegments } from '../lib/markdown.js';
import { normTitle } from '../lib/wikilinks.js';
import { safeHref } from '../lib/url.js';
import { renderMarkdown, toggleTaskInSource } from './render.js';

const $ = (id) => document.getElementById(id);

const DAY = 86400000;
function ago(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (Date.now() - ts < 7 * DAY) return new Date(ts).toLocaleDateString(undefined, { weekday: 'short' });
  return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function initNotes({ getBookmarks, openUrl }) {
  const panel = $('notes-panel');
  const ed = $('note-editor');
  const preview = $('note-preview');
  const titleInput = $('note-title');
  const suggest = $('link-suggest');

  let notes = [];
  let current = null;
  let index = buildLinkIndex([], []);
  let mode = 'read';
  let saveTimer = 0;
  let filter = '';
  let base = null; // the stored body the editor's text is based on; differs from current.body while unsaved

  const bookmarksById = () => new Map(getBookmarks().map((b) => [b.id, b]));

  function rebuildIndex() {
    index = buildLinkIndex(notes, getBookmarks());
  }

  async function reload(list) {
    notes = await (list || listNotes());
    rebuildIndex();
    renderList();
    if (current) {
      const fresh = notes.find((n) => n.id === current.id);
      if (!fresh) { current = null; showNote(notes[0] || null); return; }
      // Edits made elsewhere (e.g. Capture to Inbox) never overwrite unsaved typing, and typing never drops them:
      // with nothing unsaved they are shown at once, otherwise the next save merges both.
      const typing = document.activeElement === ed || document.activeElement === titleInput;
      const external = fresh.updated > current.updated && fresh.body !== base;
      const unsaved = current.body !== base;
      if (!typing && !unsaved && fresh.updated > current.updated) {
        current = fresh;
        showNote(fresh, { keepMode: true });
      } else if (external && !unsaved) {
        base = fresh.body;
        current = { ...fresh, title: current.title };
        setEditorText(fresh.body);
      } else {
        if (external) queueSave();
        current = { ...fresh, body: current.body, title: current.title };
      }
      renderBacklinks();
    }
  }

  // While editing, the list keeps its order: the row you're typing in doesn't jump to the top.
  let frozenOrder = null;
  const rank = (n) => { const i = frozenOrder.indexOf(n.id); return i < 0 ? -1 : i; };

  // The list is rebuilt several times while a page opens; each note's excerpt is worked out once.
  const excerpts = new WeakMap();
  const excerptOf = (n) => {
    if (!excerpts.has(n)) excerpts.set(n, noteExcerpt(n.body) || 'Empty note');
    return excerpts.get(n);
  };

  function renderList() {
    const list = $('note-items');
    list.replaceChildren();
    const shown = filter
      ? notes.map((n) => ({ n, s: Math.max(fuzzyMatch(filter, n.title).score, fuzzyMatch(filter, n.body).score - 30) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).map((x) => x.n)
      : frozenOrder ? [...notes].sort((a, b) => rank(a) - rank(b)) : notes;
    for (const n of shown) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-current', String(n.id === current?.id));
      const t = document.createElement('span'); t.className = 't'; t.textContent = n.title;
      const d = document.createElement('span'); d.className = 'd'; d.textContent = ago(n.updated); t.prepend(d);
      const s = document.createElement('span'); s.className = 's'; s.textContent = excerptOf(n);
      b.append(t, s);
      b.addEventListener('click', () => openNote(n.id));
      li.append(b);
      list.append(li);
    }
    $('notes-empty').hidden = notes.length > 0;
    panel.toggleAttribute('data-empty', notes.length === 0);
  }

  function setMode(m) {
    mode = m;
    panel.dataset.mode = m;
    frozenOrder = m === 'edit' ? notes.map((n) => n.id) : null;
    if (m === 'read') renderList();
    const btn = $('note-mode');
    btn.setAttribute('aria-pressed', String(m === 'edit'));
    btn.title = m === 'edit' ? 'Done editing (⌘E)' : 'Edit (⌘E)';
    btn.setAttribute('aria-label', m === 'edit' ? 'Show rendered note' : 'Edit note');
    if (m === 'read') renderPreview();
    else ed.focus();
    hideSuggest();
  }

  function resolveRef(target) {
    const ref = index.resolve(target);
    if (ref?.kind === 'bookmark') return { ...ref, url: bookmarksById().get(ref.id)?.url };
    return ref;
  }

  function renderPreview() {
    if (!current) return;
    const h1 = /^\s*#\s+(.+)\n?/.exec(current.body);
    const body = h1 && normTitle(h1[1]) === normTitle(current.title) ? current.body.slice(h1[0].length) : current.body;
    preview.replaceChildren(renderMarkdown(body.trim() ? body : '*Empty note — press ⌘E to edit.*', {
      resolve: resolveRef,
      onWikilink: async (target, ref, e) => {
        if (ref?.kind === 'note') openNote(ref.id);
        else if (ref?.kind === 'bookmark') { if (safeHref(ref.url)) openUrl(ref.url, e.metaKey || e.ctrlKey); }
        else { await flush(); const n = await createNote(target, ''); await reload(); openNote(n.id, 'edit'); }
      },
      onToggleTask: (i, checked) => {
        current.body = toggleTaskInSource(current.body, i, checked);
        ed.value = current.body;
        queueSave();
      },
    }));
  }

  function renderBacklinks() {
    const list = $('backlink-items');
    list.replaceChildren();
    const back = current ? index.backlinks(current.id) : [];
    $('backlink-count').textContent = back.length ? `· ${back.length}` : '';
    for (const b of back) {
      const from = notes.find((n) => n.id === b.from);
      if (!from) continue;
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      const t = document.createElement('span'); t.className = 't'; t.textContent = from.title;
      const s = document.createElement('span'); s.className = 's';
      for (const seg of inlineSegments(b.snippet)) {
        const isSelf = seg.link && normTitle(seg.link) === normTitle(current.title);
        if (isSelf) { const strong = document.createElement('b'); strong.textContent = seg.text; s.append(strong); }
        else s.append(seg.text);
      }
      btn.append(t, s);
      btn.addEventListener('click', () => openNote(from.id));
      li.append(btn);
      list.append(li);
    }
    if (!back.length) {
      const li = document.createElement('li');
      li.className = 'hint-text';
      li.style.padding = '0';
      li.textContent = 'No notes link here yet.';
      list.append(li);
    }
  }

  function showNote(note, { keepMode = false, mode: m } = {}) {
    current = note ? { ...note } : null;
    base = note?.body ?? null;
    titleInput.value = note?.title || '';
    ed.value = note?.body || '';
    titleInput.disabled = ed.disabled = !note;
    if (!keepMode) setMode(m || (note && !note.body ? 'edit' : 'read'));
    else if (mode === 'read') renderPreview();
    renderList();
    renderBacklinks();
  }

  async function openNote(id, m) {
    await flush();
    const n = notes.find((x) => x.id === id);
    if (n) showNote(n, { mode: m });
    history.replaceState(null, '', n ? `#note=${encodeURIComponent(id)}` : location.pathname);
  }

  async function newNote(title) {
    await flush();
    const n = await createNote(title || 'Untitled');
    await reload();
    await openNote(n.id, 'edit');
    titleInput.select();
  }

  // ── saving ──
  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 500);
  }
  // Saves run one at a time; each re-reads the stored note and merges in edits made elsewhere since it was loaded.
  let saving = Promise.resolve();
  function flush() {
    clearTimeout(saveTimer);
    return (saving = saving.then(save, save));
  }
  async function save() {
    if (!current) return;
    const stored = await getNote(current.id);
    if (stored && stored.body !== base) setEditorText(mergeEdits(base ?? '', current.body, stored.body));
    if (stored) base = stored.body;
    if (stored && stored.body === current.body && stored.title === current.title) return;
    base = current.body;
    const saved = await saveNote({ id: current.id, title: current.title, body: current.body });
    current.updated = saved.updated;
    if (saved.title !== current.title && document.activeElement !== titleInput) titleInput.value = saved.title;
    current.title = saved.title;
    await reload();
  }

  /** Replace the editor text, keeping the caret on the same text (shifted past anything inserted before it). */
  function setEditorText(body) {
    current.body = body;
    if (ed.value !== body) {
      const old = ed.value, { selectionStart: s, selectionEnd: e, scrollTop } = ed;
      let p = 0;
      while (p < old.length && old[p] === body[p]) p++;
      const d = body.length - old.length;
      ed.value = body;
      ed.setSelectionRange(s >= p ? s + d : s, e >= p ? e + d : e);
      ed.scrollTop = scrollTop;
    }
    if (mode === 'read') renderPreview();
  }

  ed.addEventListener('input', () => { if (!current) return; current.body = ed.value; queueSave(); updateSuggest(); });
  titleInput.addEventListener('input', () => { if (current) current.title = titleInput.value; });
  titleInput.addEventListener('change', flush);
  titleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); flush(); setMode('edit'); } });
  window.addEventListener('beforeunload', flush);
  window.addEventListener('pagehide', flush);

  $('note-mode').addEventListener('click', () => setMode(mode === 'edit' ? 'read' : 'edit'));
  $('note-new').addEventListener('click', () => newNote());
  $('note-first').addEventListener('click', () => newNote('Welcome'));
  $('note-delete').addEventListener('click', async () => {
    if (!current) return;
    if (!confirm(`Delete “${current.title}”? This can't be undone.`)) return;
    clearTimeout(saveTimer);
    await deleteNote(current.id);
    current = null;
    await reload();
    showNote(notes[0] || null);
  });
  $('note-filter').addEventListener('input', (e) => { filter = e.target.value.trim(); renderList(); });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e' && current && document.body.dataset.view === 'dashboard') {
      e.preventDefault();
      setMode(mode === 'edit' ? 'read' : 'edit');
    }
    if (e.altKey && e.code === 'KeyN') { e.preventDefault(); newNote(); }
  });

  // ── [[ autocomplete ──
  let sugItems = [];
  let sugSel = 0;
  function linkContext() {
    const upto = ed.value.slice(0, ed.selectionStart);
    const m = /\[\[([^\[\]\n|]*)$/.exec(upto);
    return m ? { query: m[1], start: ed.selectionStart - m[1].length } : null;
  }
  function updateSuggest() {
    const ctx = linkContext();
    if (!ctx) return hideSuggest();
    const cands = [
      ...notes.filter((n) => n.id !== current?.id).map((n) => ({ title: n.title, kind: 'note' })),
      ...getBookmarks().map((b) => ({ title: b.title, kind: 'bookmark' })),
    ];
    sugItems = cands.map((c) => {
      if (!ctx.query) return { ...c, s: c.kind === 'note' ? 1 : 0 };
      const m = fuzzyMatch(ctx.query, c.title).score;
      return { ...c, s: m < 0 ? -1 : m + (c.kind === 'note' ? 10 : 0) }; // non-matches stay out, whatever their kind
    })
      .filter((c) => c.s >= 0).sort((a, b) => b.s - a.s).slice(0, 8);
    if (ctx.query && !sugItems.some((s) => s.title.toLowerCase() === ctx.query.toLowerCase())) sugItems.push({ title: ctx.query, kind: 'new' });
    if (!sugItems.length) return hideSuggest();
    sugSel = 0;
    suggest.replaceChildren(...sugItems.map((s, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === sugSel));
      const t = document.createElement('span'); t.textContent = s.kind === 'new' ? `+ Create note “${s.title}”` : s.title;
      li.append(t);
      if (s.kind !== 'new') { const k = document.createElement('small'); k.textContent = s.kind; li.append(k); }
      li.addEventListener('mousedown', (e) => { e.preventDefault(); pick(i); });
      return li;
    }));
    const { top, left } = caretCoords();
    suggest.style.top = `${top + 22}px`;
    suggest.style.left = `${Math.min(left, ed.clientWidth - 240)}px`;
    suggest.hidden = false;
  }
  function hideSuggest() { suggest.hidden = true; sugItems = []; }
  function pick(i) {
    const ctx = linkContext();
    const it = sugItems[i];
    if (!ctx || !it) return hideSuggest();
    const after = ed.value.slice(ed.selectionStart);
    const closing = after.startsWith(']]') ? '' : ']]';
    ed.setRangeText(it.title + closing, ctx.start, ed.selectionStart, 'end');
    if (!closing) ed.selectionStart = ed.selectionEnd = ed.selectionStart + 2;
    hideSuggest();
    ed.dispatchEvent(new Event('input'));
    hideSuggest();
  }
  ed.addEventListener('keydown', (e) => {
    if (suggest.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sugSel = (sugSel + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length;
      [...suggest.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === sugSel)));
    } else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(sugSel); }
    else if (e.key === 'Escape') { e.preventDefault(); hideSuggest(); }
  });
  ed.addEventListener('blur', () => setTimeout(hideSuggest, 100));

  /** Caret position inside the textarea via a mirror element. */
  function caretCoords() {
    const mirror = document.createElement('div');
    const cs = getComputedStyle(ed);
    for (const p of ['font', 'lineHeight', 'paddingTop', 'paddingLeft', 'paddingRight', 'width', 'letterSpacing', 'wordSpacing', 'tabSize']) mirror.style[p] = cs[p];
    Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', top: '0', left: '0' });
    mirror.textContent = ed.value.slice(0, ed.selectionStart);
    const mark = document.createElement('span');
    mark.textContent = '​';
    mirror.append(mark);
    ed.parentElement.append(mirror);
    const top = mark.offsetTop - ed.scrollTop, left = mark.offsetLeft;
    mirror.remove();
    return { top, left };
  }

  browser.storage.onChanged.addListener((changes) => {
    if (Object.keys(changes).some((k) => k.startsWith('note:') || k === NOTE_INDEX)) reload();
  });

  return {
    /** list: an optional listNotes() already in flight. */
    async start(hash, list) {
      await reload(list);
      const m = /^#note=(.+)$/.exec(hash);
      if (hash === '#new') return newNote();
      if (m && notes.some((n) => n.id === decodeURIComponent(m[1]))) return openNote(decodeURIComponent(m[1]));
      showNote(notes[0] || null);
    },
    openNote,
    newNote,
    bookmarksChanged() { rebuildIndex(); if (mode === 'read') renderPreview(); },
    getNotes: () => notes,
    getIndex: () => index,
  };
}
