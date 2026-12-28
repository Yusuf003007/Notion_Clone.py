// Main module: shell, routing (#/page-id), top bar, side panel, preview (peek), shortcuts.
import { B, appState, request, event, emit, tx, op, sendAll, loadPageNames, titleText, loadPeople, myIdentity } from './api.js';
import { h, menu, notify, download, copyToClipboard, timeDiff, isLayerOpen, closeAll } from './ui.js';
import { Page, pageMarkdown, moveOps, loadPage } from './editor.js';
import { Edge, createPage, pageDelete, duplicatePage, openSearch, importContent, openTemplateMenu, collaborationWindow, diagnosticsWindow } from './sidebar.js';
import { setupTabs, routeChanged, newTab, closeTab, selectTab, nextTab, refreshTabs, closePageTabs, activeRoute, SPECIAL_ROUTES } from './tabs.js';
import { createMeetingNote, openMeetingNotes, startMeetingDetection, helpButton } from './special.js';
import { drawHomePage } from './home.js';
import { drawPomodoro } from './pomodoro.js';
import { drawHabits } from './habits.js';
import { drawStudyAssistant } from './studyai.js';
import { drawWeeklyPlanner } from './weekplanner.js';
import { layoutMeetingNote } from './meeting.js';
import { addDecision } from './decisions.js';
import { isWelcomePage, layoutWelcomePage } from './welcome.js';
import { isClassNotesPage, layoutClassNotes } from './classnotes.js';
import { isCoursePage, layoutCoursePage } from './coursepage.js';
import { commentsPanel, historyPanel } from './panel.js';
import { startLive, assets } from './live.js';
import { openChart } from './graph.js';
import { timeMachine } from './time.js';
import { pageAnalysis } from './analytics.js';
import { ICON } from './icons.js';
import { openFind } from './find.js';

const $ = s => document.querySelector(s);
const edge = new Edge($('#sidebar'), $('#top-left'));
const main = new Page($('#page-holder'));
const preview = new Page($('#peek-body'), { peek: true });
let activePage = main;
let panel = null;       // 'comment' | 'history' | null
let peekId = null;
let specialRoute = null;   // 'main-page' | 'calendar' | 'pomodoro' | null

