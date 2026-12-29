// Left sidebar: workspace, search, inbox, settings, favorites, page tree,
// templates, import, trash.
import { presenceSend } from './live.js';
import { ICON, iconEl } from './icons.js';
import { auditLog } from './analytics.js';
import { aiSettingsUi } from './ai.js';
import { sidebarSpecial, customizeSidebar, SIDEBAR_ITEMS, helpMenu, SHORTCUTS, startMeetingDetection } from './special.js';
import { B, appState, op, tx, request, newId, shortId, emit, event, loadPageNames, sendAll, userColor, pageName } from './api.js';
import { esc } from './rich_text.js';
import { h, menu, popover, modal, notify, confirmBtn, ask, pickEmoji, timeDiff, download, copyToClipboard, containsText } from './ui.js';
import { createBlockOps, moveOps, trashMoveOps, copyOps, loadPage, mdBlocks, blocksAddOps } from './editor.js';
import { dbCreateOps } from './database.js';
import { htmlBlocks } from './paste.js';

export async function createPage(parentId = null, { ac: openIt = true, type = 'page', title = '', team = null } = {}) {
  let r;
  if (!parentId) r = createBlockOps(appState.spaceId, { type, parentTable: 'space', rt: title ? [[title]] : [], format: team ? { ekip_alani: team } : {} });
  else {
    if (!B[parentId] || !B[parentId].content) await loadPage(parentId);
    r = createBlockOps(parentId, { type, rt: title ? [[title]] : [] });
  }
  await tx(r.ops);
  if (parentId) localStorage.setItem('open:' + parentId, '1');
  emit('tree', null);
  if (openIt) { emit('go', r.id); if (!title && type === 'page') focusNewTitle(r.id); }
  return r.id;
}

// A new, untitled page starts with the cursor in its title (as after Ctrl+N in Notion).
function focusNewTitle(id) {
  let tries = 0;
  const timer = setInterval(() => {
    const el = document.querySelector('#page-holder .page-title');
    if (el && location.hash.endsWith(id)) {
      clearInterval(timer);
      if (!el.textContent.trim() && el.isContentEditable) el.focus();
    } else if (++tries > 40) clearInterval(timer);
  }, 50);
}

export class Edge {
  constructor(el, topEl) {
    this.el = el;
    this.topEl = topEl;      // left part of the window's top row, at the edge's width
    this.data = null;
    this.aktifId = null;
    event.addEventListener('title', e => {
      this.el.querySelectorAll(`[data-page="${CSS.escape(e.detail.id)}"] > .tree-row .tree-name, .sidebar-item[data-page="${CSS.escape(e.detail.id)}"] .tree-name`)
        .forEach(x => { x.textContent = e.detail.text || 'Untitled'; });
    });
    this.resizer();
  }

  async upload() {
    const [spaces, data] = await Promise.all([request('/space'), request('/edges/' + appState.spaceId)]);
    appState.space = spaces.find(s => s.id === appState.spaceId) || spaces[0];
    this.data = data;
    this.drawAll();
    emit('sidebar-loaded');
  }

  active(id) {
    this.aktifId = id;
    this.el.querySelectorAll('.tree-row.active').forEach(x => x.classList.remove('active'));
    this.el.querySelectorAll(`[data-page="${CSS.escape(id)}"] > .tree-row`).forEach(x => x.classList.add('active'));
    this.el.querySelectorAll('.sidebar-button').forEach(x => x.classList.toggle('active', !!x.dataset.rota && x.dataset.rota === id));
  }

  // workspace icon, open/close sidebar | inbox, new page
  topDraw() {
    if (!this.topEl || !this.data) return;
    const s = appState.space, v = this.data;
    const ib = (icon, title, f, addOn) => h('button', { class: 'top-icon', title: title, onclick: e => f(e.currentTarget) }, h('span', { class: 'top-icon-svg', html: ICON[icon] }), addOn || null);
    this.topEl.innerHTML = '';
    this.topEl.append(
      h('button', { class: 'top-icon top-area', title: (s.name || 'Workspace area') + ' menu', text: s.icon || '📒', onclick: e => this.areaMenu(e.currentTarget) }),
      ib('sidebarToggle', 'Toggle sidebar (Ctrl+\\)', () => emit('sidebar-change')),
      h('span', { class: 'gap' }),
      ib('inbox', 'Inbox', el => this.inboxBox(el), v.unread ? h('span', { class: 'top-badge', text: v.unread > 9 ? '9+' : String(v.unread) }) : null),
      ib('new', 'New page (Ctrl+N)', () => createPage()));
  }

  drawAll() {
    const s = appState.space;
    const v = this.data;
    const own = sidebarSpecial();
    this.topDraw();
    this.el.innerHTML = '';
    const item = (icon, label, f, addOn, class_name = '') => h('div', { class: 'sidebar-item ' + class_name, onclick: f }, ICON[icon] ? iconEl(icon) : h('span', { class: 'sidebar-icon', text: icon }), h('span', { class: 'tree-name', text: label }), addOn || null);
    const pill = (icon, label, route, f, labeled) => h('button', { class: 'sidebar-button' + (labeled ? ' tagged' : ''), title: label, dataset: { rota: route || '' }, onclick: f },
      h('span', { class: 'button-icon', html: ICON[icon] }), labeled ? h('span', { text: label }) : null);
    this.el.append(
      h('button', { class: 'sidebar-search', title: 'Search (Ctrl+K)', onclick: () => openSearch() },
        h('span', { class: 'button-icon', html: ICON.searchText }), h('span', { class: 'sidebar-search-text', text: 'Search or go' }), h('kbd', { text: 'Ctrl+K' })),
      h('div', { class: 'sidebar-buttons' },
        pill('parentPageId', 'Home', 'main-page', () => emit('go', 'main-page'), true),
        pill('mikrofon', 'Meeting notes', s.settings?.meeting_db, () => emit('open-meeting')),
        pill('calendar', 'Calendar', 'calendar', () => emit('go', 'calendar')),
        pill('todo', 'Pomodoro', 'pomodoro', () => emit('go', 'pomodoro')),
        pill('graph', 'Habit Tracker', 'habits', () => emit('go', 'habits')),
        pill('ai', 'AI Study Assistant', 'studyai', () => emit('go', 'studyai'))),
      item('new', 'New page', () => createPage()),
      item('mikrofon', 'Meeting note', () => emit('meeting-note', {})),
      ...SIDEBAR_ITEMS.filter(([k]) => own.customItems.includes(k)).map(([k, label]) => item(k, label, e => this.itemRun(k, e.currentTarget),
        k === 'inbox' && v.unread ? h('span', { class: 'badge blue', text: v.unread }) : null)));

    const scrolling = h('div', { class: 'sidebar-scroll' });
    if (own.sections.favorites && v.favorites.length) {
      scrolling.append(this.section('Favorites', v.favorites.map(f => this.nodeEl({ ...f, cocuklar: [] }, 0, true))));
    }
    const teams = s.settings?.ekip_alanlari || [];
    const teamIds = new Set(teams.map(e => e.id));
    const custom = v.tree.filter(d => !d.team || !teamIds.has(d.team));
    const specialSection = this.section('Private', custom.length ? custom.map(d => this.nodeEl(d, 0)) : [h('div', { class: 'tree-empty muted', style: { paddingLeft: '14px' }, text: 'No private pages' })], () => createPage(), 'Add private page');
    this.teamDropBind(specialSection.firstChild, null);
    scrolling.append(specialSection);
    if (own.sections.team) {
      scrolling.append(this.section('Team areas', [
        ...teams.map(e => this.teamNode(e, v.tree.filter(d => d.team === e.id))),
        teams.length ? null : item('arti', 'Create team area', () => this.teamCreate(), null, 'muted-item'),
      ].filter(Boolean), () => this.teamCreate(), 'New team area'));
    }
    if (own.sections.shared) {
      scrolling.append(this.section('Shared', [
        ...(v.shared || []).map(p => this.nodeEl({ ...p, cocuklar: [] }, 0, true, p.who)),
        item('arti', v.team?.open ? 'Sharing on · invite link' : 'Start collaborating', () => collaborationWindow(), null, 'muted-item'),
      ]));
    }
    if (own.sections.templates) {
      const templates = v.templates.map(sideItem => h('div', { class: 'sidebar-item template', dataset: { page: sideItem.id }, onclick: () => emit('go', sideItem.id) },
        h('span', { class: 'sidebar-icon', text: sideItem.icon || '📋' }), h('span', { class: 'tree-name', text: sideItem.title }),
        h('button', { class: 'tree-button', text: 'Use', title: 'Create a new page from this template', onclick: e => { e.stopPropagation(); pageFromTemplate(sideItem.id); } })));
      scrolling.append(this.section('Templates', [...templates, item('arti', 'New template', () => templateCreate(), null, 'muted-item')]));
    }
    this.el.append(scrolling);

    const bottomSide = h('div', { class: 'sidebar-bottom' }, item('customizeFn', 'Customize sidebar', () => customizeSidebar(() => this.drawAll()), null, 'muted-item'));
    if (own.sections.invite && localStorage.getItem('invite-card-closed') !== '1') {
      bottomSide.append(h('div', { class: 'invite-card', onclick: () => collaborationWindow() },
        h('span', { class: 'invite-icon', html: ICON.invite }),
        h('div', { class: 'invite-text' }, h('b', { text: 'Invite members' }), h('div', { text: 'Work together with your team on the local network.' })),
        h('button', { class: 'invite-close', title: 'Close', html: ICON.close, onclick: e => { e.stopPropagation(); localStorage.setItem('invite-card-closed', '1'); this.drawAll(); } })));
    }
    bottomSide.append(h('div', { class: 'sidebar-footer' },
      h('button', { class: 'bottom-field', title: 'Workspace area menu', onclick: e => this.areaMenu(e.currentTarget) },
        h('span', { class: 'field-icon', text: s.icon || '📒' }), h('span', { class: 'field-name', text: s.name || 'Workspace area' }), h('span', { class: 'button-icon small', html: ICON.down })),
      h('button', { class: 'top-icon', title: 'Help and shortcuts', html: ICON.help, onclick: e => helpMenu(e.currentTarget, { diagnostics: diagnosticsWindow }) }),
      h('button', { class: 'top-icon', title: 'Tools', html: ICON.apps, onclick: e => this.toolsMenu(e.currentTarget) })));
    this.el.append(bottomSide);
    if (this.aktifId) this.active(this.aktifId);
  }

