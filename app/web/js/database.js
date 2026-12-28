// Database (collection) views: table, board, list, gallery, calendar, timeline.
// Filter/sort/group runs on the server (app/query.py); here only query2 is written.
import { B, appState, op, tx, delayed, request, newId, shortId, now, emit, titleText, pageName, loadPageNames } from './api.js';
import { writeDate, safeUrl } from './rich_text.js';
import { h, menu, popover, modal, notify, ask, confirmBtn, pickEmoji, COLORS, randomColor, dateKey, download, copyToClipboard, containsText } from './ui.js';

export const PROP_TYPES = [
  ['text', 'Text', '≡'], ['number', 'Number', '#'], ['select', 'Select', '◉'], ['multi_select', 'Multi-select', '☰'],
  ['status', 'Status', '◐'], ['date', 'Date', '📅'], ['person', 'Person', '👤'], ['file', 'File', '📎'],
  ['checkbox', 'Checkbox', '☑'], ['url', 'URL', '🔗'], ['email', 'Email', '@'], ['phone', 'Phone', '☎'],
  ['formula', 'Formula', 'Σ'], ['relation', 'Relation', '↗'], ['rollup', 'Rollup', '∑'],
  ['created_time', 'Creation time', '🕘'], ['created_by', 'Created by', '👤'],
  ['last_edited_time', 'Last edited', '🕘'], ['last_edited_by', 'Last edited by', '👤'], ['last_visited_time', 'Last visited', '👁'],
  ['unique_id', 'Unique ID', '№'], ['place', 'Place', '📍'], ['button', 'Button', '⏺'], ['verification', 'Verification', '✔'],
];
const TYPE = Object.fromEntries(PROP_TYPES.map(([t, label, icon]) => [t, { name: label, icon }]));
TYPE.title = { name: 'Title', icon: 'Aa' };
const READ_ONLY = new Set(['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'last_visited_time', 'unique_id', 'button']);
const SELECT_TYPES = new Set(['select', 'status', 'multi_select']);
export const VIEW_TYPES = [['table', 'Table', '▤'], ['board', 'Board', '▥'], ['list', 'List', '☰'], ['gallery', 'Gallery', '▦'], ['calendar', 'Calendar', '📅'], ['timeline', 'Timeline', '⏱'], ['chart', 'Chart', '📊'], ['feed', 'Feed', '📰'], ['form_editor', 'Form', '📝'], ['map', 'Map', '🗺'], ['dashboard', 'Dashboard', '🎛']];
const VIEW_ICON = Object.fromEntries(VIEW_TYPES.map(([t, , i]) => [t, i]));
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const clone = x => JSON.parse(JSON.stringify(x ?? null));
const user = () => localStorage.getItem('user-name') || 'Me';

// new database

export function dbCreateOps(hostId, type = 'table', label = 'Untitled database') {
  const newCollectionKey = newId(), gid = newId();
  const tagProp = shortId(), statusKey = shortId(), dateProp = shortId();
  const schemaDef = { title: { name: 'Ad', type: 'title' } };
  if (type === 'board') {
    schemaDef[statusKey] = { name: 'Status', type: 'status', options: [
      { id: 'todo', value: 'To-do', color: 'gray' }, { id: 'in_progress', value: 'In progress', color: 'blue' }, { id: 'done', value: 'Done', color: 'green' }] };
  }
  if (type === 'calendar' || type === 'timeline') schemaDef[dateProp] = { name: 'Date', type: 'date' };
  const knm = shortId();
  if (type === 'map') schemaDef[knm] = { name: 'Place', type: 'place' };
  if (type === 'form_editor') schemaDef[dateProp] = { name: 'Description', type: 'text' };
  schemaDef[tagProp] = { name: 'Tags', type: 'multi_select', options: [] };
  const query2 = type === 'board' ? { group_by: { property: statusKey } } : {};
  const format = type === 'calendar' ? { calendar_by: dateProp } : type === 'timeline' ? { timeline_by: dateProp } : type === 'map' ? { map_by: knm } : type === 'chart' ? { chart: { type: 'bar', x: tagProp, y: 'count' } }
    : type === 'dashboard' ? { dashboard: { modules: [{ id: shortId(), type: 'number', title: 'Total records', settings: { agg: 'count' } }, { id: shortId(), type: 'chart', title: 'By tag', settings: { type: 'donut', x: tagProp, y: 'count' } }, { id: shortId(), type: 'list', title: 'Recently added', settings: { limit: 5 }, width: 2 }] } } : {};
  const name2 = VIEW_TYPES.find(g => g[0] === type)[1];
  const ops = [
    op.set('collection', newCollectionKey, [], { name: label, schema: schemaDef, parent_id: hostId, parent_table: 'block' }),
    op.set('collection_view', gid, [], { type: type, name: name2, query2, format, parent_id: hostId, parent_table: 'block' }),
    op.set('block', hostId, ['collection_id'], newCollectionKey),
    op.set('block', hostId, ['view_ids'], [gid]),
  ];
  if (B[hostId]) { B[hostId].collection_id = newCollectionKey; B[hostId].view_ids = [gid]; }
  if (['table', 'board', 'list', 'feed', 'chart', 'dashboard'].includes(type)) {
    for (let i = 0; i < 3; i++) {
      const rid = newId();
      ops.push(op.set('block', rid, [], { type: 'page', properties: { title: [] }, parent_id: hostId, parent_table: 'block', collection_id: newCollectionKey }));
      if (type === 'board') ops.push(op.set('block', rid, ['prop', statusKey], 'todo'));
    }
  }
  return { ops, collection_id: newCollectionKey, gid };
}

// value display

function numberWrite(v, f) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (Number.isNaN(n)) return String(v);
  switch (f) {
    case 'number_with_commas': return n.toLocaleString('en-US');
    case 'percent': return (n * 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '%';
    case 'dollar': return '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case 'euro': return '€' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    case 'lira': return '₺' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    default: return Number.isInteger(n) ? String(n) : String(+n.toFixed(4));
  }
}

const findOption = (definition, id) => (definition.options || []).find(o => o.id === id || o.value === id);
const tag = (text, colorValue) => h('span', { class: 'tag color-bg-' + (colorValue || 'default'), text: text });

export function cellContent(definition, cellValue, row) {
  const t = definition.type;
  const blank = cellValue === null || cellValue === undefined || cellValue === '' || (Array.isArray(cellValue) && !cellValue.length);
  if (t === 'title') return h('span', { class: 'row-title' }, row.icon ? h('span', { text: row.icon + ' ' }) : null, row.title || h('span', { class: 'muted', text: 'Untitled' }));
  if (t === 'checkbox') return h('span', { class: 'confirm' + (cellValue ? ' filled' : ''), text: cellValue ? '✓' : '' });
  if (t === 'button') return propertyButton(definition, row);
  if (t === 'verification') return verifyBadge(cellValue);
  if (blank) return h('span', { class: 'empty-value' });
  switch (t) {
    case 'number': return h('span', { class: 'number', text: numberWrite(cellValue, definition.number_format || definition.format) });
    case 'select': case 'status': {
      const o = findOption(definition, cellValue);
      return tag(o ? o.value : String(cellValue), o?.color);
    }
    case 'multi_select': return h('span', { class: 'tags' }, ...[].concat(cellValue).map(d => { const o = findOption(definition, d); return tag(o ? o.value : String(d), o?.color); }));
    case 'person': return h('span', { class: 'tags' }, ...[].concat(cellValue).map(d => h('span', { class: 'person' }, h('span', { class: 'avatar', text: String(d)[0] || '?' }), String(d))));
    case 'date': return h('span', { text: writeDate(cellValue) });
    case 'created_time': case 'last_edited_time': case 'last_visited_time': return h('span', { class: 'muted', text: writeDate(cellValue) });
    case 'unique_id': return h('span', { class: 'muted', text: String(cellValue) });
    case 'place': return cellValue?.name ? h('span', { class: 'position', title: `${cellValue.lat}, ${cellValue.lon}`, text: '📍 ' + cellValue.name.split(',')[0] }) : h('span', { class: 'empty-value' });
    case 'created_by': case 'last_edited_by': return h('span', { class: 'person' }, h('span', { class: 'avatar', text: user()[0] }), user());
    case 'url': return h('a', { href: safeUrl(cellValue), target: '_blank', rel: 'noopener', class: 'cell-link', text: String(cellValue).replace(/^https?:\/\//, '') });
    case 'email': return h('a', { href: 'mailto:' + cellValue, class: 'cell-link', text: cellValue });
    case 'phone': return h('a', { href: 'tel:' + cellValue, class: 'cell-link', text: cellValue });
    case 'file': return h('span', { class: 'tags' }, ...[].concat(cellValue).map(d => h('a', { class: 'file-tag', href: d.url, download: d.name || '', text: '📎 ' + (d.name || 'file') })));
    case 'relation': return h('span', { class: 'tags' }, ...[].concat(cellValue).map(id => { const s = pageName(id); return h('a', { class: 'relation', dataset: { go: id }, text: (s.icon || '📄') + ' ' + s.title }); }));
    case 'formula': case 'rollup': {
      if (typeof cellValue === 'boolean') return h('span', { class: 'confirm' + (cellValue ? ' filled' : ''), text: cellValue ? '✓' : '' });
      if (typeof cellValue === 'number') return h('span', { class: 'number', text: numberWrite(cellValue, definition.number_format) });
      if (Array.isArray(cellValue)) return h('span', { class: 'tags' }, ...cellValue.map(d => tag(String(d))));
      if (String(cellValue).startsWith('#ERROR')) return h('span', { class: 'error-value', title: cellValue, text: '⚠ error' });
      return h('span', { text: String(cellValue) });
    }
    default: return h('span', { text: String(cellValue) });
  }
}

// value editing (table cell and record page share this)
// ctx: { parentCollection, schema, refresh: async () => {} }

export async function valueWrite(ctx, rowId, short, cellValue) {
  const definition = ctx.sema[short];
  let o;
  if (definition.type === 'title') o = op.set('block', rowId, ['properties', 'title'], cellValue ? [[cellValue]] : []);
  else if (definition.type === 'relation') o = op.set('block', rowId, ['rel', short], cellValue || []);
  else o = op.set('block', rowId, ['prop', short], cellValue === '' ? null : cellValue);
  await tx([o]);
  await ctx.refresh();
}

async function schemaWrite(ctx, short, urlPath, cellValue) {
  if (urlPath.length) ctx.sema[short] = { ...ctx.sema[short], [urlPath[0]]: cellValue };
  else if (cellValue === null) delete ctx.sema[short]; else ctx.sema[short] = cellValue;
  await tx([op.set('collection', ctx.newCollectionKey, ['schema', short, ...urlPath], cellValue)]);
}

export function editCell(ctx, row, short, target) {
  const definition = ctx.sema[short];
  if (!definition) return;
  const cellValue = row.values[short];
  const t = definition.type;
  if (t === 'formula') { editFormula(ctx, short); return; }
  if (READ_ONLY.has(t)) return;
  if (t === 'checkbox') { valueWrite(ctx, row.id, short, !cellValue); return; }
  if (SELECT_TYPES.has(t)) { optionPicker(ctx, row, short, target); return; }
  if (t === 'date') { datePicker(ctx, row, short, target); return; }
  if (t === 'place') { positionPicker(ctx, row, short, target); return; }
  if (t === 'verification') { verifyPicker(ctx, row, short, target); return; }
  if (t === 'relation') { relationPicker(ctx, row, short, target); return; }
  if (t === 'person') {
    const label = user();
    const list = [].concat(cellValue || []);
    menu(target, [{ name: label, icon: '👤', selected: list.includes(label), click: () => valueWrite(ctx, row.id, short, list.includes(label) ? list.filter(x => x !== label) : [...list, label]) },
      { name: 'Clear', icon: '✕', click: () => valueWrite(ctx, row.id, short, null) }]);
    return;
  }
  if (t === 'file') {
    const file = h('input', { type: 'file', style: { display: 'none' } });
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      const form = new FormData();
      form.append('file', file.files[0]);
      try {
        const r = await request('/upload', { method: 'POST', form });
        p.close();
        valueWrite(ctx, row.id, short, [...[].concat(cellValue || []), { name: r.name, url: r.url }]);
      } catch (e) { notify(e.message, 'error'); }
    });
    const p = popover(target, h('div', { class: 'media-picker' }, file,
      ...[].concat(cellValue || []).map((d, i) => h('div', { class: 'row' }, h('a', { href: d.url, text: '📎 ' + d.name }),
        h('button', { class: 'small-button', text: '✕', onclick: () => { p.close(); valueWrite(ctx, row.id, short, [].concat(cellValue).filter((_, j) => j !== i)); } }))),
      h('button', { class: 'button blue wide', text: 'File upload', onclick: () => file.click() })), { width: 300 });
    return;
  }
  // text, number, url, email, phone, title
  const many = t === 'text';
  const input = many ? h('textarea', { class: 'input', rows: 3 }) : h('input', { class: 'input', type: t === 'number' ? 'number' : 'text', step: 'any' });
  input.value = t === 'title' ? row.title || '' : (cellValue ?? '');
  let saved = false;
  const save = () => {
    if (saved) return;
    saved = true;
    let v = input.value;
    if (t === 'number') v = v === '' ? null : Number(v);
    if (t !== 'title' && (v === (cellValue ?? '') || (t === 'number' && v === cellValue))) return;
    if (t === 'title' && v === (row.title || '')) return;
    valueWrite(ctx, row.id, short, v);
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && (!many || !e.shiftKey)) { e.preventDefault(); p.close(); } });
  const p = popover(target, input, { width: Math.max(240, target.offsetWidth || 0), class_name: 'cell-layout', on_close: save });
  setTimeout(() => { input.focus(); input.select?.(); }, 0);
}

async function optionAdd(ctx, short, label) {
  const newItem = { id: shortId(), value: label, color: randomColor() };
  const list = [...(ctx.sema[short].options || []), newItem];
  await schemaWrite(ctx, short, ['options'], list);
  return newItem.id;
}

function optionPicker(ctx, row, short, target) {
  const definition = ctx.sema[short];
  const multi = definition.type === 'multi_select';
  let selected = multi ? [].concat(row.values[short] || []) : (row.values[short] ? [row.values[short]] : []);
  const input = h('input', { class: 'input', placeholder: multi ? 'Search options or create...' : 'Select or create an option' });
  const headerBar = h('div', { class: 'selected-tags' });
  const list = h('div', { class: 'menu-list' });
  let changed = false;
  const write = async () => { changed = false; await valueWrite(ctx, row.id, short, multi ? selected : (selected[0] ?? null)); };
  const draw = () => {
    headerBar.innerHTML = '';
    for (const id of selected) {
      const o = findOption(definition, id);
      headerBar.append(h('span', { class: 'tag color-bg-' + (o?.color || 'default') }, o ? o.value : id,
        h('button', { class: 'tag-delete', text: '×', onmousedown: e => e.preventDefault(), onclick: () => { selected = selected.filter(x => x !== id); changed = true; draw(); } })));
    }
    const q = input.value.trim().toLocaleLowerCase('tr');
    list.innerHTML = '';
    const optionList = (ctx.sema[short].options || []).filter(o => !q || containsText(o.value, q));
    for (const o of optionList) {
      const rowEl = h('div', { class: 'menu-item' },
        h('span', { class: 'tag color-bg-' + (o.color || 'default'), text: o.value }), h('span', { class: 'menu-name' }),
        selected.includes(o.id) ? h('span', { class: 'menu-click', text: '✓' }) : null,
        h('button', { class: 'small-button', text: '⋯', onclick: e => { e.stopPropagation(); optionMenu(ctx, short, o, e.currentTarget, draw); } }));
      rowEl.addEventListener('click', () => {
        if (multi) { selected = selected.includes(o.id) ? selected.filter(x => x !== o.id) : [...selected, o.id]; changed = true; draw(); }
        else { selected = selected[0] === o.id ? [] : [o.id]; changed = true; p.close(); }
      });
      list.append(rowEl);
    }
    if (q && !(ctx.sema[short].options || []).some(o => o.value.toLocaleLowerCase('tr') === q)) {
      list.append(h('div', { class: 'menu-item', onclick: async () => {
        const id = await optionAdd(ctx, short, input.value.trim());
        input.value = '';
        selected = multi ? [...selected, id] : [id];
        changed = true;
        if (multi) draw(); else p.close();
      } }, h('span', { class: 'menu-name', text: 'Create: ' }), h('span', { class: 'tag color-bg-gray', text: input.value.trim() })));
    }
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('.menu-item')?.click(); } });
  const p = popover(target, h('div', { class: 'option-picker' }, headerBar, input, h('div', { class: 'menu-title', text: 'Options' }), list),
    { width: 300, on_close: () => { if (changed) write(); else ctx.refresh(); } });
  draw();
  setTimeout(() => input.focus(), 0);
}

function optionMenu(ctx, short, o, target, laterOn) {
  const updateRow = async newList => { await schemaWrite(ctx, short, ['options'], newList); laterOn(); };
  menu(target, [
    { name: 'Rename', icon: '✎', click: async () => { const label = await ask('Option name', o.value); if (label && label.trim()) updateRow(ctx.sema[short].options.map(x => x.id === o.id ? { ...x, value: label.trim() } : x)); } },
    { name: 'Color', icon: '🎨', alt: COLORS.map(([k, label]) => ({ name: label, ikonHtml: `<span class="tag color-bg-${k}">A</span>`, icon: '', selected: o.color === k, click: () => updateRow(ctx.sema[short].options.map(x => x.id === o.id ? { ...x, color: k } : x)) })) },
    { name: 'Delete', icon: '🗑', danger: true, click: () => updateRow(ctx.sema[short].options.filter(x => x.id !== o.id)) },
  ], { width: 200 });
}

// button property
// Pressing the button runs the actions in the schema (definition.button.eylemler) in order.
const OPEN_DBS = new Set();
function refreshOpenDatabases() {
  for (const v of OPEN_DBS) { if (!v.shell.isConnected) { OPEN_DBS.delete(v); continue; } v.refreshSilent(); }
}
const fillVariables = m => String(m ?? '').replaceAll('{{today}}', dateKey(new Date()))
  .replaceAll('{{date}}', new Date().toLocaleDateString('en-US')).replaceAll('{{time}}', new Date().toTimeString().slice(0, 5))
  .replaceAll('{{ben}}', user());

function propertyButton(definition, row) {
  const b = definition.button || {};
  return h('button', {
    class: 'property-button', title: b.actions?.length ? `${b.actions.length} action${b.actions.length === 1 ? '' : 's'}` : 'No actions yet. Choose "Set button" from the column header',
    onclick: e => { e.stopPropagation(); runPropertyButton(definition, row, e.currentTarget); },
  }, h('span', { text: b.icon || '⏺' }), h('span', { text: b.name || definition.name || 'Button' }));
}

