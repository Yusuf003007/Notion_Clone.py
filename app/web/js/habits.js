// Habit Tracker page: weekly / monthly / all-time habit grids, streaks, statistics and widgets.
// Data comes from /api/habits. Streaks and rates are computed from the stored completed days.
import { h, menu, notify } from './ui.js';
import { request } from './api.js';
import {
  dayKey, addDays, weekStart, lastDays, daysBetween, parseDay,
  currentStreak, longestStreak, completionRate, dailyRates, bestWeek,
} from './habits_stats.js';

const COLORS = ['#A78BFA', '#7DD3B0', '#F5C56B', '#F38BB5', '#7FB6F5', '#F28B82'];
const EMOJIS = ['📚', '🏋️', '💧', '💻', '🪷', '🏃', '🧘', '✍️', '🎯', '🌙'];
const MILESTONES = [3, 7, 14, 30, 50, 100];
const QUOTES = [
  'Small steps taken every day add up to big changes.',
  'Consistency beats intensity when you keep showing up.',
  'You do not need to be perfect, only to be back tomorrow.',
  'Every checkmark is a vote for the person you want to become.',
  'Progress is quiet. Keep going anyway.',
  'Discipline turns good intentions into finished days.',
];

const state = {
  habits: [], days: {}, loaded: false, error: null,
  view: 'week', anchor: dayKey(), showArchived: false, insightSpan: 7,
  pendingBurst: null, root: null,
};

const ICON = {
  flame: '<path d="M12 3c1 3.2 4.5 5 4.5 9.2A4.5 4.5 0 0 1 12 17a4.5 4.5 0 0 1-4.5-4.8C7.5 9.6 10 8.4 12 3z"/>',
  check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.4 12.3 2.4 2.4 4.9-5.1"/>',
  trophy: '<path d="M8 4h8v4.5a4 4 0 0 1-8 0V4zM8 6H5.5a2.5 2.5 0 0 0 2.5 3.5M16 6h2.5A2.5 2.5 0 0 1 16 9.5M12 12.5V16M8.5 19.5h7M9.5 16h5"/>',
  star: '<path d="m12 4 2.3 4.7 5.2.8-3.8 3.6.9 5.2L12 15.9l-4.6 2.4.9-5.2L4.5 9.5l5.2-.8z"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14" rx="2.5"/><path d="M4 10h16M8.5 3.5v3M15.5 3.5v3"/>',
  pen: '<path d="M4.5 19.5h4l9.8-9.8-4-4L4.5 15.5v4zM13.5 6.5l4 4"/>',
  download: '<path d="M12 4v10m0 0-4-4m4 4 4-4M5 19.5h14"/>',
  chart: '<path d="M5 19V9m5 10V5m5 14v-7m5 7V11"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  dots: '<circle cx="6" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
};

function svg(name, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;
}

