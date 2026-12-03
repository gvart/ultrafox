import { test } from 'node:test';
import assert from 'node:assert/strict';

// In-memory storage.local that counts full reads.
const data = {};
let fullReads = 0;
const clone = (v) => structuredClone(v);
globalThis.browser = { storage: { local: {
  async get(keys) {
    if (keys === null) { fullReads++; return clone(data); }
    const out = {};
    for (const k of [].concat(keys)) if (k in data) out[k] = clone(data[k]);
    return out;
  },
  async set(obj) { Object.assign(data, clone(obj)); },
  async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
} } };
const { listNotes, createNote, saveNote, deleteNote, importNotes, syncNoteIndex, NOTE_INDEX } = await import('../../extension/lib/store.js');

test('notes index: built once from a full scan, then notes are listed without reading everything', async () => {
  data['note:a'] = { id: 'a', title: 'A', body: '', created: 1, updated: 1 };
  data.favicons = { 'big.example': { icon: 'data:image/png;base64,' + 'A'.repeat(1000), t: 1 } };
  assert.deepEqual((await listNotes()).map((n) => n.id), ['a']);
  assert.equal(fullReads, 1);
  assert.deepEqual(data[NOTE_INDEX], ['a']);
  await listNotes();
  assert.equal(fullReads, 1);
});

test('notes index: create, import, save and delete keep it in step', async () => {
  const b = await createNote('B');
  assert.deepEqual(data[NOTE_INDEX], ['a', b.id]);
  await importNotes([{ title: 'C', body: 'c' }]);
  const titles = (await listNotes()).map((n) => n.title).sort();
  assert.deepEqual(titles, ['A', 'B', 'C']);
  await saveNote({ id: b.id, title: 'B2', body: 'x' });
  assert.equal(data[NOTE_INDEX].length, 3);
  await deleteNote(b.id);
  assert.ok(!data[NOTE_INDEX].includes(b.id));
  assert.deepEqual((await listNotes()).map((n) => n.title).sort(), ['A', 'C']);
  assert.equal(fullReads, 1);
});

test('notes index: notes written behind its back (backup restore) are picked up from the change; stale ids drop out', async () => {
  data['note:r'] = { id: 'r', title: 'Restored', body: '', created: 5, updated: 5 };
  assert.ok(!(await listNotes()).some((n) => n.id === 'r'));
  await syncNoteIndex({ 'note:r': { newValue: data['note:r'] }, settings: { newValue: {} } });
  assert.ok((await listNotes()).some((n) => n.id === 'r'));
  delete data['note:a'];
  assert.ok(!(await listNotes()).some((n) => n.id === 'a'));
  await syncNoteIndex({ 'note:a': { oldValue: {} } });
  assert.ok(!data[NOTE_INDEX].includes('a'));
});

test('notes index: two pages creating notes at once — the stale index write is repaired', async () => {
  const before = [...data[NOTE_INDEX]];
  // both pages read the index, then B writes first and A overwrites it from its stale read
  data['note:b2'] = { id: 'b2', title: 'B2', body: '', created: 6, updated: 6 };
  data[NOTE_INDEX] = [...before, 'b2'];
  await syncNoteIndex({ 'note:b2': { newValue: data['note:b2'] }, [NOTE_INDEX]: { oldValue: before, newValue: data[NOTE_INDEX] } });
  const old = data[NOTE_INDEX];
  data['note:a2'] = { id: 'a2', title: 'A2', body: '', created: 7, updated: 7 };
  data[NOTE_INDEX] = [...before, 'a2'];
  await syncNoteIndex({ 'note:a2': { newValue: data['note:a2'] }, [NOTE_INDEX]: { oldValue: old, newValue: data[NOTE_INDEX] } });
  const ids = (await listNotes()).map((n) => n.id);
  assert.ok(ids.includes('a2') && ids.includes('b2'), ids.join());
  // a delete (note removed, then the index without it) doesn't bring the id back
  delete data['note:a2'];
  await syncNoteIndex({ 'note:a2': { oldValue: {} } });
  const prev = data[NOTE_INDEX];
  data[NOTE_INDEX] = prev.filter((id) => id !== 'a2');
  await syncNoteIndex({ [NOTE_INDEX]: { oldValue: prev, newValue: data[NOTE_INDEX] } });
  assert.ok(!data[NOTE_INDEX].includes('a2'));
});