  itemRun(k, el) {
    if (k === 'inbox') this.inboxBox(el);
    else if (k === 'graph') emit('open-graph', {});
    else if (k === 'settings') settingsPanel();
    else if (k === 'import') importContent({});
    else if (k === 'denetim') auditLog();
    else if (k === 'odak') emit('focus-mode');
    else if (k === 'trash') trashBox(el);
  }

  // app grid: tools hidden from the sidebar are here
  toolsMenu(target) {
    menu(target, [
      { name: 'Inbox', icon: '📥', click: () => this.inboxBox(target) },
      { name: 'Graph view', icon: '🕸', shortcut: 'Ctrl+G', click: () => emit('open-graph', {}) },
      { name: 'Calendar', icon: '📅', click: () => emit('go', 'calendar') },
      { name: 'Habit Tracker', icon: '📈', click: () => emit('go', 'habits') },
      { name: 'AI Study Assistant', icon: '🤖', click: () => emit('go', 'studyai') },
      { name: 'Meeting notes', icon: '🎙', click: () => emit('open-meeting') },
      { splitter: true },
      { name: 'Import content', icon: '⬆', click: () => importContent({}) },
      { name: 'Templates', icon: '📋', click: () => { const o = sidebarSpecial(); o.sections.templates = true; localStorage.setItem('sidebar-special', JSON.stringify(o)); this.drawAll(); } },
      { name: 'Audit log', icon: '🧾', click: () => auditLog() },
      { name: 'Focus mode', icon: '🎯', shortcut: 'Ctrl+Shift+F', click: () => emit('focus-mode') },
      { name: 'Trash', icon: '🗑', click: () => trashBox(target) },
      { splitter: true },
      { name: 'Diagnostics', icon: '🩺', click: () => diagnosticsWindow() },
      { name: 'Settings', icon: '⚙️', click: () => settingsPanel() },
    ], { width: 250, dirFlag: 'ust' });
  }

  section(label, items, add, addTitle = 'Add page') {
    const closed = localStorage.getItem('section:' + label) === '1';
    const pageBody = h('div', { class: 'section-body', hidden: closed }, ...items);
    return h('div', { class: 'section' },
      h('div', { class: 'section-title', onclick: () => { localStorage.setItem('section:' + label, pageBody.hidden ? '0' : '1'); pageBody.hidden = !pageBody.hidden; } },
        h('span', { text: label }), add ? h('button', { class: 'tree-button', html: ICON.arti, title: addTitle, onclick: e => { e.stopPropagation(); add(); } }) : null),
      pageBody);
  }

  // team areas
  teamList() { return appState.space.settings?.ekip_alanlari || []; }

  async teamsWrite(list) {
    await tx([op.set('space', appState.spaceId, ['settings', 'ekip_alanlari'], list)]);
    appState.space.settings = { ...(appState.space.settings || {}), ekip_alanlari: list };
    this.upload();
  }

  async teamCreate() {
    const label = await ask('Team area name', this.teamList().length ? '' : 'General', { description: 'Team area pages are grouped by topic or team.' });
    if (!label) return;
    await this.teamsWrite([...this.teamList(), { id: shortId() + shortId(), name: label, icon: ['🏠', '📚', '🚀', '🎓', '💼'][this.teamList().length % 5] }]);
  }

  async pageTeam(id, teamId) {
    await sendAll();
    if (!B[id]) await loadPage(id);
    const ops = [];
    if (B[id].parent_table !== 'space') {
      if (!B[B[id].parent_id]?.content) await loadPage(B[id].parent_id);
      ops.push(...moveOps(id, appState.spaceId, 'space', {}));
    }
    ops.push(op.set('block', id, ['format', 'ekip_alani'], teamId || null));
    B[id].format = { ...B[id].format, ekip_alani: teamId || undefined };
    await tx(ops);
    const e = this.teamList().find(x => x.id === teamId);
    notify(e ? `Moved ${e.name} to team area` : 'Moved to Private pages');
    emit('tree', null);
    emit('team-changed');
  }

  teamDropBind(el, teamId) {
    el.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-page')) { e.preventDefault(); el.classList.add('drop-target'); } });
    el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
    el.addEventListener('drop', e => {
      el.classList.remove('drop-target');
      const id = e.dataTransfer.getData('text/x-page');
      if (!id) return;
      e.preventDefault();
      this.pageTeam(id, teamId).catch(err => notify(err.message, 'error'));
    });
  }

