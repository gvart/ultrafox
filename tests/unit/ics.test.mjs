// Runs with TZ=Europe/Berlin (see package.json) so local-time handling is exercised.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseICS, expandEvents, toEpoch, parseDuration, parseLines } from '../../extension/lib/ics.js';

const fixture = (n) => readFileSync(new URL(`../fixtures/${n}`, import.meta.url), 'utf8');
const range = (a, b) => [new Date(a).getTime(), new Date(b).getTime()];
const iso = (ms) => new Date(ms).toISOString();

test('unfolds lines and keeps quoted colons in params', () => {
  const l = parseLines('SUMMARY:Hello wor\r\n ld\r\nX-FOO;BAR="a:b":val\r\n');
  assert.equal(l[0].value, 'Hello world');
  assert.deepEqual(l[1], { name: 'X-FOO', params: { BAR: 'a:b' }, value: 'val' });
});

test('TZID conversion respects DST', () => {
  // 09:30 Berlin in October (CEST, +2) and November (CET, +1)
  assert.equal(iso(toEpoch(Date.UTC(2026, 9, 5, 9, 30), 'Europe/Berlin')), '2026-10-05T07:30:00.000Z');
  assert.equal(iso(toEpoch(Date.UTC(2026, 10, 2, 9, 30), 'Europe/Berlin')), '2026-11-02T08:30:00.000Z');
  assert.equal(iso(toEpoch(Date.UTC(2026, 0, 1, 12), 'UTC')), '2026-01-01T12:00:00.000Z');
});

test('durations', () => {
  assert.equal(parseDuration('PT30M'), 30 * 60000);
  assert.equal(parseDuration('P1DT2H'), 26 * 3600000);
  assert.equal(parseDuration('-P0DT0H10M0S'), -600000);
});

test('google: weekly BYDAY with EXDATE, RECURRENCE-ID override, DST-correct times', () => {
  const ev = parseICS(fixture('google.ics'));
  const occ = expandEvents(ev, ...range('2026-10-05', '2026-10-12'));
  const standup = occ.filter((o) => o.uid === 'standup-123@google.com');
  assert.deepEqual(standup.map((o) => [o.title, iso(o.start)]), [
    ['Daily standup', '2026-10-05T07:30:00.000Z'],
    // Wed 7th excluded by EXDATE, Fri 9th moved by override
    ['Daily standup (moved)', '2026-10-09T10:00:00.000Z'],
  ]);
  assert.equal(standup[0].end - standup[0].start, 15 * 60000);
  assert.equal(standup[0].location, 'Room 4; 2nd floor');
  assert.match(standup[0].description, /meet\.google\.com.*\nAgenda, notes/s);

  // After DST ends the 09:30 Berlin standup is 08:30Z
  const nov = expandEvents(ev, ...range('2026-11-02', '2026-11-03')).filter((o) => o.uid.startsWith('standup'));
  assert.equal(iso(nov[0].start), '2026-11-02T08:30:00.000Z');
});

test('google: all-day multi-day event, folded title, cancelled events skipped', () => {
  const occ = expandEvents(parseICS(fixture('google.ics')), ...range('2026-12-01', '2027-01-01'));
  const xmas = occ.find((o) => o.uid === 'holiday-1@google.com');
  assert.equal(xmas.allDay, true);
  assert.equal(xmas.title, 'Christmas break with a very long title that Google folds across multiple content lines');
  assert.equal(xmas.start, new Date(2026, 11, 24).getTime());
  assert.equal(xmas.end, new Date(2026, 11, 27).getTime());
  assert.ok(occ.some((o) => o.title === 'Dentist'));
  assert.ok(!occ.some((o) => o.title === 'Cancelled thing'));
});

test('icloud: monthly nth weekday (3rd Monday) in New York time', () => {
  const occ = expandEvents(parseICS(fixture('icloud.ics')), ...range('2026-11-01', '2027-01-01'))
    .filter((o) => o.title === 'Book club');
  assert.deepEqual(occ.map((o) => iso(o.start)), ['2026-11-16T23:00:00.000Z', '2026-12-21T23:00:00.000Z']);
  assert.equal(occ[0].end - occ[0].start, 3600000);
});

test('icloud: yearly all-day birthday, BYMONTHDAY=-1 with COUNT', () => {
  const ev = parseICS(fixture('icloud.ics'));
  const bday = expandEvents(ev, ...range('2027-03-01', '2027-04-01')).filter((o) => o.title === 'Alex birthday');
  assert.equal(bday.length, 1);
  assert.equal(bday[0].start, new Date(2027, 2, 12).getTime());

  const pay = expandEvents(ev, ...range('2026-01-01', '2029-01-01')).filter((o) => o.title === 'Payday');
  assert.equal(pay.length, 24); // COUNT
  assert.equal(pay[1].start, new Date(2026, 1, 28).getTime()); // last day of Feb
  assert.equal(pay[23].start, new Date(2027, 11, 31).getTime());
});

test('unsupported rule shows first occurrence flagged, never dropped', () => {
  const occ = expandEvents(parseICS(fixture('icloud.ics')), ...range('2026-12-01', '2026-12-31'))
    .filter((o) => o.title === 'Last workday review');
  assert.equal(occ.length, 1);
  assert.equal(occ[0].unsupported, true);
  assert.equal(occ[0].end - occ[0].start, 30 * 60000);
});

test('floating DAILY with INTERVAL and UNTIL', () => {
  const occ = expandEvents(parseICS(fixture('icloud.ics')), ...range('2026-11-25', '2026-12-31'))
    .filter((o) => o.title.startsWith('Gym'));
  // Nov 1 + every 2 days: Nov 25, 27, 29, Dec 1, 3, 5 (UNTIL inclusive)
  assert.deepEqual(occ.map((o) => new Date(o.start).getDate()), [25, 27, 29, 1, 3, 5]);
  assert.equal(new Date(occ[0].start).getHours(), 7);
});
