// Two screens:
// - Page analysis: view chart, who edited the page
// - Audit log: all workspace operations, with filter and CSV
import { request } from './api.js';
import { h, modal, timeDiff, download } from './ui.js';

const numberValue = v => Number(v || 0).toLocaleString('en-US');
const date = ms => ms ? new Date(ms).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export async function pageAnalysis(id, title) {
  const d = await request('/analytics/' + id);
  const most = Math.max(1, ...d.daily.map(g => g.count));
  const last7 = d.daily.slice(-7).reduce((t, g) => t + g.count, 0);
  const bars = h('div', { class: 'analytics-chart' }, ...d.daily.map(g => h('div', { class: 'analytics-column', title: `${g.day}: ${g.count} views` },
    h('div', { class: 'analytics-fill', style: { height: Math.max(g.count ? 6 : 2, g.count / most * 100) + '%' } }))));
  modal(h('div', { class: 'analytics' },
    h('h2', { text: '📈 Page analysis' }),
    h('div', { class: 'muted', text: title || '' }),
    h('div', { class: 'analytics-cards' },
      ...[['Total views', numberValue(d.views)], ['Last 7 days', numberValue(last7)], ['Unique people', numberValue(d.unique)], ['Edits', numberValue(d.edit)]]
        .map(([label, v]) => h('div', { class: 'analytics-card' }, h('div', { class: 'analytics-number', text: v }), h('div', { class: 'muted small-text', text: label })))),
    h('div', { class: 'analytics-title', text: 'Last 30 days' }), bars,
    h('div', { class: 'analytics-axis muted small-text' }, h('span', { text: d.daily[0]?.day.slice(5) }), h('span', { text: 'today' })),
    h('div', { class: 'analytics-title', text: 'Edityenler' }),
    d.editors.length ? h('div', { class: 'analytics-list' }, ...d.editors.map(k => h('div', { class: 'analytics-row' },
      h('span', { class: 'analytics-person', text: k.user }), h('span', { class: 'muted', text: `${k.count} operation · son ${timeDiff(k.last_time)}` })))) : h('div', { class: 'muted', text: 'No records' }),
    h('div', { class: 'muted small-text analytics-bottom', text: `Created by: ${d.created_by} · ${date(d.created)} · last edited ${date(d.last_edited)} · ${d.block_count} block` })),
  { width: 620 });
}

export async function auditLog() {
  const appState = { user: '', q: '' };
  const table = h('div', { class: 'audit-list' });
  const personRef = h('select', { class: 'input small' });
  const lookup = h('input', { class: 'input small', placeholder: 'Search pages or operations...' });
  const loadData = async () => {
    const p = new URLSearchParams({ limit: '300' });
    if (appState.user) p.set('user', appState.user);
    if (appState.q) p.set('q', appState.q);
    const d = await request('/audit?' + p);
    if (!personRef.options.length) {
      personRef.append(h('option', { value: '', text: 'All users' }), ...d.users.map(k => h('option', { value: k, text: k })));
    }
    table.innerHTML = '';
    if (!d.records.length) table.append(h('div', { class: 'muted panel-empty', text: 'No records' }));
    for (const r of d.records) {
      table.append(h('div', { class: 'audit-row' },
        h('span', { class: 'audit-time muted', title: date(r.time), text: timeDiff(r.time) }),
        h('span', { class: 'audit-person', text: r.user }),
        h('span', { class: 'audit-summary' }, r.undo_ops ? h('span', { class: 'badge', text: 'undo' }) : null,
          r.description === 'automation' ? h('span', { class: 'badge', text: '⚡' }) : null, r.summary || `${r.operation} operation`),
        h('span', { class: 'audit-pages muted', text: r.pages.map(s => s.title).join(', ') })));
    }
  };
  let timestamp;
  personRef.addEventListener('change', () => { appState.user = personRef.value; loadData(); });
  lookup.addEventListener('input', () => { clearTimeout(timestamp); timestamp = setTimeout(() => { appState.q = lookup.value.trim(); loadData(); }, 300); });
  modal(h('div', { class: 'audit' },
    h('h2', { text: '🛡 Audit log' }),
    h('div', { class: 'muted small-text', text: 'Every change made in the workspace: who, when, and on which page.' }),
    h('div', { class: 'row' }, personRef, lookup, h('span', { class: 'gap' }),
      h('button', { class: 'button small', text: '⬇ CSV', onclick: () => download('/api/audit.csv?' + new URLSearchParams(appState)) })),
    table), { width: 820 });
  await loadData();
}

// Workspace stats for the home page: pages, tasks, daily and weekly activity, project progress.
// Uses only real data from /stats/overview. Reuses existing metric and chart classes.
export async function workspaceStatsSection() {
  const holder = h('div', { class: 'main-panel workspace-stats' }, h('div', { class: 'muted small-text', text: 'Loading...' }));
  let d;
  try { d = await request('/stats/overview'); }
  catch (e) { holder.replaceChildren(h('div', { class: 'muted', text: e.message || 'Statistics could not be loaded.' })); return holder; }

  const cards = [['Pages', numberValue(d.total_pages)], ['Tasks done', numberValue(d.tasks.done)], ['Tasks open', numberValue(d.tasks.open)]];
  const metrics = h('div', { class: 'analytics-cards' }, ...cards.map(([label, v]) => h('div', { class: 'analytics-card' },
    h('div', { class: 'analytics-number', text: v }), h('div', { class: 'muted small-text', text: label }))));

  const bars = (rows, key) => {
    const most = Math.max(1, ...rows.map(r => r[key]));
    return h('div', { class: 'analytics-chart' }, ...rows.map(r => h('div', { class: 'analytics-column', title: `${r.label}: ${r[key]}` },
      h('div', { class: 'analytics-fill', style: { height: Math.max(r[key] ? 6 : 2, r[key] / most * 100) + '%' } }))));
  };
  const daily = bars(d.daily_activity.map(x => ({ label: x.day, changes: x.changes })), 'changes');
  const weekly = bars(d.weekly_activity.map(x => ({ label: 'Week of ' + x.week_start, changes: x.changes })), 'changes');

  const projects = d.projects.length
    ? d.projects.map(p => h('div', { class: 'analytics-row' },
        h('span', { class: 'analytics-person', text: p.name || 'Untitled' }),
        p.percent === null
          ? h('span', { class: 'muted', text: 'No tasks' })
          : h('span', { class: 'muted', text: `${p.done} / ${p.total} · ${p.percent}%` }),
        p.percent === null ? null : h('div', { class: 'progress-track' }, h('div', { class: 'progress-fill', style: { width: p.percent + '%' } }))))
    : [h('div', { class: 'muted small-text', text: 'Add a "Done" checkbox to a database to see project progress.' })];

  holder.replaceChildren(
    metrics,
    h('div', { class: 'analytics-title', text: 'Changes per day (last 30 days)' }), daily,
    h('div', { class: 'analytics-title', text: 'Changes per week (last 8 weeks)' }), weekly,
    h('div', { class: 'analytics-title', text: 'Project progress' }), h('div', { class: 'analytics-list' }, ...projects));
  return holder;
}