function dayKeysOfMonth(anchorKey) {
  const d = parseDay(anchorKey);
  const count = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const first = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

function doneSetOf(id) {
  return new Set(state.days[id] || []);
}

function daysByHabit() {
  const map = new Map();
  for (const habit of state.habits) map.set(habit.id, doneSetOf(habit.id));
  return map;
}

function fmtShort(key) {
  return parseDay(key).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function fmtWeekday(key) {
  return parseDay(key).toLocaleDateString('en-US', { weekday: 'short' });
}

// ---------- data mutations ----------

async function load() {
  try {
    const data = await request('/habits');
    state.habits = data.habits;
    state.days = data.days;
    state.error = null;
  } catch (err) {
    state.error = err.message;
  }
  state.loaded = true;
  render();
}

async function toggleDay(habit, day) {
  const before = currentStreak(habit, doneSetOf(habit.id), dayKey());
  const set = new Set(state.days[habit.id] || []);
  const nowDone = !set.has(day);
  if (nowDone) set.add(day); else set.delete(day);
  state.days[habit.id] = [...set].sort();
  if (nowDone) state.pendingBurst = `${habit.id}|${day}`;
  render();
  try {
    await request(`/habits/${habit.id}/days/${day}`, { method: 'PUT', body: { done: nowDone } });
    if (nowDone) {
      const after = currentStreak(habit, doneSetOf(habit.id), dayKey());
      if (after > before && MILESTONES.includes(after)) notify(`🔥 ${after}-day streak on ${habit.name}!`, 'success');
    }
  } catch (err) {
    // Roll back the optimistic change so the grid shows what is stored.
    await load();
    notify(`Could not save: ${err.message}`, 'error');
  }
}

async function saveHabit(values, habit) {
  try {
    if (habit) await request(`/habits/${habit.id}`, { method: 'PATCH', body: values });
    else await request('/habits', { method: 'POST', body: values });
    await load();
    notify(habit ? 'Habit updated' : 'Habit added', 'success');
    return true;
  } catch (err) {
    notify(`Could not save: ${err.message}`, 'error');
    return false;
  }
}

async function setArchived(habit, archived) {
  try {
    await request(`/habits/${habit.id}`, { method: 'PATCH', body: { archived } });
    await load();
    notify(archived ? 'Habit archived' : 'Habit restored', 'success');
  } catch (err) {
    notify(`Could not update: ${err.message}`, 'error');
  }
}

async function removeHabit(habit) {
  if (!window.confirm(`Delete "${habit.name}" and all of its completed days? This cannot be undone.`)) return;
  try {
    await request(`/habits/${habit.id}`, { method: 'DELETE' });
    await load();
    notify('Habit deleted', 'success');
  } catch (err) {
    notify(`Could not delete: ${err.message}`, 'error');
  }
}

// ---------- add / edit form ----------

function openForm(habit = null) {
  const today = dayKey();
  const values = habit
    ? { name: habit.name, emoji: habit.emoji, description: habit.description, color: habit.color,
        frequency: habit.frequency, target: habit.target, start_date: habit.start_date }
    : { name: '', emoji: EMOJIS[0], description: '', color: COLORS[0], frequency: 'daily', target: 1, start_date: today };

  const backdrop = h('div', { class: 'habit-backdrop' });
  const error = h('p', { class: 'habit-error', role: 'alert' });
  const name = h('input', { class: 'habit-input', type: 'text', maxlength: 80, value: values.name, placeholder: 'e.g. Read for 30 min', required: true });
  const emojiInput = h('input', { class: 'habit-input habit-emoji-input', type: 'text', maxlength: 4, value: values.emoji, 'aria-label': 'Emoji' });
  const emojiRow = h('div', { class: 'habit-emoji-row' }, ...EMOJIS.map((e) =>
    h('button', { type: 'button', class: 'habit-emoji' + (e === values.emoji ? ' on' : ''), text: e, onclick: (ev) => {
      emojiInput.value = e;
      for (const b of emojiRow.querySelectorAll('.habit-emoji')) b.classList.toggle('on', b === ev.currentTarget);
    } })));
  const description = h('textarea', { class: 'habit-input', rows: 2, maxlength: 240, placeholder: 'Why does this matter to you?' }, values.description);
  let color = values.color;
  const swatches = h('div', { class: 'habit-swatches' }, ...COLORS.map((c) =>
    h('button', { type: 'button', class: 'habit-swatch' + (c === color ? ' on' : ''), style: { background: c }, title: c, 'aria-label': `Color ${c}`, onclick: (ev) => {
      color = c;
      for (const b of swatches.querySelectorAll('.habit-swatch')) b.classList.toggle('on', b === ev.currentTarget);
    } })));
  const frequency = h('select', { class: 'habit-input' },
    h('option', { value: 'daily', text: 'Every day' }),
    h('option', { value: 'weekly', text: 'Times per week' }));
  frequency.value = values.frequency;
  const target = h('input', { class: 'habit-input', type: 'number', min: 1, max: 7, value: values.target });
  const targetRow = h('label', { class: 'habit-field' + (values.frequency === 'weekly' ? '' : ' hidden') },
    h('span', { text: 'Goal per week' }), target);
  frequency.addEventListener('change', () => targetRow.classList.toggle('hidden', frequency.value !== 'weekly'));
  const start = h('input', { class: 'habit-input', type: 'date', value: values.start_date, max: today });

  const cancel = h('button', { type: 'button', class: 'pomo-secondary', text: 'Cancel', onclick: () => close() });
  const save = h('button', { type: 'submit', class: 'pomo-primary', text: habit ? 'Save changes' : 'Add habit' });
  let confirmDelete = null;
  const actions = [h('span', { class: 'gap' }), cancel, save];
  if (habit) {
    confirmDelete = h('button', { type: 'button', class: 'habit-danger', text: 'Delete habit', onclick: async () => {
      if (confirmDelete.dataset.armed !== '1') {
        confirmDelete.dataset.armed = '1';
        confirmDelete.textContent = 'Click again to delete';
        return;
      }
      close();
      await removeHabit(habit);
    } });
    actions.unshift(confirmDelete);
  }

  const form = h('form', { class: 'habit-form', onsubmit: async (ev) => {
    ev.preventDefault();
    error.textContent = '';
    const body = {
      name: name.value.trim(), emoji: emojiInput.value.trim(), description: description.value.trim(),
      color, frequency: frequency.value, target: frequency.value === 'weekly' ? Number(target.value) : 1,
      start_date: start.value,
    };
    if (!body.name) { error.textContent = 'Please enter a habit name.'; name.focus(); return; }
    if (!body.start_date) { error.textContent = 'Please choose a start date.'; return; }
    save.disabled = true;
    const ok = await saveHabit(body, habit);
    save.disabled = false;
    if (ok) close(); else error.textContent = 'Please check the fields and try again.';
  } },
    h('h2', { class: 'habit-form-title', text: habit ? 'Edit habit' : 'Add a new habit' }),
    h('label', { class: 'habit-field' }, h('span', { text: 'Name' }), name),
    h('div', { class: 'habit-field' }, h('span', { text: 'Icon' }), emojiRow, emojiInput),
    h('label', { class: 'habit-field' }, h('span', { text: 'Description' }), description),
    h('div', { class: 'habit-field' }, h('span', { text: 'Color' }), swatches),
    h('div', { class: 'habit-field-row' },
      h('label', { class: 'habit-field' }, h('span', { text: 'Repeat' }), frequency),
      targetRow,
      h('label', { class: 'habit-field' }, h('span', { text: 'Start date' }), start)),
    error,
    h('div', { class: 'habit-form-actions' }, ...actions));

  const modal = h('div', { class: 'habit-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': habit ? 'Edit habit' : 'Add habit' }, form);
  backdrop.append(modal);
  backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) close(); });
  const onKey = (ev) => { if (ev.key === 'Escape') close(); };
  function close() {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
  }
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  name.focus();
}