  teamNode(e, pages) {
    const open = localStorage.getItem('open:team:' + e.id) !== '0';
    const row = h('div', { class: 'tree-row team-row' },
      h('span', { class: 'team-icon', text: e.icon || '🏠' }),
      h('span', { class: 'tree-name', text: e.name }),
      h('span', { class: 'tree-tools' },
        h('button', { class: 'tree-button', html: ICON.more, title: 'Team area settings', onclick: parentPageId => { parentPageId.stopPropagation(); this.teamMenu(e, parentPageId.currentTarget); } }),
        h('button', { class: 'tree-button', html: ICON.arti, title: 'Add page to this team area', onclick: parentPageId => { parentPageId.stopPropagation(); localStorage.setItem('open:team:' + e.id, '1'); createPage(null, { team: e.id }); } })));
    row.addEventListener('click', () => { localStorage.setItem('open:team:' + e.id, open ? '0' : '1'); this.drawAll(); });
    row.addEventListener('contextmenu', parentPageId => { parentPageId.preventDefault(); this.teamMenu(e, { left: parentPageId.clientX, top: parentPageId.clientY, bottom: parentPageId.clientY, right: parentPageId.clientX }); });
    this.teamDropBind(row, e.id);
    const holder = h('div', { class: 'tree-node team-node' }, row);
    if (open) holder.append(h('div', { class: 'tree-children' }, ...(pages.length ? pages.map(d => this.nodeEl(d, 1)) : [h('div', { class: 'tree-empty muted', style: { paddingLeft: '36px' }, text: 'No pages · drag pages here' })])));
    return holder;
  }

  teamMenu(e, target) {
    menu(target, [
      { name: 'Rename', icon: '✎', click: async () => { const label = await ask('Team area name', e.name); if (label) await this.teamsWrite(this.teamList().map(x => x.id === e.id ? { ...x, name: label } : x)); } },
      { name: 'Change icon', icon: '😀', click: async () => { const em = await pickEmoji(target, { kaldirilabilir: false }); if (em) await this.teamsWrite(this.teamList().map(x => x.id === e.id ? { ...x, icon: em } : x)); } },
      { name: 'Add page', icon: '+', click: () => createPage(null, { team: e.id }) },
      { splitter: true },
      { name: 'Remove team area', icon: '🗑', danger: true, click: async () => {
        if (!await confirmBtn(`Remove "${e.name}"? Pages inside are not deleted; they return to Private.`, { yes: 'Remove', danger: true })) return;
        const ops = this.data.tree.filter(d => d.team === e.id).map(d => op.set('block', d.id, ['format', 'ekip_alani'], null));
        if (ops.length) await tx(ops);
        await this.teamsWrite(this.teamList().filter(x => x.id !== e.id));
      } },
    ], { width: 240 });
  }

