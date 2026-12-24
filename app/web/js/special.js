// Ek ekranlar:
// - Home page: greeting, recently visited, upcoming, pending tasks
// - Calendar: monthly view of the dates in all databases
// - Meeting notes: "Meeting notes" database + new note from template; meeting detection banner
// - Help button (bottom right), customize sidebar
import { B, appState, request, tx, op, newId, shortId, emit, now } from './api.js';
import { h, menu, modal, notify, timeDiff } from './ui.js';
import { createBlockOps } from './editor.js';
import { ICON } from './icons.js';
import { workspaceStatsSection } from './analytics.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const icon = (label, class_name = 'own-icon') => h('span', { class: class_name, html: ICON[label] || '' });
const keyName = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dayName = (iso) => {
  const d = new Date(iso + 'T00:00:00');
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const difference = Math.round((d - today) / 86400000);
  if (difference === 0) return 'Today';
  if (difference === 1) return 'Tomorrow';
  if (difference === -1) return 'Yesterday';
  return `${DAYS[(d.getDay() + 6) % 7]} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
};

// Ana page
export async function drawHomePage(holder) {
  holder.innerHTML = '';
  const timeOfDay = new Date().getHours();
  const greeting = timeOfDay < 5 ? 'Good night' : timeOfDay < 12 ? 'Good morning' : timeOfDay < 18 ? 'Good afternoon' : timeOfDay < 22 ? 'Good evening' : 'Good night';
  const label = localStorage.getItem('user-name') || '';
  const pageBody = h('div', { class: 'main-page' }, h('h1', { class: 'main-greeting', text: greeting + (label && label !== 'Me' ? ', ' + label : '') }));
  holder.append(pageBody);
  let d;
  try { d = await request('/main-page'); } catch (e) { pageBody.append(h('p', { class: 'muted', text: e.message })); return; }

  const section = (iconName, title, ...content) => h('section', { class: 'main-section' },
    h('div', { class: 'main-section-title' }, icon(iconName), h('span', { text: title })), ...content);

  const cards = h('div', { class: 'main-cards' }, ...(d.last_time.length ? d.last_time.map(s => h('div', {
    class: 'main-card', title: s.title, onclick: parentPageId => (parentPageId.ctrlKey || parentPageId.metaKey) ? emit('tab-new', s.id) : emit('go', s.id),
  },
  h('div', { class: 'main-card-cover', style: s.cover && /^(https?:|\/api\/)/.test(s.cover) ? { backgroundImage: `url("${s.cover.replace(/"/g, '')}")` } : {} }),
  s.icon ? h('div', { class: 'main-card-icon', text: s.icon }) : h('div', { class: 'main-card-icon svg', html: s.type === 'collection_view_page' ? ICON.table : ICON.page }),
  h('div', { class: 'main-card-name', text: s.title }),
  h('div', { class: 'main-card-time', text: timeDiff(s.time) }))) : [h('div', { class: 'muted', text: 'No visited pages yet.' })]));

  const groups = new Map();
  for (const y of d.upcoming) { if (!groups.has(y.date)) groups.set(y.date, []); groups.get(y.date).push(y); }
  const upcoming = h('div', { class: 'main-panel' }, ...(groups.size ? [...groups].map(([g, items]) => h('div', { class: 'main-day' },
    h('div', { class: 'main-day-name', text: dayName(g) }),
    ...items.map(y => h('div', { class: 'main-row', onclick: () => emit('open-row', y.id) },
      h('span', { class: 'main-row-icon', text: y.icon || '📄' }), h('span', { class: 'main-row-name', text: y.title }),
      h('span', { class: 'muted small-text', text: [y.hour, y.db].filter(Boolean).join(' · ') }))))) :
    [h('div', { class: 'muted main-empty', text: 'No dated records in the next 14 days.' })]),
  h('button', { class: 'main-secondary-button', onclick: () => emit('go', 'calendar') }, icon('calendar'), 'Open calendar'));

  const tasks = h('div', { class: 'main-panel' }, ...(d.task_list.length ? d.task_list.map(g => {
    const checkboxEl = h('input', { type: 'checkbox', class: 'todo-box' });
    checkboxEl.addEventListener('click', async parentPageId => {
      parentPageId.stopPropagation();
      await tx([op.set('block', g.id, ['prop', g.box], checkboxEl.checked)]);
      row.classList.toggle('done', checkboxEl.checked);
    });
    const row = h('div', { class: 'main-row', onclick: () => emit('open-row', g.id) }, checkboxEl,
      h('span', { class: 'main-row-name', text: g.title }), h('span', { class: 'muted small-text', text: g.db }));
    return row;
  }) : [h('div', { class: 'muted main-empty', text: 'No pending tasks.' })]));

  pageBody.append(
    section('history', 'Recently visited', cards),
    h('div', { class: 'main-two' }, section('calendar', 'Upcoming', upcoming), section('todo', 'Pending tasks', tasks)),
    section('mikrofon', 'Meeting notes', h('div', { class: 'main-panel horizontal' },
      h('span', { class: 'muted', text: 'When a meeting starts (Zoom, Teams, Meet...), the app notifies you; one click opens a templated note.' }),
      h('button', { class: 'button', onclick: () => createMeetingNote({}) }, icon('mikrofon'), 'New meeting note'))),
    section('calendar', 'Workspace statistics', await workspaceStatsSection()));
}

