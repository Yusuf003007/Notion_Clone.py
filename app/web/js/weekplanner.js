// Weekly planner: the Calendar page. Reads the same /api/calendar records as the other calendar
// views, so an event date changed anywhere in Potion shows up here after the next load.
import { h, menu, notify } from './ui.js';
import { request, emit } from './api.js';
import { createMeetingNote } from './special.js';
import { createPlannerTask } from './plannertask.js';
import { dayKey, addDays, weekStart, lastDays, daysBetween, parseDay } from './habits_stats.js';

const PALETTE = ['#D9CCFF', '#BDEFD9', '#FFE7A8', '#FAD0E3', '#C8E1FF', '#F9D7C4'];
const START_HOUR = 8;
const END_HOUR = 20;
const QUOTES = [
  'Plan the week, then let each day do its part.',
  'A clear calendar is the first step to a calm mind.',
  'Protect the time you put on your plan.',
  'Make room for what matters most this week.',
];
const VIEWS = [['week', 'Week'], ['month', 'Month'], ['day', 'Day']];

const state = {
  anchor: dayKey(), view: 'week', records: [], upcoming: [], loaded: false, error: null, root: null,
};

function rangeFor(view, anchor) {
  if (view === 'day') return [anchor, anchor];
  if (view === 'month') {
    const d = parseDay(anchor);
    const first = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    const start = weekStart(first);
    return [start, addDays(start, 41)];
  }
  const start = weekStart(anchor);
  return [start, addDays(start, 6)];
}

function daysInRange(start, end) {
  const out = [];
  for (let d = start; daysBetween(d, end) >= 0; d = addDays(d, 1)) out.push(d);
  return out;
}

// Records that span several days appear on each of their days inside the range.
function byDay(records, start, end) {
  const map = new Map();
  for (const k of records) {
    const from = k.date > start ? k.date : start;
    const to = (k.end || k.date) < end ? (k.end || k.date) : end;
    if (daysBetween(from, to) < 0) continue;
    for (const day of daysInRange(from, to)) {
      if (!map.has(day)) map.set(day, []);
      map.get(day).push(k);
    }
  }
  for (const list of map.values()) list.sort((a, b) => (a.hour || '99').localeCompare(b.hour || '99'));
  return map;
}

function hourOf(k) {
  const hour = k.hour ? parseInt(k.hour, 10) : NaN;
  return Number.isNaN(hour) ? null : hour;
}

function colorFor(name) {
  let sum = 0;
  for (const ch of String(name)) sum += ch.charCodeAt(0);
  return PALETTE[sum % PALETTE.length];
}

function fmtDay(key, options = { weekday: 'short', month: 'short', day: 'numeric' }) {
  return parseDay(key).toLocaleDateString('en-US', options);
}

function openRow(k) {
  emit('open-row', k.id);
}

function eventChip(k) {
  if (k.habit) {
    return h('button', { type: 'button', class: 'wp-event wp-habit', style: { background: k.color }, title: `${k.title} · habit done`, onclick: () => emit('go', 'habits') },
      h('span', { class: 'wp-event-title', text: `✓ ${k.title}` }));
  }
  return h('button', { type: 'button', class: 'wp-event', style: { background: colorFor(k.db) }, title: `${k.title} · ${k.db}`, onclick: () => openRow(k) },
    k.hour ? h('span', { class: 'wp-event-time', text: k.hour }) : null,
    h('span', { class: 'wp-event-title', text: k.title }));
}

// The day new items go to: the selected day in day view, otherwise today.
function focusDay() {
  return state.view === 'day' ? state.anchor : dayKey();
}

function addEventAt(day) {
  createMeetingNote({ dateText: day });
}

// ---------- week / day time grid ----------