  nodeEl(d, depth, favorite = false, not = null) {
    const open = !favorite && localStorage.getItem('open:' + d.id) === '1';
    const holder = h('div', { class: 'tree-node', dataset: { page: d.id } });
    const icon = d.icon ? h('span', { class: 'sidebar-icon', text: d.icon }) : h('span', { class: 'sidebar-icon svg', html: d.type === 'collection_view_page' ? ICON.table : ICON.page });
    const ok = favorite ? null : h('button', { class: 'tree-arrow' + (open ? ' open' : ''), title: open ? 'Collapse' : 'Expand', html: ICON.down,
      onclick: e => { e.stopPropagation(); localStorage.setItem('open:' + d.id, open ? '0' : '1'); this.drawAll(); } });
    const row = h('div', { class: 'tree-row', style: { paddingLeft: 8 + depth * 14 + 'px' }, draggable: favorite ? 'false' : 'true', title: not ? `${d.title} · ${not} edited` : '' },
      h('span', { class: 'tree-icon-holder' + (ok ? '' : ' arrowless') }, icon, ok),
      h('span', { class: 'tree-name', text: d.title }),
      not ? h('span', { class: 'tree-note', text: not }) : null,
      h('span', { class: 'tree-tools' },
        h('button', { class: 'tree-button', html: ICON.more, title: 'Delete, duplicate, rename...', onclick: e => { e.stopPropagation(); this.nodeMenu(d, e.currentTarget); } }),
        d.type === 'page' ? h('button', { class: 'tree-button', html: ICON.arti, title: 'Add a page inside', onclick: e => { e.stopPropagation(); createPage(d.id); } }) : null));
    // Ctrl+click or middle click: open in a new tab
    row.addEventListener('click', e => emit((e.ctrlKey || e.metaKey) ? 'tab-new' : 'go', d.id));
    row.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); });
    row.addEventListener('auxclick', e => { if (e.button === 1) { e.preventDefault(); emit('tab-new', d.id); } });
    row.addEventListener('contextmenu', e => { e.preventDefault(); this.nodeMenu(d, { left: e.clientX, top: e.clientY, bottom: e.clientY, right: e.clientX }); });
    if (!favorite) this.dragBind(row, d);
    holder.append(row);
    if (open) {
      const c = h('div', { class: 'tree-children' });
      if (d.cocuklar.length) d.cocuklar.forEach(x => c.append(this.nodeEl(x, depth + 1)));
      else c.append(h('div', { class: 'tree-empty muted', style: { paddingLeft: 36 + depth * 14 + 'px' }, text: d.type === 'page' ? 'No pages inside' : 'Database' }));
      holder.append(c);
    }
    return holder;
  }

  dragBind(row, d) {
    row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-page', d.id); e.dataTransfer.effectAllowed = 'move'; });
    row.addEventListener('dragover', e => {
      if (!e.dataTransfer.types.includes('text/x-page')) return;
      e.preventDefault();
      const r = row.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      row.dataset.drop = y < 0.25 ? 'ust' : y > 0.75 ? 'alt' : (d.type === 'page' ? 'inner' : 'alt');
    });
    row.addEventListener('dragleave', () => { delete row.dataset.drop; });
    row.addEventListener('drop', async e => {
      const source = e.dataTransfer.getData('text/x-page');
      const spot = row.dataset.drop;
      delete row.dataset.drop;
      if (!source || source === d.id) return;
      e.preventDefault();
      try {
        await sendAll();
        await loadPage(source);
        if (!B[d.id]?.content) await loadPage(d.id);
        // cannot be moved into its own sub-page
        let p = B[d.id]?.parent_id;
        while (p) { if (p === source) { notify('A page cannot be moved into its own sub-page', 'error'); return; } p = B[p]?.parent_id; }
        let ops;
        if (spot === 'inner') ops = moveOps(source, d.id, 'block', {});
        else {
          const target = B[d.id];
          if (target.parent_table !== 'space' && !B[target.parent_id]?.content) await loadPage(target.parent_id);
          ops = moveOps(source, target.parent_id, target.parent_table || 'block', spot === 'ust' ? { before: d.id } : { after: d.id });
          if (target.parent_table === 'space') ops.push(op.set('block', source, ['format', 'ekip_alani'], d.team || null));
        }
        await tx(ops);
        if (spot === 'inner') localStorage.setItem('open:' + d.id, '1');
        emit('tree', null);
        emit('refresh');
      } catch (err) { notify(err.message, 'error'); }
    });
  }

  async nodeMenu(d, target) {
    const favorite = this.data.favorites.some(f => f.id === d.id);
    menu(target, [
      { name: favorite ? 'Remove from favorites' : 'Add to favorites', icon: '⭐', click: async () => { await request('/favorite/' + d.id, { method: 'POST' }); this.upload(); } },
      { name: 'Rename', icon: '✎', click: async () => {
        const label = await ask('Page name', /^(Untitled|Adsız|Adsiz)$/.test(d.title) ? '' : d.title);
        if (label === null) return;
        if (B[d.id]) B[d.id].properties = { ...B[d.id].properties, title: label ? [[label]] : [] };
        await tx([op.set('block', d.id, ['properties', 'title'], label ? [[label]] : [])]);
        emit('title', { id: d.id, text: label });
        this.upload();
      } },
      { name: 'Change icon', icon: '😀', click: async () => {
        const em = await pickEmoji(target);
        if (em === undefined) return;
        await tx([op.set('block', d.id, ['format', 'page_icon'], em)]);
        if (B[d.id]) B[d.id].format = { ...B[d.id].format, page_icon: em || undefined };
        this.upload();
        emit('refresh');
      } },
      { name: 'Open in new tab', icon: '⧉', shortcut: 'Ctrl+click', click: () => emit('tab-new', d.id) },
      { name: 'Duplicate', icon: '⧉', click: () => duplicatePage(d.id) },
      { name: 'Copy link', icon: '🔗', click: () => copyToClipboard('potion://' + d.id) },
      ...(this.data.tree.some(x => x.id === d.id) || B[d.id]?.parent_table !== 'space' ? [{ title: 'Move' },
        { name: 'Private', icon: '🔒', selected: !d.team && this.data.tree.some(x => x.id === d.id), click: () => this.pageTeam(d.id, null) },
        ...this.teamList().map(e => ({ name: e.name, icon: e.icon || '🏠', selected: d.team === e.id, click: () => this.pageTeam(d.id, e.id) }))] : []),
      { name: 'Download Markdown', icon: '⬇', click: () => download(`/api/export/${d.id}.md`) },
      { splitter: true },
      { name: 'Move to trash', icon: '🗑', danger: true, click: () => pageDelete(d.id) },
    ]);
  }

  areaMenu(target) {
    menu(target, [
      { name: 'Rename workspace', icon: '✎', click: async () => {
        const label = await ask('Workspace area name', appState.space.name);
        if (!label) return;
        await tx([op.set('space', appState.spaceId, ['name'], label)]);
        this.upload();
      } },
      { name: 'Change icon', icon: '😀', click: async () => {
        const em = await pickEmoji(target, { kaldirilabilir: false });
        if (!em) return;
        await tx([op.set('space', appState.spaceId, ['icon'], em)]);
        this.upload();
      } },
      { name: 'Export all workspace areas (ZIP)', icon: '⬇', click: () => download(`/api/export/${appState.spaceId}.zip`) },
      { splitter: true },
      { name: 'Create team area', icon: '👥', click: () => this.teamCreate() },
      { name: 'Invite members (local network)', icon: '✉', click: () => collaborationWindow() },
      { name: 'Customize sidebar', icon: '☰', click: () => customizeSidebar(() => this.drawAll()) },
      { name: 'Settings', icon: '⚙️', click: () => settingsPanel() },
    ], { width: 280 });
  }

  // inbox: All / Mentions / Reminders / Comments / Activity tabs
  async inboxBox(target) {
    const list = await request('/notification');
    const KIND = {
      mention: ['@', b => `${b.data.who || 'Someone'} mentioned you`],
      assign: ['👤', b => `${b.data.who || 'Someone'} added you to “${b.data.property || 'Person'}”`],
      reminder: ['⏰', () => 'Reminder'],
      comment: ['💬', b => b.data.who ? `${b.data.who} commented` : 'New comment'],
      edit: ['✏️', b => `${b.data.who || 'Someone'} edited a page you follow`],
      automation: ['⚡', () => 'Automation'],
    };
    const TAB = [['all', 'All', null], ['mention', 'Mentions', ['mention', 'assign']], ['reminder', 'Reminders', ['reminder']],
      ['comment', 'Comments', ['comment']], ['activity', 'Activity', ['edit', 'automation']]];
    let tab = localStorage.getItem('inbox-tab') || 'all';
    const pageBody = h('div', { class: 'inbox-list' });
    const barValue = h('div', { class: 'inbox-tabs' });
    const go = b => {
      p.close();
      if (b.type === 'comment' && b.data.block_id) { emit('open-comments', { blockId: b.data.block_id, go: true }); return; }
      if (b.type === 'automation' || b.type === 'assign') { if (b.data.block_id) emit('open-row', b.data.block_id); return; }
      const s = b.data.page_id || b.data.block_id;
      if (!s) return;
      emit('go', s);
      if (b.data.block_id && b.data.block_id !== s) setTimeout(() => emit('go-to-block', b.data.block_id), 400);
    };
    const draw = () => {
      barValue.replaceChildren(...TAB.map(([k, label, typeList]) => {
        const n = list.filter(b => !b.read && (!typeList || typeList.includes(b.type))).length;
        return h('button', { class: 'inbox-tab' + (k === tab ? ' active' : ''), onclick: () => { tab = k; localStorage.setItem('inbox-tab', k); draw(); } },
          label, n ? h('span', { class: 'inbox-count', text: n }) : null);
      }));
      const typeList = TAB.find(x => x[0] === tab)?.[2];
      const selected = list.filter(b => !typeList || typeList.includes(b.type));
      pageBody.replaceChildren(...(selected.length ? selected.map(b => {
        const [icon, title] = KIND[b.type] || ['🔔', () => b.type];
        return h('div', { class: 'notification-row' + (b.read ? '' : ' new'), onclick: () => go(b) },
          h('span', { class: 'notification-icon', text: icon }),
          h('div', { class: 'notification-text' },
            h('div', {}, h('strong', { text: title(b) }), h('span', { class: 'muted small-text', text: ' · ' + timeDiff(b.time) })),
            b.data.page ? h('div', { class: 'muted small-text shorten', text: '📄 ' + b.data.page }) : null,
            h('div', { class: 'shorten', text: (b.data.text || '') + (b.type === 'reminder' && b.data.date ? ` · ${String(b.data.date).replace('T', ' ')}` : '') })));
      }) : [h('div', { class: 'muted panel-empty', text: tab === 'all' ? 'No notifications. When someone mentions you, a reminder is due, or a comment is added, it shows up here.' : 'No notifications in this tab.' })]));
    };
    const holder = h('div', { class: 'inbox' }, h('div', { class: 'menu-title', text: 'Inbox' }), barValue, pageBody);
    draw();
    const p = popover(target, holder, { width: 380, dirFlag: 'sag' });
    if (list.some(b => !b.read)) {
      await request('/notification/read', { method: 'POST' });
      this.data.unread = 0;
      // the counters next to the Inbox buttons are drawn once; clear them now that everything is read
      document.querySelectorAll('.top-badge').forEach(x => x.remove());
      this.el.querySelectorAll('.sidebar-item .badge.blue').forEach(x => x.closest('.sidebar-item')?.textContent.includes('Inbox') && x.remove());
    }
  }

  resizer() {
    const g = localStorage.getItem('sidebar-width');
    if (g) document.documentElement.style.setProperty('--sidebar', g + 'px');
    const handle = h('div', { class: 'sidebar-size' });
    this.el.after(handle);
    handle.addEventListener('mousedown', e => {
      e.preventDefault();
      const move = parentPageId => {
        const w = Math.max(200, Math.min(480, parentPageId.clientX));
        document.documentElement.style.setProperty('--sidebar', w + 'px');
        localStorage.setItem('sidebar-width', w);
      };
      const drop = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', drop); };
      addEventListener('mousemove', move);
      addEventListener('mouseup', drop);
    });
  }
}

// page actions

export async function pageDelete(id) {
  await sendAll();
  if (!B[id]) await loadPage(id);
  await tx(trashMoveOps(id));
  notify('Moved to trash. Press Ctrl+Z to undo.');
  emit('tree', null);
  emit('deleted', id);
}

export async function duplicatePage(id) {
  await sendAll();
  await loadPage(id);
  const b = B[id];
  const r = await copyOps(id, b.parent_id, b.parent_table || 'block', { after: id });
  if (B[b.parent_id] === undefined && b.parent_table !== 'space') await loadPage(b.parent_id);
  await tx(r.ops);
  emit('tree', null);
  emit('go', r.id);
}