// Calendar (all databases): day, week or month view over the same records
let calendarView = 'month';
let calendarAnchor = null;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const weekStart = d => addDays(d, -((d.getDay() + 6) % 7));
const weekdayShort = d => DAYS[(d.getDay() + 6) % 7];

// First cell date, number of cells and the month used for "outside" shading.
function calendarRange(anchor) {
  if (calendarView === 'month') {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    return { start: weekStart(first), count: 42, month: first.getMonth() };
  }
  if (calendarView === 'week') return { start: weekStart(anchor), count: 7, month: anchor.getMonth() };
  return { start: anchor, count: 1, month: anchor.getMonth() };
}

function calendarTitle(anchor, range) {
  if (calendarView === 'month') return `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`;
  if (calendarView === 'week') {
    const end = addDays(range.start, 6);
    return `${range.start.getDate()} ${MONTHS[range.start.getMonth()]} – ${end.getDate()} ${MONTHS[end.getMonth()]} ${end.getFullYear()}`;
  }
  return `${weekdayShort(anchor)}, ${anchor.getDate()} ${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`;
}

function shiftCalendar(dir) {
  const a = calendarAnchor;
  if (calendarView === 'month') calendarAnchor = new Date(a.getFullYear(), a.getMonth() + dir, 1);
  else if (calendarView === 'week') calendarAnchor = addDays(a, 7 * dir);
  else calendarAnchor = addDays(a, dir);
}