// theme
function applyTheme() {
  let t = localStorage.getItem('theme') || localStorage.getItem('tema') || 'system';
  if (t === 'sistem') t = 'system';   // value stored by older versions
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  if (applyTheme.last_time !== dark) { applyTheme.last_time = dark; request('/desktop/window', { method: 'POST', body: { dark: dark } }).catch(() => {}); }
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
event.addEventListener('theme', applyTheme);
applyTheme();

// redirect
function readHash() {
  const m = /^#\/([\w-]+)(?:\?block=([\w-]+))?/.exec(location.hash);
  return m ? { id: m[1], block: m[2] } : null;
}

function showShell(custom) {
  $('#page-holder').hidden = custom;
  $('#special-holder').hidden = !custom;
}

async function openSpecial(id) {
  peekClose(false);
  await sendAll();
  specialRoute = id;
  showShell(true);
  if (panel) { panel = null; panelDraw(); }
  const holder = $('#special-holder');
  holder.scrollTop = 0;
  await (id === 'calendar' ? drawWeeklyPlanner(holder) : id === 'pomodoro' ? drawPomodoro(holder) : id === 'habits' ? drawHabits(holder) : id === 'studyai' ? drawStudyAssistant(holder) : drawHomePage(holder));
  localStorage.setItem('last-page', id);
  edge.active(id);
  topBar();
  routeChanged(id);
}

async function openPage(id, block) {
  if (SPECIAL_ROUTES[id]) return openSpecial(id);
  peekClose(false);
  specialRoute = null;
  showShell(false);
  try {
    await sendAll();
    await main.openIt(id, { blockId: block });
  } catch (e) {
    console.error('OPENPAGE', e && e.stack || e);
    const first = appState.space.pages.find(p => p !== id);
    $('#page-holder').innerHTML = '';
    $('#page-holder').append(h('div', { class: 'not-found' }, h('h2', { text: 'Page not found' }),
      h('p', { class: 'muted', text: 'It may have been deleted or moved to trash.' }),
      h('button', { class: 'button', text: 'Go to home page', onclick: () => go('main-page') })));
    $('#top-bar').innerHTML = '';
    routeChanged(id);
    return;
  }
  localStorage.setItem('last-page', id);
  edge.active(id);
  topBar();
  routeChanged(id);
  if (panel) panelDraw();
}

function go(id, { block } = {}) {
  const target = '#/' + id + (block ? '?block=' + block : '');
  if (location.hash === target) openPage(id, block);
  else location.hash = target;
}
addEventListener('hashchange', () => { const r = readHash(); if (r) openPage(r.id, r.block); });
const gitToRoute = route => { const [id, block] = String(route || 'main-page').split('?block='); go(id, { block }); };

// top bar
function topBar() {
  const headerBar = $('#top-bar');
  headerBar.classList.toggle('pomodoro-bar', specialRoute === 'pomodoro');
  const d = (icon, title, f, active, text) => h('button', { class: 'top-button' + (active ? ' active' : '') + (text ? ' icon-text' : ' with-icon'), title: title, onclick: e => f(e.currentTarget) },
    h('span', { class: 'top-svg', html: ICON[icon] }), text ? h('span', { text: text }) : null);
  if (specialRoute) {
    const [ik, label] = SPECIAL_ROUTES[specialRoute];
    headerBar.innerHTML = '';
    headerBar.append(h('div', { class: 'path' }, h('span', { class: 'path-item active' }, h('span', { class: 'path-svg', html: ICON[ik] }), label)),
      h('span', { class: 'gap' }),
      ...[specialRoute === 'calendar' ? d('mikrofon', 'New meeting note', () => createMeetingNote({}), false, 'Meeting note') : null,
        d('new', 'New page (Ctrl+N)', () => createPage(), false, 'New page')].filter(Boolean));
    return;
  }
  const v = main.data;
  const b = main.root;
  if (!v || !b) return;
  headerBar.innerHTML = '';
  const urlPath = h('div', { class: 'path' });
  for (const y of v.breadcrumb) urlPath.append(h('a', { class: 'path-item', text: y.title, onclick: e => (e.ctrlKey || e.metaKey) ? newTab(y.id) : go(y.id) }), h('span', { class: 'path-separator', text: '/' }));
  urlPath.append(h('span', { class: 'path-item active', id: 'path-title' }, (b.format?.page_icon ? b.format.page_icon + ' ' : '') + (titleText(b) || 'Untitled')));
  urlPath.append(privacyBadge(v, b));
  if (b.format?.block_locked) urlPath.append(h('span', { class: 'badge', text: '🔒 Locked' }));
  if (b.is_template) urlPath.append(h('span', { class: 'badge', text: '📋 Template' }));
  headerBar.append(...[
    urlPath,
    h('span', { class: 'gap' }),
    h('span', { class: 'edited', id: 'edited', text: 'Edited ' + timeDiff(b.last_edited_time) }),
    h('span', { class: 'presence-faces', id: 'presence-faces' }),
    d('lockState', 'Share and export', el => shareMenu(el), false, 'Share'),
    d('connection', 'Copy link (potion://)', () => copyToClipboard('potion://' + b.id)),
    panel ? d(panel === 'comment' ? 'comment' : 'history', panel === 'comment' ? 'Close comments' : 'Close history', () => panelChange(panel), true) : null,
    d(v.favorite ? 'starFilled' : 'star', v.favorite ? 'Remove from favorites' : 'Add to favorites', async () => { const r = await request('/favorite/' + b.id, { method: 'POST' }); v.favorite = r.favorite; topBar(); edge.upload(); }, v.favorite),
    d('more', 'Comments, history, style, analytics...', el => pageMenu(el))].filter(Boolean));
}

// badge next to the page path: where the page sits in the sidebar (Custom / team area / Shared)
function privacyBadge(v, b) {
  const rootId = v.breadcrumb[0]?.id || b.id;
  const rootButton = edge.data?.tree.find(x => x.id === rootId);
  const teams = appState.space.settings?.ekip_alanlari || [];
  const team = teams.find(e => e.id === rootButton?.team);
  const shared = !!edge.data?.team?.open;
  const badge = h('button', { class: 'privacy-badge', title: team ? `In team space ${team.name}` : shared ? 'Shared on the local network' : 'Only in your workspace',
    onclick: e => menu(e.currentTarget, [
      { title: 'Page location' },
      { name: 'Special', icon: '🔒', selected: !team, inactive: !rootButton, click: () => edge.pageTeam(rootId, null) },
      ...teams.map(x => ({ name: x.name, icon: x.icon || '🏠', selected: team?.id === x.id, inactive: !rootButton, click: () => edge.pageTeam(rootId, x.id) })),
      { name: 'New team area...', icon: '+', click: () => edge.teamCreate() },
      { splitter: true },
      { name: shared ? 'Sharing on · invite link' : 'Share on the local network...', icon: '👥', click: () => collaborationWindow() },
    ], { width: 250 }) },
  team ? h('span', { text: team.icon || '🏠' }) : h('span', { class: 'badge-svg', html: shared ? ICON.team : ICON.lockState }),
  h('span', { text: team ? team.name : shared ? 'Shared' : 'Special' }),
  h('span', { class: 'badge-svg ok', html: ICON.down }));
  return badge;
}

event.addEventListener('title', e => {
  if (e.detail.id === main.rootId) { const y = $('#path-title'); if (y) y.textContent = (main.root.format?.page_icon || '') + ' ' + (e.detail.text || 'Untitled'); }
  if (e.detail.id === peekId) { const p = $('#peek-title'); if (p) p.textContent = e.detail.text || 'Untitled'; }
});
// shared work (live)
// faces of people on the page go in the top bar; the
// colored marker next to it. Changes are applied to open pages on 'live-changed'.
const firstLetter = label => (label || '?').trim().split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();
function presenceDraw(list = assets) {
  const faces = $('#presence-faces');
  const hereList = list.filter(v => v.page && v.page === main.rootId);
  if (faces) {
    faces.innerHTML = '';
    for (const v of hereList.slice(0, 5)) faces.append(h('span', { class: 'presence-face', style: { background: v.color || '#888' }, title: `${v.name} on this page${v.local ? '' : ' (over the network)'}`, text: firstLetter(v.name) }));
    if (hereList.length > 5) faces.append(h('span', { class: 'presence-face extra', text: '+' + (hereList.length - 5) }));
    const others = list.length - hereList.length;
    if (others > 0) faces.append(h('span', { class: 'muted small-text', title: list.filter(v => v.page !== main.rootId).map(v => v.name).join(', '), text: `+${others} online` }));
  }
  document.querySelectorAll('.presence-mark').forEach(x => x.remove());
  document.querySelectorAll('.block.others').forEach(x => { x.classList.remove('others'); x.style.removeProperty('--presence-color'); });
  for (const v of list) {
    if (!v.block) continue;
    for (const el of document.querySelectorAll(`.block[data-id="${CSS.escape(v.block)}"]`)) {
      el.classList.add('others');
      el.style.setProperty('--presence-color', v.color || '#888');
      el.append(h('span', { class: 'presence-mark', style: { background: v.color || '#888' }, title: v.name + ' is typing here', text: firstLetter(v.name) }));
    }
  }
}
event.addEventListener('live-presence', e => presenceDraw(e.detail));
event.addEventListener('live-changed', async e => {
  const o = e.detail;
  if (o.tree || o.notification) edge.upload();
  for (const x of o.reminder || []) {
    if (x.kime !== myIdentity()) continue;
    notify(`⏰ Reminder: ${x.text}`);
    if (window.Notification?.permission === 'granted') try { new Notification('Reminder', { body: x.text }); } catch { }
  }
  await main.liveUpdate(o);
  if (peekId) await preview.liveUpdate(o);
  if (o.who && o.pages.includes(main.rootId)) { const d = $('#edited'); if (d) d.textContent = `${o.who} edited · just now`; }
  presenceDraw();
});
startLive();
loadPeople();

// chart view
event.addEventListener('open-graph', e => openChart({ merkezId: main.rootId, local: !!e.detail?.local, go: id => go(id) }));

event.addEventListener('saved', () => { const d = $('#edited'); if (d) d.textContent = 'Saved ✓'; });

// HTML export transfer: the page is built in the browser and downloaded from the server's short-lived store
async function htmlExportTransfer(b) {
  try {
    await sendAll();
    notify('Preparing HTML…');
    const { pageHtml } = await import('./export_html.js');
    const content = await pageHtml(b.id);
    const label = (titleText(b) || 'Untitled').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) + '.html';
    const r = await request('/export/temp', { method: 'POST', body: { name: label, content } });
    download(r.url);
  } catch (e) { notify('HTML export failed: ' + e.message, 'error'); }
}

