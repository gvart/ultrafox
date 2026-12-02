// ICS (iCalendar) parsing and recurrence expansion — the subset described in SPEC §4.5.
// Pure module: no DOM, no browser APIs. Times inside recurrence math are "naive" wall-clock
// values held in Date.UTC milliseconds; they become real instants only via toEpoch().

const DAY = 86400000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const SUPPORTED_RRULE_PARTS = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'WKST']);
const MAX_PERIODS = 20000;

/** Unfold, split and tokenise content lines into { name, params, value }. */
export function parseLines(text) {
  const unfolded = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const out = [];
  for (const raw of unfolded.split('\n')) {
    if (!raw.trim()) continue;
    let inQuote = false, colon = -1;
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      if (c === '"') inQuote = !inQuote;
      else if (c === ':' && !inQuote) { colon = i; break; }
    }
    if (colon < 0) continue;
    const head = raw.slice(0, colon).split(';');
    const params = {};
    for (const p of head.slice(1)) {
      const eq = p.indexOf('=');
      if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
    }
    out.push({ name: head[0].toUpperCase(), params, value: raw.slice(colon + 1) });
  }
  return out;
}

export function unescapeText(v) {
  return v.replace(/\\([nN\\;,])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** Parse a DATE or DATE-TIME value into a naive time plus how to interpret it. */
export function parseDateValue(value, params = {}) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  const naive = Date.UTC(+y, +mo - 1, +d, +(h || 0), +(mi || 0), +(s || 0));
  if (!h || params.VALUE === 'DATE') return { naive, allDay: true, tz: null };
  if (z) return { naive, allDay: false, tz: 'UTC' };
  return { naive, allDay: false, tz: params.TZID || null }; // null = floating (local)
}

const offsetCache = new Map();
function tzFormatter(tz) {
  if (!offsetCache.has(tz)) {
    offsetCache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
  }
  return offsetCache.get(tz);
}
function tzOffset(epoch, tz) {
  const parts = Object.fromEntries(tzFormatter(tz).formatToParts(new Date(epoch)).map((p) => [p.type, p.value]));
  const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUTC - epoch;
}

/** Convert a naive wall-clock time in `tz` to a real epoch. tz null = local, 'UTC' = UTC. */
export function toEpoch(naive, tz, allDay = false) {
  if (allDay || !tz) {
    const d = new Date(naive);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
  }
  if (tz === 'UTC') return naive;
  try {
    let guess = naive - tzOffset(naive, tz);
    guess = naive - tzOffset(guess, tz); // second pass settles DST edges
    return guess;
  } catch {
    return toEpoch(naive, null); // unknown TZID (e.g. Windows names): treat as local
  }
}

export function parseDuration(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return 0;
  const [, sign, w, d, h, mi, s] = m;
  const ms = ((+w || 0) * 7 * 86400 + (+d || 0) * 86400 + (+h || 0) * 3600 + (+mi || 0) * 60 + (+s || 0)) * 1000;
  return sign === '-' ? -ms : ms;
}

export function parseRRule(value) {
  const rule = {};
  for (const part of value.split(';')) {
    const [k, v] = part.split('=');
    if (k && v !== undefined) rule[k.toUpperCase()] = v;
  }
  const unsupported = Object.keys(rule).some((k) => !SUPPORTED_RRULE_PARTS.has(k))
    || !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(rule.FREQ);
  return {
    freq: rule.FREQ,
    interval: Math.max(1, +rule.INTERVAL || 1),
    count: rule.COUNT ? +rule.COUNT : null,
    until: rule.UNTIL ? parseDateValue(rule.UNTIL) : null,
    byDay: rule.BYDAY ? rule.BYDAY.split(',').map((d) => {
      const mm = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d.trim());
      return mm ? { n: mm[1] ? +mm[1] : 0, wd: WEEKDAYS.indexOf(mm[2]) } : null;
    }).filter(Boolean) : null,
    byMonthDay: rule.BYMONTHDAY ? rule.BYMONTHDAY.split(',').map(Number) : null,
    byMonth: rule.BYMONTH ? rule.BYMONTH.split(',').map(Number) : null,
    unsupported,
  };
}