async function runPropertyButton(definition, row, el) {
  const b = definition.button || {};
  const actionList = b.actions || [];
  if (!actionList.length) { notify('No action has been added to this button. Choose "Set button" from the column header menu.'); return; }
  if (b.confirm && !(await confirmBtn(fillVariables(b.confirm_text) || `"${b.name || definition.name}" should run?`))) return;
  el.disabled = true;
  try {
    const ops = [];
    let openIt = null;
    for (const e of actionList) {
      if (e.type === 'update' && e.property) {
        const old = row.values[e.property];
        let v = typeof e.value === 'string' ? fillVariables(e.value) : e.value;
        if (e.operation === 'change') v = !old;
        else if (e.operation === 'today') v = dateKey(new Date());
        else if (e.operation === 'artir') v = (Number(old) || 0) + (Number(e.value) || 1);
        else if (e.operation === 'clear') v = null;
        else if (e.operation === 'add') v = [...new Set([...[].concat(old || []), e.value])];
        else if (e.operation === 'ben') v = [user()];
        else if (e.operation === 'verify') v = { state: 'verified', who: user(), date: new Date().toISOString(), end: null };
        if (e.property === 'title') ops.push(op.set('block', row.id, ['properties', 'title'], v ? [[String(v)]] : []));
        else ops.push(op.set('block', row.id, ['prop', e.property], v === '' ? null : v));
        row.values[e.property] = v;
      } else if (e.type === 'icon') {
        ops.push(op.set('block', row.id, ['format', 'page_icon'], e.icon || null));
      } else if (e.type === 'row' && e.newCollectionKey) {
        const columnRef = (await request('/collections')).find(k => k.id === e.newCollectionKey);
        if (!columnRef) { notify('Target database not found', 'error'); continue; }
        const rid = newId();
        ops.push(op.set('block', rid, [], { type: 'page', properties: { title: [[fillVariables(e.title || row.title || 'New')]] }, parent_id: columnRef.parent_id, parent_table: 'block', collection_id: e.newCollectionKey }));
        if (e.ac) openIt = rid;
      } else if (e.type === 'open') {
        openIt = !e.target || e.target === 'this' ? row.id : e.target.trim();
      } else if (e.type === 'notify') {
        notify(fillVariables(e.text || 'OK'));
      }
    }
    if (ops.length) await tx(ops);
    refreshOpenDatabases();
    if (openIt) {
      if (/^https?:\/\//i.test(openIt)) { const u = safeUrl(openIt); if (u) window.open(u, '_blank', 'noopener'); }
      else emit('open-row', openIt);
    }
  } finally { el.disabled = false; }
}

const BUTTON_ACTIONS = {
  checkbox: [['set:true', 'Check'], ['set:false', 'Uncheck'], ['change', 'Toggle']],
  date: [['today', 'Set to today'], ['clear', 'Clear']],
  number: [['set', 'Set to this value'], ['artir', 'Increase by this amount'], ['clear', 'Clear']],
  person: [['ben', 'Assign me'], ['clear', 'Clear']],
  verification: [['verify', 'Verify (no expiry)'], ['clear', 'Remove verification']],
  multi_select: [['add', 'Add tag'], ['clear', 'Clear']],
  select: [['set', 'Set to this option'], ['clear', 'Clear']],
  status: [['set', 'Set to this status']],
};
const BUTTON_ACTION_NAMES = { update: 'Update a property of this record', row: 'Add record to another database', open: 'Open page or link', icon: 'Change record icon', notify: 'Show notification' };
const firstOperation = t => (BUTTON_ACTIONS[t] || [['set']])[0][0].split(':')[0];

function setPropertyButton(ctx, short) {
  const definition = ctx.sema[short];
  const cfg = JSON.parse(JSON.stringify(definition.button || { name: definition.name || 'Complete', icon: '✅', actions: [] }));
  cfg.actions = cfg.actions || [];
  const writable = Object.entries(ctx.sema).filter(([, t]) => !READ_ONLY.has(t.type) && !['relation', 'file', 'place'].includes(t.type));
  const list = h('div', { class: 'button-actions' });
  const colGroups = request('/collections').catch(() => []);
  const choice = (optionList, cellValue, f) => { const s = h('select', { class: 'input small' }, ...optionList.map(([v, label]) => h('option', { value: v, text: label, selected: v === cellValue }))); s.addEventListener('change', () => f(s.value)); return s; };
  const enter = (cellValue, ph, f) => { const g = h('input', { class: 'input small', value: cellValue ?? '', placeholder: ph }); g.addEventListener('input', () => f(g.value)); return g; };
  const draw = async () => {
    const kl = await colGroups;
    list.innerHTML = '';
    cfg.actions.forEach((e, i) => {
      const deleteFn = h('button', { class: 'small-button', text: '✕', title: 'Delete action', onclick: () => { cfg.actions.splice(i, 1); draw(); } });
      let fields = [];
      if (e.type === 'update') {
        const t = ctx.sema[e.property]?.type || 'text';
        const operations = BUTTON_ACTIONS[t] || [['set', 'Set to this text'], ['clear', 'Clear']];
        const keyName = t === 'checkbox' && e.operation === 'set' ? 'set:' + !!e.value : e.operation;
        fields = [
          choice(writable.map(([k, x]) => [k, x.name]), e.property, v => { e.property = v; e.operation = firstOperation(ctx.sema[v]?.type); e.value = ctx.sema[v]?.type === 'checkbox' ? true : ''; draw(); }),
          choice(operations, keyName, v => { const [is, dg] = v.split(':'); e.operation = is; if (dg !== undefined) e.value = dg === 'true'; draw(); })];
        if ((e.operation === 'set' || e.operation === 'add') && SELECT_TYPES.has(t)) fields.push(choice([['', 'Select...'], ...(ctx.sema[e.property].options || []).map(o => [o.id, o.value])], e.value, v => { e.value = v; }));
        else if (e.operation === 'set' && t !== 'checkbox') fields.push(enter(e.value, t === 'number' ? 'Number' : 'Text ({{today}}, {{ben}} available)', v => { e.value = t === 'number' ? Number(v) : v; }));
        else if (e.operation === 'artir') fields.push(enter(e.value ?? 1, 'Increase', v => { e.value = Number(v) || 1; }));
      } else if (e.type === 'row') {
        fields = [choice([['', 'Select a database...'], ...kl.map(k => [k.id, (k.icon || '🗃') + ' ' + (k.name || 'Untitled')])], e.newCollectionKey, v => { e.newCollectionKey = v; }),
          enter(e.title, 'Title ({{today}} available)', v => { e.title = v; }),
          h('label', { class: 'small-text' }, h('input', { type: 'checkbox', checked: !!e.ac, onchange: x => { e.ac = x.target.checked; } }), ' Open when created')];
      } else if (e.type === 'open') {
        fields = [enter(e.target === 'this' ? '' : e.target, 'Empty = open this record; or https://...', v => { e.target = v.trim() || 'this'; })];
      } else if (e.type === 'icon') {
        fields = [enter(e.icon, 'Emoji, e.g. ✅', v => { e.icon = v.trim(); })];
      } else if (e.type === 'notify') {
        fields = [enter(e.text, 'Notification text', v => { e.text = v; })];
      }
      list.append(h('div', { class: 'button-action' },
        h('div', { class: 'row' }, h('b', { text: `${i + 1}. ${BUTTON_ACTION_NAMES[e.type] || e.type}` }), h('span', { class: 'gap' }), deleteFn),
        h('div', { class: 'button-action-fields' }, ...fields)));
    });
    if (!cfg.actions.length) list.append(h('div', { class: 'muted small-text', text: 'No actions yet. Add the actions to run in order when the button is clicked.' }));
  };
  const label = h('input', { class: 'input', value: cfg.name || '' });
  const icon = h('button', { class: 'button', text: cfg.icon || '⏺', onclick: async e => { const em = await pickEmoji(e.currentTarget, { kaldirilabilir: false }); if (em) { cfg.icon = em; icon.textContent = em; } } });
  const confirm = h('input', { type: 'checkbox', checked: !!cfg.confirm });
  const first = writable.find(([, t]) => t.type !== 'title') || writable[0];
  const add = h('button', { class: 'button small', text: '+ Add action', onclick: e => menu(e.currentTarget, Object.entries(BUTTON_ACTION_NAMES).map(([type, name2]) => ({ name: name2, click: () => {
    const newItem = { type };
    if (type === 'update' && first) { newItem.property = first[0]; newItem.operation = firstOperation(first[1].type); newItem.value = first[1].type === 'checkbox' ? true : ''; }
    if (type === 'open') newItem.target = 'this';
    cfg.actions.push(newItem);
    draw();
  } }))) });
  const m = modal(h('div', { class: 'button-setting-holder' },
    h('h3', { text: 'Button property: ' + (definition.name || '') }),
    h('div', { class: 'row' }, icon, label),
    h('label', { class: 'small-text' }, confirm, ' Ask for confirmation before running'),
    h('div', { class: 'muted small-text', text: 'This button appears on every record row; clicking it runs its actions in order for that record.' }),
    list, add,
    h('div', { class: 'row right' }, h('button', { class: 'button blue', text: 'Save', onclick: async () => {
      cfg.name = label.value.trim() || definition.name;
      cfg.confirm = confirm.checked;
      await schemaWrite(ctx, short, ['button'], cfg);
      m?.close?.();
      ctx.refresh();
    } }))));
  draw();
}

// verification
// states: verified / expired / none
const VERIFY_OPTIONS = [{ id: 'verified', value: 'Verified', color: 'blue' }, { id: 'expired', value: 'Expired', color: 'orange' }, { id: 'none', value: 'Not verified', color: 'gray' }];
function verifyStatus(d) {
  if (!d || d.state !== 'verified') return 'none';
  if (d.end && String(d.end).slice(0, 10) < dateKey(new Date())) return 'expired';
  return 'verified';
}
function verifyBadge(d) {
  const s = verifyStatus(d);
  if (s === 'none') return h('span', { class: 'verify none', text: 'Verify' });
  return h('span', { class: 'verify ' + s, title: `${d.who || '?'} · ${String(d.date || '').slice(0, 10)}${d.end ? ' → ' + d.end : ' · indefinitely'}` },
    s === 'verified' ? '✔ Verified' : '⚠ Expired', d.end ? h('span', { class: 'verify-date', text: ' · ' + String(d.end).slice(0, 10) }) : null);
}
function verifyPicker(ctx, row, short, target) {
  const d = row.values[short];
  const s = verifyStatus(d);
  const write = v => valueWrite(ctx, row.id, short, v);
  const laterOn = dayOfMonth => { const t = new Date(); t.setDate(t.getDate() + dayOfMonth); return dateKey(t); };
  const verify = endDate => write({ state: 'verified', who: user(), date: new Date().toISOString(), end: endDate });
  const items = [];
  if (s !== 'none') items.push({ title: `${s === 'verified' ? '✔' : '⚠'} ${d.who || '?'} · ${String(d.date || '').slice(0, 10)}${d.end ? ' → ' + d.end : ' · indefinitely'}` });
  items.push({ title: s === 'none' ? 'Verify this page' : 'Verify again' },
    { name: '1 week from now', icon: '✔', click: () => verify(laterOn(7)) },
    { name: '30 days from now', icon: '✔', click: () => verify(laterOn(30)) },
    { name: '90 days from now', icon: '✔', click: () => verify(laterOn(90)) },
    { name: 'No expiry', icon: '∞', click: () => verify(null) },
    { name: 'Custom date...', icon: '📅', click: async () => { const t = await ask('Expiry date (YYYY-MM-DD)', laterOn(14)); if (t && /^\d{4}-\d{2}-\d{2}$/.test(t.trim())) verify(t.trim()); else if (t) notify('Date must be YYYY-MM-DD', 'error'); } });
  if (s !== 'none') items.push({ name: 'Remove verification', icon: '✕', click: () => write(null) });
  menu(target, items);
}

// location property: address search (OpenStreetMap, via the server) or enter latitude, longitude
function positionPicker(ctx, row, short, target) {
  const existing = row.values[short];
  const input = h('input', { class: 'input', placeholder: 'Search address or "38.61, 27.42"', value: existing?.name || '' });
  const outcome = h('div', { class: 'menu-list' });
  const save = async d => { pp.close(); await valueWrite(ctx, row.id, short, d); ctx.refresh(); };
  const lookup = async () => {
    const q = input.value.trim();
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(q);
    outcome.innerHTML = '';
    if (m) { outcome.append(h('div', { class: 'menu-item', text: `📍 ${m[1]}, ${m[2]}`, onclick: () => save({ name: `${m[1]}, ${m[2]}`, lat: +m[1], lon: +m[2] }) })); return; }
    if (q.length < 3) return;
    outcome.append(h('div', { class: 'menu-empty', text: 'Searching...' }));
    try {
      const r = await request('/location-search?q=' + encodeURIComponent(q));
      outcome.innerHTML = '';
      if (!r.length) outcome.append(h('div', { class: 'menu-empty', text: 'No results' }));
      for (const k of r) outcome.append(h('div', { class: 'menu-item', onclick: () => save(k) }, h('span', { class: 'menu-name', text: '📍 ' + k.name })));
    } catch (e) { outcome.innerHTML = ''; outcome.append(h('div', { class: 'menu-empty', text: e.message })); }
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); lookup(); } });
  const pp = popover(target, h('div', { class: 'filter-panel' }, input, h('div', { class: 'muted small-text', text: 'Press Enter to search. The query is sent to the OpenStreetMap Nominatim service.' }), outcome,
    existing ? h('button', { class: 'button small', text: 'Remove location', onclick: () => save(null) }) : null), { width: 380 });
  setTimeout(() => input.focus(), 0);
}

function datePicker(ctx, row, short, target) {
  const [start0, end0] = String(row.values[short] || '').split('/');
  const withTime = (start0 || '').length > 10;
  const type = withTime ? 'datetime-local' : 'date';
  const rangeStart = h('input', { class: 'input', type: type, value: start0 || '' });
  const lastItem = h('input', { class: 'input', type: type, value: end0 || '' });
  const endVar = h('input', { type: 'checkbox' });
  endVar.checked = !!end0;
  lastItem.hidden = !end0;
  const hasTime = h('input', { type: 'checkbox' });
  hasTime.checked = withTime;
  endVar.addEventListener('change', () => { lastItem.hidden = !endVar.checked; if (endVar.checked && !lastItem.value) lastItem.value = rangeStart.value; });
  hasTime.addEventListener('change', () => {
    const t = hasTime.checked ? 'datetime-local' : 'date';
    for (const g of [rangeStart, lastItem]) { const v = g.value; g.type = t; g.value = v ? (hasTime.checked ? v.slice(0, 10) + 'T09:00' : v.slice(0, 10)) : ''; }
  });
  let toWrite = undefined;
  // reminder on a date property: stored in the row's format.reminder[short] field.
  const RULES = [['', 'None'], ['0:day', 'Event day (09:00)'], ['0:minute', 'At event time'], ['30:minute', '30 minutes before'],
    ['1:hour', '1 hour before'], ['1:day', '1 day before'], ['2:day', '2 days before'], ['1:week', '1 week before']];
  const oldRule = row.reminder?.[short] || null;
  const rule = h('select', { class: 'input' }, ...RULES.map(([v, label]) => h('option', { value: v, text: label })));
  rule.value = oldRule ? `${oldRule.value || 0}:${oldRule.unit || 'day'}` : '';
  if (![...rule.options].some(o => o.value === rule.value)) rule.value = '0:day';
  const p = popover(target, h('div', { class: 'date-picker' },
    h('label', {}, 'Start'), rangeStart,
    h('label', { class: 'row' }, endVar, ' End date'), lastItem,
    h('label', { class: 'row' }, hasTime, ' Add time'),
    h('label', {}, '⏰ Reminder'), rule,
    h('div', { class: 'row' },
      h('button', { class: 'button small', text: 'Today', onclick: () => { rangeStart.value = hasTime.checked ? new Date().toISOString().slice(0, 16) : dateKey(Date.now()); } }),
      h('button', { class: 'button small', text: 'Clear', onclick: () => { toWrite = null; p.close(); } }))),
  { width: 260, on_close: () => {
    const newHat = toWrite === null || !rule.value ? null : (([v, u]) => ({ value: Number(v), unit: u, time: '09:00' }))(rule.value.split(':'));
    const ruleChanged = JSON.stringify(newHat) !== JSON.stringify(oldRule);
    if (ruleChanged) {
      tx([op.set('block', row.id, ['format', 'reminder', short], newHat)]);
      row.reminder = { ...(row.reminder || {}), [short]: newHat };
      if (newHat) notify('⏰ Reminder set');
    }
    if (toWrite === null) { valueWrite(ctx, row.id, short, null); return; }
    let v = rangeStart.value ? (endVar.checked && lastItem.value ? `${rangeStart.value}/${lastItem.value}` : rangeStart.value) : null;
    if (v !== (row.values[short] ?? null)) valueWrite(ctx, row.id, short, v);
    else if (ruleChanged) ctx.refresh();
  } });
}

async function relationPicker(ctx, row, short, target) {
  const definition = ctx.sema[short];
  const everything = await loadPageNames();
  const candidates = everything.filter(s => s.collection === definition.collection_id && s.id !== row.id);
  let selected = [].concat(row.values[short] || []);
  let changed = false;
  menu(target, [
    { title: (candidates.length ? 'Choose pages to link' : 'No target database row') },
    ...candidates.map(s => ({ name: s.title, icon: s.icon || '📄', selected: selected.includes(s.id), click: () => {
      selected = selected.includes(s.id) ? selected.filter(x => x !== s.id) : [...selected, s.id];
      changed = true;
      valueWrite(ctx, row.id, short, selected);
    } })),
  ], { filter: candidates.length > 6, width: 300, on_close: () => { if (!changed) return; } });
}

// property management

export async function propertyAdd(ctx, target, { view } = {}) {
  menu(target, [{ title: 'Property type' }, ...PROP_TYPES.map(([t, label, icon]) => ({
    name: label, icon, click: async () => {
      const short = shortId();
      const names = new Set(Object.values(ctx.sema).map(x => x.name));
      let newName = label, n = 2;
      while (names.has(newName)) newName = `${label} ${n++}`;
      const definition = { name: newName, type: t };
      if (SELECT_TYPES.has(t)) definition.options = t === 'status' ? [
        { id: 'todo', value: 'To-do', color: 'gray' }, { id: 'in_progress', value: 'In progress', color: 'blue' }, { id: 'done', value: 'Done', color: 'green' }] : [];
      if (t === 'number') definition.number_format = 'number';
      if (t === 'formula') definition.formula = '';
      const extraOps = [];
      if (t === 'relation') {
        const columnList = await request('/collections');
        const targetCol = await new Promise(resolveOne => {
          let chosen = null;
          menu(target, [{ title: 'Which database should it link to?' }, ...columnList.map(k => ({ name: k.name + (k.id === ctx.newCollectionKey ? ' (this database)' : ''), icon: k.icon || '🗃', click: () => { chosen = k.id; } }))],
            { width: 280, on_close: () => setTimeout(() => resolveOne(chosen), 0) });
        });
        if (!targetCol) return;
        definition.collection_id = targetCol;
        const targetName = columnList.find(k => k.id === targetCol)?.name || 'Database';
        const twoWay = await new Promise(resolveOne => {
          let selection = null;
          menu(target, [{ title: 'Relation direction' },
            { name: 'Two-way', icon: '⇄', description: `"${targetName}" shown inside the reverse property`, click: () => { selection = true; } },
            { name: 'One-way', icon: '→', description: 'Only visible in this database', click: () => { selection = false; } }],
            { width: 300, on_close: () => setTimeout(() => resolveOne(selection), 0) });
        });
        if (twoWay === null) return;
        if (twoWay) {
          definition.property = shortId();
          extraOps.push(op.set('collection', targetCol, ['schema', definition.property], reverseRelationDef(ctx, columnList, newName, short, targetCol)));
        }
      }
      if (t === 'rollup') {
        const relations = Object.entries(ctx.sema).filter(([, x]) => x.type === 'relation');
        if (!relations.length) { notify('Add a Relation property first', 'error'); return; }
        definition.relation = relations[0][0];
        definition.target_property = 'title';
        definition.function = 'count';
      }
      const ops = [op.set('collection', ctx.newCollectionKey, ['schema', short], definition), ...extraOps];
      ctx.sema[short] = definition;
      if (view) {
        const list = [...(view.format?.properties || []), { property: short, visible: true }];
        view.format = { ...view.format, properties: list };
        ops.push(op.set('collection_view', view.id, ['format', 'properties'], list));
      }
      await tx(ops);
      await ctx.refresh();
      if (t === 'formula') editFormula(ctx, short);
      if (t === 'rollup') editRollup(ctx, short, target);
    },
  }))], { filter: true, width: 240 });
}

export function propertyMenu(ctx, short, target, { view, vt } = {}) {
  const definition = ctx.sema[short];
  const t = definition.type;
  const items = [
    { title: definition.name },
    { name: 'Rename', icon: '✎', click: async () => { const label = await ask('Property name', definition.name); if (label && label.trim()) { await schemaWrite(ctx, short, ['name'], label.trim()); ctx.refresh(); } } },
  ];
  if (t !== 'title') {
    items.push({ name: 'Type: ' + TYPE[t]?.name, icon: TYPE[t]?.icon || '?', alt: PROP_TYPES.filter(([x]) => !['relation', 'rollup'].includes(x)).map(([x, label, icon]) => ({
      name: label, icon, selected: x === t, click: async () => {
        const newItem = { ...definition, type: x };
        if (SELECT_TYPES.has(x) && !newItem.options) newItem.options = [];
        await schemaWrite(ctx, short, [], newItem);
        ctx.refresh();
        if (x === 'button') setPropertyButton(ctx, short);
      },
    })) });
  }
  if (t === 'formula') items.push({ name: 'Edit formula', icon: 'Σ', click: () => editFormula(ctx, short) });
  if (t === 'button') items.push({ name: 'Set button', icon: '⚙', click: () => setPropertyButton(ctx, short) });
  if (t === 'unique_id') items.push({ name: 'Prefix' + (definition.prefix ? `: ${definition.prefix}` : ' (e.g. GRV)'), icon: '№', click: async () => { const o = await ask('ID prefix', definition.prefix || '', { description: 'Example: GRV -> GRV-1, GRV-2 ...' }); if (o !== null) { await schemaWrite(ctx, short, ['prefix'], o.trim().toUpperCase().slice(0, 10) || null); ctx.refresh(); } } });
  if (t === 'rollup') items.push({ name: 'Rollup settings', icon: '∑', click: () => editRollup(ctx, short, target) });
  if (t === 'relation') items.push({
    name: definition.property ? 'Two-way' : 'Make two-way', icon: '⇄', selected: !!definition.property,
    description: definition.property ? 'Click to make it one-way' : 'Adds a reverse property to the other database',
    click: () => twoWayChange(ctx, short),
  });
  if (t === 'number' || t === 'formula' || t === 'rollup') {
    items.push({ name: 'Number format', icon: '#', alt: [['number', 'Number'], ['number_with_commas', 'With thousands separator'], ['percent', 'Percent'], ['lira', 'Turkish lira'], ['dollar', 'Dollar'], ['euro', 'Euro']]
      .map(([k, label]) => ({ name: label, selected: (definition.number_format || 'number') === k, click: async () => { await schemaWrite(ctx, short, ['number_format'], k); ctx.refresh(); } })) });
  }
  if (vt) {
    items.push({ splitter: true },
      { name: 'Sort ascending', icon: '↑', click: () => vt.query2Write('sort', [{ property: short, direction: 'ascending' }]) },
      { name: 'Sort descending', icon: '↓', click: () => vt.query2Write('sort', [{ property: short, direction: 'descending' }]) },
      { name: 'Filter', icon: '⏷', click: () => vt.filterPanel(vt.shell.querySelector('.db-tool') || target, short) });
    if (t !== 'title') items.push({ name: 'Hide', icon: '👁', click: () => vt.visibilityWrite(short, false) });
    if (view?.type === 'table') {
      const p = vt.properties().find(x => x.short === short);
      const order = vt.properties().filter(x => x.visible).findIndex(x => x.short === short) + 1;
      const frozen = vt.rotatedCount();
      items.push({ name: 'Scroll text', icon: '↵', selected: vt.scrollable(p), click: () => vt.columnScrollWrite(short, !vt.scrollable(p)) },
        frozen === order
          ? { name: 'Unfreeze columns', icon: '❄', click: () => vt.formatWrite('table_frozen', 0) }
          : { name: 'Freeze up to this column', icon: '❄', description: frozen ? `${frozen} columns are frozen` : 'Stays fixed when scrolling horizontally', click: () => vt.formatWrite('table_frozen', order) });
    }
  }
  if (t !== 'title') {
    items.push({ splitter: true },
      { name: 'Duplicate', icon: '⧉', click: async () => { await schemaWrite(ctx, short + '', [], definition); const newItem = shortId(); await tx([op.set('collection', ctx.newCollectionKey, ['schema', newItem], { ...clone(definition), name: definition.name + ' copy', property: undefined })]); ctx.refresh(); } },
      { name: 'Delete property', icon: '🗑', danger: true, click: () => propertyDelete(ctx, short) });
  }
  menu(target, items, { width: 240 });
}

