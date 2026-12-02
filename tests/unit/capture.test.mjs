import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEntry, insertEntry, formatStamp, MAX_QUOTE } from '../../extension/lib/capture.js';
import { parseMarkdown, toPlainText } from '../../extension/lib/markdown.js';
import { extractLinks } from '../../extension/lib/wikilinks.js';

const date = new Date(new Date().getFullYear(), 11, 3, 14, 5);
const links = (nodes) => nodes.flatMap((n) => [...(n.type === 'link' || n.type === 'wikilink' ? [n] : []), ...links(n.children || [])]);
const text = (nodes) => nodes.map((n) => n.text ?? text(n.children || [])).join('');

test('capture: stamp and plain page entry', () => {
  assert.equal(formatStamp(date), '3 Dec 14:05');
  assert.equal(formatStamp(new Date(2025, 0, 9, 8, 0), new Date(2026, 5, 1)), '9 Jan 2025 08:00');
  assert.equal(buildEntry({ url: 'https://example.com/a', title: '  Example\n page ', date }),
    '- [Example page](https://example.com/a) · 3 Dec 14:05');
  assert.equal(buildEntry({ url: 'https://example.com/', title: '', date }),
    '- [example.com/](https://example.com/) · 3 Dec 14:05');
});

test('capture: URLs in link text and quotes are not mangled by escapes', () => {
  const titled = parseMarkdown(buildEntry({ url: 'https://x.org/a_b', title: 'https://x.org/a_b', date }));
  const found = links(titled[0].items[0].children);
  assert.deepEqual(found.map((l) => [l.href, text(l.children)]), [['https://x.org/a_b', 'x.org/a_b']]);
  const quoted = parseMarkdown(buildEntry({ url: 'https://x.org', title: 'T', selection: 'see https://x.org/a_b and snake_case', date }));
  assert.deepEqual(links(quoted[1].children).map((l) => l.href), ['https://x.org/a_b']);
  assert.equal(text(quoted[1].children), 'see https://x.org/a_b and snake_case');
});

test('capture: ] ) [[ ]] and emphasis in titles and urls survive the parser as one link', () => {
  const entry = buildEntry({ url: 'https://en.wikipedia.org/wiki/Fox_(disambiguation) x', title: 'A [[b]] c] (d) snake_case_name *x*', date });
  const [list] = parseMarkdown(entry);
  const found = links(list.items[0].children);
  assert.equal(found.length, 1);
  assert.equal(found[0].type, 'link');
  assert.equal(found[0].href, 'https://en.wikipedia.org/wiki/Fox_%28disambiguation%29%20x');
  assert.equal(text(found[0].children), 'A ((b)) c) (d) snake_case_name *x*');
  assert.deepEqual(extractLinks(entry), []);
});

test('capture: selection becomes quote paragraphs, escaped, line breaks kept', () => {
  const entry = buildEntry({ url: 'https://x.org', title: 'X', selection: '  # One [[Two]]\r\n\n\n- three_four_five  \n> five ', date });
  assert.equal(entry, '- [X](https://x.org/) · 3 Dec 14:05\n> \\# One \\[\\[Two\\]\\]\n>\n> \\- three\\_four\\_five\n>\n> \\> five');
  const ast = parseMarkdown(entry);
  assert.deepEqual(ast.map((b) => b.type), ['list', 'quote']);
  assert.deepEqual(ast[1].children.map((b) => [b.type, text(b.children)]),
    [['paragraph', '# One [[Two]]'], ['paragraph', '- three_four_five'], ['paragraph', '> five']]);
  assert.deepEqual(extractLinks(entry), []);
});

test('capture: plain-text snippets show escaped characters without backslashes', () => {
  assert.equal(toPlainText('a \\*b\\* snake\\_case \\[x\\] \\# \\\\ *em* `c`'), 'a *b* snake_case [x] # \\ em c');
  const entry = buildEntry({ url: 'https://x.org', title: 'Fox [draft] *1*', selection: 'snake_case and *stars*', date });
  assert.equal(toPlainText(entry), 'Fox (draft) *1* · 3 Dec 14:05 · snake_case and *stars*');
});

test('capture: long selections are capped', () => {
  const entry = buildEntry({ url: 'https://x.org', title: 'X', selection: 'a'.repeat(MAX_QUOTE + 500), date });
  const quote = entry.split('\n')[1];
  assert.equal(quote, `> ${'a'.repeat(MAX_QUOTE)}…`);
});

test('capture: privileged pages are written without a link', () => {
  assert.equal(buildEntry({ url: 'about:config', title: 'Advanced Preferences', date }), '- Advanced Preferences · `about:config` · 3 Dec 14:05');
  assert.equal(buildEntry({ url: 'about:blank', title: '', date }), '- about:blank · 3 Dec 14:05');
});

test('capture: insert into empty note, under a heading, newest first', () => {
  const a = '- [A](https://a.org) · 1 Dec 09:00';
  const b = '- [B](https://b.org) · 2 Dec 10:00\n> quote';
  assert.equal(insertEntry('', a), `${a}\n`);
  assert.equal(insertEntry(insertEntry('', a), b), `${b}\n\n${a}\n`);
  assert.equal(insertEntry('\n# Inbox\nolder line\n', a), `# Inbox\n\n${a}\n\nolder line\n`);
  assert.equal(insertEntry('# Inbox', a), `# Inbox\n\n${a}\n`);
  assert.equal(insertEntry('Not a heading\n', a), `${a}\n\nNot a heading\n`);
  // Entries stay separate blocks: list, quote, list.
  assert.deepEqual(parseMarkdown(insertEntry(insertEntry('', a), b)).map((x) => x.type), ['list', 'quote', 'list']);
});