export async function pageFromTemplate(templateId, targetPage = null) {
  await loadPage(templateId);
  const s = B[templateId];
  if (targetPage) {
    // copy the template's content into the existing (empty) page
    const ops = [];
    let lastItem = null;
    for (const c of s.content || []) {
      if (!B[c] || B[c].alive === false) continue;
      const r = await copyOps(c, targetPage, 'block', lastItem ? { after: lastItem } : {});
      ops.push(...r.ops);
      lastItem = r.id;
    }
    if (s.format?.page_icon && !B[targetPage].format?.page_icon) ops.push(op.set('block', targetPage, ['format', 'page_icon'], s.format.page_icon));
    await tx(ops);
    emit('refresh');
    return;
  }
  const r = await copyOps(templateId, appState.spaceId, 'space', {});
  r.ops[0].args.is_template = 0;
  await tx(r.ops);
  emit('tree', null);
  emit('go', r.id);
}

async function templateCreate() {
  const id = newId();
  B[id] = { id, type: 'page', properties: { title: [['New template']] }, content: [], format: { page_icon: '📋' }, parent_id: appState.spaceId, parent_table: 'space', is_template: true, alive: true };
  await tx([op.set('block', id, [], { type: 'page', properties: { title: [['New template']] }, format: { page_icon: '📋' }, parent_id: appState.spaceId, parent_table: 'space', is_template: 1 })]);
  emit('tree', null);
  emit('go', id);
}

export function openTemplateMenu(target, pageId, edge) {
  const list = edge.data?.templates || [];
  menu(target, list.length ? list.map(s => ({ name: s.title, icon: s.icon || '📋', click: () => pageFromTemplate(s.id, pageId) }))
    : [{ name: 'No templates yet. You can make one from the ⋯ menu of a page.', icon: 'ℹ', inactive: true }], { width: 300 });
}

// search (Ctrl+P)

// search filters: parent page, created by, date, titles only, trash
const SEARCH_DATES = [['', 'Any time'], ['today', 'Today'], ['the_past_week', 'Last 7 days'], ['the_past_month', 'Last 30 days'], ['the_past_year', 'Last year']];
const SEARCH_RECENT_KEY = 'search-recent';
const SEARCH_KIND = { page: 'Page', collection_view_page: 'Database', collection_view: 'Database', todo: 'Task' };
const recentSearches = () => {
  try { return JSON.parse(localStorage.getItem(SEARCH_RECENT_KEY) || '[]').filter(x => typeof x === 'string').slice(0, 10); }
  catch { return []; }
};
const saveRecentSearch = q => {
  if (!q) return;
  const list = [q, ...recentSearches().filter(x => x !== q)].slice(0, 10);
  try { localStorage.setItem(SEARCH_RECENT_KEY, JSON.stringify(list)); } catch { }
};
const SEARCH_ORDER = [['alaka', 'Best match'], ['new', 'Recently edited'], ['old', 'Least recently edited'], ['created', 'Recently created']];
let searchFilters = { title: false, trash: false, ancestor: '', who: '', edit: '', created: '', order: 'alaka' };

export function openSearch() {
  const input = h('input', { class: 'search-input', placeholder: 'Search pages and content...' });
  const outcome = h('div', { class: 'search-result' });
  const chips = h('div', { class: 'search-filters' });
  const F = searchFilters;
  let selected = 0, items = [], timestamp, people = null;
  const filterVar = () => F.title || F.trash || F.ancestor || F.who || F.edit || F.created;
  const setField = (keyName, cellValue) => { F[keyName] = cellValue; drawChips(); lookup(); };
  const label = (list, k) => (list.find(x => x[0] === k) || [])[1];
  const chip = (text, active, click, deleteFn) => h('button', {
    class: 'search-chip' + (active ? ' active' : ''), onclick: e => click(e.currentTarget),
  }, text, active && deleteFn ? h('span', { class: 'cip-delete', text: '×', onclick: e => { e.stopPropagation(); deleteFn(); } }) : null);
  const drawChips = () => {
    chips.innerHTML = '';
    chips.append(
      chip(label(SEARCH_ORDER, F.order) + ' ▾', F.order !== 'alaka', el => menu(el, SEARCH_ORDER.map(([k, a]) => ({ name: a, selected: F.order === k, click: () => setField('order', k) }))), () => setField('order', 'alaka')),
      chip('Titles only', F.title, () => setField('title', !F.title), () => setField('title', false)),
      chip(F.who ? 'Created by: ' + ((people || []).find(k => k.id === F.who)?.name || '…') : 'Created by ▾', !!F.who, async el => {
        people ||= await request('/search/people');
        menu(el, people.length ? people.map(k => ({ name: k.name, selected: F.who === k.id, click: () => setField('who', F.who === k.id ? '' : k.id) })) : [{ name: 'No one', inactive: true }]);
      }, () => setField('who', '')),
      chip(F.ancestor ? 'Inside: ' + pageName(F.ancestor).title : 'Inside page ▾', !!F.ancestor, el => {
        const pages = [...appState.pages.values()].filter(x => !x.trash).slice(0, 400);
        menu(el, pages.map(x => ({ name: x.title || 'Untitled', icon: x.icon || '📄', selected: F.ancestor === x.id, click: () => setField('ancestor', x.id) })), { filter: true, width: 300 });
      }, () => setField('ancestor', '')),
      chip(F.edit ? 'Edited: ' + label(SEARCH_DATES, F.edit) : 'Edited date ▾', !!F.edit,
        el => menu(el, SEARCH_DATES.map(([k, a]) => ({ name: a, selected: F.edit === k, click: () => setField('edit', k) }))), () => setField('edit', '')),
      chip(F.created ? 'Created: ' + label(SEARCH_DATES, F.created) : 'Created date ▾', !!F.created,
        el => menu(el, SEARCH_DATES.map(([k, a]) => ({ name: a, selected: F.created === k, click: () => setField('created', k) }))), () => setField('created', '')),
      chip('In trash', F.trash, () => setField('trash', !F.trash), () => setField('trash', false)));
    if (filterVar() || F.order !== 'alaka') {
      chips.append(h('button', { class: 'search-chip clear', text: 'Clear', onclick: () => { searchFilters = Object.assign(F, { title: false, trash: false, ancestor: '', who: '', edit: '', created: '', order: 'alaka' }); drawChips(); lookup(); } }));
    }
  };
  const markAs = i => {
    selected = Math.max(0, Math.min(i, items.length - 1));
    items.forEach((o, j) => o.el.classList.toggle('active', j === selected));
    items[selected]?.el.scrollIntoView({ block: 'nearest' });
  };
  const openIt = o => {
    if (o.query !== undefined) { input.value = o.query; lookup(); return; }
    saveRecentSearch(input.value.trim());
    m.close(); emit('go', o.page, { block: o.block }); if (o.block && o.block !== o.page) setTimeout(() => emit('go-to-block', o.block), 300);
  };
  const show = (list, title) => {
    outcome.innerHTML = '';
    items = [];
    if (title) outcome.append(h('div', { class: 'menu-title', text: title }));
    for (const x of list) {
      const el = h('div', { class: 'search-item' }, h('span', { class: 'sidebar-icon', text: x.icon || '📄' }),
        h('div', { class: 'search-text' }, h('div', { class: 'search-title', text: x.title }), x.part ? h('div', { class: 'search-part', html: x.part }) : null),
        x.kind ? h('span', { class: 'search-kind muted', text: x.kind, style: { marginLeft: 'auto', fontSize: '12px', alignSelf: 'center' } }) : null);
      const o = { el, page: x.page, block: x.block, query: x.query };
      el.addEventListener('click', () => openIt(o));
      el.addEventListener('mousemove', () => markAs(items.indexOf(o)));
      outcome.append(el);
      items.push(o);
    }
    if (!list.length) outcome.append(h('div', { class: 'muted panel-empty', text: 'No results' }));
    markAs(0);
  };
  const lookup = async () => {
    const q = input.value.trim();
    if (!q && !filterVar()) {
      const recent = recentSearches();
      if (recent.length) { show(recent.map(text => ({ icon: '🕘', title: text, query: text })), 'Recent searches'); return; }
      const v = await request('/edges/' + appState.spaceId);
      show(v.last_time.map(s => ({ ...s, page: s.id })), 'Recently visited');
      return;
    }
    const prm = new URLSearchParams({ q });
    for (const k of ['ancestor', 'who', 'edit', 'created', 'order']) if (F[k]) prm.set(k, F[k]);
    if (F.title) prm.set('title', '1');
    if (F.trash) prm.set('trash', '1');
    const list = await request('/search?' + prm);
    show(list.map(x => ({
      page: x.page_id, block: x.id, icon: x.type === 'page' ? x.icon : null, kind: SEARCH_KIND[x.type] || 'Note',
      title: x.page_id === x.id ? x.title : x.page_title,
      part: esc(x.part || '').replace(/&lt;mark&gt;/g, '<mark>').replace(/&lt;\/mark&gt;/g, '</mark>'),
    })), `${list.length} ${list.length === 1 ? 'result' : 'results'}` + (F.trash ? ' · in trash' : ''));
  };
  input.addEventListener('input', () => { clearTimeout(timestamp); timestamp = setTimeout(lookup, 120); });
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); markAs(selected + 1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); markAs(selected - 1); }
    if (e.key === 'Enter' && items[selected]) { e.preventDefault(); openIt(items[selected]); }
    else if (e.key === 'Enter') saveRecentSearch(input.value.trim());
  });
  drawChips();
  const m = modal(h('div', { class: 'search' }, input, chips, outcome,
    h('div', { class: 'search-bottom muted small-text', text: '↑↓ navigate · Enter open · Esc close · SQLite FTS5 full text search' })), { width: 640, class_name: 'top' });
  setTimeout(() => input.focus(), 0);
  lookup();
}