// ---------- rendering pieces ----------

function heroSection() {
  return h('section', { class: 'habit-hero' },
    h('div', { class: 'habit-hero-art', html: `
      <svg viewBox="0 0 220 180" aria-hidden="true">
        <defs>
          <linearGradient id="hab-cal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#E4D9FF"/></linearGradient>
          <linearGradient id="hab-tar" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFD6E8"/><stop offset="1" stop-color="#F38BB5"/></linearGradient>
        </defs>
        <ellipse cx="110" cy="166" rx="88" ry="8" fill="#A78BFA" opacity=".18"/>
        <rect x="34" y="34" width="110" height="112" rx="16" fill="url(#hab-cal)" stroke="#A78BFA" stroke-width="2"/>
        <rect x="34" y="34" width="110" height="26" rx="16" fill="#A78BFA"/>
        <rect x="58" y="22" width="8" height="22" rx="4" fill="#7C5CE0"/><rect x="108" y="22" width="8" height="22" rx="4" fill="#7C5CE0"/>
        <rect x="52" y="74" width="16" height="16" rx="4" fill="#7DD3B0"/><path d="m55 82 3 3 6-6" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/>
        <rect x="52" y="100" width="16" height="16" rx="4" fill="#7DD3B0"/><path d="m55 108 3 3 6-6" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/>
        <rect x="76" y="82" width="46" height="6" rx="3" fill="#D9D0F5"/><rect x="76" y="108" width="36" height="6" rx="3" fill="#D9D0F5"/>
        <circle cx="152" cy="118" r="34" fill="url(#hab-tar)"/><circle cx="152" cy="118" r="22" fill="#fff"/><circle cx="152" cy="118" r="11" fill="#F38BB5"/>
        <path d="M152 118 L186 84" stroke="#7C5CE0" stroke-width="3" stroke-linecap="round"/><path d="M186 84 l-2 -10 M186 84 l-10 -2" stroke="#7C5CE0" stroke-width="3" stroke-linecap="round"/>
        <path d="m178 26 3.2 6.6 7.2 1-5.2 5.1 1.2 7.2-6.4-3.4-6.4 3.4 1.2-7.2-5.2-5.1 7.2-1z" fill="#F5C56B"/>
      </svg>` }),
    h('div', { class: 'habit-hero-copy' },
      h('span', { class: 'habit-hero-tag' }, h('span', { class: 'habit-hero-tag-icon', html: svg('chart', 16) }), 'Habit Tracker'),
      h('h1', { class: 'habit-hero-title' }, 'Build Better Habits ✨'),
      h('p', { class: 'habit-hero-sub', text: 'Small steps. Big changes.' })),
    h('p', { class: 'habit-hero-note', text: 'You are doing great!' }));
}

