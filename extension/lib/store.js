// Storage layer over browser.storage.local. Keys:
//   note:<id>  → { id, title, body, created, updated }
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
  const all = await store().get(null);
  return Object.entries(all)
    .filter(([k]) => k.startsWith(NOTE_PREFIX))
    .map(([, v]) => v)
    .sort((a, b) => b.updated - a.updated);
}

export async function getNote(id) {
  return (await store().get(NOTE_PREFIX + id))[NOTE_PREFIX + id] || null;
}

/** Create a note with a unique title. */
export async function createNote(title = 'Untitled', body = '') {
  const notes = await listNotes();
  const now = Date.now();
  const note = { id: newId(), title: uniqueTitle(title, notes.map((n) => n.title)), body, created: now, updated: now };
  await store().set({ [NOTE_PREFIX + note.id]: note });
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
  await store().remove(NOTE_PREFIX + id);
}

/** Import [{ title, body }]; titles that collide become "Title (2)". */
export async function importNotes(items) {
  const titles = (await listNotes()).map((n) => n.title);
  const writes = {};
  const now = Date.now();
  for (const { title, body } of items) {
    const t = uniqueTitle(title, titles);
    titles.push(t);
    const note = { id: newId(), title: t, body, created: now, updated: now };
    writes[NOTE_PREFIX + note.id] = note;
  }
  await store().set(writes);
  return Object.keys(writes).length;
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