// trash box

export async function trashBox(target) {
  const input = h('input', { class: 'input', placeholder: 'Search trash...' });
  const list = h('div', { class: 'trash-list' });
  const draw = async () => {
    const data = await request('/trash');
    const q = input.value.toLocaleLowerCase('tr');
    list.innerHTML = '';
    const filtered = data.filter(x => !q || containsText(x.title, q));
    if (!filtered.length) list.append(h('div', { class: 'muted panel-empty', text: 'Trash is empty.' }));
    for (const x of filtered) {
      list.append(h('div', { class: 'trash-row' },
        h('span', { class: 'sidebar-icon', text: x.icon || '📄' }),
        h('div', { class: 'search-text' }, h('div', { text: x.title }), h('div', { class: 'muted small-text', text: 'Deleted: ' + timeDiff(x.trashedAt) })),
        h('button', { class: 'small-button', text: '↺', title: 'Restore', onclick: async () => {
          await tx([op.set('block', x.id, ['moved_to_trash'], 0)]);
          if (B[x.id]) B[x.id].moved_to_trash = false;
          notify('Restored');
          emit('tree', null);
          draw();
        } }),
        h('button', { class: 'small-button', text: '🗑', title: 'Delete permanently', onclick: async () => {
          if (!(await confirmBtn(`Permanently delete "${x.title}"? This cannot be undone.`, { yes: 'Delete permanently', danger: true }))) return;
          await request('/trash/' + x.id, { method: 'DELETE' });
          draw();
        } })));
    }
  };
  input.addEventListener('input', draw);
  popover(target, h('div', { class: 'trash' }, input, list), { width: 380, dirFlag: 'right' });
  draw();
}

// import (Markdown / CSV / HTML)

export function importContent({ pageId } = {}) {
  const file = h('input', { type: 'file', multiple: true, accept: '.md,.markdown,.txt,.csv,.html,.htm', style: { display: 'none' } });
  document.body.append(file);
  file.addEventListener('change', async () => {
    const fileList = [...file.files];
    file.remove();
    if (!fileList.length) return;
    await loadPageNames();
    let first = null;
    for (const d of fileList) {
      const text = (await d.text()).replace(/^\uFEFF/, '');   // CSV files saved by Excel start with a BOM
      const label = d.name.replace(/\.[^.]+$/, '');
      try {
        const target = pageId && fileList.length === 1 ? pageId : null;
        const id = /\.csv$/i.test(d.name) ? await csvTransfer(label, text) : /\.html?$/i.test(d.name) ? await htmlTransfer(label, text, target) : await mdTransfer(label, text, target);
        first ||= id;
      } catch (e) { notify(`${d.name}: ${e.message}`, 'error'); }
    }
    notify(`${fileList.length} ${fileList.length === 1 ? 'file' : 'files'} imported`);
    emit('tree', null);
    if (first) emit('go', first);
  });
  file.click();
}

// HTML import: Notion's HTML output (h1.page-title) and Potion's own output
// (h1.page-title) are recognized; the body is converted to blocks by the paste parser.
async function htmlTransfer(label, text, targetPage) {
  const docNode = new DOMParser().parseFromString(text, 'text/html');
  const titleEl = docNode.querySelector('h1.page-title, h1.page-title');
  let title = titleEl?.textContent.trim() || docNode.title?.trim() || '';
  titleEl?.remove();
  docNode.querySelectorAll('footer, .page-icon, script, style, figure.code > figcaption, .db-note').forEach(x => x.remove());
  // Blocks the paste parser does not know (Potion and Notion HTML output):
  // bookmarks, equations, info boxes. A marker paragraph is put in their place and written back after parsing.
  const custom = [];
  const markAs = (el, block) => { const p = docNode.createElement('p'); p.textContent = `⟦custom:${custom.length}⟧`; custom.push(block); el.replaceWith(p); };
  docNode.querySelectorAll('a.bookmark, figure.bookmark a[href], a.bookmark').forEach(a => {
    const holder = a.closest('figure.bookmark') || a;
    markAs(holder, { type: 'bookmark', rt: [], format: { display_source: a.getAttribute('href') || '' } });
  });
  docNode.querySelectorAll('.equation, figure.equation').forEach(el => {
    const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
    if (tex) markAs(el, { type: 'equation', rt: [[tex]], format: {} });
  });
  docNode.querySelectorAll('div.callout, figure.callout').forEach(el => {
    const iconEl = el.querySelector('.callout-icon, .icon');
    const icon = iconEl?.textContent?.trim() || '💡';
    iconEl?.remove();
    const inner = htmlBlocks(el.innerHTML);
    markAs(el, { type: 'callout', rt: inner[0]?.rt || [[el.textContent.trim()]], format: { page_icon: icon } });
  });
  let blocks = htmlBlocks(docNode.body.innerHTML).map(o => {
    const m = /^⟦custom:(\d+)⟧$/.exec((o.rt || []).map(p => p[0]).join('').trim());
    return m ? { ...custom[Number(m[1])], nestLevel: o.nestLevel || 0 } : o;
  });
  if (!title && blocks[0]?.type === 'heading1') { title = blocks[0].rt.map(p => p[0]).join(''); blocks = blocks.slice(1); }
  return writeToPage(title || label, blocks, targetPage);
}

async function mdTransfer(label, text, targetPage) {
  let blocks = mdBlocks(text);
  let title = label;
  if (blocks[0]?.type === 'heading1') { title = blocks[0].rt.map(p => p[0]).join(''); blocks = blocks.slice(1); }
  return writeToPage(title, blocks, targetPage);
}