/** Parse ICS text into VEVENT records (masters and RECURRENCE-ID overrides). */
export function parseICS(text) {
  const events = [];
  let cur = null, depth = 0;
  for (const { name, params, value } of parseLines(text)) {
    if (name === 'BEGIN') {
      if (value === 'VEVENT') { cur = { exdates: [] }; depth = 0; }
      else if (cur) depth++;
      continue;
    }
    if (name === 'END') {
      if (value === 'VEVENT' && cur) { if (cur.start) events.push(cur); cur = null; }
      else if (cur) depth--;
      continue;
    }
    if (!cur || depth > 0) continue; // skip VALARM etc.
    switch (name) {
      case 'UID': cur.uid = value; break;
      case 'SUMMARY': cur.title = unescapeText(value); break;
      case 'LOCATION': cur.location = unescapeText(value); break;
      case 'DESCRIPTION': cur.description = unescapeText(value); break;
      case 'URL': cur.url = value; break;
      case 'STATUS': cur.status = value.toUpperCase(); break;
      case 'DTSTART': cur.start = parseDateValue(value, params); break;
      case 'DTEND': cur.end = parseDateValue(value, params); break;
      case 'DURATION': cur.duration = parseDuration(value); break;
      case 'RRULE': cur.rrule = parseRRule(value); break;
      case 'RECURRENCE-ID': cur.recurrenceId = parseDateValue(value, params); break;
      case 'EXDATE':
        for (const v of value.split(',')) {
          const d = parseDateValue(v, params);
          if (d) cur.exdates.push(d);
        }
        break;
    }
  }
  return events;
}

// ── recurrence over naive times ──

function ymd(naive) {
  const d = new Date(naive);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay(), tod: naive % DAY };
}
const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Days of a month that match BYMONTHDAY / BYDAY (with nth-of-month ordinals). */
function monthCandidates(y, m, rule, startDay) {
  const dim = daysInMonth(y, m);
  let days = null;
  if (rule.byMonthDay) {
    days = rule.byMonthDay.map((n) => (n < 0 ? dim + 1 + n : n)).filter((n) => n >= 1 && n <= dim);
  }
  if (rule.byDay) {
    const set = new Set();
    for (const { n, wd } of rule.byDay) {
      const matches = [];
      for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, m, d)).getUTCDay() === wd) matches.push(d);
      if (n === 0) matches.forEach((d) => set.add(d));
      else {
        const pick = n > 0 ? matches[n - 1] : matches[matches.length + n];
        if (pick) set.add(pick);
      }
    }
    days = days ? days.filter((d) => set.has(d)) : [...set];
  }
  if (!days) days = startDay <= dim ? [startDay] : [];
  return days.sort((a, b) => a - b);
}