function statsRow(active, byHabit) {
  const today = dayKey();
  const last7 = lastDays(today, 7);
  const prev7 = lastDays(addDays(today, -7), 7);
  const rate = completionRate(active, byHabit, last7);
  const prevRate = completionRate(active, byHabit, prev7);
  const streak = Math.max(0, ...active.map((x) => currentStreak(x, byHabit.get(x.id), today)));
  const best = bestWeek(active, byHabit, today, 8);
  const delta = rate !== null && prevRate !== null ? rate - prevRate : null;

  const card = (cls, icon, value, label, badge) => h('div', { class: `habit-stat ${cls}` },
    h('span', { class: 'habit-stat-icon', html: svg(icon, 24) }),
    h('div', { class: 'habit-stat-body' },
      h('strong', { class: 'habit-stat-value', text: value }),
      h('span', { class: 'habit-stat-label', text: label })),
    badge ? h('span', { class: 'habit-stat-badge' + (badge.startsWith('-') ? ' down' : ''), text: badge }) : null);

  return h('section', { class: 'habit-stats' },
    card('s-lavender', 'flame', `${streak}`, 'Current streak (days)', null),
    card('s-blue', 'check', rate === null ? '—' : `${rate}%`, 'Completion rate, 7 days',
      delta === null ? null : `${delta >= 0 ? '↑ +' : '↓ '}${delta}%`),
    card('s-mint', 'trophy', `${active.length}`, 'Active habits', null),
    card('s-yellow', 'star', best ? `${best.rate}%` : '—', best ? `Best week · ${fmtShort(best.weekStart)}` : 'Best week', null));
}

function streakCell(habit, doneSet, today) {
  const streak = currentStreak(habit, doneSet, today);
  if (habit.frequency === 'weekly') {
    const count = lastDays(today, 7).filter((d) => doneSet.has(d)).length;
    return h('span', { class: 'habit-streak' }, `${count}/${habit.target} this week`, h('br'), `🔥 ${streak}`);
  }
  return h('span', { class: 'habit-streak' + (streak === 0 ? ' zero' : '') }, `${streak} 🔥`);
}

