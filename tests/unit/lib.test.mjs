import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractLinks, buildLinkIndex, renameLinks, uniqueTitle } from '../../extension/lib/wikilinks.js';
import { parseMarkdown, parseInline, toPlainText } from '../../extension/lib/markdown.js';
import { fuzzyMatch, rankItems, parseQuery } from '../../extension/lib/fuzzy.js';
import { createZip, crc32, safeFileName } from '../../extension/lib/zip.js';
import { safeHref, findMeetingLink } from '../../extension/lib/url.js';

test('wikilinks: extract, alias, ignore code', () => {
  const body = 'See [[Alpha]] and [[Beta|the beta]].\n`[[NotALink]]`\n```\n[[AlsoNot]]\n```\n[[ Gamma ]]';
  assert.deepEqual(extractLinks(body).map((l) => [l.target, l.alias]), [['Alpha', null], ['Beta', 'the beta'], ['Gamma', null]]);
});

test('wikilinks: resolve note before bookmark, backlinks with snippet', () => {
  const notes = [
    { id: 'a', title: 'Alpha', body: 'Links to [[beta]] and [[MDN]] and [[Nowhere]].' },
    { id: 'b', title: 'Beta', body: 'Back to [[Alpha]]. And [[Alpha]] again.' },
  ];
  const idx = buildLinkIndex(notes, [{ id: 'bm1', title: 'MDN', url: 'https://developer.mozilla.org' }, { id: 'bm2', title: 'Beta', url: 'https://x' }]);
  assert.deepEqual(idx.resolve('BETA'), { kind: 'note', id: 'b' });
  assert.deepEqual(idx.resolve('mdn'), { kind: 'bookmark', id: 'bm1' });
  assert.equal(idx.resolve('Nowhere'), null);
  assert.deepEqual(idx.backlinks('a').map((b) => b.from), ['b']); // deduped
  assert.match(idx.backlinks('b')[0].snippet, /Links to \[\[beta\]\]/);
});

test('wikilinks: rename keeps alias, unique titles', () => {
  assert.equal(renameLinks('x [[old]] y [[Old|alias]] [[Other]]', 'Old', 'New'), 'x [[New]] y [[New|alias]] [[Other]]');
  assert.equal(uniqueTitle('Note', ['note', 'Note (2)']), 'Note (3)');
  assert.equal(uniqueTitle('Fresh', ['note']), 'Fresh');
});

test('markdown: blocks', () => {
  const ast = parseMarkdown('# Title\n\nPara **bold** and *em*.\n\n- [ ] todo\n- [x] done\n\n1. one\n2. two\n\n> quote\n\n```js\nconst a = "<b>";\n```\n---');
  assert.deepEqual(ast.map((b) => b.type), ['heading', 'paragraph', 'list', 'list', 'quote', 'code', 'hr']);
  assert.deepEqual(ast[2].items.map((i) => i.checked), [false, true]);
  assert.equal(ast[3].ordered, true);
  assert.equal(ast[5].text, 'const a = "<b>";');
  assert.equal(ast[5].lang, 'js');
});

test('markdown: inline incl. wikilinks, links, escapes; raw HTML stays text', () => {
  const inl = parseInline('a [[Note|alias]] [site](https://x.org) `code` \\*not em\\* <img src=x onerror=alert(1)>');
  const types = inl.map((n) => n.type);
  assert.ok(types.includes('wikilink') && types.includes('link') && types.includes('code'));
  assert.deepEqual(inl.find((n) => n.type === 'wikilink'), { type: 'wikilink', target: 'Note', alias: 'alias' });
  const text = inl.filter((n) => n.type === 'text').map((n) => n.text).join('');
  assert.match(text, /\*not em\*/);
  assert.match(text, /<img src=x onerror=alert\(1\)>/); // rendered later via textContent
  assert.equal(toPlainText('# Hi [[A|b]] **c**'), 'Hi b c');
});

test('fuzzy: substring beats scattered, prefix beats middle, no match = -1', () => {
  assert.ok(fuzzyMatch('git', 'GitHub').score > fuzzyMatch('git', 'Digital things').score);
  assert.ok(fuzzyMatch('gh', 'GitHub').score > 0);
  assert.equal(fuzzyMatch('xyz', 'GitHub').score, -1);
  assert.deepEqual(fuzzyMatch('hub', 'GitHub').positions, [3, 4, 5]);
  assert.ok(fuzzyMatch('mozilla docs', 'Docs - Mozilla Developer').score > 0);
});

test('rank: source weights, dedupe history behind tabs, limit', () => {
  const items = [
    { kind: 'history', title: 'GitHub', url: 'https://github.com/' },
    { kind: 'tab', title: 'GitHub', url: 'https://github.com/' },
    { kind: 'bookmark', title: 'GitHub Docs', url: 'https://docs.github.com/' },
    { kind: 'note', title: 'Gift ideas' },
    { kind: 'web', title: 'Search the web for "git"' },
  ];
  const r = rankItems('git', items, { limit: 10 });
  assert.equal(r[0].kind, 'tab');
  assert.ok(!r.some((x) => x.kind === 'history')); // same URL as the tab
  assert.equal(r.at(-1).kind, 'web');
  assert.deepEqual(parseQuery('b: foo'), { kinds: ['bookmark'], q: 'foo' });
  assert.deepEqual(parseQuery('> new'), { kinds: ['action'], q: 'new' });
  assert.deepEqual(parseQuery('bar: x'), { kinds: null, q: 'bar: x' });
});