export async function renderCalendar(holder) {
  if (!calendarAnchor) calendarAnchor = new Date();
  holder.innerHTML = '';
  const range = calendarRange(calendarAnchor);
  const last = addDays(range.start, range.count - 1);
  const pageBody = h('div', { class: 'global-calendar' });
  const go = change => { change(); renderCalendar(holder); };
  const viewButton = (view, label) => h('button', { class: 'button small' + (calendarView === view ? ' active' : ''), text: label, onclick: () => go(() => { calendarView = view; }) });
  pageBody.append(h('div', { class: 'cal-top' },
    h('h1', { text: calendarTitle(calendarAnchor, range) }), h('span', { class: 'gap' }),
    viewButton('day', 'Day'), viewButton('week', 'Week'), viewButton('month', 'Month'),
    h('button', { class: 'button small', text: '‹', title: 'Previous', onclick: () => go(() => shiftCalendar(-1)) }),
    h('button', { class: 'button small', text: 'Today', onclick: () => go(() => { calendarAnchor = new Date(); }) }),
    h('button', { class: 'button small', text: '›', title: 'Next', onclick: () => go(() => shiftCalendar(1)) })),
  h('div', { class: 'muted small-text', text: 'All date fields across databases. Click a record to open it in the side panel.' }));
  const isMonth = calendarView === 'month';
  const gridEl = h('div', Object.assign({ class: 'cal-grid' + (isMonth ? '' : ` cal-${calendarView}`) },
    isMonth ? {} : { style: { gridTemplateColumns: `repeat(${range.count}, minmax(0, 1fr))` } }),
  ...(isMonth ? DAYS.map(g => h('div', { class: 'cal-day-name', text: g })) : []));
  pageBody.append(gridEl);
  holder.append(pageBody);
  let records = [];
  try { records = (await request(`/calendar?begin=${keyName(range.start)}&done=${keyName(last)}`)).records; } catch (e) { notify(e.message, 'error'); }
  const daily = new Map();
  for (const k of records) {
    const s = new Date(k.date + 'T00:00:00'), e = new Date((k.end || k.date) + 'T00:00:00');
    for (let d = new Date(s); d <= e; d.setDate(d.getDate() + 1)) {
      const a = keyName(d);
      if (!daily.has(a)) daily.set(a, []);
      daily.get(a).push(k);
    }
  }
  const today = keyName(new Date());
  // Month cells show three records and a "+more" menu; week and day cells list all of them.
  const cap = isMonth ? 3 : Infinity;
  for (let i = 0; i < range.count; i++) {
    const d = addDays(range.start, i);
    const a = keyName(d);
    const items = daily.get(a) || [];
    const label = isMonth
      ? (d.getDate() === 1 ? `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}` : String(d.getDate()))
      : `${weekdayShort(d)} ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
    const cell = h('div', { class: 'cal-cell' + (isMonth && d.getMonth() !== range.month ? ' outside' : '') + (a === today ? ' today' : '') },
      h('div', { class: 'cal-num', text: label }),
      ...items.slice(0, cap).map(k => h('div', { class: 'cal-item', title: `${k.title} · ${k.db}`, onclick: () => emit('open-row', k.id) },
        h('span', { text: k.icon || '•' }), h('span', { class: 'cal-item-name', text: (k.hour ? k.hour + ' ' : '') + k.title }))),
      items.length > cap ? h('div', { class: 'cal-more', text: `+${items.length - cap} more`, onclick: e => menu(e.currentTarget, items.map(k => ({ name: k.title, icon: k.icon || '•', click: () => emit('open-row', k.id) }))) }) : null);
    // Clicking an empty part of a day creates a meeting note dated that day.
    cell.addEventListener('click', e => {
      if (e.target.closest('.cal-item, .cal-more')) return;
      createMeetingNote({ dateText: a });
    });
    gridEl.append(cell);
  }
}

// Meeting notes
async function meetingDatabase() {
  const settingsData = appState.space.settings || {};
  const existing = settingsData.meeting_db;
  if (existing) {
    try {
      const b = await request('/block/' + existing);
      const block = b.block || b;
      if (block.alive !== false && !block.moved_to_trash && block.collection_id) return { host: existing, newCollectionKey: block.collection_id, sema: settingsData.meeting_schema };
    } catch { /* deleted: recreate */ }
  }
  const schemaDef = { title: { name: 'Meeting', type: 'title' } };
  const dateProp = shortId(), app = shortId(), floorNo = shortId(), tagProp = shortId();
  schemaDef[dateProp] = { name: 'Date', type: 'date' };
  schemaDef[app] = { name: 'Application', type: 'select', options: [] };
  schemaDef[floorNo] = { name: 'Attendees', type: 'text' };
  schemaDef[tagProp] = { name: 'Tags', type: 'multi_select', options: [
    { id: 'plan', value: 'Planning', color: 'blue' }, { id: 'ders', value: 'Course', color: 'purple' }, { id: 'proje', value: 'Project', color: 'green' }] };
  const r = createBlockOps(appState.spaceId, { type: 'collection_view_page', parentTable: 'space', rt: [['Meeting notes']], format: { page_icon: '🎙' } });
  const newCollectionKey = newId(), table = newId(), calendar = newId();
  const ops = [...r.ops,
    op.set('collection', newCollectionKey, [], { name: 'Meeting notes', icon: '🎙', schema: schemaDef, parent_id: r.id, parent_table: 'block' }),
    op.set('collection_view', table, [], { type: 'table', name: 'All meetings', query2: { sort: [{ property: dateProp, direction: 'descending' }] }, format: {}, parent_id: r.id, parent_table: 'block' }),
    op.set('collection_view', calendar, [], { type: 'calendar', name: 'Calendar', query2: {}, format: { calendar_by: dateProp }, parent_id: r.id, parent_table: 'block' }),
    op.set('block', r.id, ['collection_id'], newCollectionKey),
    op.set('block', r.id, ['view_ids'], [table, calendar]),
    op.set('space', appState.spaceId, ['settings', 'meeting_db'], r.id),
    op.set('space', appState.spaceId, ['settings', 'meeting_schema'], { trh: dateProp, uyg: app, floorValue: floorNo, etk: tagProp }),
  ];
  B[r.id].collection_id = newCollectionKey;
  B[r.id].view_ids = [table, calendar];
  await tx(ops);
  appState.space.settings = { ...settingsData, meeting_db: r.id, meeting_schema: { trh: dateProp, uyg: app, floorValue: floorNo, etk: tagProp } };
  emit('tree', null);
  return { host: r.id, collection_id: newCollectionKey, sema: appState.space.settings.meeting_schema };
}

export async function openMeetingNotes() {
  const db = await meetingDatabase();
  emit('go', db.host);
}

export async function createMeetingNote({ application, dateText: dateValue = null } = {}) {
  const db = await meetingDatabase();
  const nowTime = dateValue ? new Date(dateValue + 'T00:00:00') : new Date();
  const timeOfDay = `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;
  const title = (application ? `${application} meeting` : 'Meeting') + ` · ${nowTime.getDate()} ${MONTHS[nowTime.getMonth()]} ${dateValue ? '' : timeOfDay}`.trimEnd();
  const rid = newId();
  const ops = [op.set('block', rid, [], { type: 'page', properties: { title: [[title]] }, format: { page_icon: '🎙' }, content: [], parent_id: db.host, parent_table: 'block', collection_id: db.newCollectionKey })];
  B[rid] = { id: rid, type: 'page', properties: { title: [[title]] }, format: { page_icon: '🎙' }, content: [], parent_id: db.host, parent_table: 'block', collection_id: db.newCollectionKey, alive: true, created_time: now(), last_edited_time: now() };
  const s = db.sema || {};
  if (s.trh) ops.push(op.set('block', rid, ['prop', s.trh], dateValue ? dateValue : `${keyName(nowTime)}T${timeOfDay}`));
  if (s.uyg && application) {
    // add the option to the schema if missing, then select it
    const columnRef = await request('/collections').then(l => l.find(k => k.id === db.newCollectionKey)).catch(() => null);
    const optionList = columnRef?.schema?.[s.uyg]?.options || [];
    let choice = optionList.find(o => o.value === application);
    if (!choice) {
      choice = { id: shortId(), value: application, color: ['blue', 'purple', 'green', 'orange', 'pink'][optionList.length % 5] };
      ops.push(op.set('collection', db.newCollectionKey, ['schema', s.uyg, 'options'], [...optionList, choice]));
    }
    ops.push(op.set('block', rid, ['prop', s.uyg], choice.id));
  }
  const add = (type, text = '', format = {}) => { const r = createBlockOps(rid, { type, rt: text ? [[text]] : [], format }); ops.push(...r.ops); };
  add('callout', 'Meeting notes: write the agenda, take notes on the discussion, and check off action items.', { page_icon: '🎙', block_color: 'gray_background' });
  add('heading2', 'Agenda'); add('bulleted_list');
  add('heading2', 'Notes'); add('text');
  add('heading2', 'To-do items'); add('todo');
  add('heading2', 'Decisions'); add('bulleted_list');
  await tx(ops);
  notify('Meeting note created');
  emit('go', rid);
  return rid;
}

// Meeting detection banner: visible after two consecutive positive results
let detectTime = null, positive = 0, negative = 0, dismissed = null, banner = null;
export function startMeetingDetection() {
  clearInterval(detectTime);
  if (localStorage.getItem('meeting-algila') === '0') { banner?.remove(); return; }
  const check = async () => {
    let d;
    try { d = await request('/meeting/status'); } catch { clearInterval(detectTime); return; }   // browser/network: not supported
    if (!d.support) { clearInterval(detectTime); return; }
    if (d.active) { positive += 1; negative = 0; } else { negative += 1; positive = 0; }
    const app = d.apps[0];
    if (positive >= 2 && app && dismissed !== app.name) bantShow(app, d.apps);
    if (negative >= 2) { dismissed = null; banner?.remove(); banner = null; }
  };
  check();
  detectTime = setInterval(check, 10000);
}

function bantShow(app, all) {
  if (banner?.isConnected && banner.dataset.uyg === app.name) return;
  banner?.remove();
  const label = app.type === 'browser' ? `${app.name} (in browser)` : app.name;
  banner = h('div', { class: 'meeting-banner', dataset: { uyg: app.name } },
    h('div', { class: 'tb-top' }, icon('mikrofon', 'tb-icon'), h('b', { text: 'Meeting detected' }), h('span', { class: 'gap' }),
      h('button', { class: 'top-button with-icon', title: 'Close', html: ICON.close, onclick: () => { dismissed = app.name; banner.remove(); banner = null; } })),
    h('div', { class: 'muted small-text', text: `${label} is using the microphone` + (app.udp ? ' · audio capture on' : '') + (all.length > 1 ? ` · +${all.length - 1} app` : '') }),
    h('div', { class: 'tb-buttons' },
      h('button', { class: 'button blue', text: 'Start taking notes', onclick: async () => { dismissed = app.name; banner.remove(); banner = null; await createMeetingNote({ application: app.name }); } }),
      h('button', { class: 'button', text: 'Take note now', onclick: () => { dismissed = app.name; banner.remove(); banner = null; } })));
  document.body.append(banner);
}

// Help button (bottom right)
export const SHORTCUTS = [
  ['Ctrl+K / Ctrl+P', 'Search'], ['Ctrl+N', 'New page'], ['Ctrl+T', 'New tab'], ['Ctrl+W', 'Close tab'], ['Ctrl+Tab', 'Next tab'],
  ['Ctrl+[ / Ctrl+]', 'Back / forward'], ['Ctrl+Shift+U', 'Go to top page'], ['Ctrl+G', 'Graph view'], ['Ctrl+\\', 'Sidebar'],
  ['Ctrl+Shift+L', 'Dark theme'], ['Ctrl+Shift+F', 'Focus mode'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
  ['/', 'Block menu'], ['@ ya da [[', 'Mention a page'], ['Ctrl+B / I / U / E', 'Bold / italic / underline / code'],
  ['Ctrl+D', 'Block duplicate'], ['Tab / Shift+Tab', 'Indent'], ['Ctrl+Shift+↑↓', 'Block move'], ['Ctrl+Alt+0..9', 'Change block type'],
  ['Esc', 'Select block'], ['Ctrl+Enter', 'Check to-do / open toggle']];
const MARKDOWN = [['#  ##  ###  ####', 'Title 1-4'], ['- * +', 'Madde checked list'], ['1.', 'Numbered list'], ['[]', 'To-do'],
  ['>', 'Dropdown list'], ['"', 'Quote'], ['```', 'Code block'], ['---', 'Divider'], ['**text**', 'Bold'], ['*text*', 'Italic'], ['`text`', 'Inline code'], ['~~text~~', 'Strikethrough']];

function tableModal(title, rows) {
  modal(h('div', { class: 'help-modal' }, h('h2', { text: title }),
    h('table', { class: 'shortcut-table' }, ...rows.map(([k, a]) => h('tr', {}, h('td', {}, h('kbd', { text: k })), h('td', { text: a }))))), { width: 520 });
}

export function helpMenu(target, { diagnostics } = {}) {
  menu(target, [
    { name: 'Keyboard shortcuts', icon: '⌨', click: () => tableModal('Keyboard shortcuts', SHORTCUTS) },
    { name: 'Markdown shortcuts', icon: 'M↓', click: () => tableModal('Markdown shortcuts', MARKDOWN) },
    { name: 'Meeting notes', icon: '🎙', click: () => openMeetingNotes() },
    { splitter: true },
    { name: 'Diagnostics info', icon: '🩺', click: () => diagnostics?.() },
    { name: 'About', icon: 'ℹ', click: () => tableModal('Potion', [['Backend', 'Python: Flask + waitress + sqlite3'], ['Window', 'pywebview (WebView2)'], ['Database', 'SQLite (WAL, FTS5)'], ['Course', 'Python programming · Manisa Celal Bayar University']]) },
  ], { width: 260 });
}

export function helpButton(diagnostics) {
  if (document.querySelector('.help-button')) return;
  document.body.append(h('button', { class: 'help-button', title: 'Help and shortcuts', html: ICON.help, onclick: e => helpMenu(e.currentTarget, { diagnostics }) }));
}

// Customize sidebar
export const SIDEBAR_ITEMS = [
  ['inbox', 'Inbox'], ['graph', 'Graph view'], ['settings', 'Settings'], ['import', 'Import content'],
  ['denetim', 'Audit log'], ['odak', 'Focus mode'], ['trash', 'Trash']];
export const SIDEBAR_SECTIONS = [['favorites', 'Favorites'], ['team', 'Team fields'], ['shared', 'Shared'], ['templates', 'Templates'], ['invite', 'Invite members card']];
const DEFAULT_CUSTOM = { customItems: [], sections: { favorites: true, team: true, shared: true, templates: false, invite: true } };

export function sidebarSpecial() {
  try {
    const d = JSON.parse(localStorage.getItem('sidebar-special') || 'null');
    return d ? { customItems: d.customItems || d.ogeler || [], sections: { ...DEFAULT_CUSTOM.sections, ...(d.sections || d.bolumler || {}) } } : structuredClone(DEFAULT_CUSTOM);
  } catch { return structuredClone(DEFAULT_CUSTOM); }
}

export function customizeSidebar(refresh) {
  const o = sidebarSpecial();
  const save = () => { localStorage.setItem('sidebar-special', JSON.stringify(o)); refresh(); };
  const checkboxEl = (selected, f) => { const k = h('input', { type: 'checkbox', checked: selected }); k.addEventListener('change', () => { f(k.checked); save(); }); return k; };
  modal(h('div', { class: 'customize-modal' },
    h('h2', { text: 'Customize sidebar' }),
    h('p', { class: 'muted small-text', text: 'Choose which shortcuts and sections appear in the sidebar. Hidden ones can still be opened from the Tools menu at the bottom left.' }),
    h('h3', { text: 'Shortcuts' }),
    ...SIDEBAR_ITEMS.map(([k, label]) => h('label', { class: 'setting-key' }, checkboxEl(o.customItems.includes(k), v => { o.customItems = v ? [...new Set([...o.customItems, k])] : o.customItems.filter(x => x !== k); }), h('span', {}, icon(k), ' ', label))),
    h('h3', { text: 'Sections' }),
    ...SIDEBAR_SECTIONS.map(([k, label]) => h('label', { class: 'setting-key' }, checkboxEl(o.sections[k], v => { o.sections[k] = v; }), h('span', { text: label }))),
    h('div', { class: 'row' }, h('span', { class: 'gap' }), h('button', { class: 'button', text: 'Reset to default', onclick: () => { localStorage.removeItem('sidebar-special'); localStorage.removeItem('invite-card-closed'); refresh(); notify('Sidebar reset to default'); } }))),
  { width: 440 });
}