function checkCell(habit, day, doneSet, today) {
  const done = doneSet.has(day);
  const future = day > today;
  const before = day < habit.start_date;
  const disabled = future || before;
  const key = `${habit.id}|${day}`;
  const cell = h('button', {
    type: 'button',
    class: 'habit-check' + (done ? ' on' : '') + (state.pendingBurst === key ? ' pop' : ''),
    'data-cell': key,
    'aria-pressed': done ? 'true' : 'false',
    'aria-label': `${habit.name} on ${fmtShort(day)}${done ? ', done' : ''}`,
    title: future ? 'Future day' : before ? 'Before the start date' : done ? 'Done' : 'Mark as done',
    disabled: disabled ? true : null,
    onclick: () => toggleDay(habit, day),
  }, h('span', { class: 'habit-check-mark', html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5.5 12.5 4.2 4.2 8.8-9"/></svg>' }));
  if (cell.classList.contains('pop')) spawnSparks(cell, habit.color);
  return cell;
}

function spawnSparks(cell, color) {
  for (let i = 0; i < 6; i++) {
    const spark = h('span', { class: 'habit-spark', style: { background: i % 2 ? color : '#F5C56B', '--dx': `${Math.cos(i * 1.05) * 22}px`, '--dy': `${Math.sin(i * 1.05) * 22}px` } });
    cell.append(spark);
  }
  setTimeout(() => {
    cell.classList.remove('pop');
    cell.querySelectorAll('.habit-spark').forEach((spark) => spark.remove());
  }, 800);
}

function gridTable(active, byHabit, dayList, today) {
  const head = h('tr', null,
    h('th', { class: 'habit-col-name', text: 'Habit' }),
    ...dayList.map((d) => h('th', { class: 'habit-col-day' + (d === today ? ' today' : '') },
      h('span', { class: 'habit-dow', text: fmtWeekday(d).slice(0, 3) }),
      h('span', { class: 'habit-dom', text: String(parseDay(d).getDate()) }))),
    h('th', { class: 'habit-col-streak', text: 'Streak' }),
    h('th', { class: 'habit-col-menu', 'aria-label': 'Actions' }));
  const rows = active.map((habit) => {
    const doneSet = byHabit.get(habit.id);
    return h('tr', { class: 'habit-row' },
      h('td', { class: 'habit-col-name' },
        h('div', { class: 'habit-name' },
          h('span', { class: 'habit-emoji-badge', style: { background: habit.color + '33' }, text: habit.emoji || '•' }),
          h('div', { class: 'habit-name-text' },
            h('strong', { text: habit.name }),
            habit.description ? h('span', { class: 'habit-desc', text: habit.description }) : null))),
      ...dayList.map((d) => h('td', { class: 'habit-col-day' }, checkCell(habit, d, doneSet, today))),
      h('td', { class: 'habit-col-streak' }, streakCell(habit, doneSet, today)),
      h('td', { class: 'habit-col-menu' },
        h('button', { type: 'button', class: 'habit-menu-btn', 'aria-label': `More options for ${habit.name}`, html: svg('dots', 18), onclick: (ev) => habitMenu(ev.currentTarget, habit) })));
  });
  return h('div', { class: 'habit-table-wrap' }, h('table', { class: 'habit-table' }, h('thead', null, head), h('tbody', null, ...rows)));
}

function allTimeTable(active, byHabit, today) {
  const rows = active.map((habit) => {
    const doneSet = byHabit.get(habit.id);
    const total = doneSet.size;
    const span = Math.max(1, daysBetween(habit.start_date, today) + 1);
    const pct = habit.frequency === 'daily' ? Math.min(100, Math.round((total / span) * 100)) : null;
    return h('tr', { class: 'habit-row' },
      h('td', { class: 'habit-col-name' }, h('div', { class: 'habit-name' },
        h('span', { class: 'habit-emoji-badge', style: { background: habit.color + '33' }, text: habit.emoji || '•' }),
        h('strong', { text: habit.name }))),
      h('td', null, String(total)),
      h('td', null, String(currentStreak(habit, doneSet, today))),
      h('td', null, String(longestStreak(habit, doneSet, today))),
      h('td', null, pct === null ? '—' : h('span', { class: 'habit-progress' }, h('span', { class: 'habit-progress-fill', style: { width: `${pct}%`, background: habit.color } }), h('em', { text: `${pct}%` }))),
      h('td', null, fmtShort(habit.start_date)),
      h('td', { class: 'habit-col-menu' },
        h('button', { type: 'button', class: 'habit-menu-btn', 'aria-label': `More options for ${habit.name}`, html: svg('dots', 18), onclick: (ev) => habitMenu(ev.currentTarget, habit) })));
  });
  return h('div', { class: 'habit-table-wrap' }, h('table', { class: 'habit-table habit-table-all' },
    h('thead', null, h('tr', null,
      h('th', { text: 'Habit' }), h('th', { text: 'Completed days' }), h('th', { text: 'Current streak' }),
      h('th', { text: 'Longest streak' }), h('th', { text: 'Completion' }), h('th', { text: 'Since' }), h('th', null))),
    h('tbody', null, ...rows)));
}

function habitMenu(target, habit) {
  menu(target, [
    { name: 'Edit', icon: '✏️', click: () => openForm(habit) },
    { name: habit.archived ? 'Restore' : 'Archive', icon: '🗄️', click: () => setArchived(habit, !habit.archived) },
    { name: 'Delete', icon: '🗑️', danger: true, click: () => removeHabit(habit) },
  ], { width: 200 });
}

function mainCard(active, archived, byHabit) {
  const today = dayKey();
  const anchorDate = parseDay(state.anchor);
  let title;
  let body;
  if (state.view === 'week') {
    const start = weekStart(state.anchor);
    const dayList = lastDays(addDays(start, 6), 7);
    title = `${fmtShort(dayList[0])} – ${fmtShort(dayList[6])}`;
    body = active.length ? gridTable(active, byHabit, dayList, today) : null;
  } else if (state.view === 'month') {
    const dayList = dayKeysOfMonth(state.anchor);
    title = anchorDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    body = active.length ? gridTable(active, byHabit, dayList, today) : null;
  } else {
    title = 'All time';
    body = active.length ? allTimeTable(active, byHabit, today) : null;
  }

  const shift = (dir) => {
    state.anchor = state.view === 'month'
      ? addDays(dayKeysOfMonth(state.anchor)[0], dir > 0 ? 31 : -1).replace(/-\d{2}$/, '-01')
      : addDays(state.anchor, dir * 7);
    render();
  };
  const navDisabled = state.view === 'all';
  const nav = h('div', { class: 'habit-nav' },
    h('button', { type: 'button', class: 'habit-nav-btn', disabled: navDisabled ? true : null, 'aria-label': 'Previous', html: svg('left', 16), onclick: () => shift(-1) }),
    h('span', { class: 'habit-nav-label', text: title }),
    h('button', { type: 'button', class: 'habit-nav-btn', disabled: navDisabled ? true : null, 'aria-label': 'Next', html: svg('right', 16), onclick: () => shift(1) }));

  const tabs = h('div', { class: 'habit-tabs', role: 'tablist' },
    ...[['week', 'This Week'], ['month', 'This Month'], ['all', 'All Time']].map(([id, label]) =>
      h('button', { type: 'button', role: 'tab', class: 'habit-tab' + (state.view === id ? ' on' : ''), 'aria-selected': state.view === id ? 'true' : 'false', text: label,
        onclick: () => { state.view = id; render(); } })));

  let empty = null;
  if (!state.loaded) empty = h('p', { class: 'habit-empty', text: 'Loading your habits…' });
  else if (state.error) empty = h('p', { class: 'habit-empty habit-error', text: `Could not load habits: ${state.error}` });
  else if (!active.length && !archived.length) empty = h('div', { class: 'habit-empty-block' },
    h('span', { class: 'habit-empty-icon', html: svg('star', 28) }),
    h('strong', { text: 'No habits yet' }),
    h('p', { text: 'Add your first habit to start tracking. Your progress is saved on this device.' }));
  else if (!active.length) empty = h('p', { class: 'habit-empty', text: 'All habits are archived. Restore one to track it again.' });

  const addBtn = h('button', { type: 'button', class: 'habit-add-row', onclick: () => openForm(), html: `${svg('plus', 16)}<span>Add new habit</span>` });
  const archivedToggle = archived.length ? h('button', { type: 'button', class: 'habit-archive-toggle', text: `${state.showArchived ? 'Hide' : 'Show'} archived (${archived.length})`, onclick: () => { state.showArchived = !state.showArchived; render(); } }) : null;
  const archivedList = state.showArchived && archived.length ? h('div', { class: 'habit-archived' },
    ...archived.map((habit) => h('div', { class: 'habit-archived-row' },
      h('span', { text: `${habit.emoji || '•'} ${habit.name}` }),
      h('button', { type: 'button', class: 'pomo-secondary habit-mini', text: 'Restore', onclick: () => setArchived(habit, false) }),
      h('button', { type: 'button', class: 'habit-mini habit-mini-danger', text: 'Delete', onclick: () => removeHabit(habit) })))) : null;

  return h('section', { class: 'habit-card habit-main' },
    h('div', { class: 'habit-card-head' },
      h('div', { class: 'habit-card-title' }, h('span', { class: 'habit-card-icon', html: svg('calendar', 20) }), h('h2', { text: 'My Habits' })),
      tabs),
    nav,
    empty || body,
    h('div', { class: 'habit-main-foot' }, active.length ? addBtn : null, archivedToggle),
    archivedList);
}

function streakCard(active, byHabit) {
  const today = dayKey();
  const best = Math.max(0, ...active.map((x) => currentStreak(x, byHabit.get(x.id), today)));
  return h('section', { class: 'habit-card habit-streak-card' },
    h('div', { class: 'habit-streak-copy' },
      h('div', { class: 'habit-card-title' }, h('span', { class: 'habit-card-icon gold', html: svg('star', 18) }), h('h3', { text: 'Your Streak' })),
      h('strong', { class: 'habit-streak-days', text: `${best} ${best === 1 ? 'day' : 'days'}` }),
      h('p', { class: 'habit-muted', text: best === 0 ? 'Check off a habit today to start your streak!' : 'Keep going! 🎉' })),
    h('div', { class: 'habit-trophy', html: `<svg viewBox="0 0 120 120" aria-hidden="true">
      <path d="M34 22h52v26a26 26 0 0 1-52 0z" fill="#F5C56B"/><path d="M34 30H18a14 14 0 0 0 16 20M86 30h16a14 14 0 0 1-16 20" fill="none" stroke="#E0A93B" stroke-width="6"/>
      <rect x="54" y="72" width="12" height="16" fill="#E0A93B"/><rect x="38" y="88" width="44" height="12" rx="4" fill="#A78BFA"/>
      <path d="m60 34 4.2 8.6 9.4 1.3-6.8 6.6 1.6 9.4-8.4-4.4-8.4 4.4 1.6-9.4-6.8-6.6 9.4-1.3z" fill="#fff" opacity=".85"/></svg>` }));
}

function motivationCard() {
  const quote = QUOTES[Math.floor((Date.now() / 86400000)) % QUOTES.length];
  return h('section', { class: 'habit-card habit-quote-card' },
    h('span', { class: 'habit-quote-mark', text: '“' }),
    h('p', { class: 'habit-quote', text: quote }),
    h('span', { class: 'habit-quote-tag', text: 'Daily motivation' }));
}

function insightsCard(active, byHabit) {
  const today = dayKey();
  const span = state.insightSpan;
  const dayList = lastDays(today, span);
  const rates = dailyRates(active, byHabit, dayList);
  const w = 300, hgt = 150, padX = 30, padY = 14;
  const x = (i) => padX + (i * (w - padX - 10)) / Math.max(1, span - 1);
  const y = (v) => padY + (1 - v / 100) * (hgt - padY - 26);
  const points = rates.map((v, i) => (v === null ? null : [x(i), y(v)])).filter(Boolean);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const area = points.length ? `${line} L${points[points.length - 1][0].toFixed(1)},${hgt - 26} L${points[0][0].toFixed(1)},${hgt - 26} Z` : '';
  const peak = rates.reduce((best, v, i) => (v !== null && (best === null || v > best.v) ? { v, i } : best), null);
  const labelStep = span > 7 ? 5 : 1;
  const chart = points.length ? h('div', { class: 'habit-chart', html: `
    <svg viewBox="0 0 ${w} ${hgt}" role="img" aria-label="Completion per day">
      <defs><linearGradient id="hab-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#A78BFA" stop-opacity=".45"/><stop offset="1" stop-color="#A78BFA" stop-opacity="0"/></linearGradient></defs>
      ${[0, 50, 100].map((g) => `<line x1="${padX}" x2="${w - 8}" y1="${y(g)}" y2="${y(g)}" class="habit-gridline"/><text x="0" y="${y(g) + 4}" class="habit-axis">${g}%</text>`).join('')}
      <path d="${area}" fill="url(#hab-area)"/>
      <path d="${line}" fill="none" stroke="#A78BFA" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
      ${points.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="3.4" fill="#fff" stroke="#A78BFA" stroke-width="2"/>`).join('')}
      ${peak ? `<g transform="translate(${x(peak.i)},${y(peak.v)})"><rect x="-22" y="-26" width="44" height="18" rx="9" fill="#A78BFA"/><text x="0" y="-13" text-anchor="middle" class="habit-peak">${peak.v}%</text></g>` : ''}
      ${dayList.map((d, i) => (i % labelStep === 0 || i === span - 1) ? `<text x="${x(i)}" y="${hgt - 4}" text-anchor="middle" class="habit-axis">${span > 7 ? fmtShort(d) : fmtWeekday(d).slice(0, 2)}</text>` : '').join('')}
    </svg>` }) : h('p', { class: 'habit-empty', text: 'Complete a daily habit to see your trend here.' });
  const select = h('select', { class: 'habit-select', 'aria-label': 'Insight range', onchange: (ev) => { state.insightSpan = Number(ev.target.value); render(); } },
    h('option', { value: 7, text: 'This week' }), h('option', { value: 30, text: 'Last 30 days' }));
  select.value = String(span);
  return h('section', { class: 'habit-card habit-insights' },
    h('div', { class: 'habit-card-head' }, h('div', { class: 'habit-card-title' }, h('span', { class: 'habit-card-icon', html: svg('chart', 18) }), h('h3', { text: 'Habit Insights' })), select),
    chart);
}

function quickActions() {
  return h('section', { class: 'habit-card habit-quick' },
    h('div', { class: 'habit-card-title' }, h('span', { class: 'habit-card-icon', text: '⚡' }), h('h3', { text: 'Quick Actions' })),
    h('div', { class: 'habit-quick-row' },
      h('button', { type: 'button', class: 'habit-chip', html: `${svg('plus', 16)}<span>Add Habit</span>`, onclick: () => openForm() }),
      h('button', { type: 'button', class: 'habit-chip', html: `${svg('chart', 16)}<span>View Analytics</span>`, onclick: () => { state.view = 'all'; render(); document.querySelector('.habit-main')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }),
      h('button', { type: 'button', class: 'habit-chip', html: `${svg('download', 16)}<span>Export Data</span>`, onclick: exportData })));
}

function focusCard(active, byHabit) {
  const today = dayKey();
  const target = Math.min(3, active.length);
  const doneToday = active.filter((x) => byHabit.get(x.id).has(today)).length;
  const shown = Math.min(doneToday, target);
  const pct = target ? Math.round((shown / target) * 100) : 0;
  return h('section', { class: 'habit-card habit-focus' },
    h('div', { class: 'habit-focus-copy' },
      h('div', { class: 'habit-card-title' }, h('span', { class: 'habit-card-icon', text: '🎯' }), h('h3', { text: "Today's Focus" })),
      h('p', { class: 'habit-focus-goal', text: target ? `Complete at least ${target} habit${target > 1 ? 's' : ''} today!` : 'Add a habit to set today’s goal.' }),
      h('div', { class: 'habit-progress-track' }, h('span', { class: 'habit-progress-bar', style: { width: `${pct}%` } })),
      h('span', { class: 'habit-muted', text: target ? `${shown} / ${target} done` : '' })),
    h('div', { class: 'habit-focus-star', html: `<svg viewBox="0 0 80 80" aria-hidden="true"><path d="m40 6 9.6 19.5 21.5 3.1-15.6 15.2 3.7 21.4L40 55.6 20.8 65.2l3.7-21.4L8.9 28.6l21.5-3.1z" fill="#F5C56B"/><circle cx="32" cy="36" r="2.6" fill="#7A5A12"/><circle cx="48" cy="36" r="2.6" fill="#7A5A12"/><path d="M33 45q7 6 14 0" stroke="#7A5A12" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>` }));
}

function exportData() {
  const payload = { exported_at: new Date().toISOString(), habits: state.habits, completed_days: state.days };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: `habits-${dayKey()}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify('Habit data exported', 'success');
}

// ---------- page ----------

function render() {
  const root = state.root;
  if (!root || !root.isConnected) return;
  const active = state.habits.filter((x) => !x.archived);
  const archived = state.habits.filter((x) => x.archived);
  const byHabit = daysByHabit();
  const scroll = root.scrollTop;
  root.replaceChildren(
    h('div', { class: 'habit-page' },
      heroSection(),
      statsRow(active, byHabit),
      h('div', { class: 'habit-grid' },
        mainCard(active, archived, byHabit),
        h('div', { class: 'habit-side' }, streakCard(active, byHabit), motivationCard(), insightsCard(active, byHabit))),
      h('div', { class: 'habit-bottom' }, quickActions(), focusCard(active, byHabit))));
  state.pendingBurst = null;
  root.scrollTop = scroll;
}

export function drawHabits(holder) {
  holder.innerHTML = '';
  state.root = h('div', { class: 'habit-root' });
  holder.append(state.root);
  render();
  load();
}