function reverseRelationDef(ctx, columnList, label, short, targetCol) {
  const thisName = columnList.find(k => k.id === ctx.newCollectionKey)?.name || 'Database';
  return { name: targetCol === ctx.newCollectionKey ? `${label} (reverse)` : thisName, type: 'relation', collection_id: ctx.newCollectionKey, property: short };
}

async function twoWayChange(ctx, short) {
  const definition = ctx.sema[short];
  const columnList = await request('/collections');
  const otherCol = columnList.find(k => k.id === definition.collection_id);
  if (!otherCol) { notify('Linked database not found', 'error'); return; }
  if (definition.property) {
    if (!await confirmBtn(`"${otherCol.name}" reverse property will be removed? Links here are kept.`, { yes: 'Make one-way' })) return;
    const ops = [op.set('collection', ctx.newCollectionKey, ['schema', short, 'property'], null)];
    if (otherCol.schema?.[definition.property]) ops.push(op.set('collection', otherCol.id, ['schema', definition.property], null));
    await tx(ops);
  } else {
    const newItem = shortId();
    await tx([
      op.set('collection', otherCol.id, ['schema', newItem], reverseRelationDef(ctx, columnList, definition.name, short, otherCol.id)),
      op.set('collection', ctx.newCollectionKey, ['schema', short, 'property'], newItem),
    ]);
    notify(`Reverse relation added to "${otherCol.name}"`);
  }
  ctx.refresh();
}

async function propertyDelete(ctx, short) {
  const definition = ctx.sema[short];
  const twoWay = definition.type === 'relation' && definition.property;
  const text = `Delete property "${definition.name}"?` + (twoWay ? ' The reverse property in the other database will become one-way.' : '');
  if (!await confirmBtn(text, { yes: 'Delete', danger: true })) return;
  const ops = [op.set('collection', ctx.newCollectionKey, ['schema', short], null)];
  if (twoWay) {
    const opposite = (await request('/collections')).find(k => k.id === definition.collection_id);
    if (opposite?.schema?.[definition.property]) ops.push(op.set('collection', opposite.id, ['schema', definition.property, 'property'], null));
  }
  delete ctx.sema[short];
  await tx(ops);
  ctx.refresh();
}

export function editFormula(ctx, short) {
  const definition = ctx.sema[short];
  const field = h('textarea', { class: 'input code-input', rows: 4, spellcheck: 'false' });
  field.value = definition.formula || '';
  const add = text => { const a = field.selectionStart; field.value = field.value.slice(0, a) + text + field.value.slice(field.selectionEnd); field.focus(); field.selectionStart = field.selectionEnd = a + text.length; };
  const properties = Object.values(ctx.sema).filter(x => x !== definition).map(x => h('button', { class: 'formula-item', text: x.name, onclick: () => add(`prop("${x.name}")`) }));
  const CATEGORIES = {
    'Logic': ['if(condition, a, b)', 'ifs(k1, a, k2, b, default)', 'and(a, b)', 'or(a, b)', 'not(x)', 'empty(x)', 'equal(a, b)', 'let(name, value, expr)', 'lets(a, 1, b, 2, expr)'],
    'Text': ['length(x)', 'substring(m, start, end)', 'contains(m, search)', 'test(m, "regex")', 'match(m, "regex")', 'replace(m, "regex", new)', 'replaceAll(m, "regex", new)', 'lower(m)', 'upper(m)', 'trim(m)', 'repeat(m, n)', 'padStart(m, n, "0")', 'padEnd(m, n, " ")', 'format(x)', 'concat(a, b)', 'join(list, ", ")', 'split(m, ",")', 'link(tag, url)', 'style(m, "b")'],
    'Number': ['add(a, b)', 'subtract(a, b)', 'multiply(a, b)', 'divide(a, b)', 'mod(a, b)', 'pow(a, b)', 'min(a, b)', 'max(a, b)', 'sum(list)', 'mean(list)', 'median(list)', 'abs(x)', 'round(x, 2)', 'ceil(x)', 'floor(x)', 'sqrt(x)', 'cbrt(x)', 'exp(x)', 'ln(x)', 'log10(x)', 'log2(x)', 'sign(x)', 'pi()', 'e()', 'toNumber(x)', 'formatNumber(x, "lira", 2)'],
    'Date': ['now()', 'today()', 'minute(t)', 'hour(t)', 'day(t)', 'date(t)', 'week(t)', 'month(t)', 'year(t)', 'dateAdd(t, 1, "days")', 'dateSubtract(t, 1, "weeks")', 'dateBetween(a, b, "days")', 'dateRange(start, end)', 'dateStart(interval)', 'dateEnd(interval)', 'timestamp(t)', 'fromTimestamp(ms)', 'formatDate(t, "DD MMMM YYYY")', 'parseDate("2026-12-04")'],
    'List': ['at(list, 0)', 'first(list)', 'last(list)', 'slice(list, 0, 2)', 'sort(list)', 'reverse(list)', 'unique(list)', 'includes(list, x)', 'map(list, current * 2)', 'filter(list, current > 1)', 'find(list, current == x)', 'findIndex(list, current == x)', 'some(list, expression)', 'every(list, expression)', 'flat(list)', 'count(list)'],
    'Diger': ['id()', 'name(person)'],
  };
  const functions = Object.entries(CATEGORIES).flatMap(([floorNo, list]) => [
    h('div', { class: 'formula-floor', text: floorNo }),
    ...list.map(f => h('button', { class: 'formula-item code', text: f, title: f, onclick: () => add(f.replace(/\(.*\)/, '(')) })),
  ]);
  const preview = h('div', { class: 'formula-preview muted small-text', text: 'The result of the first line appears here as you type.' });
  let timestamp;
  const previewFn = () => {
    clearTimeout(timestamp);
    timestamp = setTimeout(async () => {
      try {
        const r = await request('/formula/try', { method: 'POST', body: { collection_id: ctx.newCollectionKey, short, formula: field.value } });
        preview.innerHTML = '';
        if (r.error) { preview.append(h('span', { class: 'error-value', text: '⚠ ' + r.error })); return; }
        preview.append(...r.results.map(x => h('div', { class: 'formula-result' }, h('span', { class: 'muted', text: x.title }),
          String(x.value ?? '').startsWith('#ERROR') ? h('span', { class: 'error-value', text: '⚠ ' + String(x.value).slice(7) })
            : h('b', { text: Array.isArray(x.value) ? x.value.join(', ') : typeof x.value === 'boolean' ? (x.value ? '✓ true' : '✗ false') : String(x.value ?? '—') }))));
      } catch (e) { preview.textContent = e.message; }
    }, 250);
  };
  field.addEventListener('input', previewFn);
  previewFn();
  const save = async () => {
    await schemaWrite(ctx, short, ['formula'], field.value.trim());
    m.close();
    ctx.refresh();
  };
  const m = popover(document.body.getBoundingClientRect(), h('div', { class: 'formula-layout' },
    h('h3', { text: 'Formula: ' + definition.name }), field,
    h('div', { class: 'menu-title', text: 'Properties' }), h('div', { class: 'formula-list' }, ...properties),
    preview,
    h('div', { class: 'menu-title', text: 'Functions' }), h('div', { class: 'formula-list formula-scroll' }, ...functions),
    h('div', { class: 'muted small-text', text: 'Operators: + - * / % ^ == != < > <= >= and or not ? : · Method syntax: prop("Ad").upper() · Lambda: current, index. Evaluated on the server by a Python parser (no eval).' }),
    h('div', { class: 'question-buttons' }, h('button', { class: 'button', text: 'Cancel', onclick: () => m.close() }), h('button', { class: 'button blue', text: 'Save', onclick: save }))),
  { width: 520, class_name: 'centered' });
  const r = m.el.getBoundingClientRect();
  m.el.style.left = Math.max(8, (innerWidth - r.width) / 2) + 'px';
  m.el.style.top = Math.max(8, (innerHeight - r.height) / 3) + 'px';
  setTimeout(() => field.focus(), 0);
}

async function editRollup(ctx, short, target) {
  const definition = ctx.sema[short];
  const relations = Object.entries(ctx.sema).filter(([, x]) => x.type === 'relation');
  const columnList = await request('/collections');
  const selectRelation = h('select', { class: 'input' }, ...relations.map(([k, x]) => h('option', { value: k, text: x.name, selected: k === definition.relation })));
  const selectTarget = h('select', { class: 'input' });
  const selectFunction = h('select', { class: 'input' }, ...[['count', 'Count'], ['sum', 'Sum'], ['avg', 'Average'], ['min', 'Minimum'], ['max', 'Maximum'], ['show', 'Show values'], ['percent_done', '% done (checked)']]
    .map(([k, label]) => h('option', { value: k, text: label, selected: k === definition.function })));
  const fillTarget = () => {
    const rel = ctx.sema[selectRelation.value];
    const columnRef = columnList.find(k => k.id === rel?.collection_id);
    selectTarget.innerHTML = '';
    for (const [k, x] of Object.entries(columnRef?.schema || {})) {
      selectTarget.append(h('option', { value: x.type === 'title' ? 'title' : k, text: x.name, selected: (x.type === 'title' ? 'title' : k) === definition.target_property }));
    }
  };
  selectRelation.addEventListener('change', fillTarget);
  fillTarget();
  popover(target, h('div', { class: 'date-picker' }, h('label', { text: 'Relation' }), selectRelation, h('label', { text: 'Target property' }), selectTarget, h('label', { text: 'Calculate' }), selectFunction),
    { width: 260, on_close: async () => {
      await schemaWrite(ctx, short, [], { ...ctx.sema[short], relation: selectRelation.value, target_property: selectTarget.value, function: selectFunction.value });
      ctx.refresh();
    } });
}

// property list of the row page

export function rowProperties(info, rowId, refresh) {
  const ctx = { newCollectionKey: info.collection.id, sema: info.collection.schema, schemaValue: info.collection.schema, refresh };
  const row = { id: rowId, values: info.values, title: titleText(B[rowId]) };
  const holder = h('div', { class: 'row-properties' });
  for (const [short, definition] of Object.entries(ctx.schemaValue)) {
    if (!definition || definition.type === 'title') continue;
    const cellValue = h('div', { class: 'row-value' + (READ_ONLY.has(definition.type) && definition.type !== 'formula' ? ' only' : '') }, cellContent(definition, info.values[short], row));
    cellValue.addEventListener('click', e => { if (e.target.closest('a')) return; editCell(ctx, row, short, cellValue); });
    holder.append(h('div', { class: 'row-property' },
      h('div', { class: 'row-name', onclick: e => propertyMenu(ctx, short, e.currentTarget) }, h('span', { class: 'type-icon', text: TYPE[definition.type]?.icon || '?' }), definition.name),
      cellValue));
  }
  holder.append(h('button', { class: 'small-button property-add', text: '+ Add property', onclick: e => propertyAdd(ctx, e.currentTarget) }));
  return holder;
}

// database store
export class dataDb {
  constructor(holder, blockId, { tamPage: fullPage = false, locked = false } = {}) {
    OPEN_DBS.add(this);
    this.shell = holder;
    this.blockId = blockId;
    this.fullPage = fullPage;
    this.locked = locked;
    this.search = '';
    this.monthValue = new Date();
    this.monthValue.setDate(1);
    this.zBas = null;
    holder.addEventListener('click', e => {
      const g = e.target.closest('[data-go]');
      if (g) { e.preventDefault(); e.stopPropagation(); emit('go', g.dataset.go); }
    });
  }

  get block() { return B[this.blockId]; }
  get ctx() { return { newCollectionKey: this.block.collection_id, sema: this.schemaObj, refresh: () => this.refresh() }; }

  async upload(gid) {
    const ids = this.block?.view_ids || [];
    const isSaved = localStorage.getItem('view:' + this.blockId);
    gid = gid || (ids.includes(isSaved) ? isSaved : ids[0]);
    if (!this.block?.collection_id || !gid) { this.shell.innerHTML = '<div class="muted">Database not found.</div>'; return; }
    try {
      this.v = await request(`/collection/${this.block.collection_id}/view/${gid}`);
    } catch (e) { this.shell.textContent = 'Could not load database: ' + e.message; return; }
    localStorage.setItem('view:' + this.blockId, gid);
    this.schemaObj = this.v.collection.schema;
    this.g = this.v.view;
    if (!appState.pages.size) await loadPageNames().catch(() => {});
    this.drawAll();
  }

  refresh() { return this.upload(this.g?.id); }

  // property order and visibility of the view
  properties() {
    const record = this.g.format?.properties || [];
    const anahtarlar = Object.keys(this.schemaObj).filter(k => this.schemaObj[k] && typeof this.schemaObj[k] === 'object');
    const title = anahtarlar.find(k => this.schemaObj[k].type === 'title');
    const order = [title, ...record.map(x => x.property).filter(k => k !== title && anahtarlar.includes(k)),
      ...anahtarlar.filter(k => k !== title && !record.some(x => x.property === k))].filter(Boolean);
    let counter = 0;
    return order.map(k => {
      const x = record.find(y => y.property === k);
      const definition = this.schemaObj[k];
      const isVisible = definition.type === 'title' ? true : x ? x.visible !== false : (this.g.type === 'table' || counter++ < 2);
      return { short: k, definition, visible: isVisible, width: x?.width || (definition.type === 'title' ? 280 : 180), scroll: x?.wrap };
    });
  }

  async formatWrite(keyName, cellValue) {
    this.g.format = { ...this.g.format, [keyName]: cellValue };
    await tx([op.set('collection_view', this.g.id, ['format', keyName], cellValue)]);
    this.refresh();
  }

  propertyListWrite(list) {
    return this.formatWrite('properties', list.map(p => ({ property: p.short, visible: p.visible, width: p.width, ...(p.scroll !== undefined ? { wrap: p.scroll } : {}) })));
  }

  columnScrollWrite(short, cellValue) {
    return this.propertyListWrite(this.properties().map(p => p.short === short ? { ...p, scroll: cellValue } : p));
  }

  // table_wrap is view-wide; the wrap setting on a column overrides it
  scrollable(p) { return p.scroll ?? !!this.g.format?.table_wrap; }

  // 'Freeze up to this column': how many columns from the left stay fixed
  rotatedCount() { return Math.max(0, Number(this.g.format?.table_frozen) || 0); }

  visibilityWrite(short, isVisible) {
    const list = this.properties().map(p => p.short === short ? { ...p, visible: isVisible } : p);
    return this.propertyListWrite(list);
  }

  async query2Write(keyName, cellValue) {
    this.g.query2 = { ...this.g.query2 };
    if (cellValue === null) delete this.g.query2[keyName]; else this.g.query2[keyName] = cellValue;
    await tx([op.set('collection_view', this.g.id, ['query2', keyName], cellValue)]);
    this.refresh();
  }

  rows() {
    // Every word typed must appear in the title, in any order: "meeting 14" matches "Meeting · 14 December".
    const terms = this.search.trim().toLocaleLowerCase('tr').split(/\s+/).filter(Boolean);
    return this.v.gruplar.map(g => ({ ...g, rows: terms.length ? g.rows.filter(s => terms.every(t => containsText((s.title || ''), t))) : g.rows }));
  }
  flatRows() {
    const seen = new Set();
    return this.rows().flatMap(g => g.rows).filter(s => !seen.has(s.id) && seen.add(s.id));
  }

