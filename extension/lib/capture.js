// Capture to Inbox: build a Markdown entry for a page, link or selection and put it at the top
// of a note body. Pure module (see SPEC §5.1).
import { safeHref } from './url.js';

export const INBOX_TITLE = 'Inbox';
export const MAX_QUOTE = 2000;
const MAX_TITLE = 200;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "3 Dec 14:05", with the year only when it isn't the current one (fixed English month names, local time). */
export function formatStamp(d, now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const year = d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${year} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Backslash-escape what parseInline reads as markup, so page text never becomes [[links]] or emphasis.
// Bare URLs stay as they are: the parser autolinks them and would keep the backslashes.
const escapeInline = (s) => s.split(/(https?:\/\/[^\s<>]+)/).map((part, i) => (i % 2 ? part : part.replace(/[\\`*_[\]~]/g, '\\$&'))).join('');

/**
 * One Inbox entry:
 *   - [Page title](https://url) · 3 Dec 14:05
 *   > selected text
 * `date` is a Date. Each line of the selection becomes its own quoted paragraph.
 */
export function buildEntry({ url = '', title = '', selection = '', date }) {
  const href = safeHref(url);
  // The link rule stops at the first "]" even when escaped, so brackets in titles become parentheses.
  // Inside link text a URL would autolink again, so linked titles drop the scheme ("x.org/a_b").
  let name = title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) || url;
  if (href) name = name.replace(/\bhttps?:\/\//g, '');
  name = escapeInline(name.replace(/\[/g, '(').replace(/\]/g, ')'));
  const head = href
    ? `[${name}](${href.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20')})`
    : `${name}${url && name !== escapeInline(url) ? ` · \`${url.replace(/`/g, '')}\`` : ''}`; // about:, moz-extension: … don't render as links
  const lines = [`- ${head} · ${formatStamp(date)}`];

  let text = selection.replace(/\r\n?/g, '\n').trim();
  if (text.length > MAX_QUOTE) text = text.slice(0, MAX_QUOTE).trimEnd() + '…';
  const paras = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)
    // Escape markers that would turn a quoted line into a heading, nested quote or list.
    .map((l) => escapeInline(l).replace(/^([#>-])/, '\\$1'));
  if (paras.length) lines.push(paras.map((p) => `> ${p}`).join('\n>\n'));
  return lines.join('\n');
}

/**
 * Insert an entry at the top of a body: under the first line if that is a heading, else first.
 * Only the top changes, so it merges cleanly with typing further down (see lib/merge.js).
 */
export function insertEntry(body, entry) {
  const m = /^\s*#{1,6}[ \t][^\n]*(\n|$)/.exec(body);
  const head = m ? m[0].trim() + '\n\n' : '';
  const rest = body.slice(m ? m[0].length : 0).replace(/^(\s*\n)+/, '');
  return head + entry + '\n' + (rest.trim() ? '\n' + rest : '');
}