function shareMenu(target) {
  const b = main.root;
  menu(target, [
    { title: 'Export' },
    { name: 'Markdown (.md)', icon: '⬇', click: () => download(`/api/export/${b.id}.md`) },
    { name: 'HTML (.html)', icon: '⬇', description: 'Includes images and equations', click: () => htmlExportTransfer(b) },
    b.collection_id ? { name: 'CSV (database)', icon: '⬇', click: () => download(`/api/export/collection/${b.collection_id}.csv`) } : null,
    { name: 'All workspace areas (ZIP)', icon: '🗜', click: () => download(`/api/export/${appState.spaceId}.zip`) },
    { name: 'Print / PDF', icon: '🖨', click: () => print() },
    { splitter: true },
    { name: 'Copy link', icon: '🔗', click: () => copyToClipboard('potion://' + b.id) },
    { name: 'Work together on the local network...', icon: '👥', click: () => collaborationWindow() },
    { name: 'Copy as Markdown', icon: '📋', click: () => copyToClipboard('# ' + titleText(b) + '\n\n' + pageMarkdown(b.id)) },
  ].filter(Boolean), { width: 260 });
}

function pageMenu(target) {
  const b = main.root;
  const f = b.format || {};
  const write = (k, v) => main.formatWrite(k, v);
  const text = pageMarkdown(b.id);
  const word = (text.match(/\S+/g) || []).length;
  menu(target, [
    { name: 'Comments', icon: '💬', selected: panel === 'comment', click: () => panelChange('comment') },
    { name: 'Page history', icon: '🕘', selected: panel === 'history', click: () => panelChange('history') },
    { name: 'Version history', icon: '⏱', description: 'Return to an earlier version', click: () => timeMachine(main.rootId) },
    { name: 'Open in new tab', icon: '⧉', shortcut: 'Ctrl+T', click: () => newTab(b.id) },
    { splitter: true },
    { name: 'Page analysis', icon: '📈', click: () => pageAnalysis(b.id, titleText(b)) },
    { name: 'Local graph', icon: '🕸', click: () => emit('open-graph', { local: true }) },
    { title: 'Text style' },
    { name: 'Default', icon: 'Ag', selected: !f.page_font || f.page_font === 'default', click: () => write('page_font', null) },
    { name: 'Serif', icon: 'Ag', selected: f.page_font === 'serif', click: () => write('page_font', 'serif') },
    { name: 'Mono', icon: 'Ag', selected: f.page_font === 'mono', click: () => write('page_font', 'mono') },
    { splitter: true },
    { name: 'Small text', icon: 'ᴀ', selected: !!f.page_small_text, click: () => write('page_small_text', !f.page_small_text || null) },
    { name: 'Full width', icon: '↔', selected: !!f.page_full_width, click: () => write('page_full_width', !f.page_full_width || null) },
    { name: 'Lock page', icon: '🔒', selected: !!f.block_locked, click: () => { write('block_locked', !f.block_locked || null); setTimeout(topBar, 50); } },
    { name: 'Mark as template', icon: '📋', selected: !!b.is_template, click: async () => { b.is_template = !b.is_template; await tx([op.set('block', b.id, ['is_template'], b.is_template ? 1 : 0)]); edge.upload(); topBar(); } },
    { name: 'Focus mode', icon: '🎯', shortcut: 'Ctrl+Shift+F', click: () => focusMode() },
    { splitter: true },
    { name: 'Duplicate', icon: '⧉', click: () => duplicatePage(b.id) },
    { name: 'Move', icon: '↪', click: () => movePage(target) },
    { name: 'Import content (md/csv)', icon: '📥', click: () => importContent({ pageId: b.id }) },
    { name: 'Move to trash', icon: '🗑', danger: true, click: () => pageDelete(b.id) },
    { splitter: true },
    { name: `${word} words · ${text.length} characters`, icon: 'ℹ', inactive: true },
    { name: 'Created ' + timeDiff(b.created_time), icon: '🕘', inactive: true },
  ], { width: 260 });
}

