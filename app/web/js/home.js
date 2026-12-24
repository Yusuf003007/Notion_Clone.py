// Home dashboard: greeting, quick search and actions, recently visited,
// favorites, upcoming dates, pending tasks, activity, meeting notes.
// Every value comes from the API. Empty sections say so instead of showing sample data.
import { ICON } from './icons.js';
import { appState, request, tx, op, emit } from './api.js';
import { h, timeDiff, notify } from './ui.js';
import { createPage, openSearch } from './sidebar.js';
import { createMeetingNote } from './special.js';
import { workspaceStatsSection } from './analytics.js';

const DAY_MS = 86400000;

function greetingFor(date) {
  const hour = date.getHours();
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  if (hour < 22) return 'Good evening';
  return 'Good night';
}

function dateLine(date) {
  return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

function dayLabel(key) {
  const day = new Date(key + 'T00:00:00');
  const today = new Date();
  const diff = Math.round((new Date(day.getFullYear(), day.getMonth(), day.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / DAY_MS);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return day.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
}

function icon(name, className = 'home-icon') {
  return h('span', { class: className, html: ICON[name] || '' });
}

function section(title, iconName, body, extra = null) {
  return h('section', { class: 'home-section' },
    h('div', { class: 'home-section-head' }, icon(iconName, 'home-section-icon'), h('h2', { class: 'home-section-title', text: title }), h('span', { class: 'gap' }), extra),
    body);
}

function empty(text) {
  return h('div', { class: 'home-empty muted', text });
}

function card(className, children) {
  return h('div', { class: 'home-card ' + className }, children);
}

// Quick actions: each one performs a real action.
function quickActions() {
  const action = (iconName, label, run) => h('button', { class: 'home-action', onclick: run },
    icon(iconName), h('span', { class: 'home-action-label', text: label }));
  return section('Quick actions', 'new', h('div', { class: 'home-actions' },
    action('new', 'New page', () => createPage()),
    action('mikrofon', 'New meeting note', () => createMeetingNote({})),
    action('calendar', 'Open calendar', () => emit('go', 'calendar')),
    action('searchText', 'Search', () => openSearch())));
}

function statCards(history) {
  const now = Date.now();
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const today = history.filter(x => x.time >= startOfToday.getTime()).length;
  const week = history.filter(x => x.time >= now - 7 * DAY_MS).length;
  const note = history.length ? h('span', { class: 'home-stat-note muted', text: `Based on the latest ${history.length} changes` }) : null;
  return h('div', { class: 'home-stats' },
    card('home-stat tone-lavender', [h('span', { class: 'home-stat-label', text: 'Changes today' }), h('span', { class: 'home-stat-value', text: String(today) })]),
    card('home-stat tone-mint', [h('span', { class: 'home-stat-label', text: 'Changes this week' }), h('span', { class: 'home-stat-value', text: String(week) }), note]));
}

function recentCards(items) {
  if (!items.length) return empty('No visited pages yet.');
  return h('div', { class: 'home-recent' }, ...items.map((s, i) => h('button', {
    class: 'home-recent-card tone-' + ['lavender', 'pink', 'turquoise', 'yellow', 'mint', 'coral'][i % 6],
    title: s.title,
    onclick: e => (e.ctrlKey || e.metaKey) ? emit('tab-new', s.id) : emit('go', s.id),
  }, h('span', { class: 'home-recent-icon', text: s.icon || '📄' }),
    h('span', { class: 'home-recent-name', text: s.title }),
    h('span', { class: 'home-recent-time muted', text: timeDiff(s.time) }))));
}

function favoriteList(favorites) {
  if (!favorites.length) return empty('No favorites yet. Use the star on a page to add one.');
  return h('div', { class: 'home-list' }, ...favorites.map(f => h('button', { class: 'home-row', onclick: () => emit('go', f.id) },
    h('span', { class: 'home-row-icon', text: f.icon || '📄' }), h('span', { class: 'home-row-name', text: f.title }))));
}

function upcomingList(records) {
  if (!records.length) return empty('No dated records in the next 14 days.');
  const groups = new Map();
  for (const r of records) {
    if (!groups.has(r.date)) groups.set(r.date, []);
    groups.get(r.date).push(r);
  }
  return h('div', { class: 'home-list' }, ...[...groups].map(([key, items]) => h('div', { class: 'home-day' },
    h('div', { class: 'home-day-name', text: dayLabel(key) }),
    ...items.map(r => h('button', { class: 'home-row', onclick: () => emit('open-row', r.id) },
      h('span', { class: 'home-row-icon', text: r.icon || '📄' }),
      h('span', { class: 'home-row-name', text: r.title }),
      h('span', { class: 'muted home-row-meta', text: [r.hour, r.db].filter(Boolean).join(' · ') }))))));
}

function taskList(tasks) {
  if (!tasks.length) return empty('No pending tasks.');
  return h('div', { class: 'home-list' }, ...tasks.map(task => {
    const box = h('input', { type: 'checkbox', class: 'todo-box', 'aria-label': 'Mark done: ' + task.title });
    const row = h('div', { class: 'home-row home-task', onclick: () => emit('open-row', task.id) }, box,
      h('span', { class: 'home-row-name', text: task.title }),
      h('span', { class: 'muted home-row-meta', text: task.db }));
    box.addEventListener('click', e => e.stopPropagation());
    box.addEventListener('change', async () => {
      try {
        await tx([op.set('block', task.id, ['prop', task.box], box.checked)]);
        row.classList.toggle('done', box.checked);
      } catch (error) {
        box.checked = !box.checked;
        notify(error.message, 'error');
      }
    });
    return row;
  }));
}

function activityList(history) {
  if (!history.length) return empty('No recent changes.');
  return h('div', { class: 'home-list' }, ...history.slice(0, 6).map(entry => h('div', { class: 'home-activity' },
    h('span', { class: 'home-activity-text', text: entry.summary || (entry.undo_ops ? 'Undo' : 'Change') }),
    h('span', { class: 'muted home-row-meta', text: timeDiff(entry.time) }))));
}

function meetingCard() {
  return card('home-meeting', [
    h('p', { class: 'muted', text: 'When a meeting starts (Zoom, Teams, Meet...), the app notifies you; one click opens a templated note.' }),
    h('button', { class: 'button home-primary', onclick: () => createMeetingNote({}) }, icon('mikrofon'), 'New meeting note'),
  ]);
}

// Fetch every source in parallel. A failed source becomes an error message in its own section.
async function loadData() {
  const [main, edges, history] = await Promise.allSettled([
    request('/main-page'),
    request('/edges/' + appState.spaceId),
    request('/history'),
  ]);
  return {
    main: main.status === 'fulfilled' ? main.value : null,
    favorites: edges.status === 'fulfilled' ? (edges.value.favorites || []) : null,
    history: history.status === 'fulfilled' ? history.value : null,
    errors: [main, edges, history].filter(x => x.status === 'rejected').map(x => x.reason?.message || 'Request failed'),
  };
}

export async function drawHomePage(holder) {
  holder.innerHTML = '';
  const now = new Date();
  const name = (localStorage.getItem('user-name') || '').trim();
  const showName = name && name !== 'Me';
  const greeting = h('div', { class: 'home-greeting' },
    h('h1', { class: 'home-title', text: greetingText(now, showName ? name : '') }),
    h('p', { class: 'muted home-date', text: dateLine(now) }));
  const createButton = h('button', { class: 'button home-primary', onclick: () => createPage() }, icon('new'), 'New page');
  const search = h('button', { class: 'home-search', onclick: () => openSearch(), title: 'Search (Ctrl+K)' },
    icon('searchText'), h('span', { class: 'home-search-text', text: 'Search pages and content' }), h('kbd', { text: 'Ctrl+K' }));
  const page = h('div', { class: 'home-page' },
    h('div', { class: 'home-top' }, greeting, h('div', { class: 'home-top-tools' }, search, createButton)));
  holder.append(page);

  const loading = h('p', { class: 'muted home-loading', text: 'Loading your workspace…' });
  page.append(loading);

  const data = await loadData();
  loading.remove();

  if (data.errors.length) {
    page.append(h('div', { class: 'home-error', role: 'alert', text: 'Some sections could not load: ' + data.errors.join(' · ') }));
  }

  const main = data.main || { last_time: [], upcoming: [], task_list: [] };
  const history = data.history || [];

  page.append(
    section('Recently visited', 'history', recentCards(main.last_time)),
    h('div', { class: 'home-grid' },
      section('Favorites', 'starFilled', data.favorites === null ? empty('Favorites could not be loaded.') : favoriteList(data.favorites)),
      section('Upcoming events', 'calendar', upcomingList(main.upcoming), h('button', { class: 'home-link', onclick: () => emit('go', 'calendar') }, 'Open calendar')),
      section('Pending tasks', 'todo', taskList(main.task_list)),
      section('Recent activity', 'history', data.history === null ? empty('Activity could not be loaded.') : activityList(history))),
    section('Activity overview', 'graph', data.history === null ? empty('Activity could not be loaded.') : statCards(history)),
    section('Workspace statistics', 'graph', await workspaceStatsSection()),
    quickActions(),
    section('Meeting notes', 'mikrofon', meetingCard()));
}

function greetingText(date, name) {
  return greetingFor(date) + (name ? ', ' + name : '');
}