  // drawing
  drawAll() {
    const scroll = this.shell.querySelector('.db-body')?.scrollLeft || 0;
    this.shell.innerHTML = '';
    const db = h('div', { class: 'db' + (this.fullPage ? ' full' : '') });
    if (!this.fullPage) {
      const title = h('div', { class: 'db-title', contenteditable: this.locked ? 'false' : 'true', 'data-ph': 'Untitled database', text: this.v.collection.name || '' });
      title.addEventListener('input', () => delayed('k:' + this.block.collection_id, op.set('collection', this.block.collection_id, ['name'], title.textContent)));
      title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } });
      db.append(title);
    }
    const tabList = h('div', { class: 'db-tabs' },
      ...this.v.view_list.map(g => h('button', {
        class: 'db-tab' + (g.id === this.g.id ? ' active' : ''), text: (VIEW_ICON[g.type] || '▤') + ' ' + (g.name || 'View'),
        onclick: e => { if (g.id === this.g.id) this.viewMenu(g, e.currentTarget); else this.upload(g.id); },
        oncontextmenu: e => { e.preventDefault(); this.viewMenu(g, e.currentTarget); },
      })),
      !this.locked ? h('button', { class: 'db-tab add', text: '+', title: 'Add view', onclick: e => this.viewAdd(e.currentTarget) }) : null);
    const q = this.g.query2 || {};
    const filterCount = (q.filter?.filters || []).length;
    const searchBox = h('input', { class: 'db-search', placeholder: 'Search...', value: this.search, hidden: !this.search });
    searchBox.addEventListener('input', () => { this.search = searchBox.value; this.bodyDraw(); });
    const d = (text, f, active) => h('button', { class: 'db-tool-button' + (active ? ' active' : ''), text: text, onclick: e => f(e.currentTarget) });
    const tool = h('div', { class: 'db-tool' },
      d('Filter' + (filterCount ? ` (${filterCount})` : ''), el => this.filterPanel(el), filterCount),
      d('Sort' + ((q.sort || []).length ? ` (${q.sort.length})` : ''), el => this.sortPanel(el), (q.sort || []).length),
      ['table', 'board', 'list', 'gallery'].includes(this.g.type) ? d('Group', el => this.groupMenu(el), q.group_by?.property) : null,
      this.g.type === 'map' ? d('Location: ' + (this.schemaObj[this.g.format?.map_by]?.name || 'automatic'), el => menu(el, Object.keys(this.schemaObj).filter(k => this.schemaObj[k].type === 'place').map(k => ({ name: this.schemaObj[k].name, click: async () => { await this.formatWrite('map_by', k); this.refresh(); } })))) : null,
      this.g.type === 'calendar' || this.g.type === 'timeline' ? d('Date: ' + (this.schemaObj[this.dateProperty()]?.name || 'none'), el => this.datePropertySelect(el)) : null,
      d('Properties', el => this.propertiesPanel(el)),
      d('🔍', () => { searchBox.hidden = false; searchBox.focus(); }),
      searchBox,
      d('⋯', el => this.dbMenu(el)),
      !this.locked ? h('div', { class: 'new-split' },
        h('button', { class: 'button blue small new-main', text: 'New', title: this.defaultTemplate() ? 'New record from default template' : 'New record', onclick: () => this.newRow() }),
        h('button', { class: 'button blue small new-ok', text: '▾', title: 'Templates', onclick: e => this.templateMenusu(e.currentTarget) })) : null);
    db.append(h('div', { class: 'db-top' }, tabList, tool));
    this.bodyEl = h('div', { class: 'db-body type-' + this.g.type });
    db.append(this.bodyEl);
    this.shell.append(db);
    this.bodyDraw();
    this.bodyEl.scrollLeft = scroll;
  }

  bodyDraw() {
    this.bodyEl.innerHTML = '';
    ({ table: () => this.tableDraw(), board: () => this.boardDraw(), list: () => this.listDraw(), gallery: () => this.galleryDraw(),
      calendar: () => this.renderCalendar(), timeline: () => this.timeDraw(), chart: () => this.chartDraw(),
      feed: () => this.flowDraw(), form_editor: () => this.formDraw(), map: () => this.mapDraw(), dashboard: () => this.dashboardDraw() }[this.g.type] || (() => this.tableDraw()))();
    const totalCount = this.v.total, displayed = this.v.shown_count;
    if (displayed !== totalCount) this.bodyEl.append(h('div', { class: 'muted small-text db-note', text: `${displayed} of ${totalCount} records match the filter` }));
  }

  groupsSort() {
    const groups = this.rows();
    const groupKey = this.g.query2?.group_by?.property;
    const definition = groupKey && this.schemaObj[groupKey];
    if (!definition) return groups;
    if (SELECT_TYPES.has(definition.type)) {
      const order = (definition.options || []).map(o => o.id);
      const map = new Map(groups.map(g => [g.keyword, g]));
      const outcome = order.map(id => map.get(id) || { keyword: id, rows: [] });
      for (const g of groups) if (!order.includes(g.keyword) && g.keyword !== null) outcome.push(g);
      outcome.push(map.get(null) || { keyword: null, rows: [] });
      return outcome;
    }
    return groups;
  }

  groupTitle(keyName, property) {
    const groupKey = property || this.g.query2?.group_by?.property;
    const definition = this.schemaObj[groupKey];
    if (keyName === null) return h('span', { class: 'muted', text: 'Empty ' + (definition?.name || '') });
    if (definition && SELECT_TYPES.has(definition.type)) { const o = findOption(definition, keyName); return tag(o ? o.value : keyName, o?.color); }
    if (definition?.type === 'checkbox') return h('span', { text: keyName === 'True' ? '☑ Checked' : '☐ Unchecked' });
    return h('span', { text: keyName });
  }

  cell(row, p, addOn = '', tree = null) {
    const td = h('div', { class: 'dbtable-cell ' + addOn + (READ_ONLY.has(p.definition.type) ? ' only' : '') + (this.scrollable(p) ? ' wrapped' : ''), style: { width: p.width + 'px' }, dataset: { short: p.short } });
    this.rotate(td, p);
    if (p.definition.type === 'title') {
      if (tree) {
        td.classList.add('with-tree');
        td.append(h('span', { class: 'subitem-indent', style: { width: tree.depth * 22 + 'px' } }),
          tree.childNode ? h('button', { class: 'subitem-arrow' + (tree.open ? ' open' : ''), text: '▸', title: tree.open ? 'Hide sub-items' : `Show ${tree.childNode} sub-items`, onclick: e => { e.stopPropagation(); tree.click(); } })
            : h('span', { class: 'subitem-arrow empty' }));
      }
      td.append(...[cellContent(p.definition, null, row),
        tree?.childNode && !tree.open ? h('span', { class: 'subitem-count', text: tree.childNode }) : null,
        h('button', { class: 'open-button', text: '↗ OPEN', onclick: e => { e.stopPropagation(); emit('open-row', row.id); } })].filter(Boolean));
    } else td.append(cellContent(p.definition, row.values[p.short], row));
    if (!this.locked) td.addEventListener('click', e => { if (e.target.closest('a,.open-button,.subitem-arrow')) return; editCell(this.ctx, row, p.short, td); });
    return td;
  }

  rowMenu(row, target) {
    menu(target, [
      { name: 'Open in side panel', icon: '↗', click: () => emit('open-row', row.id) },
      { name: 'Open full page', icon: '⤢', click: () => emit('go', row.id) },
      { name: 'Duplicate', icon: '⧉', click: () => this.rowDuplicate(row) },
      ...(this.topItemShort() ? [{ name: 'Add sub-item', icon: '⤷', click: () => this.subItemAdd(row) }] : []),
      { name: 'Copy link', icon: '🔗', click: () => copyToClipboard('#/' + row.id) },
      { splitter: true },
      { name: 'Delete', icon: '🗑', danger: true, click: async () => { await tx([op.set('block', row.id, ['moved_to_trash'], 1), op.set('block', row.id, ['trashed_time'], now())]); this.refresh(); } },
    ]);
  }

  async rowDuplicate(row) {
    const rid = newId();
    const ops = [op.set('block', rid, [], { type: 'page', properties: { title: row.title ? [[row.title + ' (copy)']] : [] }, parent_id: this.blockId, parent_table: 'block', collection_id: this.block.collection_id, format: row.icon ? { page_icon: row.icon } : {} })];
    for (const [k, v] of Object.entries(row.values)) {
      const t = this.schemaObj[k]?.type;
      if (!t || t === 'title' || READ_ONLY.has(t) || v === null || v === undefined) continue;
      ops.push(t === 'relation' ? op.set('block', rid, ['rel', k], v) : op.set('block', rid, ['prop', k], v));
    }
    await tx(ops);
    this.refresh();
  }

  defaultTemplate() { return this.v?.collection?.format?.default_template || null; }

  async templateMenusu(el) {
    const newCollectionKey = this.block.collection_id;
    let data;
    try { data = await request(`/collection/${newCollectionKey}/templates`); } catch (e) { notify(e.message, 'error'); return; }
    const { templates: templates } = data;
    const summary = s => [s.default ? 'default' : '', s.repeat ? '↻ ' + s.repeat.name : ''].filter(Boolean).join(' · ');
    const items = [{ title: `"${this.v.collection.name || 'Database'}" templates` },
      ...templates.map(s => ({ name: s.title || 'Untitled template', icon: s.icon || '📋', description: summary(s), click: () => this.newRow({}, { template: s.id }) }))];
    if (!templates.length) items.push({ name: 'No templates yet', icon: 'ⓘ', description: 'Add records you create often as templates', inactive: true });
    items.push({ splitter: true },
      { name: 'Empty record', icon: '📄', click: () => this.newRow({}, { emptyFlag: true, ac: true }) },
      { name: 'New template', icon: '＋', click: () => this.newTemplate() });
    if (templates.length) items.push({ name: 'Manage templates', icon: '⚙', alt: templates.map(s => ({
      name: s.title || 'Untitled template', icon: s.icon || '📋', description: summary(s), alt: [
        { name: 'Edit', icon: '✎', click: () => emit('open-row', s.id) },
        { name: s.default ? 'Remove as default' : 'Make default', icon: '★', click: () => this.defaultTemplateWrite(s.default ? null : s.id) },
        { name: 'Repeat', icon: '↻', alt: [['', 'Off'], ['daily', 'Every day'], ['weekly', 'Every week'], ['monthly', 'Every month']].map(([k, label]) => ({
          name: label, selected: (s.repeat?.frequency || '') === k, click: () => this.templateRepeatWrite(s.id, k) })) },
        { name: 'Delete', icon: '🗑', danger: true, click: () => this.templateDelete(s) },
      ] })) });
    menu(el, items, { width: 290 });
  }

  async newTemplate() {
    const newCollectionKey = this.block.collection_id;
    const tid = newId();
    const parentPageId = this.v.collection.parent_id || this.blockId;
    const title = [['New template']];
    B[tid] = { id: tid, type: 'page', properties: { title: title }, format: { page_icon: '📋' }, content: [], parent_id: parentPageId, parent_table: 'block', collection_id: newCollectionKey, is_template: true, alive: true };
    await tx([
      op.set('block', tid, [], { type: 'page', properties: { title: title }, format: { page_icon: '📋' }, parent_id: parentPageId, parent_table: 'block', collection_id: newCollectionKey, is_template: 1 }),
      op.listAfter('collection', newCollectionKey, ['template_pages'], tid),
    ]);
    notify('Template created. Fill in its content and properties; it is available from the "New ▾" menu.');
    emit('open-row', tid);
  }

  async defaultTemplateWrite(tid) {
    const newCollectionKey = this.block.collection_id;
    this.v.collection.format = { ...(this.v.collection.format || {}), default_template: tid };
    await tx([op.set('collection', newCollectionKey, ['format', 'default_template'], tid)]);
    notify(tid ? 'New records will be created from this template' : 'Default template removed');
    this.refresh();
  }

  async templateRepeatWrite(tid, frequency) {
    await tx([op.set('block', tid, ['format', 'template_repeat'], frequency ? { frequency: frequency, last_time: null } : null)]);
    notify(frequency ? 'Repeat on: the first record is created within one minute' : 'Repeat off');
  }

  async templateDelete(s) {
    if (!await confirmBtn(`Delete template "${s.title || 'Untitled template'}"?`, { yes: 'Delete', danger: true })) return;
    const newCollectionKey = this.block.collection_id;
    const ops = [op.listRemove('collection', newCollectionKey, ['template_pages'], s.id), op.set('block', s.id, ['alive'], 0)];
    if (s.default) ops.push(op.set('collection', newCollectionKey, ['format', 'default_template'], null));
    await tx(ops);
    this.refresh();
  }

  async newRow(valuesMap = {}, { ac: openIt = this.g.type !== 'table', emptyFlag: blank = false, template = null } = {}) {
    const templateId = template || (blank ? null : this.defaultTemplate());
    const rid = templateId ? null : newId();
    // move the "equals" rules from the filter into the new row
    for (const f of this.g.query2?.filter?.filters || []) {
      const o = f.filter?.operator, v = f.filter?.value?.value;
      if (valuesMap[f.property] !== undefined || v === undefined || v === '') continue;
      const t = this.schemaObj[f.property]?.type;
      if (o === 'enum_is' || o === 'string_is') valuesMap[f.property] = v;
      if (o === 'enum_contains' && t === 'multi_select') valuesMap[f.property] = [v];
      if (o === 'checkbox_is') valuesMap[f.property] = !!v;
    }
    if (templateId) {
      // from a template: the copy happens on the server in a single transaction (can be undone)
      let r;
      try { r = await request(`/collection/${this.block.collection_id}/from-template`, { method: 'POST', body: { template: templateId } }); }
      catch (e) { notify(e.message, 'error'); return; }
      const addOn = Object.entries(valuesMap).filter(([k]) => this.schemaObj[k])
        .map(([k, v]) => op.set('block', r.id, [this.schemaObj[k].type === 'relation' ? 'rel' : 'prop', k], v));
      if (addOn.length) await tx(addOn);
      await this.refresh();
      emit('open-row', r.id);
      return;
    }
    const parentPageId = this.v.collection.parent_id || this.blockId;   // linked database: row goes under the original
    const ops = [op.set('block', rid, [], { type: 'page', properties: { title: [] }, parent_id: parentPageId, parent_table: 'block', collection_id: this.block.collection_id })];
    for (const [k, v] of Object.entries(valuesMap)) if (this.schemaObj[k]) ops.push(op.set('block', rid, [this.schemaObj[k].type === 'relation' ? 'rel' : 'prop', k], v));
    B[rid] = { id: rid, type: 'page', properties: { title: [] }, format: {}, content: [], parent_id: parentPageId, parent_table: 'block', collection_id: this.block.collection_id, alive: true };
    await tx(ops);
    await this.refresh();
    if (openIt) emit('open-row', rid);
    else {
      const td = this.shell.querySelector(`.dbtable-row[data-id="${CSS.escape(rid)}"] .dbtable-cell[data-short]`);
      if (td) td.click();
    }
  }

  // table
  tableDraw() {
    const props = this.properties().filter(p => p.visible);
    this.rotatedLeft = new Map();
    let leftSide = 0;
    props.slice(0, this.rotatedCount()).forEach((p, i, l) => { this.rotatedLeft.set(p.short, { leftPos: leftSide, last_time: i === l.length - 1 }); leftSide += p.width; });
    const table = h('div', { class: 'dbtable' + (this.rotatedLeft.size ? ' donuk' : '') });
    const title = h('div', { class: 'dbtable-row dbtable-title' });
    for (const p of props) {
      const th = h('div', { class: 'dbtable-cell' + (this.scrollable(p) ? ' wrapped-title' : ''), style: { width: p.width + 'px' } },
        h('span', { class: 'type-icon', text: TYPE[p.definition.type]?.icon || '?' }), h('span', { class: 'shorten', text: p.definition.name }),
        this.scrollable(p) ? h('span', { class: 'column-marker', text: '↵', title: 'Text wraps' }) : null,
        h('span', { class: 'resize' }));
      this.rotate(th, p);
      th.addEventListener('click', e => { if (e.target.classList.contains('resize')) return; propertyMenu(this.ctx, p.short, th, { view: this.g, vt: this }); });
      th.querySelector('.resize').addEventListener('mousedown', e => this.columnResize(e, p, th));
      title.append(th);
    }
    if (!this.locked) title.append(h('div', { class: 'dbtable-cell dbtable-add', text: '+', title: 'Add property', onclick: e => propertyAdd(this.ctx, e.currentTarget, { view: this.g }) }));
    table.append(title);
    const groupKey = this.g.query2?.group_by?.property;
    const ak = this.subGroupProperty();
    const groupStart = (keyName, numberValue, store, inner, titleEl) => {
      const closed = localStorage.getItem(store) === '1';
      table.append(h('div', { class: 'dbtable-group' + (inner ? ' sub' : ''), onclick: () => { localStorage.setItem(store, closed ? '0' : '1'); this.bodyDraw(); } },
        h('span', { class: 'toggle-arrow' + (closed ? '' : ' open'), text: '▸' }), titleEl, h('span', { class: 'muted', text: ' ' + numberValue })));
      return closed;
    };
    const rowAdd = (s, tree) => {
      const row = h('div', { class: 'dbtable-row' + (tree?.depth ? ' secondary-row' : ''), dataset: { id: s.id } }, ...props.map((p, i) => this.cell(s, p, i === 0 ? 'first' : '', p.definition.type === 'title' ? tree : null)));
      row.addEventListener('contextmenu', e => { e.preventDefault(); this.rowMenu(s, { left: e.clientX, top: e.clientY, bottom: e.clientY, right: e.clientX }); });
      table.append(row);
    };
    const drawRows = (list, defaultVal) => {
      if (this.subItemsOpen()) this.treeDraw(list, rowAdd);
      else for (const s of list) rowAdd(s, null);
      if (!this.locked) table.append(h('div', { class: 'dbtable-new', text: '+ New', onclick: () => this.newRow(defaultVal) }));
    };
    for (const g of (groupKey ? this.groupsSort() : this.rows())) {
      const groupValue = groupKey && g.keyword !== null ? { [groupKey]: this.groupKeyValue(groupKey, g.keyword) } : {};
      if (groupKey && groupStart(g.keyword, g.rows.length, `grup:${this.g.id}:${g.keyword}`, false, this.groupTitle(g.keyword))) continue;
      if (!ak) { drawRows(g.rows, groupValue); continue; }
      for (const a of this.altGroup(g.rows, ak)) {
        if (groupStart(a.keyword, a.rows.length, `altgrup:${this.g.id}:${g.keyword}:${a.keyword}`, true, this.groupTitle(a.keyword, ak))) continue;
        drawRows(a.rows, { ...groupValue, ...(a.keyword !== null ? { [ak]: this.groupKeyValue(ak, a.keyword) } : {}) });
      }
    }
    table.append(this.calcRow(props));
    this.bodyEl.append(table);
  }

  rotate(el, p) {
    const d = this.rotatedLeft?.get(p.short);
    if (!d) return;
    el.classList.add('frozen-cell');
    if (d.last_time) el.classList.add('frozen-last');
    el.style.left = d.leftPos + 'px';
  }


  // sub-items (collection.format.subitem_property)
  // "Parent item" and "Sub-items" are a two-way self-relation pair on the same database.
  subItemShort() { const k = this.v.collection.format?.subitem_property; return k && this.schemaObj[k]?.type === 'relation' ? k : null; }
  topItemShort() { const k = this.subItemShort(); const u = k && this.schemaObj[k].property; return u && this.schemaObj[u] ? u : null; }
  subItemsOpen() { return !!this.topItemShort() && (this.g.format?.subitem_display_mode || 'nested') === 'nested'; }

  treeDraw(list, rowAdd) {
    const headerBar = this.topItemShort();
    const itemSet = new Set(list.map(s => s.id));
    const childrenList = new Map(), roots = [];
    for (const s of list) {
      const parent = [].concat(s.values[headerBar] || []).find(x => itemSet.has(x) && x !== s.id);
      if (parent) { if (!childrenList.has(parent)) childrenList.set(parent, []); childrenList.get(parent).push(s); } else roots.push(s);
    }
    // records that point to each other as parent (in a loop) are treated as roots so they don't disappear
    const reached = new Set();
    const browse = s => { if (reached.has(s.id)) return; reached.add(s.id); (childrenList.get(s.id) || []).forEach(browse); };
    roots.forEach(browse);
    for (const s of list) if (!reached.has(s.id)) { roots.push(s); browse(s); }
    const drawn = new Set();
    const draw = (s, depth) => {
      if (drawn.has(s.id)) return;
      drawn.add(s.id);
      const c = childrenList.get(s.id) || [];
      const keyName = `altoge:${this.g.id}:${s.id}`;
      const open = localStorage.getItem(keyName) === '1';
      rowAdd(s, { depth, childNode: c.length, open, click: () => { localStorage.setItem(keyName, open ? '0' : '1'); this.bodyDraw(); } });
      if (open) c.forEach(x => draw(x, depth + 1));
    };
    roots.forEach(s => draw(s, 0));
  }

  async openSubItems() {
    const newCollectionKey = this.block.collection_id;
    if (!this.subItemShort()) {
      const u = shortId(), a = shortId();
      await tx([
        op.set('collection', newCollectionKey, ['schema', u], { name: 'Top item', type: 'relation', collection_id: newCollectionKey, property: a, limit: 1 }),
        op.set('collection', newCollectionKey, ['schema', a], { name: 'Sub-items', type: 'relation', collection_id: newCollectionKey, property: u }),
        op.set('collection', newCollectionKey, ['format', 'subitem_property'], a),
      ]);
      notify('Sub-items shown. Right-click a record and choose "Add sub-item" from the menu.');
    }
    if (this.g.format?.subitem_display_mode === 'flat') await this.formatWrite('subitem_display_mode', 'nested');
    else await this.refresh();
  }

  async closeSubItems() {
    await tx([op.set('collection', this.block.collection_id, ['format', 'subitem_property'], null)]);
    notify('Sub-items hidden. "Top item" and "Sub-items" features are kept.');
    await this.refresh();
  }

  async subItemAdd(row) {
    const headerBar = this.topItemShort();
    if (!headerBar) return;
    localStorage.setItem(`altoge:${this.g.id}:${row.id}`, '1');
    await this.newRow({ [headerBar]: [row.id] }, { ac: this.g.type !== 'table' });
  }

  // dependencies (collection.format.blocked_by_property)
  blockerShort() { const k = this.v.collection.format?.blocked_by_property; return k && this.schemaObj[k]?.type === 'relation' ? k : null; }
  engelledigiShort() { const k = this.blockerShort(); const t = k && this.schemaObj[k].property; return t && this.schemaObj[t] ? t : null; }

  async openDependencies() {
    const newCollectionKey = this.block.collection_id;
    if (!this.blockerShort()) {
      const e = shortId(), b = shortId();
      await tx([
        op.set('collection', newCollectionKey, ['schema', e], { name: 'Blocked by', type: 'relation', collection_id: newCollectionKey, property: b }),
        op.set('collection', newCollectionKey, ['schema', b], { name: 'Blocked', type: 'relation', collection_id: newCollectionKey, property: e }),
        op.set('collection', newCollectionKey, ['format', 'blocked_by_property'], e),
      ]);
      notify('Dependencies shown. Drag from the dot at the right end of a bar to another bar to link them.');
    }
    await this.formatWrite('timeline_arrows', true);
  }

  // if the end of the blocking record passes the start of the dependent record, the dependent is pushed forward
  // (shifts only on conflicts). All changes go in a single transaction.
  dependentKaydirmaOps(s, newValue, tk) {
    const blockedBy = this.engelledigiShort();
    if (!blockedBy) return [];
    const rows = new Map(this.flatRows().map(x => [x.id, x]));
    const valuesMap = new Map([[s.id, newValue]]);
    const ops = [];
    const endDate = v => { const [a, b] = String(v || '').split('/'); return (b || a || '').slice(0, 10); };
    const queue = [s.id];
    for (let step = 0; queue.length && step < 200; step++) {
      const id = queue.shift();
      const lastItem = endDate(valuesMap.get(id));
      if (!lastItem) continue;
      for (const did of [].concat(rows.get(id)?.values[blockedBy] || [])) {
        const d = rows.get(did);
        const dv = valuesMap.get(did) ?? d?.values[tk];
        if (!d || !dv || did === s.id) continue;
        const rangeStart = String(dv).split('/')[0].slice(0, 10);
        if (rangeStart > lastItem) continue;
        const newItem = shiftDate(dv, dayDiff(rangeStart, lastItem) + 1);
        valuesMap.set(did, newItem);
        ops.push(op.set('block', did, ['prop', tk], newItem));
        queue.push(did);
      }
    }
    return ops;
  }

  okDraw(timeline, bars) {
    const addOn = this.blockerShort();
    if (!addOn || this.g.format?.timeline_arrows === false) return;
    const checkboxEl = timeline.getBoundingClientRect();
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'time-arrows');
    svg.setAttribute('width', timeline.scrollWidth);
    svg.setAttribute('height', timeline.scrollHeight);
    svg.innerHTML = '<defs><marker id="ok-ucu" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="currentColor"/></marker>'
      + '<marker id="ok-ucu-k" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#e03e3e"/></marker></defs>';
    const spot = el => { const r = el.getBoundingClientRect(); return { leftEdge: r.left - checkboxEl.left + timeline.scrollLeft, rightEdge: r.right - checkboxEl.left + timeline.scrollLeft, midPos: r.top - checkboxEl.top + r.height / 2 }; };
    for (const [id, { el, row }] of bars) {
      for (const eid of [].concat(row.values[addOn] || [])) {
        const e = bars.get(eid);
        if (!e) continue;
        const a = spot(e.el), b = spot(el);
        const conflict = b.leftEdge < a.rightEdge - 2;
        const x1 = a.rightEdge, y1 = a.midPos, x2 = b.leftEdge - 2, y2 = b.midPos;
        const broken = Math.max(x1 + 10, Math.min(x2 - 10, x1 + 10));
        const d = x2 - 10 > x1 ? `M${x1},${y1} H${broken} V${y2} H${x2}` : `M${x1},${y1} H${x1 + 10} V${(y1 + y2) / 2} H${x2 - 12} V${y2} H${x2}`;
        const urlPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        urlPath.setAttribute('d', d);
        urlPath.setAttribute('class', 'time-arrow' + (conflict ? ' conflict' : ''));
        urlPath.setAttribute('marker-end', conflict ? 'url(#ok-ucu-k)' : 'url(#ok-ucu)');
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = `${e.row.title || 'Untitled'} → ${row.title || 'Untitled'}` + (conflict ? ' (dates overlap)' : '');
        urlPath.append(title);
        svg.append(urlPath);
      }
    }
    timeline.append(svg);
  }

  // dragging from the dot at the right end of a bar to another bar creates a "Blocking" relation
  linkDrag(point, s, timeline, bars) {
    point.addEventListener('mousedown', e => {
      e.preventDefault();
      e.stopPropagation();
      const addOn = this.blockerShort();
      const checkboxEl = timeline.getBoundingClientRect();
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'time-arrows temporary');
      svg.setAttribute('width', timeline.scrollWidth);
      svg.setAttribute('height', timeline.scrollHeight);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      const r = point.getBoundingClientRect();
      const x0 = r.left + r.width / 2 - checkboxEl.left + timeline.scrollLeft, y0 = r.top + r.height / 2 - checkboxEl.top;
      line.setAttribute('x1', x0); line.setAttribute('y1', y0); line.setAttribute('x2', x0); line.setAttribute('y2', y0);
      line.setAttribute('class', 'time-arrow');
      svg.append(line);
      timeline.append(svg);
      const move = parentPageId => { line.setAttribute('x2', parentPageId.clientX - checkboxEl.left + timeline.scrollLeft); line.setAttribute('y2', parentPageId.clientY - checkboxEl.top); };
      const drop = async parentPageId => {
        removeEventListener('mousemove', move);
        removeEventListener('mouseup', drop);
        svg.remove();
        const targetEl = document.elementFromPoint(parentPageId.clientX, parentPageId.clientY)?.closest('.time-bar');
        const target = [...bars.values()].find(x => x.el === targetEl);
        if (!target || target.row.id === s.id) return;
        const existing = [].concat(target.row.values[addOn] || []);
        if (existing.includes(s.id)) return;
        await valueWrite(this.ctx, target.row.id, addOn, [...existing, s.id]);
      };
      addEventListener('mousemove', move);
      addEventListener('mouseup', drop);
    });
  }

  // sub-grouping (sub_group_by)
  subGroupProperty() {
    const k = this.g.query2?.sub_group_by?.property;
    return k && this.schemaObj[k] && k !== this.g.query2?.group_by?.property ? k : null;
  }

  altGroup(rows, k) {
    const definition = this.schemaObj[k];
    const map = new Map();
    const add = (keyName, s) => { if (!map.has(keyName)) map.set(keyName, []); map.get(keyName).push(s); };
    for (const s of rows) {
      let v = s.values[k];
      if (definition.type === 'checkbox') { add(v ? 'True' : 'False', s); continue; }
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) { add(null, s); continue; }
      if (Array.isArray(v)) { [...new Set(v.map(String))].forEach(x => add(x, s)); continue; }
      add(String(v), s);
    }
    let order = [...map.keys()].filter(x => x !== null);
    if (SELECT_TYPES.has(definition.type)) {
      const op = (definition.options || []).map(o => o.id);
      order.sort((a, b) => (op.indexOf(a) + 1 || 1e9) - (op.indexOf(b) + 1 || 1e9));
    } else if (definition.type === 'number') order.sort((a, b) => Number(a) - Number(b));
    else if (definition.type === 'checkbox') order.sort().reverse();
    else order.sort((a, b) => a.localeCompare(b, 'tr'));
    if (map.has(null)) order.push(null);
    return order.map(keyName => ({ keyword: keyName, rows: map.get(keyName) }));
  }

  columnResize(e, p, th) {
    e.preventDefault();
    e.stopPropagation();
    const rangeStart = e.clientX, w0 = th.offsetWidth;
    const cells = [...this.bodyEl.querySelectorAll(`.dbtable-cell[data-short="${CSS.escape(p.short)}"]`), th];
    const move = parentPageId => { const w = Math.max(80, w0 + parentPageId.clientX - rangeStart); cells.forEach(x => { x.style.width = w + 'px'; }); };
    const drop = () => {
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', drop);
      const list = this.properties().map(x => x.short === p.short ? { ...x, width: th.offsetWidth } : x);
      this.propertyListWrite(list);
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', drop);
  }

  calcRow(props) {
    const rows = this.flatRows();
    const accounts = this.g.format?.aggregations || {};
    const row = h('div', { class: 'dbtable-row dbtable-calc' });
    for (const p of props) {
      const fn = accounts[p.short] || (p.definition.type === 'title' ? 'count' : 'none');
      const td = h('div', { class: 'dbtable-cell', style: { width: p.width + 'px' } });
      this.rotate(td, p);
      const outcome = calculate(fn, rows.map(s => p.definition.type === 'title' ? s.title : s.values[p.short]), p.definition);
      td.append(h('span', { class: outcome === null ? 'muted calc-empty' : 'muted', text: outcome === null ? 'Calculate ▾' : outcome }));
      td.addEventListener('click', () => menu(td, CALCS.filter(([k]) => suitableCalc(k, p.definition.type)).map(([k, label]) => ({
        name: label, selected: k === fn, click: () => this.formatWrite('aggregations', { ...accounts, [p.short]: k }),
      })), { width: 200 }));
      row.append(td);
    }
    return row;
  }

  // board
  boardDraw() {
    const groupKey = this.g.query2?.group_by?.property;
    const definition = groupKey && this.schemaObj[groupKey];
    if (!definition) {
      this.bodyEl.append(h('div', { class: 'db-empty' }, 'Select a property to group the board rows by. ',
        h('button', { class: 'button small', text: 'Group...', onclick: e => this.groupMenu(e.currentTarget) })));
      return;
    }
    const props = this.properties().filter(p => p.visible && p.definition.type !== 'title');
    const ak = this.subGroupProperty();
    if (ak) {
      // each sub-group is one lane; in a lane, the same columns hold only that sub-group's cards
      const allItems = this.groupsSort();
      const anahtarlar = this.altGroup(allItems.flatMap(g => g.rows).filter((s, i, l) => l.findIndex(x => x.id === s.id) === i), ak);
      for (const a of anahtarlar) {
        const ids = new Set(a.rows.map(x => x.id));
        const store = `altgrup:${this.g.id}:board:${a.keyword}`;
        const closed = localStorage.getItem(store) === '1';
        this.bodyEl.append(h('div', { class: 'dbtable-group sub board-lane-title', onclick: () => { localStorage.setItem(store, closed ? '0' : '1'); this.bodyDraw(); } },
          h('span', { class: 'toggle-arrow' + (closed ? '' : ' open'), text: '▸' }), this.groupTitle(a.keyword, ak), h('span', { class: 'muted', text: ' ' + a.rows.length })));
        if (closed) continue;
        this.boardStrip(allItems.map(g => ({ ...g, rows: g.rows.filter(x => ids.has(x.id)) })), props, groupKey, definition, a.keyword === null ? {} : { [ak]: this.groupKeyValue(ak, a.keyword) });
      }
      return;
    }
    this.boardStrip(this.groupsSort(), props, groupKey, definition, {});
  }

  boardStrip(groups, props, groupKey, definition, extraValue) {
    const board = h('div', { class: 'board' });
    for (const g of groups) {
      const column = h('div', { class: 'board-column', dataset: { keyword: g.keyword ?? '' } },
        h('div', { class: 'board-title' }, this.groupTitle(g.keyword), h('span', { class: 'muted', text: ' ' + g.rows.length })));
      const cards = h('div', { class: 'board-cards' });
      for (const s of g.rows) {
        const card = this.cardDraw(s, props);
        card.draggable = !this.locked;
        card.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-row', JSON.stringify({ id: s.id, old: g.keyword })); e.dataTransfer.effectAllowed = 'move'; });
        cards.append(card);
      }
      column.append(cards);
      if (!this.locked) column.append(h('div', { class: 'board-new', text: '+ New', onclick: () => this.newRow({ ...extraValue, [groupKey]: this.groupKeyValue(groupKey, g.keyword) }) }));
      column.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-row')) { e.preventDefault(); column.classList.add('over'); } });
      column.addEventListener('dragleave', () => column.classList.remove('over'));
      column.addEventListener('drop', async e => {
        column.classList.remove('over');
        const data = e.dataTransfer.getData('text/x-row');
        if (!data) return;
        e.preventDefault();
        const { id, old } = JSON.parse(data);
        if (old === g.keyword) return;
        const s = this.flatRows().find(x => x.id === id);
        let newItem = this.groupKeyValue(groupKey, g.keyword);
        if (definition.type === 'multi_select') newItem = [...[].concat(s?.values[groupKey] || []).filter(x => x !== old), ...(g.keyword === null ? [] : [g.keyword])];
        await valueWrite(this.ctx, id, groupKey, newItem);
      });
      board.append(column);
    }
    this.bodyEl.append(board);
  }

  groupKeyValue(groupKey, keyName) {
    const t = this.schemaObj[groupKey]?.type;
    if (keyName === null) return null;
    if (t === 'multi_select' || t === 'person') return [keyName];
    if (t === 'checkbox') return keyName === 'True';
    if (t === 'number') return Number(keyName);
    return keyName;
  }

  cardDraw(s, props, { cover: coverImage = false } = {}) {
    const card = h('div', { class: 'card', dataset: { id: s.id } });
    if (coverImage) {
      const sizeValue = this.g.format?.gallery_cover_size || 'medium';
      const k = h('div', { class: 'card-cover ' + sizeValue });
      if (s.cover && /^grad:|^color:/.test(s.cover)) k.classList.add(s.cover.startsWith('grad:') ? 'cover-grad' + s.cover.slice(5) : 'cover-color-' + s.cover.slice(5));
      else if (s.cover) k.style.backgroundImage = `url("${encodeURI(s.cover)}")`;
      else k.classList.add('empty');
      card.append(k);
    }
    card.append(h('div', { class: 'card-title' }, s.icon ? s.icon + ' ' : '', s.title || h('span', { class: 'muted', text: 'Untitled' })));
    for (const p of props) {
      const v = s.values[p.short];
      if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) continue;
      card.append(h('div', { class: 'card-property' }, cellContent(p.definition, v, s)));
    }
    card.addEventListener('click', e => { if (e.target.closest('a')) return; emit('open-row', s.id); });
    card.addEventListener('contextmenu', e => { e.preventDefault(); this.rowMenu(s, { left: e.clientX, top: e.clientY, bottom: e.clientY, right: e.clientX }); });
    return card;
  }

  // list / gallery
  listDraw() {
    const props = this.properties().filter(p => p.visible && p.definition.type !== 'title');
    const groupKey = this.g.query2?.group_by?.property;
    const list = h('div', { class: 'db-list' });
    for (const g of (groupKey ? this.groupsSort() : this.rows())) {
      if (groupKey) list.append(h('div', { class: 'dbtable-group' }, this.groupTitle(g.keyword), h('span', { class: 'muted', text: ' ' + g.rows.length })));
      for (const s of g.rows) {
        const row = h('div', { class: 'list-row' },
          h('span', { class: 'list-title' }, (s.icon || '📄') + ' ', s.title || h('span', { class: 'muted', text: 'Untitled' })),
          h('span', { class: 'list-properties' }, ...props.map(p => cellContent(p.definition, s.values[p.short], s))));
        row.addEventListener('click', e => { if (e.target.closest('a')) return; emit('open-row', s.id); });
        row.addEventListener('contextmenu', e => { e.preventDefault(); this.rowMenu(s, { left: e.clientX, top: e.clientY, bottom: e.clientY, right: e.clientX }); });
        list.append(row);
      }
    }
    if (!this.locked) list.append(h('div', { class: 'dbtable-new', text: '+ New', onclick: () => this.newRow() }));
    this.bodyEl.append(list);
  }

  galleryDraw() {
    const props = this.properties().filter(p => p.visible && p.definition.type !== 'title');
    const gridEl = h('div', { class: 'gallery ' + (this.g.format?.gallery_cover_size || 'medium') });
    for (const s of this.flatRows()) gridEl.append(this.cardDraw(s, props, { cover: true }));
    if (!this.locked) gridEl.append(h('div', { class: 'card card-new', text: '+ New', onclick: () => this.newRow() }));
    this.bodyEl.append(gridEl);
  }

  // flow: rows with content preview
  flowDraw() {
    const props = this.properties().filter(p => p.visible && p.definition.type !== 'title').slice(0, 4);
    const previewText = this.v.onizlemeler || {};
    const holder = h('div', { class: 'flow' });
    for (const s of this.flatRows()) {
      const o = previewText[s.id] || {};
      holder.append(h('article', { class: 'flow-card', onclick: e => { if (!e.target.closest('a')) emit('open-row', s.id); } },
        h('div', { class: 'flow-top' }, h('span', { class: 'flow-icon', text: s.icon || '📄' }),
          h('div', {}, h('div', { class: 'flow-title', text: s.title || 'Untitled' }),
            h('div', { class: 'flow-properties' }, ...props.filter(p => s.values[p.short] !== undefined && s.values[p.short] !== null && s.values[p.short] !== '')
              .map(p => h('span', { class: 'flow-property' }, h('span', { class: 'muted', text: p.definition.name + ': ' }), cellContent(p.definition, s.values[p.short], s)))))),
        o.rows?.length ? h('div', { class: 'flow-text' }, ...o.rows.map(x => h('p', { class: 'flow-' + x.type, text: x.text }))) : h('div', { class: 'muted small-text', text: 'Empty page' }),
        o.image ? h('img', { class: 'flow-image', src: o.image, loading: 'lazy' }) : null));
    }
    if (!this.locked) holder.append(h('div', { class: 'board-new', text: '+ New post', onclick: () => this.newRow() }));
    this.bodyEl.append(holder);
  }

  // form: question = property, submit = new row
  formDraw() {
    const settingsData = this.g.format?.form || {};
    const questions = settingsData.sorular || {};
    const layout = this.formDuzen && !this.locked;
    const writable = this.properties().filter(p => !READ_ONLY.has(p.definition.type) && !['relation', 'file', 'verification'].includes(p.definition.type));
    const write = async (k, v) => { await this.formatWrite('form', { ...settingsData, [k]: v }); };
    const answer = {};
    const card = h('div', { class: 'form-card' });
    const title = h('div', { class: 'form-title', contenteditable: layout ? 'true' : 'false', 'data-ph': 'Form title', text: settingsData.title ?? (this.v.collection.name || 'Form') });
    const description = h('div', { class: 'form-description muted', contenteditable: layout ? 'true' : 'false', 'data-ph': 'Add a description', text: settingsData.description || '' });
    if (layout) { title.addEventListener('blur', () => write('title', title.textContent)); description.addEventListener('blur', () => write('description', description.textContent)); }
    card.append(title, description);
    for (const p of writable) {
      const sr = questions[p.short] || {};
      if (!layout && sr.hidden) continue;
      const t = p.definition.type;
      let field;
      if (t === 'checkbox') { field = h('input', { type: 'checkbox' }); field.addEventListener('change', () => { answer[p.short] = field.checked; }); }
      else if (t === 'select' || t === 'status') {
        field = h('div', { class: 'form-options' }, ...(p.definition.options || []).map(o => h('label', { class: 'form-option' },
          h('input', { type: 'radio', name: 'f-' + p.short, onchange: () => { answer[p.short] = o.id; } }), tag(o.value, o.color))));
      } else if (t === 'multi_select') {
        field = h('div', { class: 'form-options' }, ...(p.definition.options || []).map(o => h('label', { class: 'form-option' },
          h('input', { type: 'checkbox', onchange: e => { const l = new Set(answer[p.short] || []); e.target.checked ? l.add(o.id) : l.delete(o.id); answer[p.short] = [...l]; } }), tag(o.value, o.color))));
      } else {
        const kind = { number: 'number', date: 'date', email: 'email', url: 'url', phone: 'tel' }[t] || 'text';
        field = t === 'text' ? h('textarea', { class: 'input', rows: 2 }) : h('input', { class: 'input', type: kind });
        field.addEventListener('input', () => {
          const v = field.value;
          answer[p.short] = t === 'title' ? v : t === 'number' ? (v === '' ? null : Number(v)) : t === 'place' ? (v ? { name: v, lat: null, lon: null } : null) : v;
        });
      }
      card.append(h('div', { class: 'form-question' + (sr.hidden ? ' hidden-question' : '') },
        h('div', { class: 'form-question-top' }, h('span', { class: 'type-icon', text: TYPE[t]?.icon || '' }), h('b', { text: p.definition.name }), sr.zorunlu || t === 'title' ? h('span', { class: 'required', text: '*' }) : null,
          layout ? h('span', { class: 'gap' }) : null,
          layout && t !== 'title' ? h('label', { class: 'small-text muted' }, h('input', { type: 'checkbox', checked: !!sr.zorunlu, onchange: e => write('sorular', { ...questions, [p.short]: { ...sr, zorunlu: e.target.checked } }) }), ' required') : null,
          layout && t !== 'title' ? h('label', { class: 'small-text muted' }, h('input', { type: 'checkbox', checked: !!sr.hidden, onchange: e => write('sorular', { ...questions, [p.short]: { ...sr, hidden: e.target.checked } }) }), ' hide') : null),
        field));
    }
    const send = h('button', { class: 'button blue', text: 'Submit', disabled: layout });
    send.addEventListener('click', async () => {
      const titleShort = Object.keys(this.schemaObj).find(k => this.schemaObj[k].type === 'title');
      const missing = writable.filter(p => (p.definition.type === 'title' || questions[p.short]?.zorunlu) && !questions[p.short]?.hidden && (answer[p.short] === undefined || answer[p.short] === '' || answer[p.short] === null || (Array.isArray(answer[p.short]) && !answer[p.short].length)));
      if (missing.length) { notify('Required fields: ' + missing.map(p => p.definition.name).join(', '), 'error'); return; }
      const rid = newId();
      const parentPageId = this.v.collection.parent_id || this.blockId;
      const ops = [op.set('block', rid, [], { type: 'page', properties: { title: [[String(answer[titleShort] || 'Form response')]] }, parent_id: parentPageId, parent_table: 'block', collection_id: this.block.collection_id })];
      for (const [k, v] of Object.entries(answer)) if (k !== titleShort && v !== undefined) ops.push(op.set('block', rid, ['prop', k], v));
      await tx(ops);
      notify('Response saved ✓');
      this.refresh();
    });
    card.append(h('div', { class: 'form-bottom' }, send, h('span', { class: 'muted small-text', text: `${this.v.total} responses` })));
    this.bodyEl.append(h('div', { class: 'form-top' },
      !this.locked ? h('button', { class: 'db-tool-button' + (layout ? ' active' : ''), text: layout ? '✓ Finish editing' : '✎ Edit form', onclick: () => { this.formDuzen = !layout; this.bodyDraw(); } }) : null,
      h('span', { class: 'muted small-text', text: 'Responses are added as database rows; you can view them in the table view.' })), card);
  }

  // map: location property, OpenStreetMap tiles
  mapDraw() {
    const short = this.g.format?.map_by && this.schemaObj[this.g.format.map_by] ? this.g.format.map_by : Object.keys(this.schemaObj).find(k => this.schemaObj[k].type === 'place');
    if (!short) {
      this.bodyEl.append(h('div', { class: 'db-empty' }, 'Map needs a "Location" property. ',
        !this.locked ? h('button', { class: 'button small', text: '+ Add location property', onclick: async () => { const k = shortId(); await tx([op.set('collection', this.block.collection_id, ['schema', k], { name: 'Place', type: 'place' })]); await this.formatWrite('map_by', k); this.refresh(); } }) : null));
      return;
    }
    const pointList = this.flatRows().map(s => ({ s, k: s.values[short] })).filter(x => x.k && Number.isFinite(x.k.lat) && Number.isFinite(x.k.lon));
    const G = Math.max(600, this.bodyEl.clientWidth || 700), Y = 440;
    const merc = (lat, lon, z) => { const n = 256 * 2 ** z, r = Math.min(Math.max(lat, -85), 85) * Math.PI / 180; return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n]; };
    let z = 2, center = [39, 35];
    if (pointList.length) {
      const lats = pointList.map(x => x.k.lat), lons = pointList.map(x => x.k.lon);
      center = [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2];
      for (z = 15; z > 1; z--) {
        const [x1, y1] = merc(Math.max(...lats), Math.min(...lons), z), [x2, y2] = merc(Math.min(...lats), Math.max(...lons), z);
        if (x2 - x1 < G - 120 && y2 - y1 < Y - 120) break;
      }
    }
    z = this.mapZoom ?? z;
    const [mx, my] = merc(center[0], center[1], z);
    const topLeft = [mx - G / 2, my - Y / 2];
    const map = h('div', { class: 'map', style: { width: G + 'px', height: Y + 'px' } });
    const n = 2 ** z;
    for (let tx_ = Math.floor(topLeft[0] / 256); tx_ <= Math.floor((topLeft[0] + G) / 256); tx_++)
      for (let ty = Math.floor(topLeft[1] / 256); ty <= Math.floor((topLeft[1] + Y) / 256); ty++) {
        if (ty < 0 || ty >= n) continue;
        map.append(h('img', { class: 'map-tile', src: `https://tile.openstreetmap.org/${z}/${((tx_ % n) + n) % n}/${ty}.png`, draggable: 'false', referrerpolicy: 'strict-origin-when-cross-origin',
          style: { left: (tx_ * 256 - topLeft[0]) + 'px', top: (ty * 256 - topLeft[1]) + 'px' } }));
      }
    for (const { s, k } of pointList) {
      const [px, py] = merc(k.lat, k.lon, z);
      map.append(h('button', { class: 'map-marker', title: `${s.title || 'Untitled'}\n${k.name}`, style: { left: (px - topLeft[0]) + 'px', top: (py - topLeft[1]) + 'px' }, onclick: () => emit('open-row', s.id) },
        h('span', { class: 'map-pin', text: s.icon || '📍' }), h('span', { class: 'map-tag', text: s.title || 'Untitled' })));
    }
    map.append(h('div', { class: 'map-control' },
      h('button', { text: '+', onclick: () => { this.mapZoom = Math.min(18, z + 1); this.bodyDraw(); } }),
      h('button', { text: '−', onclick: () => { this.mapZoom = Math.max(1, z - 1); this.bodyDraw(); } }),
      h('button', { text: '⌖', title: 'Fit all points', onclick: () => { this.mapZoom = null; this.bodyDraw(); } })),
      h('div', { class: 'map-credit', text: '© OpenStreetMap contributors' }));
    const missing = this.flatRows().length - pointList.length;
    this.bodyEl.append(map, h('div', { class: 'muted small-text db-note', text: `${pointList.length} locations shown` + (missing ? ` · ${missing} records have no location (click the "${this.schemaObj[short].name}" cell in table view to add one)` : '') }));
  }

  // dashboard
  // The dashboard consists of modules. The view's Filter
  // is the global filter; each module's own filter, calculation and width are inside format.dashboard.modules.
  defaultModule(type) {
    const searchOne = (...typeList) => Object.keys(this.schemaObj).find(k => typeList.includes(this.schemaObj[k].type));
    const id = shortId();
    if (type === 'number') return { id, type, title: 'Total records', settings: { agg: 'count' } };
    if (type === 'chart') { const x = searchOne('status', 'select', 'multi_select', 'checkbox', 'person') || searchOne('date', 'created_time'); return { id, type, title: x ? this.schemaObj[x].name + ' distribution' : 'Chart', settings: { type: 'donut', x, y: 'count' } }; }
    if (type === 'list') return { id, type, title: 'Recently added', settings: { limit: 5, prop: searchOne('status', 'select', 'date') }, width: 2 };
    const p = searchOne('checkbox', 'status', 'verification', 'select');
    const t = this.schemaObj[p];
    return { id, type: 'progress', title: 'Completion', settings: { prop: p, done: t && SELECT_TYPES.has(t.type) ? [t.options?.at(-1)?.id].filter(Boolean) : [] } };
  }

  dashboardDraw() {
    const settingsData = this.g.format?.dashboard || {};
    const modules = settingsData.modules || [];
    const outcome = this.v.board || {};
    const gridEl = h('div', { class: 'metric' });
    const MODULE = { number: ['Number', '#'], chart: ['Chart', '📊'], list: ['List', '☰'], progress: ['Progress', '◔'] };
    modules.forEach((m, i) => {
      const r = outcome[m.id] || {};
      gridEl.append(h('div', { class: 'metric-card' + (m.width === 2 ? ' wide' : '') },
        h('div', { class: 'metric-top' }, h('span', { class: 'metric-title', text: m.title || MODULE[m.type]?.[0] || 'Module' }),
          m.filter?.filters?.length ? h('span', { class: 'badge', text: 'filtered' }) : null, h('span', { class: 'gap' }),
          !this.locked ? h('button', { class: 'small-button', text: '⋯', title: 'Module settings', onclick: e => this.moduleMenu(m, i, e.currentTarget) }) : null),
        r.error ? h('div', { class: 'error-text', text: r.error }) : this.moduleBody(m, r)));
    });
    if (!this.locked) gridEl.append(h('button', { class: 'metric-add', onclick: e => menu(e.currentTarget, Object.entries(MODULE).map(([t, [label, icon]]) => ({ name: label, icon, click: () => this.modulesWrite([...modules, this.defaultModule(t)]) }))) }, '+ Add module'));
    this.bodyEl.append(h('div', { class: 'muted small-text db-note', text: `${this.v.shown_count} / ${this.v.total} records · the filter above applies to all modules; module filters are in the ⋯ menu` }), gridEl);
  }

  async modulesWrite(list) { await this.formatWrite('dashboard', { ...(this.g.format?.dashboard || {}), modules: list }); }

  moduleBody(m, r) {
    const a = m.settings || {};
    const numberValue = v => v === null || v === undefined ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
    const own = k => this.schemaObj[k]?.name || '—';
    if (m.type === 'number') {
      const percent = String(a.agg || '').startsWith('percent');
      return h('div', { class: 'metric-number' }, h('div', { class: 'metric-big', text: numberValue(r.value) + (percent ? '%' : '') }),
        h('div', { class: 'muted small-text', text: a.agg === 'count' || !a.agg ? `${r.count ?? 0} record` : `${CALC_NAMES[a.agg] || a.agg} · ${own(a.prop)}` }));
    }
    if (m.type === 'progress') {
      const ratio = r.total ? Math.round(100 * r.done / r.total) : 0;
      return h('div', { class: 'metric-number' }, h('div', { class: 'metric-big', text: ratio + '%' }),
        h('div', { class: 'progress-track' }, h('div', { class: 'progress-fill', style: { width: ratio + '%' } })),
        h('div', { class: 'muted small-text', text: a.prop ? `${r.done ?? 0} / ${r.total ?? 0} · ${own(a.prop)}` : 'Select a property (⋯)' }));
    }
    if (m.type === 'list') {
      const definition = this.schemaObj[a.prop];
      if (!r.rows?.length) return h('div', { class: 'muted small-text', text: 'No records' });
      return h('div', { class: 'metric-list' }, ...r.rows.map(s => h('div', { class: 'metric-row', onclick: () => emit('open-row', s.id) },
        h('span', { text: s.icon || '📄' }), h('span', { class: 'metric-row-name', text: s.title || 'Untitled' }),
        definition && s.value !== null && s.value !== undefined ? cellContent(definition, s.value, { id: s.id, values: {}, title: s.title }) : null)));
    }
    return miniChart(r, a, this.schemaObj[a.x]);
  }

  moduleMenu(m, i, target) {
    const modules = [...(this.g.format?.dashboard?.modules || [])];
    const updateRow = setField => { modules[i] = { ...modules[i], ...setField, settings: { ...modules[i].settings, ...(setField.settings || {}) } }; return this.modulesWrite(modules); };
    const a = m.settings || {};
    const properties = (...typeList) => Object.keys(this.schemaObj).filter(k => !typeList.length || typeList.includes(this.schemaObj[k].type));
    const items = [{ title: m.title || 'Module' },
      { name: 'Change title', icon: '✎', click: async () => { const b = await ask('Module title', m.title || ''); if (b !== null) updateRow({ title: b.trim() }); } }];
    if (m.type === 'number') {
      const accounts = k => { const t = this.schemaObj[k].type; return t === 'checkbox' ? ['checked', 'percent_checked'] : ['number', 'formula', 'rollup'].includes(t) ? ['sum', 'average', 'min', 'max', 'not_empty'] : ['not_empty', 'empty', 'percent_not_empty', 'unique']; };
      items.push({ name: 'Calculate: ' + (a.agg === 'count' || !a.agg ? 'Record count' : `${CALC_NAMES[a.agg]} · ${this.schemaObj[a.prop]?.name || '?'}`), icon: '#', alt: [
        { name: 'Record count', selected: !a.agg || a.agg === 'count', click: () => updateRow({ settings: { agg: 'count', prop: null } }) },
        ...properties().filter(k => this.schemaObj[k].type !== 'button').map(k => ({ name: this.schemaObj[k].name, alt: accounts(k).map(agg => ({ name: CALC_NAMES[agg], selected: a.prop === k && a.agg === agg, click: () => updateRow({ settings: { agg, prop: k } }) })) }))] });
    }
    if (m.type === 'chart') {
      items.push({ name: 'Type: ' + ({ bar: 'Bar', donut: 'Donut' }[a.type || 'bar']), icon: '📊', alt: [['bar', 'Bar'], ['donut', 'Donut']].map(([t, label]) => ({ name: label, selected: (a.type || 'bar') === t, click: () => updateRow({ settings: { type: t } }) })) },
        { name: 'Group: ' + (this.schemaObj[a.x]?.name || '—'), icon: '⇶', alt: properties('select', 'status', 'multi_select', 'checkbox', 'person', 'date', 'created_time', 'text', 'number').map(k => ({ name: this.schemaObj[k].name, selected: a.x === k, click: () => updateRow({ settings: { x: k } }) })) },
        { name: 'Value: ' + (a.y === 'count' || !a.y ? 'Record count' : `${CALC_NAMES[a.y.agg]} · ${this.schemaObj[a.y.prop]?.name}`), icon: 'Σ', alt: [{ name: 'Record count', click: () => updateRow({ settings: { y: 'count' } }) },
          ...properties('number', 'formula', 'rollup').flatMap(k => ['sum', 'average'].map(agg => ({ name: `${CALC_NAMES[agg]} · ${this.schemaObj[k].name}`, click: () => updateRow({ settings: { y: { agg, prop: k } } }) })))] });
    }
    if (m.type === 'list') {
      items.push({ name: 'Shown property: ' + (this.schemaObj[a.prop]?.name || 'none'), icon: '☰', alt: [{ name: 'None', click: () => updateRow({ settings: { prop: null } }) }, ...properties().filter(k => !['title', 'button'].includes(this.schemaObj[k].type)).map(k => ({ name: this.schemaObj[k].name, selected: a.prop === k, click: () => updateRow({ settings: { prop: k } }) }))] },
        { name: 'Sort', icon: '⇅', alt: [{ name: 'Newest first', selected: !a.sort, click: () => updateRow({ settings: { sort: null } }) },
          ...properties('number', 'date', 'title', 'select', 'status', 'created_time', 'last_edited_time', 'last_visited_time').flatMap(k => [['ascending', '↑'], ['descending', '↓']].map(([d, ok]) => ({ name: `${this.schemaObj[k].name} ${ok}`, selected: a.sort?.[0]?.property === k && a.sort[0].direction === d, click: () => updateRow({ settings: { sort: [{ property: k, direction: d }] } }) })))] },
        { name: 'Count: ' + (a.limit || 5), icon: '№', alt: [3, 5, 10, 20].map(n => ({ name: String(n), selected: (a.limit || 5) === n, click: () => updateRow({ settings: { limit: n } }) })) });
    }
    if (m.type === 'progress') {
      const t = this.schemaObj[a.prop];
      items.push({ name: 'Property: ' + (t?.name || 'choose'), icon: '◔', alt: properties('checkbox', 'status', 'select', 'verification').map(k => ({ name: this.schemaObj[k].name, selected: a.prop === k, click: () => updateRow({ settings: { prop: k, done: SELECT_TYPES.has(this.schemaObj[k].type) ? [this.schemaObj[k].options?.at(-1)?.id].filter(Boolean) : [] } }) })) });
      if (t && SELECT_TYPES.has(t.type)) items.push({ name: 'Options counted as done', icon: '✓', alt: (t.options || []).map(o => ({ name: o.value, selected: (a.done || []).includes(o.id), click: () => { const s2 = new Set(a.done || []); s2.has(o.id) ? s2.delete(o.id) : s2.add(o.id); return updateRow({ settings: { done: [...s2] } }); } })) });
    }
    const fk = m.filter?.filters?.[0];
    items.push({ name: 'Module filter' + (fk ? `: ${this.schemaObj[fk.property]?.name || '?'}` : ''), icon: '⏷', alt: [
      ...(fk ? [{ name: 'Remove filter', icon: '✕', click: () => updateRow({ filter: null }) }] : []),
      ...properties('select', 'status', 'checkbox', 'verification').map(k => {
        const tt = this.schemaObj[k];
        const optionList = tt.type === 'checkbox' ? [{ id: true, value: 'Checked' }, { id: false, value: 'Unchecked' }] : tt.type === 'verification' ? VERIFY_OPTIONS : tt.options || [];
        const opr = tt.type === 'checkbox' ? 'checkbox_is' : tt.type === 'verification' ? 'verification_is' : 'enum_is';
        return { name: tt.name, alt: optionList.map(o => ({ name: o.value, selected: fk?.property === k && fk.filter.value?.value === o.id, click: () => updateRow({ filter: { operator: 'and', filters: [{ property: k, filter: { operator: opr, value: { type: 'exact', value: o.id } } }] } }) })) };
      })] },
      { name: m.width === 2 ? 'Make narrow' : 'Make wide', icon: '↔', click: () => updateRow({ width: m.width === 2 ? 1 : 2 }) },
      i > 0 ? { name: 'Move left', icon: '←', click: () => { [modules[i - 1], modules[i]] = [modules[i], modules[i - 1]]; this.modulesWrite(modules); } } : null,
      i < modules.length - 1 ? { name: 'Move right', icon: '→', click: () => { [modules[i + 1], modules[i]] = [modules[i], modules[i + 1]]; this.modulesWrite(modules); } } : null,
      { name: 'Delete module', icon: '🗑', click: () => { modules.splice(i, 1); this.modulesWrite(modules); } });
    menu(target, items.filter(Boolean));
  }

  // chart view
  // Summing is done on the server in Python (query.chart); here only SVG is drawn.
  chartDraw() {
    const settingsData = this.g.format?.chart || { type: 'bar', y: 'count' };
    const data = this.v.chart || { buckets: [] };
    const write = async (keyName, cellValue) => { await this.formatWrite('chart', { ...settingsData, [keyName]: cellValue }); this.refresh(); };
    const property = k => this.schemaObj[k]?.name || '—';
    const numberProps = Object.keys(this.schemaObj).filter(k => ['number', 'formula', 'rollup'].includes(this.schemaObj[k].type));
    const yName = settingsData.y === 'count' || !settingsData.y ? 'Record count' : `${{ sum: 'Sum', average: 'Average', min: 'Minimum', max: 'Maximum' }[settingsData.y.agg] || 'Sum'}: ${property(settingsData.y.prop)}`;
    const buttonEl = (text, f) => h('button', { class: 'db-tool-button', text: text, onclick: e => f(e.currentTarget) });
    const isDate = ['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(this.schemaObj[settingsData.x]?.type);
    const headerBar = h('div', { class: 'chart-settings' },
      ...[['bar', '▮ Column'], ['hbar', '▬ Horizontal'], ['line', '📈 Line'], ['donut', '◔ Donut']].map(([t, label]) =>
        h('button', { class: 'db-tool-button' + ((settingsData.type || 'bar') === t ? ' active' : ''), text: label, onclick: () => write('type', t) })),
      h('span', { class: 'tool-separator' }),
      buttonEl('X: ' + property(settingsData.x), el => menu(el, Object.keys(this.schemaObj).filter(k => !['relation', 'rollup', 'formula', 'file', 'place', 'button', 'verification'].includes(this.schemaObj[k].type))
        .map(k => ({ name: this.schemaObj[k].name, selected: k === settingsData.x, click: () => write('x', k) })))),
      buttonEl('Y: ' + yName, el => menu(el, [{ name: 'Record count', selected: settingsData.y === 'count', click: () => write('y', 'count') },
        ...numberProps.flatMap(k => ['sum', 'average', 'min', 'max'].map(agg => ({ name: `${{ sum: 'Sum', average: 'Average', min: 'Minimum', max: 'Maximum' }[agg]}: ${this.schemaObj[k].name}`, selected: settingsData.y?.prop === k && settingsData.y?.agg === agg, click: () => write('y', { agg, prop: k }) })))])),
      isDate ? buttonEl('Time: ' + ({ day: 'Day', week: 'Week', month: 'Month', year: 'Year' }[settingsData.date_group || 'month']), el => menu(el, [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']].map(([b, label]) => ({ name: label, selected: (settingsData.date_group || 'month') === b, click: () => write('date_group', b) })))) : null,
      buttonEl('Sort', el => menu(el, [['x', 'By X axis'], ['y-desc', 'By value (descending)'], ['y-asc', 'By value (ascending)']].map(([v, label]) => ({ name: label, selected: settingsData.sort === v, click: () => write('sort', v) })))));
    this.bodyEl.append(headerBar);
    const buckets = data.buckets || [];
    if (!buckets.length) { this.bodyEl.append(h('div', { class: 'db-empty', text: 'No data to chart. Choose a property for the X axis or add rows.' })); return; }
    const definition = this.schemaObj[settingsData.x] || {};
    const PALET = ['blue', 'green', 'orange', 'purple', 'pink', 'yellow', 'red', 'brown', 'gray'];
    const labelName = a => {
      if (a === null || a === undefined) return 'Empty';
      const o = findOption(definition, a);
      if (o) return o.value;
      if (definition.type === 'checkbox') return a === 'true' ? '✓ Checked' : '☐ Unchecked';
      if (definition.type === 'person' || definition.type === 'created_by' || definition.type === 'last_edited_by') return a === 'user' ? 'Me' : a;
      return String(a);
    };
    const colorValue = (a, i) => `var(--t-${findOption(definition, a)?.color && findOption(definition, a).color !== 'default' ? findOption(definition, a).color : PALET[i % PALET.length]})`;
    const most = Math.max(...buckets.map(k => k.value), 0) || 1;
    const numberValue = v => Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { maximumFractionDigits: 2 });
    const ns = 'http://www.w3.org/2000/svg';
    const s = (label, at = {}, ...inner) => { const el = document.createElementNS(ns, label); for (const [k, v] of Object.entries(at)) el.setAttribute(k, v); el.append(...inner); return el; };
    const hint = (el, k) => { el.append(s('title', {}, `${labelName(k.keyword)}: ${numberValue(k.value)}`)); el.style.cursor = 'pointer'; el.addEventListener('click', () => this.chartFilter(settingsData.x, k.keyword)); return el; };
    const kind = settingsData.type || 'bar';
    const G = Math.max(560, this.bodyEl.clientWidth || 700), Y = 320, LEFT = 48, BOTTOM = 56, TOP = 16;
    let svg;
    if (kind === 'donut') {
      const totalCount = buckets.reduce((a, k) => a + k.value, 0) || 1;
      const R = 110, r = 66, cx = 140, cy = 140;
      svg = s('svg', { viewBox: `0 0 ${G} 280`, class: 'chart-svg' });
      let angleValue = -Math.PI / 2;
      buckets.forEach((k, i) => {
        const pay = k.value / totalCount, lastItem = angleValue + pay * Math.PI * 2, big = pay > 0.5 ? 1 : 0;
        const nk = (rr, a) => `${cx + rr * Math.cos(a)} ${cy + rr * Math.sin(a)}`;
        const urlPath = pay >= 0.9999 ? `M ${nk(R, 0)} A ${R} ${R} 0 1 1 ${nk(R, Math.PI)} A ${R} ${R} 0 1 1 ${nk(R, 0)} M ${nk(r, 0)} A ${r} ${r} 0 1 0 ${nk(r, Math.PI)} A ${r} ${r} 0 1 0 ${nk(r, 0)} Z`
          : `M ${nk(R, angleValue)} A ${R} ${R} 0 ${big} 1 ${nk(R, lastItem)} L ${nk(r, lastItem)} A ${r} ${r} 0 ${big} 0 ${nk(r, angleValue)} Z`;
        svg.append(hint(s('path', { d: urlPath, fill: colorValue(k.keyword, i), 'fill-rule': 'evenodd', class: 'chart-slice' }), k));
        angleValue = lastItem;
      });
      svg.append(s('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', class: 'chart-large' }, numberValue(Math.round(totalCount * 100) / 100)),
        s('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', class: 'chart-small' }, settingsData.y === 'count' || !settingsData.y ? 'record' : 'total'));
      buckets.slice(0, 12).forEach((k, i) => {
        const yy = 30 + i * 20;
        svg.append(s('rect', { x: 300, y: yy - 10, width: 12, height: 12, rx: 3, fill: colorValue(k.keyword, i) }),
          s('text', { x: 320, y: yy, class: 'chart-tag' }, `${labelName(k.keyword)} — ${numberValue(k.value)} (%${Math.round(k.value / totalCount * 100)})`));
      });
    } else if (kind === 'hbar') {
      const SAT = 30, leftSide = 150, gen = G - leftSide - 60;
      svg = s('svg', { viewBox: `0 0 ${G} ${buckets.length * SAT + 10}`, class: 'chart-svg' });
      buckets.forEach((k, i) => {
        const w = Math.max(2, k.value / most * gen), yy = i * SAT + 4;
        svg.append(s('text', { x: leftSide - 8, y: yy + 16, 'text-anchor': 'end', class: 'chart-tag' }, labelName(k.keyword).slice(0, 22)),
          hint(s('rect', { x: leftSide, y: yy, width: w, height: SAT - 10, rx: 4, fill: colorValue(k.keyword, i), class: 'chart-bars' }), k),
          s('text', { x: leftSide + w + 6, y: yy + 16, class: 'chart-value' }, numberValue(k.value)));
      });
    } else {
      const gen = G - LEFT - 10, yuk = Y - BOTTOM - TOP, step = gen / buckets.length;
      svg = s('svg', { viewBox: `0 0 ${G} ${Y}`, class: 'chart-svg' });
      for (let i = 0; i <= 4; i++) {
        const yy = TOP + yuk - yuk * i / 4;
        svg.append(s('line', { x1: LEFT, x2: G - 10, y1: yy, y2: yy, class: 'chart-grid' }),
          s('text', { x: LEFT - 6, y: yy + 4, 'text-anchor': 'end', class: 'chart-small' }, numberValue(Math.round(most * i / 4 * 100) / 100)));
      }
      const pointList = [];
      buckets.forEach((k, i) => {
        const yy = k.value / most * yuk, cx = LEFT + step * i + step / 2;
        if (kind === 'line') pointList.push([cx, TOP + yuk - yy, k]);
        else svg.append(hint(s('rect', { x: cx - Math.min(step * 0.32, 36), y: TOP + yuk - yy, width: Math.min(step * 0.64, 72), height: Math.max(1, yy), rx: 4, fill: colorValue(k.keyword, i), class: 'chart-bars' }), k),
          s('text', { x: cx, y: TOP + yuk - yy - 5, 'text-anchor': 'middle', class: 'chart-value' }, numberValue(k.value)));
        if (buckets.length <= 24 || i % Math.ceil(buckets.length / 24) === 0)
          svg.append(s('text', { x: cx, y: TOP + yuk + 18, 'text-anchor': 'middle', class: 'chart-tag' }, labelName(k.keyword).slice(0, Math.max(4, Math.floor(step / 7)))));
      });
      if (kind === 'line') {
        svg.append(s('path', { d: `M ${pointList.map(n => `${n[0]} ${TOP + yuk}`)[0]} ` + pointList.map(n => `L ${n[0]} ${n[1]}`).join(' ') + ` L ${pointList.at(-1)[0]} ${TOP + yuk} Z`, class: 'chart-area' }),
          s('polyline', { points: pointList.map(n => n.slice(0, 2).join(',')).join(' '), class: 'chart-line' }));
        pointList.forEach(([x, y, k]) => svg.append(hint(s('circle', { cx: x, cy: y, r: 4.5, class: 'chart-point' }), k)));
      }
    }
    this.bodyEl.append(h('div', { class: 'chart' }, svg),
      h('div', { class: 'muted small-text db-note', text: `${yName} · ${property(settingsData.x)} · ${buckets.length} categories · clicking a bar filters by that category` }));
  }

  // clicking a bar in the chart adds a filter equal to that value to the view
  async chartFilter(short, cellValue) {
    const t = this.schemaObj[short]?.type;
    if (!short || cellValue === null || ['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(t)) return;
    const q = clone(this.g.query2) || {};
    const operator = ['multi_select', 'person', 'relation'].includes(t) ? 'enum_contains' : t === 'checkbox' ? 'checkbox_is' : 'enum_is';
    const filterList = (q.filter?.filters || []).filter(f => f.property !== short);
    filterList.push({ property: short, filter: { operator: t === 'checkbox' ? 'checkbox_is' : ['select', 'status', 'multi_select'].includes(t) ? operator : 'string_is', value: { type: 'exact', value: t === 'checkbox' ? cellValue === 'true' : cellValue } } });
    await tx([op.set('collection_view', this.g.id, ['query2', 'filter'], { operator: 'and', filters: filterList })]);
    notify(`Filter added: ${this.schemaObj[short].name}`);
    this.refresh();
  }

  // calendar
  dateProperty() {
    const f = this.g.format || {};
    const keyName = this.g.type === 'timeline' ? f.timeline_by : f.calendar_by;
    if (keyName && this.schemaObj[keyName]) return keyName;
    return Object.keys(this.schemaObj).find(k => ['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(this.schemaObj[k]?.type));
  }

  datePropertySelect(target) {
    const keyName = this.g.type === 'timeline' ? 'timeline_by' : 'calendar_by';
    const dates = Object.entries(this.schemaObj).filter(([, x]) => ['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(x.type));
    menu(target, [...dates.map(([k, x]) => ({ name: x.name, icon: '📅', selected: k === this.dateProperty(), click: () => this.formatWrite(keyName, k) })),
      { splitter: true }, { name: 'New date property', icon: '+', click: async () => {
        const k = shortId();
        await tx([op.set('collection', this.block.collection_id, ['schema', k], { name: 'Date', type: 'date' }), op.set('collection_view', this.g.id, ['format', keyName], k)]);
        this.refresh();
      } }]);
  }

  renderCalendar() {
    const tk = this.dateProperty();
    if (!tk) { this.bodyEl.append(h('div', { class: 'db-empty' }, 'Calendar needs a date property. ', h('button', { class: 'button small', text: 'Select a date property', onclick: e => this.datePropertySelect(e.currentTarget) }))); return; }
    const yearValue = this.monthValue.getFullYear(), monthValue = this.monthValue.getMonth();
    const headerBar = h('div', { class: 'calendar-top' },
      h('strong', { text: this.monthValue.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) }),
      h('span', { class: 'gap' }),
      h('button', { class: 'small-button', text: '‹', onclick: () => { this.monthValue = new Date(yearValue, monthValue - 1, 1); this.bodyDraw(); } }),
      h('button', { class: 'small-button', text: 'Today', onclick: () => { const b = new Date(); this.monthValue = new Date(b.getFullYear(), b.getMonth(), 1); this.bodyDraw(); } }),
      h('button', { class: 'small-button', text: '›', onclick: () => { this.monthValue = new Date(yearValue, monthValue + 1, 1); this.bodyDraw(); } }));
    const gridEl = h('div', { class: 'calendar' }, ...DAYS.map(g => h('div', { class: 'calendar-day-name', text: g })));
    const first = new Date(yearValue, monthValue, 1);
    const rangeStart = new Date(yearValue, monthValue, 1 - ((first.getDay() + 6) % 7));
    const today = dateKey(Date.now());
    const rows = this.flatRows().map(s => {
      const [a, b] = String(s.values[tk] || '').split('/');
      return { s, a: a ? a.slice(0, 10) : null, b: (b || a || '').slice(0, 10) };
    }).filter(x => x.a);
    const props = this.properties().filter(p => p.visible && p.definition.type !== 'title' && p.short !== tk);
    for (let i = 0; i < 42; i++) {
      const dayOfMonth = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate() + i);
      const keyName = dateKey(dayOfMonth);
      // New record on this day; the meeting notes database creates a full meeting note instead.
      const createOnDay = () => {
        const meetingHost = appState.space.settings?.meeting_db;
        if (meetingHost && B[meetingHost]?.collection_id === this.ctx.newCollectionKey) emit('meeting-note', { dateText: keyName });
        else this.newRow({ [tk]: keyName });
      };
      const cellEl = h('div', { class: 'calendar-day' + (dayOfMonth.getMonth() !== monthValue ? ' other-month' : '') + (keyName === today ? ' today' : ''), dataset: { day: keyName } },
        h('div', { class: 'calendar-top-row' }, h('span', { class: 'day-num', text: dayOfMonth.getDate() }),
          !this.locked && this.schemaObj[tk].type === 'date' ? h('button', { class: 'day-add', text: '+', onclick: createOnDay }) : null));
      for (const x of rows) {
        if (x.a <= keyName && keyName <= x.b) {
          const card = h('div', { class: 'calendar-card', draggable: String(!this.locked && this.schemaObj[tk].type === 'date') },
            (x.s.icon || '') + ' ' + (x.s.title || 'Untitled'),
            ...props.slice(0, 2).map(p => h('div', { class: 'card-property' }, cellContent(p.definition, x.s.values[p.short], x.s))));
          card.addEventListener('click', () => emit('open-row', x.s.id));
          card.addEventListener('dragstart', e => e.dataTransfer.setData('text/x-calendar', JSON.stringify({ id: x.s.id, a: x.a, b: x.b, day: keyName, rawValue: x.s.values[tk] })));
          cellEl.append(card);
        }
      }
      cellEl.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/x-calendar')) { e.preventDefault(); cellEl.classList.add('over'); } });
      cellEl.addEventListener('dragleave', () => cellEl.classList.remove('over'));
      cellEl.addEventListener('click', e => {
        // Clicking anywhere on a day (except a record card) creates a record on that day.
        if (e.target.closest('.calendar-card, .day-add')) return;
        if (this.locked || this.schemaObj[tk].type !== 'date') return;
        createOnDay();
      });
      cellEl.addEventListener('drop', e => {
        cellEl.classList.remove('over');
        const v = e.dataTransfer.getData('text/x-calendar');
        if (!v) return;
        e.preventDefault();
        const d = JSON.parse(v);
        const difference = dayDiff(d.day, keyName);
        valueWrite(this.ctx, d.id, tk, shiftDate(d.rawValue, difference));
      });
      gridEl.append(cellEl);
    }
    this.bodyEl.append(headerBar, gridEl);
  }

  // timeline
  timeDraw() {
    const tk = this.dateProperty();
    if (!tk) { this.bodyEl.append(h('div', { class: 'db-empty' }, 'Timeline needs a date property. ', h('button', { class: 'button small', text: 'Select a date property', onclick: e => this.datePropertySelect(e.currentTarget) }))); return; }
    const GUN_EN = 34, DAY_COUNT = 42;
    if (!this.zBas) { const b = new Date(); b.setDate(b.getDate() - ((b.getDay() + 6) % 7) - 7); this.zBas = new Date(b.getFullYear(), b.getMonth(), b.getDate()); }
    const rangeStart = this.zBas;
    const dayKey = i => dateKey(new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate() + i));
    const startKey = dayKey(0);
    const headerBar = h('div', { class: 'calendar-top' },
      h('strong', { text: rangeStart.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) }), h('span', { class: 'gap' }),
      h('button', { class: 'small-button', text: '‹', onclick: () => { this.zBas = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate() - 14); this.bodyDraw(); } }),
      h('button', { class: 'small-button', text: 'Today', onclick: () => { this.zBas = null; this.bodyDraw(); } }),
      h('button', { class: 'small-button', text: '›', onclick: () => { this.zBas = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate() + 14); this.bodyDraw(); } }));
    const today = dateKey(Date.now());
    const timeline = h('div', { class: 'time', style: { '--day': GUN_EN + 'px' } });
    const title = h('div', { class: 'time-row time-title' }, h('div', { class: 'time-name' }));
    const lane0 = h('div', { class: 'time-strip', style: { width: GUN_EN * DAY_COUNT + 'px' } });
    for (let i = 0; i < DAY_COUNT; i++) {
      const g = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate() + i);
      lane0.append(h('div', { class: 'time-day' + (dayKey(i) === today ? ' today' : '') + (g.getDay() % 6 === 0 ? ' weekend' : ''), style: { left: i * GUN_EN + 'px', width: GUN_EN + 'px' }, text: g.getDate() }));
    }
    title.append(lane0);
    timeline.append(title);
    const only = this.schemaObj[tk].type !== 'date' || this.locked;
    const bars = new Map();
    const linked = !!this.blockerShort() && this.g.format?.timeline_arrows !== false;
    for (const s of this.flatRows()) {
      const [a0, b0] = String(s.values[tk] || '').split('/');
      const lane = h('div', { class: 'time-strip', style: { width: GUN_EN * DAY_COUNT + 'px' } });
      if (a0) {
        const a = dayDiff(startKey, a0.slice(0, 10)), b = dayDiff(startKey, (b0 || a0).slice(0, 10));
        const barValue = h('div', { class: 'time-bar', style: { left: a * GUN_EN + 'px', width: Math.max(1, b - a + 1) * GUN_EN - 4 + 'px' } },
          h('span', { text: (s.icon || '') + ' ' + (s.title || 'Untitled') }), !only ? h('span', { class: 'bar-end' }) : null);
        if (!only) this.barDrag(barValue, s, tk, GUN_EN);
        else barValue.addEventListener('click', () => emit('open-row', s.id));
        if (linked && !only) {
          const point = h('span', { class: 'link-dot', title: 'Drag onto another bar so that record waits for this one' });
          barValue.append(point);
          this.linkDrag(point, s, timeline, bars);
        }
        bars.set(s.id, { el: barValue, row: s });
        lane.append(barValue);
      } else if (!only) {
        lane.addEventListener('click', e => {
          if (e.target !== lane) return;
          const i = Math.floor((e.clientX - lane.getBoundingClientRect().left) / GUN_EN);
          valueWrite(this.ctx, s.id, tk, dayKey(i));
        });
        lane.title = 'Click a day to set the date';
      }
      timeline.append(h('div', { class: 'time-row' },
        h('div', { class: 'time-name', onclick: () => emit('open-row', s.id) }, (s.icon || '📄') + ' ' + (s.title || 'Untitled')), lane));
    }
    if (!this.locked) timeline.append(h('div', { class: 'dbtable-new', text: '+ New', onclick: () => this.newRow({ [tk]: this.schemaObj[tk].type === 'date' ? today : undefined }) }));
    this.bodyEl.append(headerBar, timeline);
    if (linked) requestAnimationFrame(() => this.okDraw(timeline, bars));
  }

  barDrag(barValue, s, tk, GUN_EN) {
    barValue.addEventListener('mousedown', e => {
      if (e.target.classList.contains('link-dot')) return;
      e.preventDefault();
      const three = e.target.classList.contains('bar-end');
      const rangeStart = e.clientX;
      const l0 = barValue.offsetLeft, w0 = barValue.offsetWidth;
      let moved = false;
      const move = parentPageId => {
        const dx = parentPageId.clientX - rangeStart;
        if (Math.abs(dx) > 3) moved = true;
        if (three) barValue.style.width = Math.max(GUN_EN - 4, w0 + dx) + 'px';
        else barValue.style.left = l0 + dx + 'px';
      };
      const drop = parentPageId => {
        removeEventListener('mousemove', move);
        removeEventListener('mouseup', drop);
        if (!moved) { emit('open-row', s.id); return; }
        const difference = Math.round((parentPageId.clientX - rangeStart) / GUN_EN);
        if (!difference) { this.bodyDraw(); return; }
        const [a0, b0] = String(s.values[tk]).split('/');
        let newItem;
        if (three) { const lastItem = dateKey(new Date(new Date((b0 || a0).slice(0, 10) + 'T00:00').getTime() + difference * 86400000)); newItem = lastItem < a0.slice(0, 10) ? a0 : `${a0}/${lastItem}`; }
        else newItem = shiftDate(s.values[tk], difference);
        const dependent = this.dependentKaydirmaOps(s, newItem, tk);
        if (!dependent.length) { valueWrite(this.ctx, s.id, tk, newItem); return; }
        tx([op.set('block', s.id, ['prop', tk], newItem), ...dependent]).then(() => this.refresh());
        notify(`${dependent.length} dependent records were also moved forward`);
      };
      addEventListener('mousemove', move);
      addEventListener('mouseup', drop);
    });
  }

  // panels
  filterPanel(target, newProperty) {
    const q = this.g.query2 || {};
    const filter = clone(q.filter) || { operator: 'and', filters: [] };
    filter.filters = (filter.filters || []).filter(f => f.property);
    if (newProperty) filter.filters.push(defaultRule(newProperty, this.schemaObj[newProperty]));
    const holder = h('div', { class: 'filter-panel' });
    let timestamp;
    const save = (immediately) => {
      clearTimeout(timestamp);
      const is = () => { this.g.query2 = { ...this.g.query2, filter: filter }; tx([op.set('collection_view', this.g.id, ['query2', 'filter'], filter)]).then(() => this.refreshSilent()); };
      if (immediately) is(); else timestamp = setTimeout(is, 350);
    };
    const draw = () => {
      holder.innerHTML = '';
      if (!filter.filters.length) holder.append(h('div', { class: 'muted', text: 'No filters. Add one below.' }));
      filter.filters.forEach((f, i) => {
        const definition = this.schemaObj[f.property] || { type: 'text' };
        const selectOwn = h('select', { class: 'input small' }, ...Object.entries(this.schemaObj).map(([k, x]) => h('option', { value: k, text: x.name, selected: k === f.property })));
        selectOwn.addEventListener('change', () => { filter.filters[i] = defaultRule(selectOwn.value, this.schemaObj[selectOwn.value]); save(true); draw(); });
        const ops = operators(definition.type);
        const selectOp = h('select', { class: 'input small' }, ...ops.map(([k, label]) => h('option', { value: k, text: label, selected: k === f.filter.operator })));
        selectOp.addEventListener('change', () => {
          const oldRange = f.filter.operator === 'date_is_within';
          f.filter.operator = selectOp.value;
          if (selectOp.value === 'date_is_within') f.filter.value = { type: 'relative', value: 'the_past_week' };
          else if (oldRange) f.filter.value = { type: 'relative', value: 'today' };
          save(true); draw();
        });
        let cellValue = null;
        const noValue = ['is_empty', 'is_not_empty'].includes(f.filter.operator) || definition.type === 'checkbox';
        if (!noValue) {
          if (SELECT_TYPES.has(definition.type) || definition.type === 'verification') {
            cellValue = h('select', { class: 'input small' }, h('option', { value: '', text: 'Select...' }), ...(definition.type === 'verification' ? VERIFY_OPTIONS : definition.options || []).map(o => h('option', { value: o.id, text: o.value, selected: o.id === f.filter.value?.value })));
            cellValue.addEventListener('change', () => { f.filter.value = { type: 'exact', value: cellValue.value }; save(true); });
          } else if (DATE_TYPES.has(definition.type)) {
            cellValue = this.dateFilterValue(f, save, draw);
          } else {
            const type = ['number', 'rollup'].includes(definition.type) ? 'number' : 'text';
            cellValue = h('input', { class: 'input small', type: type, value: f.filter.value?.value ?? '', placeholder: 'Value' });
            cellValue.addEventListener('input', () => { f.filter.value = { type: 'exact', value: type === 'number' ? (cellValue.value === '' ? '' : Number(cellValue.value)) : cellValue.value }; save(false); });
          }
        }
        holder.append(h('div', { class: 'filter-row' },
          h('span', { class: 'filter-badge', text: i === 0 ? 'Where' : (filter.operator === 'and' ? 'and' : 'or') }),
          selectOwn, selectOp, cellValue || h('span'),
          h('button', { class: 'small-button', text: '✕', onclick: () => { filter.filters.splice(i, 1); save(true); draw(); } })));
      });
      const bottomSide = h('div', { class: 'row' },
        h('button', { class: 'small-button', text: '+ Add filter', onclick: () => { const k = Object.keys(this.schemaObj)[0]; filter.filters.push(defaultRule(k, this.schemaObj[k])); save(true); draw(); } }));
      if (filter.filters.length > 1) {
        const link = h('select', { class: 'input small' }, h('option', { value: 'and', text: 'All (and)', selected: filter.operator === 'and' }), h('option', { value: 'or', text: 'Any (or)', selected: filter.operator === 'or' }));
        link.addEventListener('change', () => { filter.operator = link.value; save(true); draw(); });
        bottomSide.append(link);
      }
      holder.append(bottomSide);
    };
    draw();
    popover(target, holder, { width: 560, on_close: () => { clearTimeout(timestamp); this.refresh(); } });
  }

  // Date filter value: a relative choice (Today, One week ago...) or an exact date.
  dateFilterValue(f, save, draw) {
    const v = f.filter.value || {};
    if (f.filter.operator === 'date_is_within') {
      const choice = h('select', { class: 'input small' }, ...RELATIVE_RANGES.map(([k, label]) => h('option', { value: k, text: label, selected: k === v.value })));
      choice.addEventListener('change', () => { f.filter.value = { type: 'relative', value: choice.value }; save(true); });
      if (!RELATIVE_RANGES.some(([k]) => k === v.value)) f.filter.value = { type: 'relative', value: choice.value };
      return choice;
    }
    const relative = v.type === 'relative' ? v.value : 'exact';
    const choice = h('select', { class: 'input small' }, ...RELATIVE_DATES.map(([k, label]) => h('option', { value: k, text: label, selected: k === relative })));
    choice.addEventListener('change', () => {
      f.filter.value = choice.value === 'exact' ? { type: 'exact', value: dateKey(Date.now()) } : { type: 'relative', value: choice.value };
      save(true); draw();
    });
    if (relative !== 'exact') return choice;
    const input = h('input', { class: 'input small', type: 'date', value: String(v.value ?? '').slice(0, 10) });
    input.addEventListener('input', () => { f.filter.value = { type: 'exact', value: input.value }; save(false); });
    return h('span', { class: 'filter-date' }, choice, input);
  }

  async refreshSilent() {
    try {
      this.v = await request(`/collection/${this.block.collection_id}/view/${this.g.id}`);
      this.schemaObj = this.v.collection.schema;
      this.bodyDraw();
    } catch { /* silent */ }
  }

  sortPanel(target) {
    const order = clone(this.g.query2?.sort) || [];
    const holder = h('div', { class: 'filter-panel' });
    const save = () => { this.g.query2 = { ...this.g.query2, sort: order }; tx([op.set('collection_view', this.g.id, ['query2', 'sort'], order)]).then(() => this.refreshSilent()); };
    const draw = () => {
      holder.innerHTML = '';
      if (!order.length) holder.append(h('div', { class: 'muted', text: 'No sorting.' }));
      order.forEach((s, i) => {
        const own = h('select', { class: 'input small' }, ...Object.entries(this.schemaObj).map(([k, x]) => h('option', { value: k, text: x.name, selected: k === s.property })));
        own.addEventListener('change', () => { s.property = own.value; save(); });
        const dirValue = h('select', { class: 'input small' }, h('option', { value: 'ascending', text: 'Ascending', selected: s.direction !== 'descending' }), h('option', { value: 'descending', text: 'Descending', selected: s.direction === 'descending' }));
        dirValue.addEventListener('change', () => { s.direction = dirValue.value; save(); });
        holder.append(h('div', { class: 'filter-row' }, own, dirValue, h('button', { class: 'small-button', text: '✕', onclick: () => { order.splice(i, 1); save(); draw(); } })));
      });
      holder.append(h('button', { class: 'small-button', text: '+ Add sort', onclick: () => { order.push({ property: Object.keys(this.schemaObj)[0], direction: 'ascending' }); save(); draw(); } }));
    };
    draw();
    popover(target, holder, { width: 380, on_close: () => this.refresh() });
  }

  groupMenu(target) {
    const groupKey = this.g.query2?.group_by?.property;
    const suitable = Object.entries(this.schemaObj).filter(([, x]) => ['select', 'status', 'multi_select', 'checkbox', 'person', 'text', 'number', 'url'].includes(x.type));
    menu(target, [
      { title: 'Group property' },
      ...suitable.map(([k, x]) => ({ name: x.name, icon: TYPE[x.type]?.icon, selected: k === groupKey, click: () => this.query2Write('group_by', { property: k }) })),
      ...(this.g.type !== 'board' ? [{ splitter: true }, { name: 'No grouping', icon: '✕', selected: !groupKey, click: () => this.query2Write('group_by', null) }] : []),
      ...(groupKey && ['table', 'board'].includes(this.g.type) ? [{ splitter: true }, {
        name: 'Sub-grouping', icon: '⤷', description: this.schemaObj[this.subGroupProperty()]?.name || 'None',
        alt: [...suitable.filter(([k]) => k !== groupKey).map(([k, x]) => ({ name: x.name, icon: TYPE[x.type]?.icon, selected: k === this.subGroupProperty(), click: () => this.query2Write('sub_group_by', { property: k }) })),
          { splitter: true }, { name: 'No sub-grouping', icon: '✕', selected: !this.subGroupProperty(), click: () => this.query2Write('sub_group_by', null) }],
      }] : []),
    ]);
  }

  propertiesPanel(target) {
    const holder = h('div', { class: 'property-panel' });
    let list = this.properties();
    let dragged = null;
    const draw = () => {
      holder.innerHTML = '';
      list.forEach((p, i) => {
        const eye = h('button', { class: 'small-button', text: p.visible ? '👁' : '—', disabled: p.definition.type === 'title', onclick: () => { list[i] = { ...p, visible: !p.visible }; this.propertyListWrite(list); draw(); } });
        const row = h('div', { class: 'property-row', draggable: 'true' }, h('span', { class: 'handle', text: '⋮⋮' }),
          h('span', { class: 'type-icon', text: TYPE[p.definition.type]?.icon }), h('span', { class: 'menu-name', text: p.definition.name }), eye);
        row.addEventListener('dragstart', () => { dragged = i; });
        row.addEventListener('dragover', e => e.preventDefault());
        row.addEventListener('drop', e => {
          e.preventDefault();
          if (dragged === null || dragged === i) return;
          const [x] = list.splice(dragged, 1);
          list.splice(i, 0, x);
          dragged = null;
          this.propertyListWrite(list);
          draw();
        });
        holder.append(row);
      });
      holder.append(h('div', { class: 'row' },
        h('button', { class: 'small-button', text: 'Show all', onclick: () => { list = list.map(p => ({ ...p, visible: true })); this.propertyListWrite(list); draw(); } }),
        h('button', { class: 'small-button', text: 'Hide all', onclick: () => { list = list.map(p => ({ ...p, visible: p.definition.type === 'title' })); this.propertyListWrite(list); draw(); } }),
        h('button', { class: 'small-button', text: '+ New property', onclick: e => propertyAdd(this.ctx, e.currentTarget, { view: this.g }) })));
    };
    draw();
    popover(target, holder, { width: 300 });
  }

  // automations
  // Runs on the server (app/automation.py): triggers whichever client changes it.
  async automationList() {
    const newCollectionKey = this.block.collection_id;
    const schemaDef = this.schemaObj;
    const list = JSON.parse(JSON.stringify(this.v.collection.format?.automations || []));
    const writable = Object.entries(schemaDef).filter(([, t]) => !READ_ONLY.has(t.type) && !['relation', 'file', 'place', 'person'].includes(t.type));
    const colGroups = await request('/collections').catch(() => []);
    const choice = (optionList, cellValue, f) => { const s = h('select', { class: 'input small' }, ...optionList.map(([v, label]) => h('option', { value: v, text: label, selected: String(v) === String(cellValue ?? '') }))); s.addEventListener('change', () => f(s.value)); return s; };
    const enter = (cellValue, ph, f) => { const g = h('input', { class: 'input small', value: cellValue ?? '', placeholder: ph }); g.addEventListener('input', () => f(g.value)); return g; };
    const ACTION = { update: 'Update a property of this record', row: 'Add record to another database', notify: 'Send notification to inbox' };
    const holder = h('div', { class: 'automation-list' });
    const draw = () => {
      holder.innerHTML = '';
      if (!list.length) holder.append(h('div', { class: 'muted panel-empty', text: 'No automations yet. Example: "When Status = Done, set the done date to today".' }));
      list.forEach((o, i) => {
        const t = o.trigger || (o.trigger = { type: 'added' });
        o.actions = o.actions || [];
        const trigger = [choice([['added', 'When a new record is added'], ['changed', 'When a property changes']], t.type, v => { t.type = v; if (v === 'changed' && !t.property) t.property = writable[0]?.[0]; draw(); })];
        if (t.type === 'changed') {
          trigger.push(choice(writable.map(([k, x]) => [k, x.name]), t.property, v => { t.property = v; t.value = ''; draw(); }));
          const tt = schemaDef[t.property];
          if (tt && SELECT_TYPES.has(tt.type)) trigger.push(choice([['', 'any value'], ...(tt.options || []).map(x => [x.id, '= ' + x.value])], t.value, v => { t.value = v; }));
          else if (tt?.type === 'checkbox') trigger.push(choice([['', 'any'], ['true', 'when checked'], ['false', 'when unchecked']], t.value, v => { t.value = v; }));
        }
        const actionList = o.actions.map((e, j) => {
          let field = [];
          if (e.type === 'update') {
            const type = schemaDef[e.property]?.type || 'text';
            const operations = (BUTTON_ACTIONS[type] || [['set', 'Set to this text'], ['clear', 'Clear']]).filter(([x]) => x !== 'ben');
            const keyName = type === 'checkbox' && e.operation === 'set' ? 'set:' + !!e.value : e.operation;
            field = [choice(writable.map(([k, x]) => [k, x.name]), e.property, v => { e.property = v; e.operation = firstOperation(schemaDef[v]?.type); e.value = schemaDef[v]?.type === 'checkbox' ? true : ''; draw(); }),
              choice(operations, keyName, v => { const [is, dg] = v.split(':'); e.operation = is; if (dg !== undefined) e.value = dg === 'true'; draw(); })];
            if ((e.operation === 'set' || e.operation === 'add') && SELECT_TYPES.has(type)) field.push(choice([['', 'Select...'], ...(schemaDef[e.property].options || []).map(x => [x.id, x.value])], e.value, v => { e.value = v; }));
            else if (e.operation === 'set' && type !== 'checkbox') field.push(enter(e.value, type === 'number' ? 'Number' : 'Text ({{today}}, {{record}})', v => { e.value = type === 'number' ? Number(v) : v; }));
          } else if (e.type === 'row') {
            field = [choice([['', 'Select a database...'], ...colGroups.map(x => [x.id, (x.icon || '🗃') + ' ' + (x.name || 'Untitled')])], e.newCollectionKey, v => { e.newCollectionKey = v; }),
              enter(e.title, 'Title ({{record}}, {{today}})', v => { e.title = v; })];
          } else field = [enter(e.text, 'Notification text ({{record}})', v => { e.text = v; })];
          return h('div', { class: 'automation-action' }, h('span', { class: 'muted small-text', text: `${j + 1}. ${ACTION[e.type]}` }), ...field,
            h('button', { class: 'small-button', text: '✕', onclick: () => { o.actions.splice(j, 1); draw(); } }));
        });
        const open = h('input', { type: 'checkbox', checked: o.open !== false, onchange: e => { o.open = e.target.checked; } });
        holder.append(h('div', { class: 'automation-card' + (o.open === false ? ' closed' : '') },
          h('div', { class: 'row' }, h('span', { class: 'automation-bolt', text: '⚡' }), enter(o.name, 'Automation name', v => { o.name = v; }), h('span', { class: 'gap' }),
            h('label', { class: 'small-text' }, open, ' open'), h('button', { class: 'small-button', text: '🗑', title: 'Delete', onclick: () => { list.splice(i, 1); draw(); } })),
          h('div', { class: 'automation-row' }, h('b', { text: 'When' }), ...trigger),
          h('div', { class: 'automation-row vertical' }, h('b', { text: 'What to do' }), ...actionList,
            h('button', { class: 'button small', text: '+ Action', onclick: parentPageId => menu(parentPageId.currentTarget, Object.entries(ACTION).map(([type, label]) => ({ name: label, click: () => {
              const newItem = { type };
              if (type === 'update' && writable[0]) { const first = writable.find(([, x]) => x.type !== 'title') || writable[0]; newItem.property = first[0]; newItem.operation = firstOperation(first[1].type); newItem.value = first[1].type === 'checkbox' ? true : ''; }
              o.actions.push(newItem); draw();
            } }))) }))));
      });
    };
    const m = modal(h('div', { class: 'automation-holder' },
      h('h2', { text: '⚡ Automations · ' +(this.v.collection.name || 'Database') }),
      h('div', { class: 'muted small-text', text: 'Runs when a record is added or a property changes. It runs on the server, so changes made by others in shared mode also trigger it.' }),
      holder,
      h('div', { class: 'row' },
        h('button', { class: 'button small', text: '+ New automation', onclick: () => { list.push({ id: shortId(), name: 'New automation', open: true, trigger: { type: 'added' }, actions: [{ type: 'notify', text: 'New record: {{record}}' }] }); draw(); } }),
        h('span', { class: 'gap' }),
        h('button', { class: 'button blue', text: 'Save', onclick: async () => {
          await tx([op.set('collection', newCollectionKey, ['format', 'otomasyonlar'], list)]);
          this.v.collection.format = { ...(this.v.collection.format || {}), automations: list };
          notify(`Active automations: ${list.filter(x => x.open !== false).length}`);
          m.close();
        } }))), { width: 760 });
    draw();
  }

  dbMenu(target) {
    const items = [
      { name: 'Rename view', icon: '✎', click: () => this.renameView(this.g) },
      { name: 'Export as CSV', icon: '⬇', click: () => download(`/api/export/collection/${this.block.collection_id}.csv`) },
      { name: 'Automations' +((this.v.collection.format?.automations || []).length ? ` (${this.v.collection.format.automations.length})` : ''), icon: '⚡', click: () => this.automationList() },
    ];
    if (this.g.type === 'gallery') {
      items.push({ name: 'Cover size', icon: '▦', alt: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']].map(([k, label]) => ({ name: label, selected: (this.g.format?.gallery_cover_size || 'medium') === k, click: () => this.formatWrite('gallery_cover_size', k) })) });
    }
    if (['table', 'list', 'board', 'gallery', 'timeline'].includes(this.g.type)) {
      const ak = !!this.subItemShort();
      items.push({ name: 'Sub-items', icon: '⤷', description: !ak ? 'Closed' : this.subItemsOpen() ? 'Nested' : 'Plain list', alt: [
        { name: 'Show nested', selected: ak && this.subItemsOpen(), click: () => this.openSubItems() },
        { name: 'Plain list', selected: ak && !this.subItemsOpen(), inactive: !ak, click: () => this.formatWrite('subitem_display_mode', 'flat') },
        { splitter: true },
        { name: 'Hide sub-items', icon: '✕', inactive: !ak, click: () => this.closeSubItems() },
      ] });
    }
    if (this.g.type === 'timeline') {
      const open = !!this.blockerShort() && this.g.format?.timeline_arrows !== false;
      items.push({ name: 'Dependency arrows', icon: '➝', selected: open, description: this.blockerShort() ? 'Blocker → Blocked' : 'Creates the blocker relation',
        click: () => open ? this.formatWrite('timeline_arrows', false) : this.openDependencies() });
    }
    if (this.g.type === 'table') {
      items.push({ name: 'Wrap text in all columns', icon: '↵', selected: !!this.g.format?.table_wrap, click: () => this.formatWrite('table_wrap', !this.g.format?.table_wrap) });
      if (this.rotatedCount()) items.push({ name: 'Unfreeze columns', icon: '❄', click: () => this.formatWrite('table_frozen', 0) });
    }
    if (!this.fullPage) items.push({ name: 'Open full page', icon: '⤢', click: () => emit('go', this.blockId) });
    items.push({ splitter: true }, { name: `${this.v.total} record · ${Object.keys(this.schemaObj).length} property`, icon: 'ℹ', inactive: true });
    menu(target, items);
  }

  viewMenu(g, target) {
    const items = [
      { name: 'Rename', icon: '✎', click: () => this.renameView(g) },
      { name: 'Change type', icon: '↻', alt: VIEW_TYPES.map(([t, label, icon]) => ({ name: label, icon, selected: g.type === t, click: async () => { await tx([op.set('collection_view', g.id, ['type'], t)]); this.upload(g.id); } })) },
      { name: 'Duplicate', icon: '⧉', click: () => this.viewAddType(g.type, g.name + ' copy', g.id) },
    ];
    if (this.v.view_list.length > 1) {
      items.push({ splitter: true }, { name: 'Delete view', icon: '🗑', danger: true, click: async () => {
        await tx([op.set('collection_view', g.id, ['alive'], 0), op.listRemove('block', this.blockId, ['view_ids'], g.id)]);
        this.block.view_ids = this.block.view_ids.filter(x => x !== g.id);
        this.upload(this.block.view_ids[0]);
      } });
    }
    menu(target, items);
  }

  async renameView(g) {
    const label = await ask('View name', g.name || '');
    if (!label || !label.trim()) return;
    await tx([op.set('collection_view', g.id, ['name'], label.trim())]);
    this.refresh();
  }

  viewAdd(target) {
    menu(target, VIEW_TYPES.map(([t, label, icon]) => ({ name: label, icon, click: () => this.viewAddType(t, label) })));
  }

  async viewAddType(type, label, sourceId) {
    const gid = newId();
    let query2 = {}, format = {};
    if (sourceId === this.g.id) { query2 = clone(this.g.query2) || {}; format = clone(this.g.format) || {}; }
    if (type === 'board' && !query2.group_by) {
      const k = Object.keys(this.schemaObj).find(x => ['status', 'select'].includes(this.schemaObj[x].type));
      if (k) query2.group_by = { property: k };
    }
    const date = Object.keys(this.schemaObj).find(x => this.schemaObj[x].type === 'date');
    if (type === 'calendar' && date) format.calendar_by = date;
    if (type === 'timeline' && date) format.timeline_by = date;
    if (type === 'dashboard' && !format.dashboard) format.dashboard = { modules: ['number', 'progress', 'chart', 'list'].map(t => this.defaultModule(t)) };
    if (type === 'map' && !format.map_by) format.map_by = Object.keys(this.schemaObj).find(k => this.schemaObj[k].type === 'place');
    if (type === 'chart' && !format.chart) {
      const x = Object.keys(this.schemaObj).find(k => ['status', 'select', 'multi_select'].includes(this.schemaObj[k].type)) || date || Object.keys(this.schemaObj)[0];
      format.chart = { type: 'bar', x, y: 'count' };
    }
    await tx([
      op.set('collection_view', gid, [], { type: type, name: label, query2, format, parent_id: this.blockId, parent_table: 'block' }),
      op.listAfter('block', this.blockId, ['view_ids'], gid, this.g.id),
    ]);
    const ids = this.block.view_ids;
    ids.splice(ids.indexOf(this.g.id) + 1, 0, gid);
    this.upload(gid);
  }
}

// helpers

const CALCS = [['none', 'None'], ['count', 'Count all'], ['count_values', 'Count values'], ['unique', 'Unique'],
  ['empty', 'Empty'], ['not_empty', 'Filled'], ['percent_empty', 'Percent empty'], ['sum', 'Sum'], ['average', 'Average'],
  ['min', 'Minimum'], ['max', 'Maximum'], ['range', 'Range'], ['checked', 'Checked'], ['percent_checked', 'Percent checked']];

function suitableCalc(k, type) {
  if (['sum', 'average', 'min', 'max', 'range'].includes(k)) return ['number', 'formula', 'rollup'].includes(type);
  if (['checked', 'percent_checked'].includes(k)) return type === 'checkbox';
  return true;
}

function calculate(fn, valuesMap, definition) {
  const isEmpty = v => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  const numbers = valuesMap.map(Number).filter((n, i) => !isEmpty(valuesMap[i]) && !Number.isNaN(n));
  const n = valuesMap.length;
  const numberFormat = x => numberWrite(+x.toFixed(2), definition.number_format);
  switch (fn) {
    case 'none': return null;
    case 'count': return 'Count ' + n;
    case 'count_values': return 'Value ' + valuesMap.filter(v => !isEmpty(v)).length;
    case 'unique': return 'Unique ' + new Set(valuesMap.filter(v => !isEmpty(v)).map(v => JSON.stringify(v))).size;
    case 'empty': return 'Empty ' + valuesMap.filter(isEmpty).length;
    case 'not_empty': return 'Filled ' + valuesMap.filter(v => !isEmpty(v)).length;
    case 'percent_empty': return 'Empty ' + (n ? Math.round(100 * valuesMap.filter(isEmpty).length / n) : 0) + '%';
    case 'sum': return 'Sum ' + numberFormat(numbers.reduce((a, b) => a + b, 0));
    case 'average': return numbers.length ? 'Average ' + numberFormat(numbers.reduce((a, b) => a + b, 0) / numbers.length) : 'Average —';
    case 'min': return numbers.length ? 'Min ' + numberFormat(Math.min(...numbers)) : 'Min —';
    case 'max': return numbers.length ? 'Max ' + numberFormat(Math.max(...numbers)) : 'Max —';
    case 'range': return numbers.length ? 'Range ' + numberFormat(Math.max(...numbers) - Math.min(...numbers)) : 'Range —';
    case 'checked': return 'Checked ' + valuesMap.filter(Boolean).length;
    case 'percent_checked': return 'Checked ' + (n ? Math.round(100 * valuesMap.filter(Boolean).length / n) : 0) + '%';
  }
  return null;
}

const TEXT_OPS = [['string_contains', 'contains'], ['string_does_not_contain', 'does not contain'], ['string_is', 'is'], ['string_is_not', 'is not'], ['string_starts_with', 'starts with'], ['string_ends_with', 'ends with'], ['is_empty', 'is empty'], ['is_not_empty', 'is not empty']];
const NUMBER_OPS = [['number_equals', '='], ['number_does_not_equal', '≠'], ['number_greater_than', '>'], ['number_less_than', '<'], ['number_greater_than_or_equal_to', '≥'], ['number_less_than_or_equal_to', '≤'], ['is_empty', 'is empty'], ['is_not_empty', 'is not empty']];
const SELECT_OPS = [['enum_is', 'is'], ['enum_is_not', 'is not'], ['is_empty', 'is empty'], ['is_not_empty', 'is not empty']];
const MULTI_OPS = [['enum_contains', 'contains'], ['enum_does_not_contain', 'does not contain'], ['is_empty', 'is empty'], ['is_not_empty', 'is not empty']];
const DATE_OPS = [['date_is', 'on'], ['date_is_before', 'before'], ['date_is_after', 'after'], ['date_is_on_or_before', 'on or before'], ['date_is_on_or_after', 'on or after'], ['date_is_within', 'within range'], ['is_empty', 'is empty'], ['is_not_empty', 'is not empty']];
// relative date values (filter value {type: 'relative', value})
const DATE_TYPES = new Set(['date', 'created_time', 'last_edited_time', 'last_visited_time']);
const RELATIVE_DATES = [['exact', 'Exact date'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['yesterday', 'Yesterday'], ['one_week_ago', 'One week ago'], ['one_week_from_now', 'One week from now'], ['one_month_ago', '1 month ago'], ['one_month_from_now', '1 month from now']];
const RELATIVE_RANGES = [['the_past_week', 'Last week'], ['the_past_month', 'Last month'], ['the_past_year', 'Last year'], ['this_week', 'This week'], ['the_next_week', 'Next week'], ['the_next_month', 'Next month'], ['the_next_year', 'Next year']];
const CHECK_OPS = [['checkbox_is', 'is checked'], ['checkbox_is_not', 'is not checked']];
const VERIFY_OPS = [['verification_is', 'is'], ['verification_is_not', 'is not']];

function operators(type) {
  if (['number', 'rollup'].includes(type)) return NUMBER_OPS;
  if (['select', 'status'].includes(type)) return SELECT_OPS;
  if (['multi_select', 'person', 'relation'].includes(type)) return MULTI_OPS;
  if (['date', 'created_time', 'last_edited_time', 'last_visited_time'].includes(type)) return DATE_OPS;
  if (type === 'checkbox') return CHECK_OPS;
  if (type === 'verification') return VERIFY_OPS;
  return TEXT_OPS;
}

function defaultRule(short, definition) {
  const first = operators(definition?.type)[0][0];
  if (DATE_TYPES.has(definition?.type)) return { property: short, filter: { operator: first, value: { type: 'relative', value: 'today' } } };
  return { property: short, filter: { operator: first, value: { type: 'exact', value: definition?.type === 'checkbox' ? true : definition?.type === 'verification' ? 'verified' : '' } } };
}

function dayDiff(a, b) {
  return Math.round((new Date(b.slice(0, 10) + 'T00:00') - new Date(a.slice(0, 10) + 'T00:00')) / 86400000);
}

function shiftDate(raw, difference) {
  const scroll = x => {
    const timeOfDay = x.length > 10 ? x.slice(10) : '';
    return dateKey(new Date(x.slice(0, 10) + 'T00:00').getTime() + difference * 86400000) + timeOfDay;
  };
  return String(raw).split('/').map(scroll).join('/');
}

// dashboard helpers
const CALC_NAMES = { count: 'Record count', sum: 'Sum', average: 'Average', min: 'Minimum', max: 'Maximum', not_empty: 'Filled', empty: 'Empty', percent_not_empty: 'Filled %', checked: 'Checked', percent_checked: 'Checked %', unique: 'Unique values' };

function miniChart(data, settingsData, definition) {
  const buckets = (data.buckets || []).slice(0, 12);
  if (!settingsData.x || !definition) return h('div', { class: 'muted small-text', text: 'Select a group property (⋯)' });
  if (!buckets.length) return h('div', { class: 'muted small-text', text: 'No data' });
  const PALET = ['blue', 'green', 'orange', 'purple', 'pink', 'yellow', 'red', 'brown', 'gray'];
  const label = a => {
    if (a === null || a === undefined) return 'Empty';
    const o = findOption(definition, a);
    if (o) return o.value;
    if (definition.type === 'checkbox') return a === 'true' ? 'Checked' : 'Unchecked';
    return String(a);
  };
  const colorValue = (a, i) => { const o = findOption(definition, a); return `var(--t-${o?.color && o.color !== 'default' ? o.color : PALET[i % PALET.length]})`; };
  const fmt = v => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
  if ((settingsData.type || 'bar') === 'donut') {
    const totalCount = buckets.reduce((t, k) => t + k.value, 0) || 1;
    let angleValue = 0;
    const stops = buckets.map((k, i) => { const rangeStart = angleValue; angleValue += k.value / totalCount * 360; return `${colorValue(k.keyword, i)} ${rangeStart}deg ${angleValue}deg`; }).join(', ');
    return h('div', { class: 'mini-ring-holder' },
      h('div', { class: 'mini-ring', style: { background: `conic-gradient(${stops})` } }, h('span', { text: fmt(totalCount) })),
      h('div', { class: 'mini-legend' }, ...buckets.map((k, i) => h('div', { class: 'mini-legend-item' }, h('i', { style: { background: colorValue(k.keyword, i) } }), h('span', { text: `${label(k.keyword)} · ${fmt(k.value)}` })))));
  }
  const most = Math.max(...buckets.map(k => k.value)) || 1;
  return h('div', { class: 'mini-bars' }, ...buckets.map((k, i) => h('div', { class: 'mini-bar-row', title: `${label(k.keyword)}: ${fmt(k.value)}` },
    h('span', { class: 'mini-name', text: label(k.keyword) }),
    h('span', { class: 'mini-track' }, h('span', { class: 'mini-fill', style: { width: Math.max(2, k.value / most * 100) + '%', background: colorValue(k.keyword, i) } })),
    h('span', { class: 'mini-number', text: fmt(k.value) }))));
}