function timeGrid(map, days) {
  const today = dayKey();
  let low = START_HOUR;
  let high = END_HOUR;
  for (const list of map.values()) for (const k of list) {
    const hr = hourOf(k);
    if (hr !== null) { low = Math.min(low, hr); high = Math.max(high, hr); }
  }
  const grid = h('div', { class: 'wp-grid', style: { gridTemplateColumns: `58px repeat(${days.length}, minmax(0, 1fr))` } });
  grid.append(h('div', { class: 'wp-corner' }),
    ...days.map((d) => h('div', { class: 'wp-dayhead' + (d === today ? ' today' : '') },
      h('span', { text: fmtDay(d, { weekday: 'short' }) }),
      h('strong', { text: String(parseDay(d).getDate()) }))));
  const cell = (d, items) => h('div', { class: 'wp-cell' + (d === today ? ' today' : ''), onclick: (e) => { if (!e.target.closest('.wp-event')) addEventAt(d); } },
    ...items.map(eventChip));
  grid.append(h('div', { class: 'wp-hour', text: 'All day' }),
    ...days.map((d) => cell(d, (map.get(d) || []).filter((k) => hourOf(k) === null))));
  for (let hr = low; hr <= high; hr++) {
    grid.append(h('div', { class: 'wp-hour', text: `${String(hr).padStart(2, '0')}:00` }),
      ...days.map((d) => cell(d, (map.get(d) || []).filter((k) => hourOf(k) === hr))));
  }
  return h('div', { class: 'wp-scroll' }, grid);
}

// ---------- month grid ----------

function monthGrid(map, start) {
  const today = dayKey();
  const anchorMonth = parseDay(state.anchor).getMonth();
  const days = lastDays(addDays(start, 41), 42);
  const grid = h('div', { class: 'wp-month' },
    ...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n) => h('div', { class: 'wp-month-head', text: n })),
    ...days.map((d) => {
      const items = map.get(d) || [];
      const inMonth = parseDay(d).getMonth() === anchorMonth;
      return h('div', { class: 'wp-month-cell' + (inMonth ? '' : ' outside') + (d === today ? ' today' : ''), onclick: (e) => {
        if (e.target.closest('.wp-event, .wp-more')) return;
        state.anchor = d; state.view = 'day'; state.loaded = false; render(); load();
      } },
      h('span', { class: 'wp-month-num', text: String(parseDay(d).getDate()) }),
      ...items.slice(0, 3).map(eventChip),
      items.length > 3 ? h('button', { type: 'button', class: 'wp-more', text: `+${items.length - 3} more`, onclick: (e) => menu(e.currentTarget, items.map((k) => ({ name: k.title, icon: k.icon || '•', click: () => openRow(k) }))) }) : null);
    }));
  return h('div', { class: 'wp-scroll' }, grid);
}

// ---------- widgets ----------

function hero() {
  return h('section', { class: 'wp-hero' },
    h('div', { class: 'wp-hero-art', html: `
      <svg viewBox="0 0 200 160" aria-hidden="true">
        <defs><linearGradient id="wp-cal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#E4D9FF"/></linearGradient></defs>
        <rect x="26" y="34" width="120" height="104" rx="16" fill="url(#wp-cal)" stroke="#A78BFA" stroke-width="2"/>
        <rect x="26" y="34" width="120" height="24" rx="16" fill="#A78BFA"/>
        <rect x="50" y="22" width="8" height="20" rx="4" fill="#7C5CE0"/><rect x="112" y="22" width="8" height="20" rx="4" fill="#7C5CE0"/>
        ${[0, 1, 2, 3].map((r) => [0, 1, 2, 3, 4].map((c) => `<rect x="${40 + c * 20}" y="${68 + r * 16}" width="12" height="9" rx="3" fill="${['#D9CCFF', '#BDEFD9', '#FFE7A8', '#FAD0E3'][(r + c) % 4]}"/>`).join('')).join('')}
        <circle cx="158" cy="118" r="30" fill="#fff" stroke="#F38BB5" stroke-width="5"/>
        <path d="M158 100v18l12 8" stroke="#7C5CE0" stroke-width="4" fill="none" stroke-linecap="round"/>
        <path d="m178 32 3.2 6.6 7.2 1-5.2 5.1 1.2 7.2-6.4-3.4-6.4 3.4 1.2-7.2-5.2-5.1 7.2-1z" fill="#F5C56B"/>
      </svg>` }),
    h('div', { class: 'wp-hero-copy' },
      h('span', { class: 'wp-hero-tag', text: 'Calendar' }),
      h('h1', { text: 'Plan Your Week ✨' }),
      h('p', { text: 'Organize your schedule and achieve your goals.' }),
      h('div', { class: 'wp-hero-actions' },
        h('button', { type: 'button', class: 'wp-btn primary', text: '+ Add Event', onclick: () => addEventAt(focusDay()) }),
        h('button', { type: 'button', class: 'wp-btn', text: '+ Add Task', onclick: () => createPlannerTask(focusDay()) }),
        h('button', { type: 'button', class: 'wp-btn', text: 'Open Habit Tracker', onclick: () => emit('go', 'habits') }))));
}