async function writeToPage(title, blocks, targetPage) {
  let pageId = targetPage;
  const ops = [];
  if (pageId && B[pageId] && !(B[pageId].content || []).length) {
    if (!(B[pageId].properties?.title || []).length) ops.push(op.set('block', pageId, ['properties', 'title'], [[title]]));
  } else {
    const r = createBlockOps(appState.spaceId, { parentTable: 'space', rt: [[title]] });
    ops.push(...r.ops);
    pageId = r.id;
  }
  ops.push(...blocksAddOps(pageId, {}, blocks).ops);
  await tx(ops);
  return pageId;
}

function parseCsv(text) {
  const rows = [];
  let row = [], cellEl = '', tirnak = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (tirnak) {
      if (c === '"' && text[i + 1] === '"') { cellEl += '"'; i++; }
      else if (c === '"') tirnak = false;
      else cellEl += c;
    } else if (c === '"') tirnak = true;
    else if (c === ',' || c === ';') { row.push(cellEl); cellEl = ''; }
    else if (c === '\n') { row.push(cellEl); rows.push(row); row = []; cellEl = ''; }
    else if (c !== '\r') cellEl += c;
  }
  if (cellEl || row.length) { row.push(cellEl); rows.push(row); }
  return rows.filter(s => s.some(x => x.trim()));
}

async function csvTransfer(label, text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error('empty CSV');
  const [headings, ...data] = rows;
  const r = createBlockOps(appState.spaceId, { type: 'collection_view_page', parentTable: 'space', rt: [[label]] });
  const d = dbCreateOps(r.id, 'table', label);
  const ops = [...r.ops, ...d.ops.filter(o => !(o.pointer.table === 'block' && o.pointer.id !== r.id))];
  const anahtarlar = headings.map((_, i) => i === 0 ? 'title' : 'c' + i);
  const schemaDef = {};
  headings.forEach((b, i) => {
    const numeric = i > 0 && data.length && data.every(s => s[i] === undefined || s[i] === '' || !Number.isNaN(Number(s[i].replace(',', '.'))));
    schemaDef[anahtarlar[i]] = { name: b || `Column ${i + 1}`, type: i === 0 ? 'title' : numeric ? 'number' : 'text', ...(numeric ? { number_format: 'number' } : {}) };
  });
  ops[2].args.schema = schemaDef;
  for (const s of data.slice(0, 2000)) {
    const rid = newId();
    ops.push(op.set('block', rid, [], { type: 'page', properties: { title: s[0] ? [[s[0]]] : [] }, parent_id: r.id, parent_table: 'block', collection_id: d.collection_id }));
    for (let i = 1; i < anahtarlar.length; i++) {
      if (s[i] === undefined || s[i] === '') continue;
      ops.push(op.set('block', rid, ['prop', anahtarlar[i]], schemaDef[anahtarlar[i]].type === 'number' ? Number(s[i].replace(',', '.')) : s[i]));
    }
  }
  await tx(ops);
  return r.id;
}

// shared work (local network)
function sharedSettingsUi() {
  const holder = h('div', { class: 'desktop-setting' });
  const draw = d => {
    holder.innerHTML = '';
    const keyName = h('input', { type: 'checkbox', checked: !!d.open });
    keyName.addEventListener('change', async () => {
      keyName.disabled = true;
      try { draw(await request('/team', { method: 'POST', body: { open: keyName.checked } })); notify(keyName.checked ? 'Shared on the local network' : 'Sharing turned off, invite link is no longer valid'); }
      catch (e) { notify(e.message, 'error'); keyName.checked = !keyName.checked; keyName.disabled = false; }
    });
    holder.append(h('label', { class: 'setting-key' }, keyName, h('span', { text: 'Edit together with people on the same network' })),
      h('div', { class: 'muted small-text', text: 'When you turn this on, this workspace opens on the local network through an invite link. Anyone with the link can view and edit pages; turning it off invalidates the link. Windows Firewall may ask for permission the first time.' }));
    if (d.open && d.connection) {
      const input = h('input', { class: 'input', value: d.connection, readonly: 'true' });
      holder.append(h('div', { class: 'row' }, input, h('button', { class: 'button small', text: 'Copy', onclick: () => copyToClipboard(d.connection) })));
    }
    const people = (d.online || []);
    holder.append(h('div', { class: 'small-text', text: people.length ? 'Online: ' + people.map(v => v.name + (v.local ? '' : ' (network)')).join(', ') : 'No one else is connected.' }));
  };
  request('/team').then(draw, () => { holder.append(h('div', { class: 'muted small-text', text: 'You are connected to this workspace over the network; sharing settings can only be changed from the main computer.' })); });
  return holder;
}

// settings

export async function settingsPanel() {
  const d = await request('/status');
  const theme = (localStorage.getItem('theme') || localStorage.getItem('tema') || 'system').replace('sistem', 'system').replace('open', 'light');
  const pickTheme = h('select', { class: 'input' }, ...[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([k, label]) => h('option', { value: k, text: label, selected: k === theme })));
  pickTheme.addEventListener('change', () => { localStorage.setItem('theme', pickTheme.value); emit('theme'); });
  const label = h('input', { class: 'input', value: localStorage.getItem('user-name') || 'Me' });
  label.addEventListener('change', () => { localStorage.setItem('user-name', label.value.trim() || 'Me'); presenceSend(); });
  const colors = h('div', { class: 'color-picker' }, ...['#e03e3e', '#d9730d', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#2f9e44'].map(r => h('button', {
    class: 'color-dot' + (userColor() === r ? ' selected' : ''), style: { background: r }, title: 'Your color in shared editing',
    onclick: e => { localStorage.setItem('user-color', r); e.currentTarget.parentElement.querySelectorAll('.color-dot').forEach(x => x.classList.toggle('selected', x === e.currentTarget)); presenceSend(); } })));
  const shortcuts = SHORTCUTS;
  modal(h('div', { class: 'settings' },
    h('h2', { text: 'Settings' }),
    h('div', { class: 'setting-row' }, h('label', { text: 'Theme' }), pickTheme),
    h('div', { class: 'setting-row' }, h('label', { text: 'Display name' }), label),
    h('div', { class: 'setting-row' }, h('label', { text: 'Your color' }), colors),
    h('h3', { text: 'Shared workspace' }),
    sharedSettingsUi(),
    h('h3', { text: 'AI' }),
    aiSettingsUi(),
    h('h3', { text: 'Desktop' }),
    desktopSettingsUi(),
    windowSetting(),
    h('h3', { text: 'Meeting detection' }),
    meetingSetting(),
    h('h3', { text: 'Diagnostics' }),
    diagnosticsSection(),
    h('h3', { text: 'Keyboard shortcuts' }),
    h('table', { class: 'shortcut-table' }, ...shortcuts.map(([k, a]) => h('tr', {}, h('td', {}, h('kbd', { text: k })), h('td', { text: a })))),
    h('h3', { text: 'About' }),
    h('table', { class: 'shortcut-table' }, ...[
      ['Version', d.version], ['SQLite', d.sqlite + (d.fts5 ? ' · FTS5 enabled' : '')], ['Schema version', d.schema_version],
      ['Blocks', d.block], ['Databases', `${d.collection} collections, ${d.view} views`], ['Comments', d.comment],
      ['Transaction record', d.transaction], ['Trash', d.trash], ['Data file', d.veritabani],
    ].map(([k, v]) => h('tr', {}, h('td', { class: 'muted', text: k }), h('td', { text: String(v) })))),
    h('p', { class: 'muted small-text', text: 'Backend is fully Python: Flask + waitress + sqlite3 (WAL, FTS5). The desktop window uses pywebview.' })),
  { width: 620 });
}