async function movePage(target) {
  const id = main.rootId;
  const list = await loadPageNames();
  const isBottom = sid => { let p = B[sid]?.parent_id; while (p) { if (p === id) return true; p = B[p]?.parent_id; } return false; };
  menu(target, [
    { name: 'Workspace root (top level)', icon: '📒', click: () => transfer(appState.spaceId, 'space') },
    ...list.filter(s => s.id !== id && !s.collection && !isBottom(s.id)).map(s => ({ name: s.title, icon: s.icon || '📄', click: () => transfer(s.id, 'block') })),
  ], { filter: true, width: 300 });
  async function transfer(targetId, table) {
    await sendAll();
    const b = B[id];
    if (b.parent_table !== 'space' && !B[b.parent_id]?.content) await loadPage(b.parent_id);
    if (table === 'block' && !B[targetId]?.content) await loadPage(targetId);
    await tx(moveOps(id, targetId, table, {}));
    notify('Page moved');
    edge.upload();
    openPage(id);
  }
}

// side panel
function panelChange(kind, option) {
  panel = panel === kind && !option ? null : kind;
  panelDraw(option);
  topBar();
}

function panelDraw(option = {}) {
  const holder = $('#side-panel');
  document.body.classList.toggle('panel-open', !!panel);
  if (!panel) { holder.innerHTML = ''; return; }
  const page = peekId && option.peek ? preview : main;
  if (panel === 'comment') commentsPanel(holder, page, option);
  else historyPanel(holder, page, { undoAction: undo, redo });
}