/** Yield naive start times of a recurring event, in order, from dtstart. */
function* recur(startNaive, rule) {
  const s = ymd(startNaive);
  const at = (y, m, d) => Date.UTC(y, m, d) + s.tod;
  const monthOk = (m) => !rule.byMonth || rule.byMonth.includes(m + 1);
  for (let p = 0; p < MAX_PERIODS; p++) {
    let cands = [];
    if (rule.freq === 'DAILY') {
      const t = startNaive + p * rule.interval * DAY;
      const c = ymd(t);
      const dayOk = (!rule.byDay || rule.byDay.some((b) => b.wd === c.wd))
        && (!rule.byMonthDay || monthCandidates(c.y, c.m, { byMonthDay: rule.byMonthDay }, c.d).includes(c.d));
      if (monthOk(c.m) && dayOk) cands = [t];
    } else if (rule.freq === 'WEEKLY') {
      const weekStart = startNaive - ((s.wd + 6) % 7) * DAY + p * rule.interval * 7 * DAY; // Monday
      const wds = rule.byDay ? rule.byDay.map((b) => b.wd) : [s.wd];
      cands = wds.map((wd) => weekStart + ((wd + 6) % 7) * DAY)
        .filter((t) => monthOk(ymd(t).m)).sort((a, b) => a - b);
    } else if (rule.freq === 'MONTHLY') {
      const total = s.m + p * rule.interval;
      const y = s.y + Math.floor(total / 12), m = total % 12;
      if (monthOk(m)) cands = monthCandidates(y, m, rule, s.d).map((d) => at(y, m, d));
    } else if (rule.freq === 'YEARLY') {
      const y = s.y + p * rule.interval;
      const months = rule.byMonth ? rule.byMonth.map((n) => n - 1) : [s.m];
      for (const m of months.sort((a, b) => a - b)) {
        const r = rule.byDay || rule.byMonthDay ? rule : { byMonthDay: [s.d] };
        cands.push(...monthCandidates(y, m, r, s.d).map((d) => at(y, m, d)));
      }
    } else return;
    for (const t of cands) if (t >= startNaive) yield t;
  }
}

/**
 * Expand parsed events into concrete occurrences overlapping [from, to) (epoch ms).
 * Each occurrence: { uid, title, location, description, url, start, end, allDay, unsupported }.
 */
export function expandEvents(events, from, to) {
  const overrides = new Map(); // uid -> Set(original epoch)
  const out = [];
  const push = (ev, startNaive, unsupported = false) => {
    const tz = ev.start.tz, allDay = ev.start.allDay;
    const start = toEpoch(startNaive, tz, allDay);
    let end;
    if (ev.end && allDay) end = toEpoch(startNaive + (ev.end.naive - ev.start.naive), null, true);
    else if (ev.end) end = start + (toEpoch(ev.end.naive, ev.end.tz) - toEpoch(ev.start.naive, tz));
    else if (ev.duration) end = start + ev.duration;
    else end = allDay ? toEpoch(startNaive + DAY, null, true) : start;
    if (end > from && start < to) {
      out.push({
        uid: ev.uid, title: ev.title || '(no title)', location: ev.location || '', description: ev.description || '',
        url: ev.url || '', start, end, allDay, unsupported,
      });
    }
  };

  for (const ev of events) {
    if (!ev.recurrenceId) continue;
    const orig = toEpoch(ev.recurrenceId.naive, ev.recurrenceId.tz ?? ev.start.tz, ev.recurrenceId.allDay);
    if (!overrides.has(ev.uid)) overrides.set(ev.uid, new Set());
    overrides.get(ev.uid).add(orig);
    if (ev.status !== 'CANCELLED') push(ev, ev.start.naive);
  }

  for (const ev of events) {
    if (ev.recurrenceId || ev.status === 'CANCELLED') continue;
    if (!ev.rrule) { push(ev, ev.start.naive); continue; }
    if (ev.rrule.unsupported) { push(ev, ev.start.naive, true); continue; }
    const tz = ev.start.tz, allDay = ev.start.allDay;
    const ex = new Set(ev.exdates.map((d) => toEpoch(d.naive, d.tz ?? tz, allDay || d.allDay)));
    const skip = overrides.get(ev.uid) || new Set();
    const until = ev.rrule.until ? toEpoch(ev.rrule.until.naive, ev.rrule.until.tz ?? tz, ev.rrule.until.allDay) : Infinity;
    let n = 0;
    for (const t of recur(ev.start.naive, ev.rrule)) {
      const epoch = toEpoch(t, tz, allDay);
      if (epoch > until || epoch >= to) break;
      if (ev.rrule.count !== null && n >= ev.rrule.count) break;
      n++;
      if (ex.has(epoch) || skip.has(epoch)) continue;
      push(ev, t);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}