// startup on session open and potion:// link settings
function desktopSettingsUi() {
  const holder = h('div', { class: 'desktop-setting muted small-text', text: 'Loading...' });
  const draw = d => {
    holder.innerHTML = '';
    if (!d.windows || !d.exe) { holder.textContent = 'These settings only work in the packaged Windows app.'; return; }
    const keyName = (tag, description, cellValue, field) => {
      const checkboxEl = h('input', { type: 'checkbox', checked: cellValue });
      checkboxEl.addEventListener('change', async () => {
        checkboxEl.disabled = true;
        try { draw(await request('/desktop', { method: 'POST', body: { [field]: checkboxEl.checked } })); notify('Setting saved'); }
        catch (e) { notify(e.message, 'error'); checkboxEl.checked = !checkboxEl.checked; checkboxEl.disabled = false; }
      });
      return h('label', { class: 'setting-key' }, checkboxEl, h('span', {}, h('b', { text: tag }), h('small', { class: 'muted', text: description })));
    };
    holder.append(
      keyName('Start when Windows starts', 'Opens automatically when you sign in.', d.start_at_login, 'start_at_login'),
      keyName(`${d.protocol_name}:// links in this app`, `Example: ${d.protocol_name}://<page-id> opens a page from the browser or another app.`, d.protokol, 'protokol'),
      h('p', { class: 'muted small-text', text: 'The app runs as a single instance: opening it again brings the existing window to the front.' }));
  };
  request('/desktop').then(draw).catch(e => {
    // 403: a person connected over the network; desktop settings belong to the main computer
    holder.textContent = /forbidden|403/i.test(e.message) ? 'Desktop settings can only be changed on the main computer.' : e.message;
  });
  return holder;
}


// window, meeting, diagnostics, shared work

// window look: Mica or application-color title bar
function windowSetting() {
  const choice = h('select', { class: 'input' }, h('option', { value: 'mica', text: 'Mica (Windows 11)' }), h('option', { value: 'color', text: 'Application color' }));
  request('/diagnostics').then(d => { choice.value = d.desktop_window?.background || 'mica'; }).catch(() => {});
  choice.addEventListener('change', async () => {
    try { await request('/desktop/window', { method: 'POST', body: { background: choice.value, dark: document.documentElement.classList.contains('dark') } }); notify('Title bar updated'); }
    catch (e) { notify(e.message, 'error'); }
  });
  return h('div', { class: 'setting-row' }, h('label', { text: 'Title bar' }), choice);
}

function meetingSetting() {
  const checkboxEl = h('input', { type: 'checkbox', checked: localStorage.getItem('meeting-algila') !== '0' });
  checkboxEl.addEventListener('change', () => { localStorage.setItem('meeting-algila', checkboxEl.checked ? '1' : '0'); startMeetingDetection(); notify(checkboxEl.checked ? 'Meeting detection on' : 'Meeting detection off'); });
  return h('label', { class: 'setting-key' }, checkboxEl, h('span', {},
    h('b', { text: 'Notify when a meeting starts' }),
    h('small', { class: 'muted', text: 'When Zoom, Teams, Meet (in browser), Discord, Slack... uses the microphone, a "Start taking notes" card appears at the bottom right. Only Windows privacy records and UDP sockets are read; no audio is recorded and nothing is sent outside.' })));
}

export function diagnosticsSection() {
  const holder = h('div', { class: 'diagnostics muted small-text', text: 'Loading...' });
  const duration = sec => sec < 60 ? sec + ' s' : sec < 3600 ? Math.floor(sec / 60) + ' min' : Math.floor(sec / 3600) + ' h ' + Math.floor(sec % 3600 / 60) + ' min';
  const draw = d => {
    holder.innerHTML = '';
    holder.classList.remove('muted');
    const b = d.memory || {};
    const rows = [
      ['Version', `${d.version} · Python ${d.python} · SQLite ${d.sqlite}`],
      ['Operating system', d.isletim],
      ['Workspace', `${d.exe ? 'packaged exe' : 'source code'} · pid ${d.pid} · ${duration(d.uptime_seconds)}`],
      b.working_set_mb != null ? ['Memory', `${b.working_set_mb} MB working set · ${b.special_mb} MB private · ${b.thread_count} worker threads · ${b.cocuk_surecler} child processes · ${b.cpu_seconds} s CPU`] : null,
      ['Data', `${d.database_mb} MB · ${d.counts.page} page · ${d.counts.block} block · ${d.counts.database} database · ${d.counts.operation} operation · ${d.counts.trash} in trash`],
      ['Data folder', d.data_folder],
      ['Window', d.desktop_window?.hwnd ? `pywebview ${d.pywebview} · ${d.desktop_window.dark ? 'dark' : 'light'} title · ${d.desktop_window.background === 'color' ? 'app color' : 'Mica'}` : 'browser mode'],
      ['Reopen after crash', d.yeniden_baslatma ? 'Enabled (RegisterApplicationRestart)' : 'Not enabled'],
      ['Shared workspace', d.team?.open ? `On · port ${d.team.port}` : 'Off'],
    ].filter(Boolean);
    const warning = d.daily.filter(g => g.level === 'ERROR' || g.level === 'WARNING').length;
    const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\n' + d.daily.map(g => `${new Date(g.time).toLocaleTimeString('en-US')} ${g.level} ${g.message}`).join('\n');
    holder.append(
      h('table', { class: 'shortcut-table' }, ...rows.map(([k, v]) => h('tr', {}, h('td', { class: 'muted', text: k }), h('td', { text: String(v) })))),
      h('div', { class: 'diagnostics-title' }, h('b', { text: 'Log' }), h('span', { class: 'muted', text: ` · ${d.daily.length} entries · ${warning} warnings/errors` })),
      h('pre', { class: 'diagnostics-log', text: d.daily.slice(-14).map(g => `${new Date(g.time).toLocaleTimeString('en-US')}  ${g.level.padEnd(7)} ${g.message}`).join('\n') || 'No records' }),
      h('div', { class: 'row diagnostics-buttons' },
        h('button', { class: 'button small', text: 'Copy info', onclick: () => copyToClipboard(text) }),
        h('button', { class: 'button small', text: 'Download log', onclick: () => download('/api/diagnostics/daily.txt') }),
        h('button', { class: 'button small', text: 'Refresh', onclick: () => loadData() }),
        h('span', { class: 'gap' }),
        d.desktop_window?.hwnd ? h('button', { class: 'button small blue', text: 'Restart', onclick: async () => {
          if (!await confirmBtn('The app will close and reopen. Nothing unsaved will be left behind.', { yes: 'Restart' })) return;
          await sendAll();
          try { await request('/desktop/restart', { method: 'POST' }); notify('Restarting...'); } catch (e) { notify(e.message, 'error'); }
        } }) : null));
  };
  const loadData = () => request('/diagnostics').then(draw).catch(e => { holder.textContent = e.message; });
  loadData();
  return holder;
}

export function diagnosticsWindow() {
  modal(h('div', { class: 'settings' }, h('h2', { text: 'Diagnostics' }),
    h('p', { class: 'muted small-text', text: 'When reporting a bug, copy this information.' }),
    diagnosticsSection()), { width: 640 });
}

export function collaborationWindow() {
  modal(h('div', { class: 'settings' }, h('h2', { text: 'Work together' }),
    h('p', { class: 'muted small-text', text: 'Friends on the same network can join this workspace from a browser with the invite link; what they write appears for everyone immediately. Pages edited by people who joined are listed under "Shared" in the sidebar.' }),
    sharedSettingsUi()), { width: 560, on_close: () => emit('tree', null) });
}