event.addEventListener('open-comments', async e => {
  const { blockId, go: mustGo } = e.detail || {};
  if (mustGo && blockId && !B[blockId]) {
    const v = await request('/block/' + blockId).catch(() => null);
    let p = v, n = 0;
    while (p && p.type !== 'page' && p.type !== 'collection_view_page' && n++ < 20) p = await request('/block/' + p.parent_id).catch(() => null);
    if (p) { go(p.id); setTimeout(() => panelChange('comment', { focusBlock: blockId }), 300); }
    return;
  }
  panelChange('comment', { focusBlock: blockId, peek: peekId && preview.shell.querySelector(`[data-id="${blockId}"]`) });
});
event.addEventListener('comment-start', e => panelChange('comment', { newBlock: e.detail.blockId }));

// preview (database row in the side panel)
async function peekOpen(id) {
  await sendAll();
  peekId = id;
  document.body.classList.add('peek-open');
  try { await preview.openIt(id); } catch (e) { notify(e.message, 'error'); peekClose(); return; }
  $('#peek-title').textContent = titleText(B[id]) || 'Untitled';
  activePage = preview;
}

function peekClose(refresh = true) {
  if (!peekId) return;
  peekId = null;
  document.body.classList.remove('peek-open');
  activePage = main;
  if (refresh) sendAll().then(() => main.databases.forEach(v => v.refresh()));
}

$('#peek-close').addEventListener('click', () => peekClose());
$('#peek-full').addEventListener('click', () => { const id = peekId; peekClose(false); go(id); });
event.addEventListener('open-row', e => peekOpen(e.detail));

// global events
let treeTime;
event.addEventListener('tree', () => { clearTimeout(treeTime); treeTime = setTimeout(async () => { await Promise.all([edge.upload(), loadPageNames()]); refreshTabs(); }, 150); });
event.addEventListener('tab-new', e => newTab(e.detail || 'main-page'));
event.addEventListener('meeting-note', e => createMeetingNote(e.detail || {}).catch(err => notify(err.message, 'error')));
event.addEventListener('open-meeting', () => openMeetingNotes().catch(err => notify(err.message, 'error')));
event.addEventListener('team-changed', () => setTimeout(topBar, 250));
event.addEventListener('sidebar-loaded', () => { if (!specialRoute && main.root) topBar(); });
event.addEventListener('title', () => refreshTabs());
event.addEventListener('go', e => go(e.detail));
event.addEventListener('go-to-block', e => main.goToBlock(e.detail));
event.addEventListener('error', e => notify(e.detail, 'error'));
event.addEventListener('odak', e => { activePage = e.detail.page; });
event.addEventListener('refresh', () => refreshAll());
event.addEventListener('deleted', e => {
  closePageTabs(e.detail);
  if (e.detail === main.rootId && !specialRoute) { const r = activeRoute(); gitToRoute(r && r.split('?')[0] !== e.detail ? r : 'main-page'); }
});
event.addEventListener('pick-template', e => openTemplateMenu(e.detail.target, e.detail.pageId, edge));
event.addEventListener('import-content', e => importContent(e.detail));
event.addEventListener('sidebar-change', () => sidebarChange());
event.addEventListener('focus-mode', () => focusMode());
event.addEventListener('page-drawn', e => { if (e.detail.page === main && !specialRoute) topBar(); });
// Meeting notes get a marker class so their layout can be styled in style.css.
// A meeting note is a page with the microphone icon that lives in a database.
event.addEventListener('page-drawn', e => {
  const root = e.detail.page?.root;
  const isMeetingNote = !!root && root.format?.page_icon === '🎙' && !!root.collection_id;
  const pageEl = e.detail.page?.shell?.querySelector('.page');
  pageEl?.classList.toggle('meeting-note', isMeetingNote);
  // Database pages (Task Tracker and the like) get the database theme. Their status and tag colors are unchanged.
  pageEl?.classList.toggle('db-page', root?.type === 'collection_view_page' && !!root?.collection_id);
  const isClassNotes = isClassNotesPage(root);
  pageEl?.classList.toggle('class-notes-page', isClassNotes);
  if (isClassNotes && pageEl) layoutClassNotes(pageEl, { pageId: root.id }).catch(() => {});
  const isCourse = !isClassNotes && isCoursePage(root);
  pageEl?.classList.toggle('course-page', isCourse);
  if (isCourse && pageEl) layoutCoursePage(pageEl);
  const isWelcome = isWelcomePage(root);
  pageEl?.classList.toggle('welcome-page', isWelcome);
  if (isWelcome && pageEl) layoutWelcomePage(pageEl);
  if (isMeetingNote && pageEl) applyMeetingLayout(pageEl, root);
});

