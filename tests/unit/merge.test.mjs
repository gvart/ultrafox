import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeEdits } from '../../extension/lib/merge.js';
import { insertEntry } from '../../extension/lib/capture.js';

const base = '# Inbox\n\n- [A](https://a.org) · 1 Dec 09:00\n\nmy notes\n';
const captured = insertEntry(base, '- [B](https://b.org) · 2 Dec 10:00\n> quote');

test('merge: trivial cases', () => {
  assert.equal(mergeEdits(base, base, captured), captured);
  assert.equal(mergeEdits(base, captured, base), captured);
  assert.equal(mergeEdits(base, captured, captured), captured);
});

test('merge: a capture on top and typing further down both survive', () => {
  const mine = base.replace('my notes', 'my notes, more typed');
  assert.equal(mergeEdits(base, mine, captured), captured.replace('my notes', 'my notes, more typed'));
  const appended = base + 'new last line\n';
  assert.equal(mergeEdits(base, appended, captured), captured + 'new last line\n');
});

test('merge: a capture leaves the end alone, so typing on the last line stays on it', () => {
  const b = '- [A](https://a.org) · 1 Dec 09:00\ntyped';
  const out = mergeEdits(b, b + ' and more', insertEntry(b, '- [B](https://b.org) · 2 Dec 10:00'));
  assert.equal(out, '- [B](https://b.org) · 2 Dec 10:00\n\n- [A](https://a.org) · 1 Dec 09:00\ntyped and more');
});

test('merge: typing at the very spot of the insert keeps both', () => {
  const mine = base.replace('# Inbox\n\n', '# Inbox\n\ntyped first\n');
  const out = mergeEdits(base, mine, captured);
  assert.match(out, /typed first/);
  assert.match(out, /\[B\]\(https:\/\/b\.org\)/);
  assert.match(out, /> quote/);
});

test('merge: overlapping edits keep mine and put their new lines back on top', () => {
  const mine = 'rewritten everything\n';
  const theirs = 'NEW LINE\n' + base.replace('my notes', 'their notes');
  assert.equal(mergeEdits(base, mine, theirs), 'NEW LINE\ntheir notes\n\nrewritten everything\n');
});