function toolbar(title) {
  return h('div', { class: 'wp-toolbar' },
    h('div', { class: 'wp-views', role: 'tablist' }, ...VIEWS.map(([id, label]) =>
      h('button', { type: 'button', role: 'tab', class: 'wp-view' + (state.view === id ? ' on' : ''), 'aria-selected': state.view === id ? 'true' : 'false', text: label,
        onclick: () => { state.view = id; state.loaded = false; render(); load(); } }))),
    h('div', { class: 'wp-nav' },
      h('button', { type: 'button', class: 'wp-nav-btn', 'aria-label': 'Previous', text: '‹', onclick: () => shift(-1) }),
      h('span', { class: 'wp-nav-label', text: title }),
      h('button', { type: 'button', class: 'wp-nav-btn', 'aria-label': 'Next', text: '›', onclick: () => shift(1) }),
      h('button', { type: 'button', class: 'wp-today', text: 'Today', onclick: () => { state.anchor = dayKey(); state.loaded = false; render(); load(); } })));
}

function shift(dir) {
  if (state.view === 'month') {
    const d = parseDay(state.anchor);
    const target = new Date(d.getFullYear(), d.getMonth() + dir, 1);
    state.anchor = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-01`;
  } else {
    state.anchor = addDays(state.anchor, dir * (state.view === 'day' ? 1 : 7));
  }
  state.loaded = false;
  render();
  load();
}

function summaryCard(map, start, end) {
  const today = dayKey();
  const days = daysInRange(start, end);
  const weekItems = days.reduce((n, d) => n + (map.get(d) || []).length, 0);
  let busiest = null;
  for (const d of days) {
    const n = (map.get(d) || []).length;
    if (n && (!busiest || n > busiest.n)) busiest = { d, n };
  }
  const next = state.upcoming.find((k) => k.date >= today);
  return h('section', { class: 'wp-card' },
    h('div', { class: 'wp-card-title' }, h('span', { class: 'wp-card-icon', text: '📅' }), h('h3', { text: 'This period' })),
    h('div', { class: 'wp-stats' },
      h('div', null, h('strong', { text: String(weekItems) }), h('span', { text: 'items' })),
      h('div', null, h('strong', { text: busiest ? fmtDay(busiest.d, { weekday: 'short' }) : '—' }), h('span', { text: busiest ? `busiest (${busiest.n})` : 'busiest day' }))),
    h('p', { class: 'wp-muted', text: next ? `Next up: ${next.title}${next.hour ? ` at ${next.hour}` : ''} · ${fmtDay(next.date)}` : 'Nothing scheduled in the next 30 days.' }));
}

function focusCard() {
  return h('section', { class: 'wp-card wp-focus' },
    h('div', { class: 'wp-card-title' }, h('span', { class: 'wp-card-icon', text: '⏱️' }), h('h3', { text: 'Focus Mode' })),
    h('p', { class: 'wp-muted', text: 'Work in 25 minute sessions, then take a 5 minute break.' }),
    h('button', { type: 'button', class: 'wp-btn primary', text: 'Start Focus', onclick: () => emit('go', 'pomodoro') }));
}

function quoteCard() {
  const quote = QUOTES[Math.floor(Date.now() / 86400000) % QUOTES.length];
  return h('section', { class: 'wp-card wp-quote' },
    h('span', { class: 'wp-quote-mark', text: '“' }),
    h('p', { text: quote }));
}

function upcomingCard() {
  const today = dayKey();
  const list = state.upcoming.filter((k) => k.date >= today).slice(0, 5);
  return h('section', { class: 'wp-card' },
    h('div', { class: 'wp-card-title' }, h('span', { class: 'wp-card-icon', text: '🗓️' }), h('h3', { text: 'Upcoming Events' })),
    list.length ? h('div', { class: 'wp-upcoming' }, ...list.map((k) => h('button', { type: 'button', class: 'wp-up-row', onclick: () => openRow(k) },
      h('span', { class: 'wp-dot', style: { background: colorFor(k.db) } }),
      h('span', { class: 'wp-up-title', text: k.title }),
      h('span', { class: 'wp-up-meta', text: `${k.date === today ? 'Today' : fmtDay(k.date)}${k.hour ? ` · ${k.hour}` : ''}` })))) : h('p', { class: 'wp-muted', text: 'No upcoming items in the next 30 days.' }));
}

function quickActions() {
  return h('section', { class: 'wp-card' },
    h('div', { class: 'wp-card-title' }, h('span', { class: 'wp-card-icon', text: '⚡' }), h('h3', { text: 'Quick Actions' })),
    h('div', { class: 'wp-chips' },
      h('button', { type: 'button', class: 'wp-chip', text: '+ Add Event', onclick: () => addEventAt(dayKey()) }),
      h('button', { type: 'button', class: 'wp-chip', text: '+ Add Task', onclick: () => createPlannerTask(dayKey()) }),
      h('button', { type: 'button', class: 'wp-chip', text: 'Habit Tracker', onclick: () => emit('go', 'habits') }),
      h('button', { type: 'button', class: 'wp-chip', text: 'Pomodoro', onclick: () => emit('go', 'pomodoro') })));
}

// ---------- data + page ----------

// Completed habit days inside the range, shown as read-only entries on their days.
// Only days that were actually checked off are listed; nothing is invented for missed days.
function habitRecords(data, start, end) {
  const out = [];
  for (const habit of data.habits) {
    if (habit.archived) continue;
    for (const day of data.days[habit.id] || []) {
      if (day >= start && day <= end) {
        out.push({ id: habit.id, habit: true, title: habit.name, color: habit.color, date: day, end: null, hour: null, db: 'Habit Tracker' });
      }
    }
  }
  return out;
}

async function load() {
  const [start, end] = rangeFor(state.view, state.anchor);
  try {
    const calendarRecords = (await request(`/calendar?begin=${start}&done=${end}`)).records;
    let habitEntries = [];
    try {
      habitEntries = habitRecords(await request('/habits'), start, end);
    } catch { /* habits unavailable: the planner still shows dated items */ }
    state.records = [...calendarRecords, ...habitEntries];
    const today = dayKey();
    state.upcoming = (await request(`/calendar?begin=${today}&done=${addDays(today, 30)}`)).records;
    state.error = null;
  } catch (err) {
    state.error = err.message;
    notify(err.message, 'error');
  }
  state.loaded = true;
  render();
}

function titleFor() {
  const [start, end] = rangeFor(state.view, state.anchor);
  if (state.view === 'day') return fmtDay(state.anchor, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });
  if (state.view === 'month') return parseDay(state.anchor).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const short = { month: 'short', day: 'numeric' };
  return `${fmtDay(start, short)} – ${fmtDay(end, short)}, ${parseDay(end).getFullYear()}`;
}

function render() {
  const root = state.root;
  if (!root || !root.isConnected) return;
  const [start, end] = rangeFor(state.view, state.anchor);
  const map = byDay(state.records, start, end);
  let body;
  if (!state.loaded) body = h('p', { class: 'wp-muted wp-pad', text: 'Loading your calendar…' });
  else if (state.error) body = h('p', { class: 'wp-muted wp-pad wp-error', text: `Could not load the calendar: ${state.error}` });
  else if (state.view === 'month') body = monthGrid(map, start);
  else body = timeGrid(map, daysInRange(start, end));
  root.replaceChildren(h('div', { class: 'wp-page' },
    hero(),
    h('div', { class: 'wp-layout' },
      h('section', { class: 'wp-card wp-planner' }, toolbar(titleFor()), body),
      h('aside', { class: 'wp-side' }, summaryCard(map, start, end), focusCard(), quoteCard())),
    h('div', { class: 'wp-bottom' }, upcomingCard(), quickActions())));
}

export function drawWeeklyPlanner(holder) {
  holder.innerHTML = '';
  state.root = h('div', { class: 'wp-root' });
  holder.append(state.root);
  render();
  load();
}