// Card layout for a meeting note. Also re-applied when the editor rebuilds the block list (Enter, delete),
// because that rebuild removes the cards and the page is not drawn again.
function applyMeetingLayout(pageEl, root) {
  layoutMeetingNote(pageEl, {
    pageId: root.id,
    onAddDecision: () => addDecision(root.id, root.collection_id).catch(err => notify(err.message, 'error')),
  });
}

event.addEventListener('blocks-refilled', e => {
  const root = e.detail.page?.root;
  const pageEl = e.detail.page?.shell?.querySelector('.page');
  const isMeetingNote = !!root && root.format?.page_icon === '🎙' && !!root.collection_id;
  if (isMeetingNote && pageEl) applyMeetingLayout(pageEl, root);
});

async function refreshAll() {
  await Promise.all([edge.upload(), loadPageNames()]);
  refreshTabs();
  if (specialRoute) { await openSpecial(specialRoute); return; }
  try { await main.refresh(); } catch { /* page may have been deleted */ }
  if (!B[main.rootId] || B[main.rootId].alive === false) { go('main-page'); return; }
  if (peekId) await preview.refresh();
  topBar();
  if (panel) panelDraw();
}

async function undo() {
  await sendAll();
  try { await request('/undo', { method: 'POST' }); notify('Undone'); }
  catch (e) { notify(e.message, 'error'); return; }
  await refreshAll();
}

async function redo() {
  await sendAll();
  try { await request('/redo', { method: 'POST' }); notify('Redone'); }
  catch (e) { notify(e.message, 'error'); return; }
  await refreshAll();
}

function sidebarChange() {
  document.body.classList.toggle('sidebar-closed');
  localStorage.setItem('sidebar-closed', document.body.classList.contains('sidebar-closed') ? '1' : '0');
  topBar();
}