test('zip: valid structure and crc', () => {
  assert.equal(crc32(new TextEncoder().encode('hello')), 0x3610a686);
  const z = createZip([{ name: 'A.md', text: '# A' }, { name: 'Ünï.md', text: 'x' }]);
  const dv = new DataView(z.buffer);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  assert.equal(dv.getUint32(z.length - 22, true), 0x06054b50);
  assert.equal(dv.getUint16(z.length - 22 + 10, true), 2);
  assert.equal(safeFileName('a/b:c?'), 'a-b-c-');
  assert.equal(safeFileName('...'), 'Untitled');
});

test('url safety', () => {
  assert.equal(safeHref('javascript:alert(1)'), null);
  assert.equal(safeHref('data:text/html,x'), null);
  assert.equal(safeHref('https://a.b/c'), 'https://a.b/c');
  assert.equal(safeHref('not a url'), null);
  assert.equal(findMeetingLink('Join: https://meet.google.com/abc-defg-hij\nAgenda'), 'https://meet.google.com/abc-defg-hij');
});

import { noteExcerpt, inlineSegments } from '../../extension/lib/markdown.js';
test('excerpts and snippet segments carry no markup', () => {
  assert.equal(noteExcerpt('# Welcome\n\nYour **calm** home. See [[Ideas|my ideas]].'), 'Your calm home. See my ideas.');
  assert.deepEqual(inlineSegments('…see [[Welcome]] and **[[B|bee]]**'), [{ text: '…see ' }, { text: 'Welcome', link: 'Welcome' }, { text: ' and ' }, { text: 'bee', link: 'B' }]);
});

import { snippetAround } from '../../extension/lib/wikilinks.js';
test('snippets never cut through a wikilink', () => {
  const body = 'Flights in March. Guide: [[Lisbon guide]], routes via [[Rome2Rio]]. Back to [[Welcome]].';
  const at = body.indexOf('[[Welcome]]');
  const snip = snippetAround(body, at, 11, 30);
  assert.ok(!/^…?[^\[]*\]\]/.test(snip), snip);
  assert.match(snip, /\[\[Rome2Rio\]\]/);
});

test('backlink snippets drop list, task and quote markers', () => {
  assert.equal(snippetAround('- [ ] Plan the [[Lisbon trip]]', 16, 16), 'Plan the [[Lisbon trip]]');
  assert.equal(snippetAround('> see [[Welcome]]', 6, 11), 'see [[Welcome]]');
});

test('e: prefix scopes Spotlight to calendar events', () => {
  assert.deepEqual(parseQuery('e: standup'), { kinds: ['event'], q: 'standup' });
});

import { shortHost } from '../../extension/lib/url.js';
test('shortHost keeps the readable registrable part', () => {
  assert.equal(shortHost('https://developer.mozilla.org/x'), 'mozilla.org');
  assert.equal(shortHost('https://news.ycombinator.com/'), 'ycombinator.com');
  assert.equal(shortHost('https://www.bbc.co.uk/'), 'bbc.co.uk');
  assert.equal(shortHost('http://127.0.0.1:8765/a'), '127.0.0.1');
});

test('toPlainText drops task checkboxes', () => {
  assert.equal(toPlainText('- [ ] Plan the [[Lisbon trip]]\n- [x] Install the theme'), 'Plan the Lisbon trip · Install the theme');
});

import { browserTheme, mix, INSTALL_COMMAND } from '../../extension/lib/browser-theme.js';
test('browserTheme follows wallpaper, accent and OS scheme', () => {
  const light = browserTheme({ wallpaper: 'dusk', accent: '#ff3366' }, false);
  const dark = browserTheme({ wallpaper: 'dusk', accent: '#ff3366' }, true);
  assert.equal(light.colors.frame, '#f6e9f2');
  assert.equal(dark.colors.frame, '#15111a');
  assert.equal(light.colors.tab_line, '#ff3366');
  assert.deepEqual(light.properties, { color_scheme: 'system', content_color_scheme: 'system' });
  // Unknown wallpaper and a bad accent fall back to safe values.
  const odd = browserTheme({ wallpaper: 'custom', accent: 'javascript:1' }, false);
  assert.equal(odd.colors.tab_line, '#7c9cff');
  for (const v of Object.values(dark.colors)) assert.match(v, /^#[0-9a-f]{6}$/);
});
test('mix and install command', () => {
  assert.equal(mix('#000000', '#ffffff', 0.5), '#808080');
  assert.match(INSTALL_COMMAND, /^curl -fsSL https:\/\/raw\.githubusercontent\.com\/gvart\/ultrafox\/main\/scripts\/install\.sh \| bash$/);
});

import { INSTALL_COMMAND_POWERSHELL, installFor, MENU_GROUPS } from '../../extension/lib/browser-theme.js';
import { readFileSync } from 'node:fs';
test('install command follows the OS', () => {
  assert.match(INSTALL_COMMAND_POWERSHELL, /^irm https:\/\/raw\.githubusercontent\.com\/gvart\/ultrafox\/main\/scripts\/install\.ps1 \| iex$/);
  assert.deepEqual(installFor('win'), { command: INSTALL_COMMAND_POWERSHELL, shell: 'PowerShell' });
  assert.deepEqual(installFor('mac'), { command: INSTALL_COMMAND, shell: 'Terminal' });
  assert.equal(installFor('linux').command, INSTALL_COMMAND);
});
test('Settings lists exactly the menu prefs the theme reads', () => {
  const css = readFileSync(new URL('../../theme/userChrome.css', import.meta.url), 'utf8');
  const inCss = new Set(css.match(/ultrafox\.menu\.[a-z]+/g));
  assert.deepEqual(new Set(MENU_GROUPS.map((g) => g.pref)), inCss);
});
