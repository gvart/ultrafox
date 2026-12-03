// Calendar panel: month grid + 7-day agenda from cached ICS feeds.
import { expandEvents } from '../lib/ics.js';
import { getSettings, getFeedCache } from '../lib/store.js';
import { safeHref, findMeetingLink } from '../lib/url.js';

const DAY = 86400000;
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function initCalendar() {
  const $ = (id) => document.getElementById(id);
  let month = startOfDay(new Date()); month.setDate(1);
  let selected = startOfDay(new Date());
  let occurrences = []; // expanded for the visible window
  let feeds = [];
  let parsed = [];      // [{ feed, events }]

  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
  const monthFmt = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
  const dowFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short' });

  async function load(settings) {
    // Build into locals and assign at the end: overlapping loads (several storage changes at once) must not
    // push into the same array, or every event shows twice.
    const { feeds: nextFeeds } = settings || await getSettings();
    const caches = await Promise.all(nextFeeds.map((feed) => getFeedCache(feed.id)));
    const nextParsed = [];
    const errors = [];
    nextFeeds.forEach((feed, i) => {
      const cache = caches[i];
      if (cache?.error) errors.push(`${feed.name}: ${cache.error}`);
      nextParsed.push({ feed, events: cache?.events || [] });
    });
    feeds = nextFeeds;
    parsed = nextParsed;
    $('cal-warning').hidden = !errors.length;
    $('cal-warning').title = errors.length ? `Couldn’t refresh:\n${errors.join('\n')}\nShowing the last good copy.` : '';
    $('cal-empty').hidden = feeds.length > 0;
    expand();
    render();
  }

  function expand() {
    // Window: the visible month grid (6 weeks) plus the next 7 days from today.
    const gridStart = addDays(month, -((month.getDay() + 6) % 7));
    const from = Math.min(gridStart.getTime(), startOfDay(new Date()).getTime());
    const to = Math.max(addDays(gridStart, 42).getTime(), addDays(startOfDay(new Date()), 8).getTime());
    occurrences = parsed.flatMap(({ feed, events }) => expandEvents(events, from, to).map((o) => ({ ...o, color: feed.color, feed: feed.name })));
  }

  const eventsOn = (day) => {
    const s = day.getTime(), e = s + DAY;
    return occurrences.filter((o) => o.start < e && (o.end > s || (o.end === o.start && o.start >= s)));
  };

  function renderGrid() {
    $('cal-title').textContent = monthFmt.format(month);
    const grid = $('cal-grid');
    grid.replaceChildren();
    const monday = new Date(2024, 0, 1); // a Monday
    for (let i = 0; i < 7; i++) {
      const d = document.createElement('div'); d.className = 'dow'; d.textContent = dowFmt.format(addDays(monday, i)); grid.append(d);
    }
    const start = addDays(month, -((month.getDay() + 6) % 7));
    const today = startOfDay(new Date());
    const daysShown = Math.ceil((((month.getDay() + 6) % 7) + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7) * 7;
    for (let i = 0; i < daysShown; i++) {
      const day = addDays(start, i);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'day' + (day.getMonth() !== month.getMonth() ? ' other' : '') + (sameDay(day, today) ? ' today' : '');
      b.setAttribute('aria-selected', String(sameDay(day, selected)));
      const evs = eventsOn(day);
      const feedsOn = [...new Set(evs.map((o) => o.feed))];
      const label = `${dayFmt.format(day)}: ${evs.length ? `${evs.length} event${evs.length === 1 ? '' : 's'} (${feedsOn.join(', ')})` : 'no events'}`;
      b.setAttribute('aria-label', label);
      b.title = label;
      const n = document.createElement('span'); n.textContent = String(day.getDate());
      const dots = document.createElement('span'); dots.className = 'dots';
      const colors = [...new Set(evs.map((o) => o.color))].slice(0, 3);
      for (const c of colors) { const dot = document.createElement('i'); dot.style.setProperty('--c', c); dots.append(dot); }
      b.append(n, dots);
      b.addEventListener('click', () => { selected = day; render(); });
      grid.append(b);
    }
  }

  function eventRow(o, day) {
    const li = document.createElement('li');
    li.className = 'ev';
    li.style.setProperty('--c', o.color);
    const bar = document.createElement('span'); bar.className = 'bar';
    const when = document.createElement('span'); when.className = 'when';
    when.textContent = o.allDay || (o.start < day.getTime() && o.end > day.getTime() + DAY) ? 'All day' : timeFmt.format(o.start);
    const what = document.createElement('span'); what.className = 'what';
    const b = document.createElement('b'); b.textContent = o.title;
    if (o.unsupported) { const u = document.createElement('span'); u.className = 'unsupported'; u.textContent = '↻?'; u.title = 'Repeats with a rule UltraFox can’t expand yet; only the first date is shown.'; b.append(u); }
    what.append(b);
    const sub = [o.location, o.feed].filter(Boolean).join(' · ');
    if (sub) { const s = document.createElement('small'); s.textContent = sub; what.append(s); }
    const meet = safeHref(findMeetingLink(`${o.location} ${o.description} ${o.url}`) || '');
    if (meet) {
      const a = document.createElement('a'); a.className = 'join'; a.href = meet; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = 'Join call';
      what.append(a);
    }
    li.append(bar, when, what);
    return li;
  }

  function renderAgenda() {
    const list = $('agenda');
    list.replaceChildren();
    const today = startOfDay(new Date());
    const fromSelected = !sameDay(selected, today);
    const days = fromSelected ? [selected] : Array.from({ length: 7 }, (_, i) => addDays(today, i));
    $('agenda-title').textContent = fromSelected ? dayFmt.format(selected) : 'Next 7 days';
    $('feed-legend').replaceChildren(...(feeds.length > 1 ? feeds : []).map((f) => {
      const s = document.createElement('span'); const i = document.createElement('i');
      i.style.setProperty('--c', f.color); s.append(i, f.name); return s;
    }));
    if (!feeds.length) return;
    let any = false;
    for (const day of days) {
      const evs = eventsOn(day).filter((o) => fromSelected || o.end > Date.now() || o.allDay);
      const isToday = sameDay(day, today);
      if (!evs.length && !(isToday && !fromSelected && eventsOn(day).length)) continue;
      any = true;
      const label = document.createElement('li'); label.className = 'day-label';
      label.textContent = sameDay(day, today) ? 'Today' : sameDay(day, addDays(today, 1)) ? 'Tomorrow' : dayFmt.format(day);
      list.append(label);
      if (!evs.length) { const li = document.createElement('li'); li.className = 'none'; li.textContent = 'All done'; list.append(li); }
      for (const o of evs.sort((a, b) => (b.allDay - a.allDay) || a.start - b.start)) list.append(eventRow(o, day));
    }
    if (!any) { const li = document.createElement('li'); li.className = 'none'; li.textContent = fromSelected ? 'Nothing scheduled.' : 'Nothing in the next 7 days.'; list.append(li); }
  }

  function render() {
    const now = new Date();
    $('cal-today').hidden = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth() && sameDay(selected, startOfDay(now));
    renderGrid(); renderAgenda();
  }
  $('cal-today').addEventListener('click', () => { const t = new Date(); month = new Date(t.getFullYear(), t.getMonth(), 1); selected = startOfDay(t); expand(); render(); });

  $('cal-prev').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); expand(); render(); });
  $('cal-next').addEventListener('click', () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); expand(); render(); });
  browser.storage.onChanged.addListener((changes) => {
    if (changes.settings || Object.keys(changes).some((k) => k.startsWith('feed:'))) load();
  });
  // Keep "today" right across midnight and drop past events from the agenda.
  setInterval(() => { expand(); render(); }, 5 * 60000);

  return { load };
}