// focus mode
let focusTimer = null;
function focusMode() {
  const open = document.body.classList.toggle('focus-mode');
  $('#focus-counter')?.remove();
  clearInterval(focusTimer);
  if (!open) return;
  let remaining = 25 * 60, running = false;
  const text = h('span', { class: 'counter-text', text: '25:00' });
  const buttonEl = h('button', { class: 'small-button', text: '▶ Start' });
  const updateRow = () => { text.textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`; };
  buttonEl.addEventListener('click', () => {
    running = !running;
    buttonEl.textContent = running ? '⏸ Pause' : '▶ Continue';
    clearInterval(focusTimer);
    if (running) focusTimer = setInterval(() => {
      remaining--;
      updateRow();
      if (remaining <= 0) { clearInterval(focusTimer); notify('Pomodoro finished, take a 5 minute break!', 'info', 6000); remaining = 25 * 60; running = false; buttonEl.textContent = '▶ Start'; updateRow(); }
    }, 1000);
  });
  document.body.append(h('div', { id: 'focus-counter' }, h('span', { text: '🎯' }), text, buttonEl,
    h('button', { class: 'small-button', text: '↺', title: 'Reset', onclick: () => { remaining = 25 * 60; updateRow(); } }),
    h('button', { class: 'small-button', text: '✕', title: 'Exit focus mode (Esc)', onclick: () => focusMode() })));
}

// keyboard
document.addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (ctrl && !e.shiftKey && k === 'g') { e.preventDefault(); emit('open-graph', {}); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k === 't') { e.preventDefault(); newTab(); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k === 'w') { e.preventDefault(); closeTab(); return; }
  if (ctrl && e.key === 'Tab') { e.preventDefault(); nextTab(e.shiftKey ? -1 : 1); return; }
  if (ctrl && !e.shiftKey && !e.altKey && /^[1-9]$/.test(e.key)) { e.preventDefault(); selectTab(e.key === '9' ? 1e9 : +e.key - 1); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k === 'n') { e.preventDefault(); createPage(); return; }
  if (ctrl && !e.altKey && e.key === '[') { e.preventDefault(); history.back(); return; }
  if (ctrl && !e.altKey && e.key === ']') { e.preventDefault(); history.forward(); return; }
  if (ctrl && e.shiftKey && k === 'u') { e.preventDefault(); const y = main.data?.breadcrumb; if (!specialRoute && y?.length) go(y[y.length - 1].id); return; }
  const textField = e.target.closest?.('input, textarea, select');
  const inText = e.target.closest?.('[contenteditable="true"]');
  if (ctrl && k === 'p') { e.preventDefault(); closeAll(); openSearch(); return; }
  if (ctrl && !e.altKey && !e.shiftKey && (k === 'f' || k === 'h')) { e.preventDefault(); if (!specialRoute || activePage.peek) openFind(activePage, { replaceValue: k === 'h' }); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k === 'k') { e.preventDefault(); openSearch(); return; }
  if (ctrl && k === 's') { e.preventDefault(); sendAll().then(() => notify('All changes saved')); return; }
  if (ctrl && e.key === '\\') { e.preventDefault(); sidebarChange(); return; }
  if (ctrl && e.shiftKey && k === 'l') { e.preventDefault(); const dark = document.documentElement.classList.contains('dark'); localStorage.setItem('theme', dark ? 'open' : 'dark'); applyTheme(); return; }
  if (ctrl && e.shiftKey && k === 'f') { e.preventDefault(); focusMode(); return; }
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); history.back(); return; }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); history.forward(); return; }
  if (textField) return;
  if (ctrl && !e.shiftKey && k === 'z') { e.preventDefault(); undo(); return; }
  if (ctrl && ((e.shiftKey && k === 'z') || k === 'y')) { e.preventDefault(); redo(); return; }
  if (isLayerOpen()) return;
  if (!inText && activePage.selectedKey(e)) return;
  if (e.key === 'Escape') {
    if (peekId) { peekClose(); return; }
    if (document.body.classList.contains('focus-mode')) { focusMode(); return; }
    if (panel) { panelChange(panel); }
  }
});

// send pending edits when leaving the page
addEventListener('beforeunload', () => { sendAll(); });
setInterval(() => { const b = main.root; const d = $('#edited'); if (b && d && !d.textContent.includes('✓')) d.textContent = 'Edited ' + timeDiff(b.last_edited_time); }, 30000);

// startup
(async function start() {
  if (localStorage.getItem('sidebar-closed') === '1') document.body.classList.add('sidebar-closed');
  try {
    const spaces = await request('/space');
    appState.space = spaces[0];
    appState.spaceId = spaces[0].id;
    await Promise.all([edge.upload(), loadPageNames()]);
  } catch (e) {
    document.body.innerHTML = `<div class="not-found"><h2>Could not connect to the server</h2><p>${e.message}</p></div>`;
    return;
  }
  $('#tab-nav').append(
    h('button', { class: 'top-icon', title: 'Back (Ctrl+[)', html: ICON.back, onclick: () => history.back() }),
    h('button', { class: 'top-icon', title: 'Forward (Ctrl+])', html: ICON.forwardFn, onclick: () => history.forward() }));
  setupTabs($('#tabs'), { go: gitToRoute });
  helpButton(diagnosticsWindow);
  startMeetingDetection();
  const r = readHash();
  const valid = x => x && (SPECIAL_ROUTES[x.split('?')[0]] || appState.pages.has(x.split('?')[0]));
  const lastItem = localStorage.getItem('last-page');
  if (r) openPage(r.id, r.block);
  else gitToRoute([activeRoute(), lastItem].find(valid) || 'main-page');
})();
