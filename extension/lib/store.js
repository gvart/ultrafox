// Storage layer over browser.storage.local. Keys:
//   note:<id>  → { id, title, body, created, updated }
//   noteIndex  → [id] of every note, so listing notes doesn't read the whole area (site icons, archive, feeds…)
//   settings   → see DEFAULT_SETTINGS
//   feed:<id>  → { events (parsed ICS), fetchedAt, error }
//   workspaces → see lib/workspaces.js · archive → see lib/archive.js
import { renameLinks, uniqueTitle, normTitle } from './wikilinks.js';

export const DEFAULT_SETTINGS = {
  feeds: [],              // [{ id, name, url, color }]
  wallpaper: 'aurora',    // preset id or 'custom'
  customWallpaper: null,  // data: URL
  accent: '#7c9cff',
  panels: { bookmarks: true, notes: true, calendar: true },
  tintBrowser: true,       // colour Firefox's toolbars and tab strip to match (browser.theme)
  themeHintDismissed: false, // the "Finish the look" card on Home
  autoArchive: true,       // close tabs left idle, keep them 30 days in the archive (lib/archive.js)
  archiveAfterHours: 12,
};

const NOTE_PREFIX = 'note:';
export const NOTE_INDEX = 'noteIndex'; // not 'note:…': everything treats that prefix as a note
const store = () => browser.storage.local;

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function getSettings() {
  const { settings } = await store().get('settings');
  return { ...DEFAULT_SETTINGS, ...settings, panels: { ...DEFAULT_SETTINGS.panels, ...settings?.panels } };
}
export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await store().set({ settings: next });
  return next;
}

export async function listNotes() {
  const { [NOTE_INDEX]: ids } = await store().get(NOTE_INDEX);
  let notes;
  if (Array.isArray(ids)) {
    notes = Object.values(await store().get(ids.map((id) => NOTE_PREFIX + id))); // ids without a note just drop out
  } else {
    // No index yet (first run after an update): scan once and write it.
    notes = Object.entries(await store().get(null)).filter(([k]) => k.startsWith(NOTE_PREFIX)).map(([, v]) => v);
    await store().set({ [NOTE_INDEX]: notes.map((n) => n.id) });
  }
  return notes.sort((a, b) => b.updated - a.updated);
}

/**
 * Keep the index in step with note keys written or removed without it (backup restore, two pages saving at once).
 * Called by the background for every storage change; runs one at a time.
 */
let indexQueue = Promise.resolve();
export function syncNoteIndex(changes) {
  const added = [], removed = [];
  for (const [k, c] of Object.entries(changes)) {
    if (k.startsWith(NOTE_PREFIX)) ('newValue' in c ? added : removed).push(k.slice(NOTE_PREFIX.length));
  }
  // An index written from a stale read can drop an id another page just added: check those notes still exist.
  const ix = changes[NOTE_INDEX];
  const kept = new Set(ix?.newValue || []);
  const dropped = Array.isArray(ix?.oldValue) ? ix.oldValue.filter((id) => !kept.has(id) && !removed.includes(id)) : [];
  if (!added.length && !removed.length && !dropped.length) return indexQueue;
  return (indexQueue = indexQueue.then(async () => {
    const { [NOTE_INDEX]: ids } = await store().get(NOTE_INDEX);
    if (!Array.isArray(ids)) return; // built by the next listNotes()
    const alive = dropped.length ? Object.keys(await store().get(dropped.map((id) => NOTE_PREFIX + id))) : [];
    const next = new Set(ids);
    for (const id of [...added, ...alive.map((k) => k.slice(NOTE_PREFIX.length))]) next.add(id);
    for (const id of removed) next.delete(id);
    if (next.size !== ids.length || [...next].some((id) => !ids.includes(id))) await store().set({ [NOTE_INDEX]: [...next] });
  }).catch(() => {}));
}

export async function getNote(id) {
  return (await store().get(NOTE_PREFIX + id))[NOTE_PREFIX + id] || null;
}

/** Create a note with a unique title. */
export async function createNote(title = 'Untitled', body = '') {
  const notes = await listNotes();
  const now = Date.now();
  const note = { id: newId(), title: uniqueTitle(title, notes.map((n) => n.title)), body, created: now, updated: now };
  await store().set({ [NOTE_PREFIX + note.id]: note, [NOTE_INDEX]: [...notes.map((n) => n.id), note.id] });
  return note;
}

/** Save body/title. Renaming rewrites [[Old]] links in every other note. Returns the saved note. */
export async function saveNote(note) {
  const prev = await getNote(note.id);
  const notes = await listNotes();
  let title = note.title.trim() || 'Untitled';
  if (!prev || normTitle(prev.title) !== normTitle(title)) {
    title = uniqueTitle(title, notes.filter((n) => n.id !== note.id).map((n) => n.title));
  }
  const saved = { ...prev, ...note, title, updated: Date.now() };
  const writes = { [NOTE_PREFIX + saved.id]: saved };
  if (!notes.some((n) => n.id === saved.id)) writes[NOTE_INDEX] = [...notes.map((n) => n.id), saved.id];
  if (prev && prev.title !== title) {
    for (const n of notes) {
      if (n.id === saved.id) continue;
      const body = renameLinks(n.body, prev.title, title);
      if (body !== n.body) writes[NOTE_PREFIX + n.id] = { ...n, body, updated: Date.now() };
    }
  }
  await store().set(writes);
  return saved;
}

export async function deleteNote(id) {
  const ids = (await listNotes()).map((n) => n.id).filter((x) => x !== id);
  await store().remove(NOTE_PREFIX + id);
  await store().set({ [NOTE_INDEX]: ids });
}

/** Import [{ title, body }]; titles that collide become "Title (2)". */
export async function importNotes(items) {
  const existing = await listNotes();
  const titles = existing.map((n) => n.title);
  const writes = {};
  const now = Date.now();
  for (const { title, body } of items) {
    const t = uniqueTitle(title, titles);
    titles.push(t);
    const note = { id: newId(), title: t, body, created: now, updated: now };
    writes[NOTE_PREFIX + note.id] = note;
  }
  const count = Object.keys(writes).length;
  writes[NOTE_INDEX] = [...existing.map((n) => n.id), ...Object.keys(writes).map((k) => k.slice(NOTE_PREFIX.length))];
  await store().set(writes);
  return count;
}

export async function getFeedCache(feedId) {
  return (await store().get('feed:' + feedId))['feed:' + feedId] || null;
}

/** Flatten the bookmark tree: [{ id, title, url, parentId, path }] (folders excluded). Pass a tree already fetched to reuse it. */
export async function flatBookmarks(tree) {
  const out = [];
  const walk = (node, path) => {
    if (node.url) out.push({ id: node.id, title: node.title || node.url, url: node.url, parentId: node.parentId, path: path.join(' / ') });
    // Firefox's storage roots (Toolbar, Menu, Other, Mobile) mean nothing to users: leave them out of paths.
    const isRoot = !node.parentId || node.parentId === 'root________';
    for (const c of node.children || []) walk(c, node.title && !isRoot ? [...path, node.title] : path);
  };
  for (const root of tree || await browser.bookmarks.getTree()) walk(root, []);
  return out;
}
