// Block editor. Draws and edits a page (or a record page) inside a container.
// Every change is sent as an operation; the client store (B) is updated first (optimistic write).
import { B, appState, op, tx, delayed, takePending, request, storeLocal, newId, now, emit, event, titleText, pageName, loadPageNames, shortId, personList, loadPeople } from './api.js';
import { rtHtml, domRt, rtText, rtLength, rtSlice, rtMerge, rtFormat, selectionRange, getCaret, setCaret, caretBox, onFirstLine, onLastLine, texMathml, highlightCode, CODE_LANGUAGES, codeLangName, esc, safeUrl, writeDate } from './rich_text.js';
import { h, menu, popover, modal, notify, ask, confirmBtn, pickEmoji, COLORS, timeDiff, copyToClipboard, dateKey, containsText } from './ui.js';
import { dataDb, rowProperties, dbCreateOps } from './database.js';
import { htmlBlocks, preferHtml } from './paste.js';
import { openAiPanel } from './ai.js';

export const TEXT_TYPES = new Set(['text', 'heading1', 'heading2', 'heading3', 'heading4', 'bulleted_list',
  'numbered_list', 'todo', 'toggle', 'quote', 'callout']);
const LIST_TYPES = new Set(['bulleted_list', 'numbered_list', 'todo', 'toggle']);
const CAN_HAVE_CHILDREN = new Set([...TEXT_TYPES, 'column', 'transclusion_container', 'tab_panel']);
const PAGE_TYPES = new Set(['page', 'collection_view_page']);

const PLACEHOLDER = {
  text: "Start typing, or type '/' for commands", heading1: 'Title 1', heading2: 'Title 2',
  heading3: 'Title 3', heading4: 'Title 4', bulleted_list: 'List', numbered_list: 'List', todo: 'To-do',
  toggle: 'Dropdown list', quote: 'Quote', callout: 'Type something...',
};

export const TYPE_NAMES = {
  text: ['Text', 'Aa'], heading1: ['Title 1', 'H1'], heading2: ['Title 2', 'H2'], heading3: ['Title 3', 'H3'], heading4: ['Title 4', 'H4'],
  bulleted_list: ['Bulleted list', '•'], numbered_list: ['Numbered list', '1.'], todo: ['To-do items', '☑'],
  toggle: ['Dropdown list', '▸'], quote: ['Quote', '❝'], callout: ['Callout', '💡'], code: ['Code', '</>'],
  page: ['Page', '📄'], drawing: ['Drawing', '✎'],
};

const MEDIA_MIME = { image: /^image\//, video: /^video\//, audio: /^audio\//, pdf: /^application\/pdf$/ };
const MEDIA_LABEL = { image: 'image', video: 'video', audio: 'audio', pdf: 'PDF' };

const COMMANDS = [
  { title: 'Basic blocks' },
  { type: 'text', name: 'Text', icon: 'Aa', keyword: 'text plain paragraph', description: 'Plain text block' },
  { type: 'page', name: 'Page', icon: '📄', keyword: 'page sub page', description: 'Place inside a page' },
  { operation: 'page_link', name: 'Link to page', icon: '↗', keyword: 'link to page page connection alias shortcut', description: 'Block that links to an existing page' },
  { type: 'todo', name: 'To-do list', icon: '☑', keyword: 'todo checkbox task', description: 'Checkbox tasks' },
  { type: 'heading1', name: 'Title 1', icon: 'H1', keyword: 'h1 heading title', description: 'Large section heading' },
  { type: 'heading2', name: 'Title 2', icon: 'H2', keyword: 'h2 heading title', description: 'Medium section title' },
  { type: 'heading3', name: 'Title 3', icon: 'H3', keyword: 'h3 heading title', description: 'Small section title' },
  { type: 'heading4', name: 'Title 4', icon: 'H4', keyword: 'h4 heading title', description: 'Smallest section title' },
  { type: 'bulleted_list', name: 'Bulleted list', icon: '•', keyword: 'bullet list ul' },
  { type: 'numbered_list', name: 'Numbered list', icon: '1.', keyword: 'numbered list ol number' },
  { type: 'toggle', name: 'Dropdown list', icon: '▸', keyword: 'toggle collapse' },
  { type: 'quote', name: 'Quote', icon: '❝', keyword: 'quote quote' },
  { type: 'divider', name: 'Divider', icon: '—', keyword: 'divider line hr separate' },
  { type: 'callout', name: 'Callout', icon: '💡', keyword: 'callout not warning' },
  { type: 'table', name: 'Simple table', icon: '▦', keyword: 'table table grid' },
  { type: 'heading1', format: { toggleable: true }, name: 'Dropdown title 1', icon: '▸H1', keyword: 'toggle heading dropdown title h1' },
  { type: 'heading2', format: { toggleable: true }, name: 'Dropdown title 2', icon: '▸H2', keyword: 'toggle heading dropdown title h2' },
  { type: 'heading3', format: { toggleable: true }, name: 'Dropdown title 3', icon: '▸H3', keyword: 'toggle heading dropdown title h3' },
  { type: 'heading4', format: { toggleable: true }, name: 'Dropdown title 4', icon: '▸H4', keyword: 'toggle heading dropdown title h4' },
  { operation: 'template', name: 'From template', icon: '📋', keyword: 'template template', description: 'Apply a saved template to this page' },
  { operation: 'meeting', name: 'Meeting note', icon: '🎙', keyword: 'meeting meeting notes agenda', description: 'Agenda, notes, to-dos, decisions' },
  { title: 'Media' },
  { type: 'image', name: 'Image', icon: '🖼', keyword: 'image image photo picture' },
  { type: 'video', name: 'Video', icon: '🎬', keyword: 'video youtube' },
  { type: 'file', name: 'File', icon: '📎', keyword: 'file file attachment' },
  { type: 'audio', name: 'Audio', icon: '🎵', keyword: 'audio sound music mp3 record' },
  { type: 'pdf', name: 'PDF', icon: '📕', keyword: 'pdf document' },
  { type: 'bookmark', name: 'Bookmark', icon: '🔖', keyword: 'bookmark link connection' },
  { type: 'link', name: 'Link', icon: '🔗', keyword: 'link url web address', description: 'Paste a web address' },
  { type: 'embed', name: 'Embedded content', icon: '🧩', keyword: 'embed iframe embed' },
  { type: 'code', name: 'Code', icon: '</>', keyword: 'code code snippet' },
  { type: 'drawing', name: 'Drawing', icon: '✎', keyword: 'drawing sketch doodle pen', description: 'Freehand drawing canvas' },
  { operation: 'import', name: 'Import content', icon: '📥', keyword: 'import bring in markdown csv', description: 'Markdown or CSV file' },
  { title: 'Database' },
  { db: 'table', name: 'Table view', icon: '▤', keyword: 'database database table table' },
  { db: 'board', name: 'Board view', icon: '▥', keyword: 'database board kanban board' },
  { db: 'list', name: 'List view', icon: '☰', keyword: 'database list list' },
  { db: 'gallery', name: 'Gallery view', icon: '▦', keyword: 'database gallery gallery' },
  { db: 'calendar', name: 'Calendar view', icon: '📅', keyword: 'database calendar calendar' },
  { db: 'timeline', name: 'Timeline', icon: '⏱', keyword: 'database timeline time gantt' },
  { db: 'chart', name: 'Graph view', icon: '📊', keyword: 'database chart chart' },
  { db: 'feed', name: 'Feed view', icon: '📰', keyword: 'database feed flow' },
  { db: 'form_editor', name: 'Form', icon: '📝', keyword: 'database form survey' },
  { db: 'map', name: 'Map view', icon: '🗺', keyword: 'database map map location' },
  { operation: 'linked_db', name: 'Linked database', icon: '↗', keyword: 'linked database view connection' },
  { dbPage: 'table', name: 'Full page database', icon: '🗃', keyword: 'database full page database page' },
  { title: 'Advanced' },
  { type: 'table_of_contents', name: 'Table of contents', icon: '☷', keyword: 'toc contents' },
  { type: 'breadcrumb', name: 'Breadcrumb', icon: '›', keyword: 'breadcrumb path' },
  { type: 'equation', name: 'Block equation', icon: '∑', keyword: 'equation math tex formula' },
  { operation: 'sync', name: 'Synced block', icon: '⟳', keyword: 'synced block sync', description: 'Shows the same content on multiple pages' },
  { type: 'button', name: 'Button', icon: '⏺', keyword: 'button button button automation', description: 'On click: add a block, add a row, or open a page' },
  { operation: 'tabs', name: 'Tabs', icon: '⊟', keyword: 'tabs', description: 'Split content into tabs' },
  { operation: 'column2', name: '2 columns', icon: '⫴', keyword: 'column' },
  { operation: 'column3', name: '3 columns', icon: '⫴', keyword: 'column' },
  { operation: 'column4', name: '4 columns', icon: '⫴', keyword: 'column' },
  { operation: 'column5', name: '5 columns', icon: '⫴', keyword: 'column' },
  { title: 'Inline' },
  { operation: 'mention', name: 'Mention page', icon: '@', keyword: 'mention link page' },
  { operation: 'date', name: 'Today\'s date', icon: '📅', keyword: 'date date today' },
  { operation: 'ieq', name: 'Inline equation', icon: '√', keyword: 'inline equation math formula' },
  { operation: 'emoji', name: 'Emoji', icon: '😀', keyword: 'emoji' },
  { title: 'Color' },
  ...COLORS.map(([k, label]) => ({ color: k, name: label + ' text', ikonHtml: `<span class="color-sample color-${k}">A</span>`, icon: 'A', keyword: 'color color ' + k })),
  ...COLORS.filter(([k]) => k !== 'default').map(([k, label]) => ({ color: k + '_background', name: label + ' background', ikonHtml: `<span class="color-sample color-${k}_background">A</span>`, icon: 'A', keyword: 'color background back color ' + k })),
];

export const COVERS = ['grad:1', 'grad:2', 'grad:3', 'grad:4', 'grad:5', 'grad:6', 'color:red', 'color:yellow', 'color:blue', 'color:green'];

// store helpers (other modules use them too)

const clone = x => JSON.parse(JSON.stringify(x ?? null));

export function listPlace(id) {
  const b = B[id];
  if (b.parent_table === 'space') return { table: 'space', id: b.parent_id, path: ['pages'], list: appState.space.pages };
  const p = B[b.parent_id];
  return { table: 'block', id: b.parent_id, path: ['content'], list: p ? (p.content ||= []) : [] };
}
function removeFromList(list, id) { const i = list.indexOf(id); if (i >= 0) list.splice(i, 1); }
function addToList(list, id, { after, before, basa: toStart } = {}) {
  removeFromList(list, id);
  if (before) { const i = list.indexOf(before); list.splice(i < 0 ? 0 : i, 0, id); }
  else if (toStart) list.unshift(id);
  else if (after) { const i = list.indexOf(after); list.splice(i < 0 ? list.length : i + 1, 0, id); }
  else list.push(id);
}
const listTarget = (parentId, table) => table === 'space' ? ['space', ['pages']] : ['block', ['content']];
function listAddOp(table, parentId, urlPath, id, { after, before, basa: toStart } = {}) {
  if (before) return op.listBefore(table, parentId, urlPath, id, before);
  if (toStart) return op.listBefore(table, parentId, urlPath, id);
  return op.listAfter(table, parentId, urlPath, id, after);
}

export function createBlockOps(parentId, { type = 'text', rt = [], format = {}, placeInfo: position = {}, parentTable = 'block', id = newId(), extras: extra = {}, property = {} } = {}) {
  const properties = { title: rt, ...property };
  const b = {
    id, type: type, properties, content: [], format, parent_id: parentId, parent_table: parentTable,
    alive: true, moved_to_trash: false, space_id: appState.spaceId, discussions: [], view_ids: [],
    created_time: now(), last_edited_time: now(), ...extra,
  };
  B[id] = b;
  const list = parentTable === 'space' ? appState.space.pages : (B[parentId].content ||= []);
  addToList(list, id, position);
  const [table, urlPath] = listTarget(parentId, parentTable);
  return {
    id,
    ops: [
      op.set('block', id, [], { type: type, properties: clone(properties), format: clone(format), content: [], parent_id: parentId, parent_table: parentTable, ...extra }),
      listAddOp(table, parentId, urlPath, id, position),
    ],
  };
}

export function deleteBlockOps(id) {
  const y = listPlace(id);
  removeFromList(y.list, id);
  B[id].alive = false;
  return [op.listRemove(y.table, y.id, y.path, id), op.set('block', id, ['alive'], 0), ...clearColumnOps(y.id)];
}

export function trashMoveOps(id) {
  B[id].moved_to_trash = true;
  return [op.set('block', id, ['moved_to_trash'], 1), op.set('block', id, ['trashed_time'], now())];
}

export function moveOps(id, targetId, targetTable = 'block', position = {}) {
  const b = B[id];
  const old = listPlace(id);
  const ops = [op.listRemove(old.table, old.id, old.path, id)];
  removeFromList(old.list, id);
  if (b.parent_id !== targetId) ops.push(op.set('block', id, ['parent_id'], targetId));
  if ((b.parent_table || 'block') !== targetTable) ops.push(op.set('block', id, ['parent_table'], targetTable));
  b.parent_id = targetId;
  b.parent_table = targetTable;
  const list = targetTable === 'space' ? appState.space.pages : (B[targetId].content ||= []);
  addToList(list, id, position);
  const [table, urlPath] = listTarget(targetId, targetTable);
  ops.push(listAddOp(table, targetId, urlPath, id, position));
  ops.push(...clearColumnOps(old.id));
  return ops;
}

// Remove the empty column; if only one column remains, resolve the column layout.
function clearColumnOps(parentId) {
  const column = B[parentId];
  if (!column || column.type !== 'column' || live(column.content).length) return [];
  const ops = [];
  const list = B[column.parent_id];
  if (!list) return ops;
  removeFromList(list.content, column.id);
  column.alive = false;
  ops.push(op.listRemove('block', list.id, ['content'], column.id), op.set('block', column.id, ['alive'], 0));
  const remaining = live(list.content);
  if (remaining.length <= 1) {
    let lastItem = list.id;
    if (remaining.length === 1) {
      for (const c of [...live(B[remaining[0]].content)]) {
        ops.push(...moveOps(c, list.parent_id, list.parent_table || 'block', { after: lastItem }));
        lastItem = c;
      }
      B[remaining[0]].alive = false;
      ops.push(op.set('block', remaining[0], ['alive'], 0));
    }
    const y = listPlace(list.id);
    removeFromList(y.list, list.id);
    list.alive = false;
    ops.push(op.listRemove(y.table, y.id, y.path, list.id), op.set('block', list.id, ['alive'], 0));
  }
  return ops;
}

const live = ids => (ids || []).filter(i => B[i] && B[i].alive !== false && !B[i].moved_to_trash);

export async function loadPage(id) {
  const v = await request('/page/' + id + '?visit=0');
  storeLocal(v.bloklar);
  return v;
}

// Deep copy (page duplication, creating from template, block duplication).
export async function copyOps(id, targetId, targetTable, position, { template = false } = {}) {
  const ops = [];
  async function copy(oldId, parent, table, k) {
    const e = B[oldId];
    if (!e || e.alive === false || e.moved_to_trash) return null;
    const extra = {};
    let laterOn = null;
    if (e.collection_id && (e.type === 'collection_view' || e.type === 'collection_view_page')) {
      const ready = await prepareDbCopy(e);
      laterOn = ready._after;
      extra.collection_id = ready.collection_id;
      extra.view_ids = ready.view_ids;
    }
    const format = clone(e.format || {});
    const r = createBlockOps(parent, {
      type: e.type, rt: clone(e.properties?.title || []), format, parentTable: table, placeInfo: k, extras: extra,
      property: Object.fromEntries(Object.entries(e.properties || {}).filter(([a]) => a !== 'title').map(([a, v]) => [a, clone(v)])),
    });
    ops.push(...r.ops, ...(laterOn ? laterOn(r.id) : []));
    let lastItem = null;
    for (const c of live(e.content)) {
      const y = await copy(c, r.id, 'block', lastItem ? { after: lastItem } : {});
      if (y) lastItem = y;
    }
    return r.id;
  }
  const newItem = await copy(id, targetId, targetTable, position);
  if (template && B[newItem]) B[newItem].is_template = false;
  return { id: newItem, ops };
}

async function prepareDbCopy(e) {
  const views = [];
  let schemaDef = {}, label = '';
  for (const g of e.view_ids || []) {
    try {
      const v = await request(`/collection/${e.collection_id}/view/${g}`);
      schemaDef = v.collection.schema; label = v.collection.name;
      views.push(v.view);
    } catch { /* deleted view */ }
  }
  const newCollectionKey = newId();
  const newViews = views.map(() => newId());
  return {
    collection_id: newCollectionKey,
    view_ids: newViews,
    _after: blockId => [
      op.set('collection', newCollectionKey, [], { name: label, schema: schemaDef, parent_id: blockId, parent_table: 'block' }),
      ...views.map((g, i) => op.set('collection_view', newViews[i], [], {
        type: g.type, name: g.name, format: g.format, query2: g.query2, parent_id: blockId, parent_table: 'block',
      })),
    ],
  };
}

// markdown -> block list

export function mdRowInner(s) {
  const out = [];
  const re = /(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(`([^`]+)`)|(\*([^*]+)\*)|(_([^_]+)_)|(\[\[([^\]]+)\]\])|(\[([^\]]+)\]\(([^)\s]+)\))/g;
  let lastItem = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > lastItem) out.push([s.slice(lastItem, m.index)]);
    if (m[1]) out.push([m[2], [['b']]]);
    else if (m[3]) out.push([m[4], [['s']]]);
    else if (m[5]) out.push([m[6], [['c']]]);
    else if (m[7]) out.push([m[8], [['i']]]);
    else if (m[9]) out.push([m[10], [['i']]]);
    else if (m[11]) {
      const label = m[12].split('|')[0].trim().toLocaleLowerCase('tr');
      const found = [...appState.pages.values()].find(p => p.title.toLocaleLowerCase('tr') === label);
      out.push(found ? ['‣', [['p', found.id]]] : [m[12]]);
    } else if (m[13]) out.push([m[14], [['a', m[15]]]]);
    lastItem = re.lastIndex;
  }
  if (lastItem < s.length) out.push([s.slice(lastItem)]);
  return rtMerge(out);
}

export function mdBlocks(text) {
  const out = [];
  let codeText = null;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    if (codeText) {
      if (/^\s*```/.test(raw)) { out.push({ type: 'code', rt: [[codeText.rows.join('\n')]], format: { code_language: codeText.language || 'plain' }, nestLevel: 0 }); codeText = null; }
      else codeText.rows.push(raw);
      continue;
    }
    const km = /^\s*```(\w*)/.exec(raw);
    if (km) { codeText = { language: km[1], rows: [] }; continue; }
    if (!raw.trim()) continue;
    const indent = Math.floor(raw.match(/^\s*/)[0].replace(/\t/g, '  ').length / 2);
    const t = raw.trim();
    let m;
    const add = (type, rt, format = {}) => out.push({ type, rt, format, nestLevel: indent });
    if ((m = /^(#{1,4})\s+(.*)/.exec(t))) add('heading' + m[1].length, mdRowInner(m[2]));
    else if ((m = /^[-*+]\s+\[( |x|X)\]\s*(.*)/.exec(t))) add('todo', mdRowInner(m[2]), { checked: m[1] !== ' ' });
    else if ((m = /^[-*+]\s+(.*)/.exec(t))) add('bulleted_list', mdRowInner(m[1]));
    else if ((m = /^\d+[.)]\s+(.*)/.exec(t))) add('numbered_list', mdRowInner(m[1]));
    else if ((m = /^>\s?(.*)/.exec(t))) add('quote', mdRowInner(m[1]));
    else if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) add('divider', []);
    else if ((m = /^!\[([^\]]*)\]\(([^)\s]+)\)/.exec(t))) add('image', m[1] ? [[m[1]]] : [], { display_source: m[2] });
    else if ((m = /^\$\$(.+)\$\$$/.exec(t))) add('equation', [[m[1]]]);
    else add('text', mdRowInner(t));
  }
  if (codeText) out.push({ type: 'code', rt: [[codeText.rows.join('\n')]], format: { code_language: codeText.language || 'plain' }, nestLevel: 0 });
  return out;
}

// Adds the block list to the parent; places it inside based on the indent.
export function blocksAddOps(parentId, position, list) {
  const ops = [];
  const stack = [{ parent: parentId, last_time: null, nestLevel: -1, first: true }];
  const idleIds = [];
  for (const o of list) {
    while (stack.length > 1 && o.nestLevel <= stack[stack.length - 1].nestLevel) stack.pop();
    const headerBar = stack[stack.length - 1];
    const k = headerBar.first && headerBar.parent === parentId ? position : (headerBar.last_time ? { after: headerBar.last_time } : {});
    const r = createBlockOps(headerBar.parent, { type: o.type, rt: o.rt, format: o.format || {}, placeInfo: k, property: o.property || {} });
    ops.push(...r.ops);
    idleIds.push(r.id);
    headerBar.last_time = r.id;
    if (headerBar.parent === parentId) { headerBar.first = false; }
    if (CAN_HAVE_CHILDREN.has(o.type) || o.type === 'table') stack.push({ parent: r.id, last_time: null, nestLevel: o.nestLevel, first: false });
  }
  return { ops, idler: idleIds };
}

export function pageMarkdown(id, depth = 0) {
  const b = B[id];
  if (!b) return '';
  const rows = [];
  const write = (cid, d) => {
    const c = B[cid];
    if (!c || c.alive === false) return;
    const t = rtText(c.properties?.title);
    const g = '  '.repeat(d);
    const s = {
      heading1: `# ${t}`, heading2: `## ${t}`, heading3: `### ${t}`, heading4: `#### ${t}`, bulleted_list: `${g}- ${t}`,
      numbered_list: `${g}1. ${t}`, todo: `${g}- [${c.format?.checked ? 'x' : ' '}] ${t}`, quote: `> ${t}`,
      divider: '---', code: '```' + (c.format?.code_language || '') + '\n' + t + '\n```', toggle: `${g}- ${t}`,
      callout: `> ${c.format?.page_icon || '💡'} ${t}`, equation: `$$${t}$$`, page: `[${t}]`, alias: `[↗ ${c.format?.alias_pointer?.id ? pageName(c.format.alias_pointer.id).title : ''}]`,
      image: `![${t}](${c.format?.display_source || ''})`,
    }[c.type] ?? (g + t);
    rows.push(s);
    if (c.type !== 'page') live(c.content).forEach(x => write(x, LIST_TYPES.has(c.type) ? d + 1 : d));
  };
  live(b.content).forEach(x => write(x, depth));
  return rows.join('\n');
}

const toggleOpen = id => localStorage.getItem('toggle:' + id) === '1';
const textWrite = (m, rt) => { m.innerHTML = rtHtml(rt) + (rtText(rt).endsWith('\n') ? '<br>' : ''); m.classList.toggle('empty', !rtLength(rt)); };
const roman = n => ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'][(n - 1) % 10];
const letter = n => String.fromCharCode(96 + ((n - 1) % 26) + 1);
const youtube = u => { const m = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{6,})/.exec(u || ''); return m ? `https://www.youtube.com/embed/${m[1]}` : null; };
const sizeWrite = n => !n ? '' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB';

export function coverStyle(k) {
  if (!k) return '';
  if (k.startsWith('grad:')) return '';
  if (k.startsWith('color:')) return '';
  return `background-image:url("${encodeURI(k)}")`;
}
export const coverClass = k => k && (k.startsWith('grad:') ? 'cover-grad' + k.slice(5) : k.startsWith('color:') ? 'cover-color-' + k.slice(5) : '');

export async function fileLoad(file) {
  const form = new FormData();
  form.append('file', file);
  return request('/upload', { method: 'POST', form });
}

// Page
export class Page {
  constructor(holder, { peek = false } = {}) {
    this.shell = holder;
    this.peek = peek;
    this.rootId = null;
    this.data = null;
    this.selected = [];
    this.databases = new Map();
    this.slash = null;
    this.mentionMenu = null;
    this.openMenu = null;
    const d = (label, f) => holder.addEventListener(label, f.bind(this));
    d('keydown', this.pressedKey);
    d('input', this.inputValue);
    d('paste', this.paste);
    d('click', this.click);
    d('focusin', this.focusEntered);
    d('focusout', this.focusLeft);
    d('mousedown', this.mouseDown);
    d('dragstart', this.dragBegin);
    d('dragover', this.dragOver);
    d('drop', this.drop);
    d('dragend', this.dragEnd);
    d('contextmenu', this.rightClick);
    document.addEventListener('selectionchange', () => this.selectionChange());
    event.addEventListener('title', e => this.titleYansit(e.detail));
  }

  get root() { return B[this.rootId]; }
  get locked() { return !!this.root?.format?.block_locked; }

  async openIt(id, { blockId } = {}) {
    this.menuClose();
    this.toolClose();
    const v = await request('/page/' + id);
    storeLocal(v.bloklar);
    this.rootId = v.root;
    this.data = v;
    this.selected = [];
    this.drawAll();
    if (blockId) this.goToBlock(blockId);
    return v;
  }

  async refresh() {
    if (!this.rootId) return;
    const scroll = this.shell.scrollTop;
    const focusRing = document.activeElement?.closest?.('.text[data-id]');
    const focusInfo = focusRing && this.shell.contains(focusRing) ? { id: focusRing.dataset.id, c: getCaret(focusRing) } : null;
    try { await this.openIt(this.rootId); } catch { return; }
    this.shell.scrollTop = scroll;
    if (focusInfo) this.focusTo(focusInfo.id, focusInfo.c ?? 'last_time');
  }

  // drawing
  drawAll() {
    const b = this.root;
    const f = b.format || {};
    this.shell.innerHTML = '';
    this.databases.clear();
    const page = h('div', {
      class: 'page' + (f.page_full_width ? ' wide' : '') + (f.page_small_text ? ' small' : '') +
        ' font-' + (f.page_font || 'default') + (this.locked ? ' locked' : '') + (this.peek ? ' peek-page' : ''),
    });
    if (f.page_cover) page.append(this.coverDraw(f));
    const pageBody = h('div', { class: 'page-body' });
    if (f.page_icon) {
      pageBody.append(h('div', { class: 'page-icon' + (f.page_cover ? ' with-cover' : ''), text: f.page_icon, onclick: e => this.iconChange(e.currentTarget) }));
    }
    if (!this.locked) {
      pageBody.append(h('div', { class: 'title-tool' },
        !f.page_icon && h('button', { text: '😀 Add icon', onclick: e => this.iconChange(e.currentTarget) }),
        !f.page_cover && h('button', { text: '🖼 Add cover', onclick: () => this.formatWrite('page_cover', COVERS[Math.floor(Math.random() * 6)]) }),
        h('button', { text: '💬 Add comment', onclick: () => emit('comment-start', { blockId: this.rootId }) })));
    }
    const title = h('h1', {
      class: 'page-title text', contenteditable: this.locked ? 'false' : 'true', spellcheck: 'true',
      'data-ph': 'Untitled', dataset: { id: b.id, title: '1' },
    });
    textWrite(title, b.properties?.title);
    if (b.is_template && this.data.row) {
      pageBody.append(h('div', { class: 'template-banner' },
        h('span', { text: '📋' }),
        h('span', { text: `You are editing the template for "${this.data.row.collection.name || 'Database'}". ` }),
        h('span', { class: 'muted', text: 'Use {{today}} and {{time}} in the title; they become the creation date and time of each record.' })));
    }
    pageBody.append(title);
    if (this.data.row) pageBody.append(rowProperties(this.data.row, b.id, () => this.refresh()));
    this.backlinkContainer = h('div', { class: 'back-links' });
    this.commentContainer = h('div', { class: 'page-comments' });
    pageBody.append(this.backlinkContainer, this.commentContainer);

    if (b.type === 'collection_view_page') {
      const holder = h('div', { class: 'db-full' });
      pageBody.append(holder);
      this.dbSetup(holder, b.id, true);
    } else {
      const blocks = h('div', { class: 'blocks', dataset: { parent: b.id } });
      this.fillChildren(blocks, b.id, 0);
      pageBody.append(blocks);
      if (!live(b.content).length && !this.locked) pageBody.append(h('div', { class: 'empty-hint', text: 'Press / to add a block', onclick: () => this.clickLast() }));
      pageBody.append(h('div', { class: 'page-end', onclick: () => this.clickLast() }));
    }
    page.append(pageBody);
    this.shell.append(page);
    this.backlinks();
    emit('page-drawn', { page: this });
  }

  coverDraw(f) {
    const k = h('div', { class: 'cover ' + coverClass(f.page_cover), style: coverStyle(f.page_cover) });
    if (f.page_cover_position !== undefined) k.style.backgroundPositionY = (f.page_cover_position * 100) + '%';
    if (!this.locked) {
      k.append(h('div', { class: 'cover-tool' },
        h('button', { text: 'Change cover', onclick: e => this.coverSelect(e.currentTarget) }),
        !f.page_cover.startsWith('grad:') && !f.page_cover.startsWith('color:') ? h('button', { text: 'Reposition', onclick: e => this.coverPosition(k, e.currentTarget) }) : null,
        h('button', { text: 'Remove', onclick: () => this.formatWrite('page_cover', null) })));
    }
    return k;
  }

  coverSelect(target) {
    const gridEl = h('div', { class: 'cover-grid' });
    const choice = v => { p.close(); this.formatWrite('page_cover', v); };
    for (const k of COVERS) gridEl.append(h('button', { class: 'cover-sample ' + coverClass(k), onclick: () => choice(k) }));
    const file = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' } });
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      try { const r = await fileLoad(file.files[0]); choice(r.url); } catch (e) { notify(e.message, 'error'); }
    });
    const url = h('input', { class: 'input', placeholder: 'Paste image link...' });
    url.addEventListener('keydown', e => { if (e.key === 'Enter' && url.value.trim()) choice(url.value.trim()); });
    const p = popover(target, h('div', { class: 'cover-picker' },
      h('div', { class: 'menu-title', text: 'Colors and gradients' }), gridEl,
      h('div', { class: 'menu-title', text: 'Upload or link' }),
      h('div', { class: 'row' }, h('button', { class: 'button', text: 'Choose file...', onclick: () => file.click() }), file), url),
    { width: 380 });
  }

  coverPosition(coverImage, buttonEl) {
    buttonEl.textContent = 'Drop to save';
    coverImage.classList.add('positioning');
    let rangeStart = null, cellValue = this.root.format.page_cover_position ?? 0.5;
    const down = e => { rangeStart = { y: e.clientY, d: cellValue }; e.preventDefault(); };
    const move = e => {
      if (!rangeStart) return;
      cellValue = Math.max(0, Math.min(1, rangeStart.d - (e.clientY - rangeStart.y) / 300));
      coverImage.style.backgroundPositionY = (cellValue * 100) + '%';
    };
    const up = () => {
      if (!rangeStart) return;
      rangeStart = null;
      coverImage.removeEventListener('mousedown', down);
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', up);
      this.formatWrite('page_cover_position', cellValue);
    };
    coverImage.addEventListener('mousedown', down);
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  }

  async iconChange(target) {
    const e = await pickEmoji(target);
    if (e === undefined) return;
    this.formatWrite('page_icon', e);
  }

  formatWrite(keyName, cellValue, id = this.rootId) {
    const b = B[id];
    b.format ||= {};
    if (cellValue === null) delete b.format[keyName]; else b.format[keyName] = cellValue;
    tx([op.set('block', id, ['format', keyName], cellValue)]);
    if (id === this.rootId) { this.drawAll(); emit('tree', null); }
    else this.refreshBlock(id);
  }

  // Drawing block: freehand strokes, format.drawing = { yukseklik, strokes: [{ r, k, n: [[x,y],...] }] }
  // Coordinates are stored on a 0..1000 horizontal scale so the drawing stays intact when the width changes.
  drawingDraw(b) {
    const id = b.id;
    const data = () => B[id].format?.drawing || { height: 320, strokes: [] };
    const canvas = h('canvas', { class: 'drawing-canvas' });
    const colors = ['currentColor', '#e03e3e', '#0b6e99', '#0f7b6c', '#d9730d', '#6940a5'];
    let colorValue = colors[0], thickness = 3, eraser = false, active = null;
    const tool = h('div', { class: 'drawing-tool', contenteditable: 'false' });
    const save = () => tx([op.set('block', id, ['format', 'drawing'], data())]);
    const write = d => { B[id].format = { ...B[id].format, drawing: d }; };
    const draw = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = devicePixelRatio || 1;
      const d = data();
      canvas.width = Math.max(1, r.width * dpr); canvas.height = d.height * dpr;
      canvas.style.height = d.height + 'px';
      const c = canvas.getContext('2d');
      c.scale(dpr, dpr);
      c.lineCap = 'round'; c.lineJoin = 'round';
      const scaleVal = r.width / 1000;
      const text = getComputedStyle(canvas).color;
      for (const s of d.strokes) {
        c.strokeStyle = s.r === 'currentColor' ? text : s.r;
        c.lineWidth = s.k;
        c.beginPath();
        s.n.forEach(([x, y], i) => (i ? c.lineTo(x * scaleVal, y) : c.moveTo(x * scaleVal, y)));
        if (s.n.length === 1) c.lineTo(s.n[0][0] * scaleVal + 0.01, s.n[0][1]);
        c.stroke();
      }
    };
    const point = e => { const r = canvas.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * 1000), Math.round(e.clientY - r.top)]; };
    if (!this.locked) {
      canvas.addEventListener('pointerdown', e => {
        e.preventDefault();
        canvas.setPointerCapture(e.pointerId);
        const d = structuredClone(data());
        if (eraser) {
          const [x, y] = point(e);
          const earlier = d.strokes.length;
          d.strokes = d.strokes.filter(s => !s.n.some(([a, b2]) => Math.abs(a - x) < 14 && Math.abs(b2 - y) < 10));
          if (d.strokes.length !== earlier) { write(d); draw(); save(); }
          return;
        }
        active = { r: colorValue, k: thickness, n: [point(e)] };
        d.strokes.push(active);
        write(d);
        draw();
      });
      canvas.addEventListener('pointermove', e => {
        if (!active) return;
        const p = point(e), lastItem = active.n[active.n.length - 1];
        if (Math.abs(p[0] - lastItem[0]) + Math.abs(p[1] - lastItem[1]) < 2) return;
        active.n.push(p);
        draw();
      });
      const finish = () => { if (!active) return; active = null; save(); };
      canvas.addEventListener('pointerup', finish);
      canvas.addEventListener('pointercancel', finish);
      const selectable = (el, f) => { el.addEventListener('click', e => { e.stopPropagation(); f(); tool.querySelectorAll('.selected').forEach(x => x.classList.remove('selected')); el.classList.add('selected'); }); return el; };
      tool.append(
        ...colors.map((r, i) => selectable(h('button', { class: 'drawing-color' + (i ? '' : ' selected'), title: 'Pen', style: { background: r === 'currentColor' ? 'var(--text)' : r } }), () => { colorValue = r; eraser = false; })),
        h('span', { class: 'drawing-separator' }),
        ...[[2, 'Thin'], [4, 'Medium'], [8, 'Bold']].map(([k, label]) => h('button', { class: 'drawing-thickness', title: label, onclick: e => { e.stopPropagation(); thickness = k; tool.querySelectorAll('.drawing-thickness').forEach(x => x.classList.toggle('active', x === e.currentTarget)); } }, h('span', { style: { height: k + 'px' } }))),
        h('span', { class: 'drawing-separator' }),
        selectable(h('button', { class: 'drawing-button', text: 'Erase', title: 'Click a stroke to erase it' }), () => { eraser = true; }),
        h('button', { class: 'drawing-button', text: 'Back', title: 'Undo last stroke', onclick: e => { e.stopPropagation(); const d = structuredClone(data()); d.strokes.pop(); write(d); draw(); save(); } }),
        h('button', { class: 'drawing-button', text: 'Clear', onclick: e => { e.stopPropagation(); const d = { ...data(), strokes: [] }; write(d); draw(); save(); } }),
        h('span', { class: 'gap' }),
        h('button', { class: 'drawing-button', text: '↕ Height', title: 'Extend / shorten the canvas', onclick: e => { e.stopPropagation(); const d = structuredClone(data()); d.height = d.height >= 640 ? 200 : d.height + 140; write(d); draw(); save(); } }),
        h('button', { class: 'drawing-button', text: 'PNG', title: 'Download as image', onclick: e => { e.stopPropagation(); const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = 'drawing.png'; a.click(); } }));
      tool.querySelector('.drawing-thickness:nth-of-type(2)')?.classList.add('active');
    }
    const holder = h('div', { class: 'drawing', contenteditable: 'false' }, canvas, this.locked ? null : tool);
    requestAnimationFrame(draw);
    new ResizeObserver(() => draw()).observe(canvas);
    return holder;
  }

  emptyPageSuggestion() {
    const holder = h('div', { class: 'empty-suggestion' }, h('span', { class: 'muted', text: 'Start with an empty page, or:' }));
    const add = (icon, label, f) => holder.append(h('button', { class: 'suggestion', onclick: f }, h('span', { text: icon }), label));
    add('▤', 'Table', () => this.pageDbCreate('table'));
    add('▥', 'Board', () => this.pageDbCreate('board'));
    add('📅', 'Calendar', () => this.pageDbCreate('calendar'));
    add('☰', 'List', () => this.pageDbCreate('list'));
    add('📋', 'From template', e => emit('pick-template', { target: e.currentTarget, pageId: this.rootId }));
    add('📥', 'Import content', () => emit('import-content', { pageId: this.rootId }));
    return holder;
  }

  async pageDbCreate(type) {
    const id = this.rootId;
    const r = dbCreateOps(id, type, titleText(this.root) || 'Database');
    B[id].type = 'collection_view_page';
    await tx([op.set('block', id, ['type'], 'collection_view_page'), ...r.ops]);
    emit('tree', null);
    this.openIt(id);
  }

  fillChildren(holder, parentId, depth) {
    let no = 0;
    for (const id of live(B[parentId]?.content)) {
      no = B[id].type === 'numbered_list' ? no + 1 : 0;
      holder.append(this.blockDraw(id, no, depth));
    }
  }

  textEl(b, class_name = '') {
    const m = h('div', {
      class: 'text ' + class_name, contenteditable: this.locked ? 'false' : 'true', spellcheck: 'true',
      'data-ph': PLACEHOLDER[b.type] || '', dataset: { id: b.id },
    });
    textWrite(m, b.properties?.title);
    return m;
  }

  blockDraw(id, no = 0, depth = 0) {
    const b = B[id];
    const f = b.format || {};
    const t = b.type;
    const colorClass = f.block_color ? ' color-' + f.block_color : '';
    const el = h('div', { class: `block type-${t}${colorClass}` + (this.selected.includes(id) ? ' selected' : ''), dataset: { id } });
    if (!this.locked) {
      el.append(h('div', { class: 'block-handle', contenteditable: 'false' },
        h('button', { class: 'hold-add', title: 'Click: add a block below', text: '+' }),
        h('button', { class: 'hold', draggable: 'true', title: 'Drag: move\nClick: menu', text: '⋮⋮' })));
    }
    const inner = h('div', { class: 'block-inner' });
    el.append(inner);
    switch (t) {
      case 'text': case 'quote': inner.append(this.textEl(b)); break;
      case 'heading1': case 'heading2': case 'heading3': case 'heading4':
        if (f.toggleable) inner.append(h('button', { class: 'toggle-arrow title-arrow' + (toggleOpen(id) ? ' open' : ''), contenteditable: 'false', text: '▸' }));
        inner.append(this.textEl(b, 'h' + t.slice(-1)));
        break;
      case 'bulleted_list': inner.append(h('span', { class: 'mark', contenteditable: 'false', text: ['•', '◦', '▪'][depth % 3] }), this.textEl(b)); break;
      case 'numbered_list': inner.append(h('span', { class: 'mark', contenteditable: 'false', text: (depth % 3 === 0 ? no : depth % 3 === 1 ? letter(no) : roman(no)) + '.' }), this.textEl(b)); break;
      case 'todo': {
        const checkboxEl = h('input', { type: 'checkbox', class: 'todo-box', tabindex: '-1' });
        checkboxEl.checked = !!f.checked;
        if (this.locked) checkboxEl.disabled = true;
        inner.append(checkboxEl, this.textEl(b));
        if (f.checked) el.classList.add('marked');
        break;
      }
      case 'toggle': inner.append(h('button', { class: 'toggle-arrow' + (toggleOpen(id) ? ' open' : ''), contenteditable: 'false', text: '▸' }), this.textEl(b)); break;
      case 'callout': {
        if (!f.block_color) el.classList.add('color-gray_background');
        inner.append(h('button', { class: 'callout-icon', contenteditable: 'false', text: f.page_icon || '💡' }), this.textEl(b));
        break;
      }
      case 'code': inner.append(this.kodDraw(b)); break;
      case 'divider': inner.append(h('hr')); break;
      case 'drawing': inner.append(this.drawingDraw(b)); break;
      case 'equation': {
        const tex = rtText(b.properties?.title);
        inner.append(h('div', { class: 'equation' + (tex ? '' : ' empty-media'), html: tex ? texMathml(tex, true) : '∑ Click to add a TeX equation' }));
        break;
      }
      case 'image': case 'video': case 'file': case 'bookmark': case 'embed': case 'audio': case 'pdf': case 'link': inner.append(this.mediaDraw(b)); break;
      case 'transclusion_container': case 'transclusion_reference': {
        const source = t === 'transclusion_container' ? id : f.transclusion_reference_pointer?.id;
        el.classList.add('synced');
        inner.append(this.syncTitle(b, source));
        if (t === 'transclusion_reference') {
          el.dataset.sync = source || '';
          const c = h('div', { class: 'children synced-body', dataset: { parent: source || '' } });
          if (!source) c.append(h('div', { class: 'muted', text: 'Empty synced block.' }));
          else if (!B[source]) {
            c.append(h('div', { class: 'muted', text: 'Loading synced block...' }));
            loadPage(source).then(() => this.refreshBlock(id)).catch(() => { c.innerHTML = ''; c.append(h('div', { class: 'muted', text: 'Original synced block not found or deleted.' })); });
          } else if (B[source].alive === false || B[source].moved_to_trash) c.append(h('div', { class: 'muted', text: 'Original synced block was deleted.' }));
          else this.fillChildren(c, source, 0);
          el.append(c);
        }
        break;
      }
      case 'tab': inner.append(this.tabDraw(b)); break;
      case 'button': inner.append(this.buttonDrawFn(b)); break;
      case 'table': inner.append(this.tableDraw(b)); break;
      case 'column_list': {
        const columns = h('div', { class: 'columns' });
        for (const cid of live(b.content)) {
          const s = h('div', { class: 'column', dataset: { id: cid }, style: { flex: String(B[cid].format?.column_ratio || 1) } });
          const c = h('div', { class: 'children', dataset: { parent: cid } });
          this.fillChildren(c, cid, 0);
          s.append(c);
          columns.append(s);
        }
        inner.append(columns);
        break;
      }
      case 'table_of_contents': inner.append(this.toc()); break;
      case 'breadcrumb': inner.append(h('div', { class: 'block-path' }, ...this.pathParts())); break;
      case 'alias': {
        const target = f.alias_pointer?.id;
        const s = target ? pageName(target) : { title: 'Empty link', icon: null };
        inner.append(h('div', { class: 'page-badge connection-block', dataset: target ? { go: target } : {}, title: 'Link to page' },
          h('span', { class: 'page-badge-icon', text: s.icon || '📄' }),
          h('span', { class: 'page-badge-name', text: s.title || 'Untitled' }),
          h('span', { class: 'connection-ok', text: '↗' })));
        break;
      }
      case 'page': case 'collection_view_page': {
        const s = pageName(id);
        inner.append(h('div', { class: 'page-badge', dataset: { go: id } },
          h('span', { class: 'page-badge-icon', text: s.icon || (t === 'page' ? '📄' : '🗃') }),
          h('span', { class: 'page-badge-name', text: titleText(b) || 'Untitled' })));
        break;
      }
      case 'collection_view': {
        const holder = h('div', { class: 'db-row-tool' });
        inner.append(holder);
        this.dbSetup(holder, id, false);
        break;
      }
      default: inner.append(this.textEl(b));
    }
    if (CAN_HAVE_CHILDREN.has(t) && t !== 'column') {
      const c = h('div', { class: 'children', dataset: { parent: id } });
      if ((t === 'toggle' || f.toggleable) && !toggleOpen(id)) c.hidden = true;
      if (t === 'transclusion_container' && !live(b.content).length && !this.locked) {
        c.append(h('div', { class: 'toggle-empty', text: 'Empty synced block. Click to write.', onclick: () => this.insideAdd(id) }));
      }
      this.fillChildren(c, id, depth + 1);
      if ((t === 'toggle' || (f.toggleable && toggleOpen(id))) && !live(b.content).length && !this.locked) {
        c.append(h('div', { class: 'toggle-empty', text: 'Empty: opens the list. Click to add an item inside the block.', onclick: () => this.insideAdd(id) }));
      }
      el.append(c);
    }
    if ((b.discussions || []).length) {
      el.append(h('button', { class: 'comment-rozet', contenteditable: 'false', text: '💬 ' + b.discussions.length, onclick: () => emit('open-comments', { blockId: id }) }));
    }
    return el;
  }

  kodDraw(b) {
    const f = b.format || {};
    const language = f.code_language || 'plain';
    const selection = h('select', { class: 'code-language', disabled: this.locked });
    if (!CODE_LANGUAGES.includes(language)) selection.append(h('option', { value: language, text: codeLangName(language), selected: true }));
    for (const d of CODE_LANGUAGES) selection.append(h('option', { value: d, text: codeLangName(d), selected: d === language }));
    selection.addEventListener('change', () => this.formatWrite('code_language', selection.value, b.id));
    const pre = h('pre', { class: 'text code' + (f.code_wrap === false ? ' nowrap' : ''), contenteditable: this.locked ? 'false' : 'true', spellcheck: 'false', dataset: { id: b.id, language } });
    const text = rtText(b.properties?.title);
    pre.innerHTML = highlightCode(text, language) + (text.endsWith('\n') ? '<br>' : '');
    if (!text) pre.classList.add('empty');
    return h('div', { class: 'code-holder' },
      h('div', { class: 'code-top', contenteditable: 'false' }, selection,
        h('button', { class: 'small-button', text: 'Copy', onclick: () => copyToClipboard(rtText(B[b.id].properties?.title)) }),
        h('button', { class: 'small-button', text: f.code_wrap === false ? 'Wrap' : 'Unwrap', onclick: () => this.formatWrite('code_wrap', f.code_wrap === false, b.id) })),
      pre);
  }

  mediaDraw(b) {
    const f = b.format || {};
    const src = f.display_source;
    const t = b.type;
    if (!src) {
      const names = { image: '🖼 Add image', video: '🎬 Add video', file: '📎 Attach file', bookmark: '🔖 Add bookmark', embed: '🧩 Add embed', audio: '🎵 Add audio', pdf: '📕 Add PDF', link: '🔗 Add link' };
      return h('div', { class: 'empty-media', dataset: { mediaItems: b.id }, text: names[t] });
    }
    if (t === 'link') {
      return h('a', { class: 'link-block', href: safeUrl(src), target: '_blank', rel: 'noopener noreferrer', text: src });
    }
    if (t === 'image') {
      const fig = h('figure', { class: 'image', style: f.block_width ? { width: f.block_width + 'px' } : {} },
        h('img', { src, alt: rtText(b.properties?.title), loading: 'lazy' }),
        !this.locked ? h('span', { class: 'image-size', contenteditable: 'false', dataset: { size: b.id } }) : null);
      const bottomSide = this.textEl(b, 'altyazi');
      bottomSide.dataset.ph = 'Add description';
      return h('div', {}, fig, bottomSide);
    }
    if (t === 'video') {
      const yt = youtube(src);
      return yt ? h('iframe', { class: 'embed video', src: yt, allowfullscreen: true, sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups' })
        : h('video', { class: 'video', src, controls: true });
    }
    if (t === 'audio') {
      return h('div', { class: 'sound-holder' }, h('audio', { class: 'sound', src, controls: true, preload: 'metadata' }),
        f.file_name ? h('small', { class: 'muted', text: f.file_name }) : null);
    }
    if (t === 'pdf') {
      return h('div', { class: 'pdf-holder' }, h('iframe', { class: 'embed pdf', src, loading: 'lazy' }),
        h('a', { class: 'muted small-text', href: src, download: f.file_name || '', text: '⬇ ' + (f.file_name || 'PDF download') }));
    }
    if (t === 'file') {
      return h('a', { class: 'file-card', href: src, download: f.file_name || '' }, h('span', { text: '📎' }),
        h('span', { text: f.file_name || src }), h('small', { class: 'muted', text: sizeWrite(f.file_size) }));
    }
    if (t === 'bookmark') {
      let field = src;
      try { field = new URL(safeUrl(src)).hostname; } catch { }
      // when a bookmark is first drawn, its title, description, cover and icon are fetched from the server
      if (src && !f.bookmark_denendi && !this.locked) setTimeout(() => this.placePreview(b.id), 0);
      const image = u => (u && /^https?:/i.test(u) ? u : null);
      const coverImage = image(f.bookmark_cover), icon = image(f.bookmark_icon);
      const description = rtText(b.properties?.description);
      return h('a', { class: 'bookmark' + (!f.bookmark_denendi && src ? ' loading' : ''), href: safeUrl(src), target: '_blank', rel: 'noopener' },
        h('div', { class: 'bookmark-body' },
          h('div', { class: 'bookmark-title', text: rtText(b.properties?.title) || field }),
          description ? h('div', { class: 'bookmark-description', text: description }) : null,
          h('div', { class: 'bookmark-url' },
            icon ? h('img', { class: 'bookmark-favicon', src: icon, alt: '', referrerpolicy: 'no-referrer', onerror: e => e.target.remove() }) : null,
            h('span', { text: src }))),
        coverImage ? h('div', { class: 'bookmark-cover' }, h('img', { src: coverImage, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: e => e.target.parentNode.remove() }))
          : h('div', { class: 'bookmark-icon', text: '🔗' }));
    }
    const yt = youtube(src);
    return h('iframe', { class: 'embed', src: yt || safeUrl(src), sandbox: 'allow-scripts allow-same-origin allow-popups allow-forms allow-presentation', loading: 'lazy' });
  }

  async placePreview(id) {
    const b = B[id];
    const src = b?.format?.display_source;
    if (!src || b.format.bookmark_denendi || this._onizleniyor?.has(id)) return;
    (this._onizleniyor ||= new Set()).add(id);
    let r = null;
    try { r = await request('/preview', { method: 'POST', body: { url: src } }); } catch { r = null; }
    this._onizleniyor.delete(id);
    if (!B[id] || B[id].format?.display_source !== src) return;
    const ops = [op.set('block', id, ['format', 'bookmark_denendi'], true)];
    b.format = { ...b.format, bookmark_denendi: true };
    if (r && !r.error) {
      if (!rtText(b.properties?.title) && r.title) { b.properties = { ...b.properties, title: [[r.title]] }; ops.push(op.set('block', id, ['properties', 'title'], [[r.title]])); }
      if (r.description) { b.properties = { ...b.properties, description: [[r.description]] }; ops.push(op.set('block', id, ['properties', 'description'], [[r.description]])); }
      for (const [k, v] of [['bookmark_cover', r.cover], ['bookmark_icon', r.icon]]) if (v) { b.format[k] = v; ops.push(op.set('block', id, ['format', k], v)); }
    }
    await tx(ops);
    this.refreshBlock(id);
  }

  mediaSelect(id, target) {
    const b = B[id];
    const lazy = ['image', 'video', 'file', 'audio', 'pdf'].includes(b.type);
    const url = h('input', { class: 'input', placeholder: b.type === 'bookmark' || b.type === 'embed' ? 'https://...' : 'Paste a link...' });
    const save = async (source, addOn = {}) => {
      p.close();
      // when the bookmark address changes, the old preview is removed; the new one is fetched when its card is drawn
      if (b.type === 'bookmark') addOn = { ...addOn, bookmark_denendi: null, bookmark_cover: null, bookmark_icon: null };
      b.format = { ...b.format, display_source: source, ...addOn };
      const ops = [op.set('block', id, ['format', 'display_source'], source)];
      for (const [k, v] of Object.entries(addOn)) ops.push(op.set('block', id, ['format', k], v));
      if (b.type === 'bookmark') {
        b.properties = { ...b.properties, title: [], description: [] };
        ops.push(op.set('block', id, ['properties', 'title'], []), op.set('block', id, ['properties', 'description'], []));
      }
      await tx(ops);
      this.refreshBlock(id);
    };
    url.addEventListener('keydown', e => { if (e.key === 'Enter' && url.value.trim()) save(url.value.trim()); });
    const file = h('input', { type: 'file', style: { display: 'none' }, accept: { image: 'image/*', video: 'video/*', audio: 'audio/*', pdf: 'application/pdf,.pdf' }[b.type] || '' });
    file.addEventListener('change', async () => {
      const d = file.files[0];
      if (!d) return;
      const rule = MEDIA_MIME[b.type];
      if (rule && !rule.test(d.type) && !(b.type === 'pdf' && /\.pdf$/i.test(d.name))) {
        notify(`This block accepts ${MEDIA_LABEL[b.type]} files only`, 'error');
        file.value = '';
        return;
      }
      try { const r = await fileLoad(d); save(r.url, { file_name: r.name, file_size: r.size }); }
      catch (e) { notify(e.message, 'error'); }
    });
    const p = popover(target, h('div', { class: 'media-picker' },
      lazy ? h('button', { class: 'button blue wide', text: 'File upload', onclick: () => file.click() }) : null, file,
      lazy ? h('div', { class: 'muted text-center', text: 'or' }) : null,
      url, h('button', { class: 'button wide', text: 'Add link', onclick: () => url.value.trim() && save(url.value.trim()) })),
    { width: 380 });
    setTimeout(() => url.focus(), 0);
  }

  // simple table
  tableDraw(b) {
    const f = b.format || {};
    const columns = f.table_block_column_order || [];
    const table = h('table', { class: 'simple-table' + (f.table_block_column_header ? ' titled' : '') + (f.table_block_row_header ? ' row-titled' : '') });
    for (const rid of live(b.content)) {
      const row = B[rid];
      const tr = h('tr', { dataset: { id: rid } });
      for (const c of columns) {
        const cellEl = h('div', { class: 'text cell', contenteditable: this.locked ? 'false' : 'true', dataset: { row: rid, column: c, table: b.id } });
        textWrite(cellEl, row.properties?.[c]);
        cellEl.classList.remove('empty');
        tr.append(h('td', {}, cellEl));
      }
      table.append(tr);
    }
    return h('div', { class: 'simple-table-holder' }, h('div', { class: 'table-scroll' }, table),
      !this.locked ? h('button', { class: 'table-add row-add', text: '+', title: 'Add row', onclick: () => this.tableRowAdd(b.id) }) : null,
      !this.locked ? h('button', { class: 'table-add column-add', text: '+', title: 'Add column', onclick: () => this.tableColumnAdd(b.id) }) : null);
  }

  tableRowAdd(tableId, position = {}) {
    const r = createBlockOps(tableId, { type: 'table_row', placeInfo: position });
    tx(r.ops);
    this.refreshBlock(tableId);
    return r.id;
  }

  tableColumnAdd(tableId, laterOn) {
    const b = B[tableId];
    const order = [...(b.format.table_block_column_order || [])];
    const i = laterOn ? order.indexOf(laterOn) + 1 : order.length;
    order.splice(i, 0, shortId());
    this.formatWrite('table_block_column_order', order, tableId);
  }

  tableMenusu(cellEl, x, y) {
    const tableId = cellEl.dataset.table, rid = cellEl.dataset.row, col = cellEl.dataset.column;
    const b = B[tableId];
    menu({ left: x, top: y, bottom: y, right: x }, [
      { name: 'Add row above', icon: '↑', click: () => this.tableRowAdd(tableId, { before: rid }) },
      { name: 'Add row below', icon: '↓', click: () => this.tableRowAdd(tableId, { after: rid }) },
      { name: 'Add column to the right', icon: '→', click: () => this.tableColumnAdd(tableId, col) },
      { splitter: true },
      { name: 'Header row', icon: '▔', selected: !!b.format.table_block_column_header, click: () => this.formatWrite('table_block_column_header', !b.format.table_block_column_header, tableId) },
      { name: 'Header column', icon: '▏', selected: !!b.format.table_block_row_header, click: () => this.formatWrite('table_block_row_header', !b.format.table_block_row_header, tableId) },
      { splitter: true },
      { name: 'Delete row', icon: '🗑', danger: true, click: () => { tx(deleteBlockOps(rid)); this.refreshBlock(tableId); } },
      { name: 'Delete column', icon: '🗑', danger: true, click: () => this.formatWrite('table_block_column_order', b.format.table_block_column_order.filter(c => c !== col), tableId) },
    ]);
  }

  toc() {
    const list = h('div', { class: 'contents' });
    const walk = id => {
      for (const c of live(B[id]?.content)) {
        const b = B[c];
        if (/^heading[123]$/.test(b.type)) {
          list.append(h('a', { class: 'contents-item level' + b.type.slice(-1), text: titleText(b) || 'Untitled heading', dataset: { scroll: c } }));
        }
        if (b.type !== 'page' && b.type !== 'collection_view') walk(c);
      }
    };
    walk(this.rootId);
    if (!list.children.length) list.append(h('div', { class: 'muted', text: 'Add headings to the page to see the table of contents.' }));
    return list;
  }

  pathParts() {
    const piece = [];
    for (const y of this.data?.breadcrumb || []) piece.push(h('a', { text: y.title, dataset: { go: y.id } }), h('span', { text: ' / ' }));
    piece.push(h('span', { text: titleText(this.root) || 'Untitled' }));
    return piece;
  }

  dbSetup(holder, blockId, fullPage) {
    const v = new dataDb(holder, blockId, { tamPage: fullPage, locked: this.locked });
    this.databases.set(blockId, v);
    v.upload();
  }

  // live: another user's change
  // When a change notification arrives, current records are fetched from the server. The focused
  // block is not touched (your text is not overwritten); if the same block is written at the same time, the last save wins.
  async liveUpdate(o) {
    if (!this.rootId || !this.root) return;
    if (o.full) { await this.refresh(); return; }
    for (const [hostId, v] of this.databases) {
      const newCollectionKey = B[hostId]?.collection_id;
      if ((newCollectionKey && o.collections.includes(newCollectionKey)) || o.bloklar.includes(hostId) || (v.g && o.view_list.includes(v.g.id))) v.refreshSilent();
    }
    const thisOne = o.pages.includes(this.rootId);
    const ids = o.bloklar.filter(id => thisOne || B[id]);
    if (!ids.length) return;
    let r;
    try { r = await request('/records', { method: 'POST', body: { ids } }); } catch { return; }
    const focusRing = document.activeElement?.closest?.('.text[data-id]');
    const focusId = focusRing && this.shell.contains(focusRing) ? focusRing.dataset.id : null;
    const cursor = focusId ? getCaret(focusRing) : null;
    const rootOld = B[this.rootId];
    const structural = [], content = [];
    for (const [id, newItem] of Object.entries(r.bloklar)) {
      const old = B[id];
      if (id === focusId && old) { B[id] = { ...newItem, properties: old.properties }; continue; }
      const childChanged = JSON.stringify(old?.content || []) !== JSON.stringify(newItem.content || []);
      B[id] = newItem;
      (childChanged || !old ? structural : content).push(id);
    }
    const rootNode = r.bloklar[this.rootId];
    if (rootNode && JSON.stringify(rootNode.format || {}) !== JSON.stringify(rootOld?.format || {})) { await this.refresh(); return; }
    if (rootNode && this.data?.row && focusId === null) { await this.refresh(); return; }
    if (rootNode && focusId !== this.rootId) {
      const hb = this.shell.querySelector('.page-title');
      if (hb) textWrite(hb, B[this.rootId].properties?.title);
      emit('title', { id: this.rootId, text: titleText(B[this.rootId]) });
    }
    for (const id of structural) id === this.rootId ? this.refreshParent(id) : this.refreshBlock(id);
    for (const id of content) if (id !== this.rootId) this.refreshBlock(id);
    if (focusId && focusId !== this.rootId && !this.shell.contains(document.activeElement)) this.focusTo(focusId, cursor ?? 'last_time');
    for (const id of [...structural, ...content]) {
      const el = this.shell.querySelector(`.block[data-id="${CSS.escape(id)}"]`);
      if (el) { el.classList.add('live-light'); el.dataset.who = o.who || ''; setTimeout(() => el.classList.remove('live-light'), 1600); }
    }
  }

  refreshBlock(id) {
    const old = this.shell.querySelector(`.block[data-id="${CSS.escape(id)}"]`);
    // if the original of a synced block is not on this page, refresh its references; if it is in a tab panel, refresh the tab block
    this.shell.querySelectorAll(`.block[data-sync="${CSS.escape(id)}"]`).forEach(r => r !== old && this.refreshBlock(r.dataset.id));
    if (!old) { if (B[id]?.type === 'tab_panel') this.refreshBlock(B[id].parent_id); return; }
    const b = B[id];
    if (!b || b.alive === false) { old.remove(); return; }
    let no = 0;
    if (b.type === 'numbered_list') {
      const y = live(B[b.parent_id]?.content);
      for (const s of y) { no = B[s].type === 'numbered_list' ? no + 1 : 0; if (s === id) break; }
    }
    old.replaceWith(this.blockDraw(id, no, this.depth(id)));
  }

  depth(id) {
    let d = 0, p = B[id]?.parent_id;
    while (p && p !== this.rootId && B[p] && d < 20) { if (B[p].type !== 'column' && B[p].type !== 'column_list') d++; p = B[p].parent_id; }
    return d;
  }

  refreshParent(parentId) {
    if (parentId === this.rootId) {
      const holder = this.shell.querySelector('.blocks');
      if (!holder) return this.drawAll();
      holder.innerHTML = '';
      this.fillChildren(holder, parentId, 0);
      const suggestion = this.shell.querySelector('.empty-hint, .empty-suggestion');
      if (suggestion && live(this.root.content).length) suggestion.remove();
      // Lets the app re-apply page layouts (meeting note cards) that the rebuilt list just removed.
      emit('blocks-refilled', { page: this });
      return;
    }
    const b = B[parentId];
    if (b && b.type === 'column') return this.refreshBlock(b.parent_id);
    this.refreshBlock(parentId);
  }

  focusTo(id, position = 0) {
    const m = this.shell.querySelector(`.text[data-id="${CSS.escape(id)}"]`);
    if (!m) return;
    m.focus();
    const b = B[id];
    const L = b.type === 'code' ? rtText(b.properties?.title).length : rtLength(m.dataset.title ? this.root.properties?.title : b.properties?.title);
    setCaret(m, position === 'last_time' ? L : Math.min(position, L));
  }

  goToBlock(id) {
    const el = this.shell.querySelector(`.block[data-id="${CSS.escape(id)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: 'center' });
    el.classList.add('glow');
    setTimeout(() => el.classList.remove('glow'), 1600);
  }

  titleYansit({ id }) {
    if (!this.rootId) return;
    this.shell.querySelectorAll(`.page-badge[data-go="${CSS.escape(id)}"] .page-badge-name`).forEach(e => { e.textContent = titleText(B[id]) || 'Untitled'; });
    this.shell.querySelectorAll(`.mention[data-p="${CSS.escape(id)}"] u`).forEach(e => { e.textContent = titleText(B[id]) || 'Untitled'; });
  }

  async backlinks() {
    const id = this.rootId;
    try {
      const list = await request('/backlinks/' + id);
      if (id !== this.rootId || !list.length) return;
      const inner = h('div', { class: 'back-connection-list', hidden: true },
        ...list.map(s => h('a', { class: 'back-connection', dataset: { go: s.id } }, (s.icon || '📄') + ' ' + s.title)));
      this.backlinkContainer.append(h('button', { class: 'small-button', text: `↗ ${list.length} backlink${list.length === 1 ? '' : 's'}`, onclick: () => { inner.hidden = !inner.hidden; } }), inner);
    } catch { /* silent */ }
  }

  // typing
  textSave(id, rt) {
    delayed('t:' + id, op.set('block', id, ['properties', 'title'], rt));
  }

  inputValue(e) {
    const m = e.target.closest?.('.text');
    if (!m || !this.shell.contains(m)) return;
    if (m.dataset.title) return this.titleGirdi(m);
    if (m.classList.contains('cell')) {
      const rid = m.dataset.row, col = m.dataset.column;
      const rt = domRt(m);
      (B[rid].properties ||= {})[col] = rt;
      delayed('h:' + rid + col, op.set('block', rid, ['properties', col], rt));
      return;
    }
    const id = m.dataset.id;
    const b = B[id];
    if (!b) return;
    if (b.type === 'code') {
      const t = m.textContent.replace(/​/g, '');
      b.properties = { ...b.properties, title: t ? [[t]] : [] };
      m.classList.toggle('empty', !t);
      this.textSave(id, b.properties.title);
      return;
    }
    const rt = domRt(m);
    b.properties = { ...b.properties, title: rt };
    m.classList.toggle('empty', !rtLength(rt));
    if (e.inputType === 'insertText' && !e.isComposing) {
      if (this.mdBlock(m, b, e.data)) return;
      if (this.mdRowInner(m, b)) return;
    }
    this.textSave(id, rt);
    this.menuTrack(m, e);
  }

  titleGirdi(m) {
    const rt = domRt(m).filter(p => !(p[1] || []).some(x => ['p', 'd', 'e'].includes(x[0])));
    const b = this.root;
    b.properties = { ...b.properties, title: rt };
    m.classList.toggle('empty', !rtLength(rt));
    const label = rtText(rt);
    delayed('t:' + b.id, op.set('block', b.id, ['properties', 'title'], rt));
    if (b.type === 'collection_view_page' && b.collection_id) delayed('k:' + b.collection_id, op.set('collection', b.collection_id, ['name'], label));
    const s = appState.pages.get(b.id);
    if (s) s.title = label || 'Untitled';
    emit('title', { id: b.id, text: label });
  }

  mdBlock(m, b, data) {
    if (!TEXT_TYPES.has(b.type)) return false;
    const c = getCaret(m);
    const rt = b.properties.title;
    const text = rtText(rt);
    const earlier = text.slice(0, c);
    const RULE = { '#': 'heading1', '##': 'heading2', '###': 'heading3', '####': 'heading4', '-': 'bulleted_list', '*': 'bulleted_list', '+': 'bulleted_list', '1.': 'numbered_list', '[]': 'todo', '[ ]': 'todo', '>': 'toggle', '"': 'quote', '|': 'quote' };
    if (data === ' ' && RULE[earlier.slice(0, -1)] && b.type !== 'code') {
      const type = RULE[earlier.slice(0, -1)];
      if (type === b.type && type !== 'text') return false;
      this.typeChange(b.id, type, { rt: rtSlice(rt, c), cursor: 0 });
      return true;
    }
    if (data === '`' && earlier === '```') {
      this.typeChange(b.id, 'code', { rt: rtSlice(rt, c), cursor: 0 });
      return true;
    }
    if (data === '-' && text === '---') {
      const next = createBlockOps(b.parent_id, { placeInfo: { after: b.id } });
      takePending('t:' + b.id);
      b.type = 'divider'; b.properties.title = [];
      tx([op.set('block', b.id, ['type'], 'divider'), op.set('block', b.id, ['properties', 'title'], []), ...next.ops]);
      this.refreshParent(b.parent_id);
      this.focusTo(next.id, 0);
      return true;
    }
    return false;
  }

  mdRowInner(m, b) {
    const c = getCaret(m);
    if (c === null) return false;
    const rt = b.properties.title;
    const earlier = rtText(rt).slice(0, c);
    const RULE_LIST = [
      [/\*\*([^*\n]+)\*\*$/, 2, ['b']], [/~~([^~\n]+)~~$/, 2, ['s']], [/(?:^|[^*])\*([^*\n]+)\*$/, 1, ['i']],
      [/(?:^|[^_\w])_([^_\n]+)_$/, 1, ['i']], [/`([^`\n]+)`$/, 1, ['c']], [/\$\$([^$\n]+)\$\$$/, 2, 'denklem'],
    ];
    for (const [re, n, marker] of RULE_LIST) {
      const mm = re.exec(earlier);
      if (!mm) continue;
      const inner = mm[1];
      const rangeStart = c - inner.length - 2 * n;
      let newItem;
      let lastItem;
      if (marker === 'denklem') {
        newItem = rtMerge(rtSlice(rt, 0, rangeStart), [['⁍', [['e', inner]]]], rtSlice(rt, c));
        lastItem = rangeStart + 1;
      } else {
        newItem = rtMerge(rtSlice(rt, 0, rangeStart), rtFormat(rtSlice(rt, rangeStart + n, c - n), 0, inner.length, marker, true), rtSlice(rt, c));
        lastItem = rangeStart + inner.length;
      }
      b.properties.title = newItem;
      textWrite(m, newItem);
      setCaret(m, lastItem);
      this.caretOut(m);
      this.textSave(b.id, newItem);
      return true;
    }
    return false;
  }

  // Moves the cursor at the end of formatted text out of the format (so new text is not bold).
  caretOut(m) {
    const s = getSelection();
    if (!s.rangeCount) return;
    let n = s.getRangeAt(0).startContainer;
    if (n.nodeType === 3 && s.getRangeAt(0).startOffset !== n.length) return;
    let outer = null;
    while (n && n !== m) { if (n.nodeType === 1 && /^(B|I|U|S|CODE|A|SPAN)$/.test(n.nodeName)) outer = n; n = n.parentNode; }
    if (!outer) return;
    const gap = document.createTextNode('​');
    outer.after(gap);
    const r = document.createRange();
    r.setStart(gap, 1);
    s.removeAllRanges();
    s.addRange(r);
  }

  typeChange(id, type, { rt, cursor, format } = {}) {
    const b = B[id];
    const ops = [];
    const pendingList = takePending('t:' + id);
    const oldType = b.type;
    b.type = type;
    ops.push(op.set('block', id, ['type'], type));
    if (rt !== undefined) { b.properties = { ...b.properties, title: rt }; ops.push(op.set('block', id, ['properties', 'title'], rt)); }
    else if (pendingList) ops.push(pendingList);
    if (type === 'code' && rt === undefined) {
      const plainFlat = rtText(b.properties.title);
      b.properties.title = plainFlat ? [[plainFlat]] : [];
      ops.push(op.set('block', id, ['properties', 'title'], b.properties.title));
    }
    for (const [k, v] of Object.entries(format || {})) { b.format = { ...b.format, [k]: v }; ops.push(op.set('block', id, ['format', k], v)); }
    tx(ops);
    if (type === 'page' || oldType === 'page') emit('tree', null);
    const parent = b.parent_id;
    if (type === 'numbered_list' || oldType === 'numbered_list') this.refreshParent(parent); else this.refreshBlock(id);
    if (cursor !== undefined) this.focusTo(id, cursor);
    return ops;
  }

  // keyboard
  pressedKey(e) {
    if (this.openMenu && (this.slash || this.mentionMenu)) {
      if (e.key === 'Escape') { e.preventDefault(); this.menuClose(); return; }
      if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) && this.openMenu.keyValue(e)) { e.preventDefault(); return; }
    }
    const m = e.target.closest?.('.text');
    if (!m || !this.shell.contains(m)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (m.dataset.title) {
      if (e.key === 'Enter') { e.preventDefault(); this.titleEnter(); }
      else if (e.key === 'ArrowDown') { const first = this.editable()[1]; if (first) { e.preventDefault(); this.focusTo(first.dataset.id, 0); } }
      return;
    }
    if (m.classList.contains('cell')) return this.cellKey(e, m);
    if (m.classList.contains('caption')) {
      if (e.key === 'Enter') { e.preventDefault(); const o = this.komsuText(m, 1); if (o) this.focusTo(o.dataset.id, 0); }
      if (e.key === 'Backspace' && getCaret(m) === 0 && getSelection().isCollapsed) e.preventDefault();
      return;
    }
    const id = m.dataset.id;
    const b = B[id];
    if (!b) return;
    const k = e.key.toLowerCase();

    if (ctrl && e.shiftKey && !e.altKey && k === 'k' && b.type !== 'code') { e.preventDefault(); this.linkAdd(m); return; }
    if (ctrl && !e.shiftKey && !e.altKey) {
      const styleText = { b: ['b'], i: ['i'], u: ['_'], e: ['c'] }[k];
      if (styleText && b.type !== 'code') { e.preventDefault(); this.formatApply(m, styleText); return; }
      if (k === 'd') { e.preventDefault(); this.multiply([id]); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (b.type === 'todo') this.todoChange(id);
        if (b.type === 'toggle') this.toggleChange(id);
        return;
      }
    }
    if (ctrl && e.shiftKey && k === 's') { e.preventDefault(); this.formatApply(m, ['s']); return; }
    if (ctrl && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); this.moveUpDown(id, e.key === 'ArrowUp' ? -1 : 1); return; }
    if (ctrl && e.altKey && /^[0-9]$/.test(e.key)) {
      const type = ['text', 'heading1', 'heading2', 'heading3', 'todo', 'bulleted_list', 'numbered_list', 'toggle', 'code', 'page'][+e.key];
      e.preventDefault();
      this.convert(id, type);
      return;
    }

    if (b.type === 'code') {
      if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '  '); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        const atEnd = this.codeAtEnd(m, b);
        if (atEnd && (ctrl || rtText(b.properties.title).endsWith('\n'))) this.codeExit(b);
        else if (!ctrl) this.kodRowSonu(m, b);
        return;
      }
    }

    switch (e.key) {
      case 'Enter':
        if (e.shiftKey) { e.preventDefault(); this.rowEnd(m, b); return; }
        e.preventDefault();
        this.enter(id, m);
        return;
      case 'Backspace': {
        const s = selectionRange(m);
        if (s && s.emptyFlag && s.a === 0) { e.preventDefault(); this.backlinkDelete(id); }
        return;
      }
      case 'Delete': {
        const s = selectionRange(m);
        const L = b.type === 'code' ? rtText(b.properties.title).length : rtLength(b.properties.title);
        if (s && s.emptyFlag && s.a === L) { const next = this.komsuText(m, 1); if (next && !next.dataset.title) { e.preventDefault(); this.mergeCells(id, next.dataset.id); } }
        return;
      }
      case 'Tab':
        e.preventDefault();
        e.shiftKey ? this.bulge(id) : this.indent(id);
        return;
      case 'ArrowUp':
        if (onFirstLine(m)) { const o = this.komsuText(m, -1); if (o) { e.preventDefault(); this.focusTo(o.dataset.id, 'last_time'); } }
        return;
      case 'ArrowDown':
        if (onLastLine(m)) { const o = this.komsuText(m, 1); if (o) { e.preventDefault(); this.focusTo(o.dataset.id, 0); } }
        return;
      case 'ArrowLeft': {
        const s = selectionRange(m);
        if (s && s.emptyFlag && s.a === 0) { const o = this.komsuText(m, -1); if (o) { e.preventDefault(); this.focusTo(o.dataset.id, 'last_time'); } }
        return;
      }
      case 'ArrowRight': {
        const s = selectionRange(m);
        const L = rtLength(b.properties.title);
        if (s && s.emptyFlag && s.a >= L) { const o = this.komsuText(m, 1); if (o) { e.preventDefault(); this.focusTo(o.dataset.id, 0); } }
        return;
      }
      case 'Escape':
        e.preventDefault();
        m.blur();
        this.choice([id]);
        return;
    }
  }

  editable() {
    return [...this.shell.querySelectorAll('.text:not(.cell)')].filter(x => !x.closest('.db, .comment-box, .row-property'));
  }
  komsuText(m, dirValue) {
    const list = this.editable();
    const i = list.indexOf(m);
    return list[i + dirValue] || null;
  }

  titleEnter() {
    const b = this.root;
    if (b.type === 'collection_view_page') return;
    const r = createBlockOps(b.id, { placeInfo: { basa: true } });
    tx(r.ops);
    this.refreshParent(b.id);
    this.focusTo(r.id, 0);
  }

  rowEnd(m, b) {
    const s = selectionRange(m);
    const rt = b.properties.title;
    const newItem = rtMerge(rtSlice(rt, 0, s.a), [['\n']], rtSlice(rt, s.b));
    b.properties.title = newItem;
    textWrite(m, newItem);
    setCaret(m, s.a + 1);
    this.textSave(b.id, newItem);
  }

  codeAtEnd(m, b) {
    const s = selectionRange(m);
    return !!s && s.a === s.b && s.a === rtText(b.properties.title).length;
  }

  codeExit(b) {
    const text = rtText(b.properties.title).replace(/\n+$/, '');
    b.properties.title = [[text]];
    this.refreshBlock(b.id);
    this.textSave(b.id, b.properties.title);
    const r = createBlockOps(b.parent_id, { rt: [], placeInfo: { after: b.id } });
    tx(r.ops);
    this.refreshParent(b.parent_id);
    this.focusTo(r.id, 0);
  }

  kodRowSonu(m, b) {
    const s = selectionRange(m);
    const text = rtText(b.properties.title);
    const rowStart = text.lastIndexOf('\n', s.a - 1) + 1;
    const indent = /^[ \t]*/.exec(text.slice(rowStart, s.a))[0] + (/[:{([]\s*$/.test(text.slice(rowStart, s.a)) ? '  ' : '');
    const newItem = text.slice(0, s.a) + '\n' + indent + text.slice(s.b);
    b.properties.title = [[newItem]];
    m.innerHTML = highlightCode(newItem, m.dataset.language) + (newItem.endsWith('\n') ? '<br>' : '');
    setCaret(m, s.a + 1 + indent.length);
    this.textSave(b.id, b.properties.title);
  }

  enter(id, m) {
    const b = B[id];
    const rt = b.properties.title || [];
    const s = selectionRange(m) || { a: rtLength(rt), b: rtLength(rt) };
    if (LIST_TYPES.has(b.type) && !rtLength(rt)) {
      const p = B[b.parent_id];
      if (p && p.id !== this.rootId && LIST_TYPES.has(p.type)) this.bulge(id);
      else this.typeChange(id, 'text', { cursor: 0 });
      return;
    }
    const sameType = ['bulleted_list', 'numbered_list', 'todo', 'toggle'].includes(b.type) ? b.type : 'text';
    if (s.a === 0 && rtLength(rt) > 0) {
      const r = createBlockOps(b.parent_id, { type: sameType, placeInfo: { before: id }, format: sameType === 'todo' ? { checked: false } : {} });
      tx(r.ops);
      this.refreshParent(b.parent_id);
      this.focusTo(id, 0);
      return;
    }
    const leftSide = rtSlice(rt, 0, s.a), rightSide = rtSlice(rt, s.b);
    takePending('t:' + id);
    b.properties.title = leftSide;
    const ops = [op.set('block', id, ['properties', 'title'], leftSide)];
    let r;
    if (b.type === 'toggle' && toggleOpen(id)) {
      r = createBlockOps(id, { type: 'text', rt: rightSide, placeInfo: { basa: true } });
    } else {
      r = createBlockOps(b.parent_id, { type: sameType, rt: rightSide, placeInfo: { after: id }, format: sameType === 'todo' ? { checked: false } : {} });
    }
    tx([...ops, ...r.ops]);
    this.refreshParent(B[r.id].parent_id);
    this.focusTo(r.id, 0);
  }

  backlinkDelete(id) {
    const b = B[id];
    if (b.type !== 'text' && TEXT_TYPES.has(b.type)) { this.typeChange(id, 'text', { cursor: 0 }); return; }
    const p = B[b.parent_id];
    if (p && p.id !== this.rootId && LIST_TYPES.has(p.type) && b.type === 'text' && live(p.content).at(-1) === id) { this.bulge(id); return; }
    const m = this.shell.querySelector(`.text[data-id="${CSS.escape(id)}"]`);
    const previous = m && this.komsuText(m, -1);
    const blank = b.type === 'code' ? !rtText(b.properties?.title) : !rtLength(b.properties?.title);
    if (!previous) return;
    if (previous.dataset.title) {
      if (blank && live(this.root.content).length > 1) { tx(deleteBlockOps(id)); this.refreshParent(b.parent_id); }
      this.focusTo(this.rootId, 'last_time');
      return;
    }
    // if there are non-editable blocks (divider, image...) between the previous editable block and this one, delete them first
    const siblings = live(B[b.parent_id]?.content);
    const i = siblings.indexOf(id);
    const previousSibling = i > 0 ? B[siblings[i - 1]] : null;
    if (previousSibling && !TEXT_TYPES.has(previousSibling.type) && previousSibling.type !== 'code' && !live(previousSibling.content).length) {
      if (blank) { tx(deleteBlockOps(id)); this.refreshParent(b.parent_id); this.choice([previousSibling.id]); }
      else { tx(deleteBlockOps(previousSibling.id)); this.refreshParent(b.parent_id); this.focusTo(id, 0); }
      return;
    }
    this.mergeCells(previous.dataset.id, id);
  }

  mergeCells(targetId, sourceId) {
    const target = B[targetId], source = B[sourceId];
    if (!target || !source || target.type === 'code' || source.type === 'code' && target.type !== 'code') {
      if (source && !rtLength(source.properties?.title)) { tx(deleteBlockOps(sourceId)); this.refreshParent(source.parent_id); this.focusTo(targetId, 'last_time'); }
      return;
    }
    takePending('t:' + targetId);
    takePending('t:' + sourceId);
    const L = rtLength(target.properties.title);
    const newItem = rtMerge(target.properties.title, source.properties.title);
    target.properties.title = newItem;
    const ops = [op.set('block', targetId, ['properties', 'title'], newItem)];
    let lastItem = live(target.content).at(-1);
    for (const c of live(source.content)) { ops.push(...moveOps(c, targetId, 'block', lastItem ? { after: lastItem } : {})); lastItem = c; }
    const sourceParent = source.parent_id;
    ops.push(...deleteBlockOps(sourceId));
    tx(ops);
    this.refreshParent(sourceParent);
    if (target.parent_id !== sourceParent) this.refreshParent(target.parent_id);
    this.focusTo(targetId, L);
  }

  indent(id) {
    const b = B[id];
    const siblings = live(B[b.parent_id]?.content);
    const i = siblings.indexOf(id);
    if (i <= 0) return;
    const newParent = B[siblings[i - 1]];
    if (!CAN_HAVE_CHILDREN.has(newParent.type) || newParent.type === 'column') return;
    const c = this.caretWhere(id);
    const old = b.parent_id;
    const lastItem = live(newParent.content).at(-1);
    tx(moveOps(id, newParent.id, 'block', lastItem ? { after: lastItem } : {}));
    if (newParent.type === 'toggle') localStorage.setItem('toggle:' + newParent.id, '1');
    this.refreshParent(old);
    this.focusTo(id, c);
  }

  bulge(id) {
    const b = B[id];
    const p = B[b.parent_id];
    if (!p || p.id === this.rootId || p.type === 'column' || p.parent_table === 'space') return;
    const c = this.caretWhere(id);
    tx(moveOps(id, p.parent_id, p.parent_table || 'block', { after: p.id }));
    this.refreshParent(p.parent_id === this.rootId ? this.rootId : p.parent_id);
    this.focusTo(id, c);
  }

  caretWhere(id) {
    const m = this.shell.querySelector(`.text[data-id="${CSS.escape(id)}"]`);
    return (m && getCaret(m)) ?? 0;
  }

  moveUpDown(id, dirValue) {
    const b = B[id];
    const siblings = live(B[b.parent_id]?.content);
    const i = siblings.indexOf(id);
    const j = i + dirValue;
    if (j < 0 || j >= siblings.length) return;
    const c = this.caretWhere(id);
    tx(moveOps(id, b.parent_id, 'block', dirValue < 0 ? { before: siblings[j] } : { after: siblings[j] }));
    this.refreshParent(b.parent_id);
    this.focusTo(id, c);
  }

  insideAdd(id) {
    const r = createBlockOps(id, { placeInfo: { basa: true } });
    tx(r.ops);
    this.refreshBlock(id);
    this.focusTo(r.id, 0);
  }

  clickLast() {
    if (this.locked) return;
    const rootNode = this.root;
    const lastItem = live(rootNode.content).at(-1);
    if (lastItem && B[lastItem].type === 'text' && !rtLength(B[lastItem].properties?.title)) { this.focusTo(lastItem, 0); return; }
    const r = createBlockOps(rootNode.id);
    tx(r.ops);
    this.refreshParent(rootNode.id);
    this.focusTo(r.id, 0);
  }

  todoChange(id) {
    const b = B[id];
    b.format = { ...b.format, checked: !b.format?.checked };
    tx([op.set('block', id, ['format', 'checked'], b.format.checked)]);
    const el = this.shell.querySelector(`.block[data-id="${CSS.escape(id)}"]`);
    if (el) { el.classList.toggle('marked', b.format.checked); const k = el.querySelector(':scope > .block-inner .todo-box'); if (k) k.checked = b.format.checked; }
  }

  // synced block (transclusion_container / transclusion_reference)
  syncTitle(b, source) {
    const original = b.type === 'transclusion_container';
    const info = h('span', { class: 'synced-info', text: original ? '⟳ Synced block' : '⟳ Synced copy' });
    if (source) request('/sync/' + source).then(r => {
      info.textContent = original ? `⟳ Synced block · ${r.usage.length + 1} pages` : `⟳ Original: ${r.source_title || 'Untitled'}`;
      info.dataset.sourcePage = r.source_page || '';
    }).catch(() => {});
    return h('div', { class: 'synced-title', contenteditable: 'false' }, info,
      !original ? h('button', { class: 'small-button', text: 'Open original ↗', onclick: () => info.dataset.sourcePage && emit('go', info.dataset.sourcePage) }) : null,
      !this.locked && original ? h('button', { class: 'small-button', text: 'Add to another page', onclick: e => this.syncAdd(b.id, e.currentTarget) }) : null,
      !this.locked ? h('button', { class: 'small-button', text: 'Remove sync', onclick: () => this.syncRemove(b.id) }) : null);
  }

  async syncAdd(source, target) {
    const list = await loadPageNames();
    menu(target, list.filter(s => !s.collection && s.id !== this.rootId).map(s => ({ name: s.title, icon: s.icon || '📄', click: async () => {
      if (!B[s.id]?.content) await loadPage(s.id);
      const r = createBlockOps(s.id, { type: 'transclusion_reference', format: { transclusion_reference_pointer: { id: source, table: 'block', spaceId: appState.spaceId } } });
      await tx(r.ops);
      notify(`Synced copy added to the end of "${s.title}"`);
      this.refreshBlock(source);
    } })), { filter: true, width: 300 });
  }

  async syncRemove(id) {
    const b = B[id];
    const ops = [];
    let previous = id;
    if (b.type === 'transclusion_container') {
      if (!(await confirmBtn('Remove the synced block? The content stays here as normal blocks; copies on other pages become empty.', { yes: 'Remove' }))) return;
      for (const cid of live(b.content)) { ops.push(...moveOps(cid, b.parent_id, 'block', { after: previous })); previous = cid; }
    } else {
      const source = b.format?.transclusion_reference_pointer?.id;
      if (source && B[source]) for (const cid of live(B[source].content)) {
        const k = await copyOps(cid, b.parent_id, 'block', { after: previous });
        ops.push(...k.ops); previous = k.id;
      }
    }
    ops.push(...deleteBlockOps(id));
    await tx(ops);
    this.refreshParent(b.parent_id);
  }

  // tabs block
  tabDraw(b) {
    const panels = live(b.content).filter(p => B[p]?.type === 'tab_panel');
    let active = localStorage.getItem('tab:' + b.id);
    if (!panels.includes(active)) active = panels[0];
    const headerBar = h('div', { class: 'tab-top', contenteditable: 'false' },
      ...panels.map(pid => h('button', {
        class: 'tab-button' + (pid === active ? ' active' : ''), text: titleText(B[pid]) || 'Untitled tab', title: 'Double-click: rename · Right-click: menu',
        onclick: () => { localStorage.setItem('tab:' + b.id, pid); this.refreshBlock(b.id); },
        ondblclick: () => !this.locked && this.tabRename(pid),
        oncontextmenu: e => { e.preventDefault(); if (!this.locked) this.tabMenu(b.id, pid, e.currentTarget); },
      })),
      !this.locked ? h('button', { class: 'tab-button add', text: '+', title: 'Add tab', onclick: () => this.tabAdd(b.id) }) : null);
    const pageBody = h('div', { class: 'children tab-body', dataset: { parent: active || '' } });
    if (active) {
      this.fillChildren(pageBody, active, 0);
      if (!live(B[active].content).length && !this.locked) pageBody.append(h('div', { class: 'toggle-empty', text: 'Empty tab. Click to write.', onclick: () => this.insideAdd(active) }));
    }
    return h('div', { class: 'tabs-holder' }, headerBar, pageBody);
  }

  async tabAdd(tabId) {
    const n = live(B[tabId].content).length + 1;
    const pn = createBlockOps(tabId, { type: 'tab_panel', rt: [['Tab ' + n]] });
    const t = createBlockOps(pn.id, {});
    await tx([...pn.ops, ...t.ops]);
    localStorage.setItem('tab:' + tabId, pn.id);
    this.refreshBlock(tabId);
    this.focusTo(t.id, 0);
  }

  async tabRename(pid) {
    const label = await ask('Tab name', titleText(B[pid]) || '');
    if (label === null) return;
    B[pid].properties = { ...B[pid].properties, title: [[label.trim() || 'Untitled tab']] };
    await tx([op.set('block', pid, ['properties', 'title'], B[pid].properties.title)]);
    this.refreshBlock(B[pid].parent_id);
  }

  tabMenu(tabId, pid, target) {
    menu(target, [
      { name: 'Rename', icon: '✎', click: () => this.tabRename(pid) },
      { name: 'Move left', icon: '←', click: async () => { const l = live(B[tabId].content); const i = l.indexOf(pid); if (i > 0) { await tx(moveOps(pid, tabId, 'block', { before: l[i - 1] })); this.refreshBlock(tabId); } } },
      { name: 'Delete tab', icon: '🗑', danger: true, inactive: live(B[tabId].content).length < 2, click: async () => { if (live(B[tabId].content).length < 2) return; await tx(deleteBlockOps(pid)); this.refreshBlock(tabId); } },
    ]);
  }

  // button block and actions
  buttonDrawFn(b) {
    const a = b.format?.button || {};
    return h('div', { class: 'button-holder', contenteditable: 'false' },
      h('button', { class: 'button-block', onclick: () => this.buttonRun(b.id) }, h('span', { text: a.icon || '⏺' }), h('span', { text: a.name || 'Button' })),
      !this.locked ? h('button', { class: 'small-button button-setting', text: '⚙', title: 'Edit button', onclick: () => this.buttonSetFn(b.id) }) : null,
      a.actions?.length ? null : h('span', { class: 'muted small-text', text: 'No actions defined' }));
  }

  async buttonRun(id) {
    const a = B[id].format?.button || {};
    const actionList = a.actions || [];
    if (!actionList.length) { if (!this.locked) this.buttonSetFn(id); return; }
    if (a.confirm && !(await confirmBtn(a.confirm_text || `Run "${a.name}"?`, { yes: 'Run' }))) return;
    const nowTime = new Date();
    const variable = m => String(m || '').replaceAll('{{today}}', dateKey(Date.now())).replaceAll('{{time}}', nowTime.toTimeString().slice(0, 5))
      .replaceAll('{{date}}', nowTime.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' }));
    for (const e of actionList) {
      try {
        if (e.type === 'add') {
          const list = mdBlocks(variable(e.text));
          if (!list.length) continue;
          const atEnd = e.placeInfo === 'page_end';
          const parent = atEnd ? this.rootId : B[id].parent_id;
          const r = blocksAddOps(parent, atEnd ? {} : e.placeInfo === 'ust' ? { before: id } : { after: id }, list);
          await tx(r.ops);
          this.refreshParent(parent);
        } else if (e.type === 'row' && e.newCollectionKey) {
          const cols = await request('/collections');
          const columnRef = cols.find(c => c.id === e.newCollectionKey);
          if (!columnRef) { notify('The button\'s database was not found', 'error'); continue; }
          const rid = newId();
          await tx([op.set('block', rid, [], { type: 'page', properties: { title: [[variable(e.title) || 'New record']] }, parent_id: columnRef.parent_id, parent_table: 'block', collection_id: columnRef.id })]);
          this.databases.forEach(v => v.block?.collection_id === columnRef.id && v.refresh());
          notify(`Record added to "${columnRef.name}"`);
          if (e.ac) emit('open-row', rid);
        } else if (e.type === 'open' && e.target) {
          if (/^https?:\/\//.test(e.target)) window.open(e.target, '_blank', 'noopener'); else emit('go', e.target);
        } else if (e.type === 'notify') {
          notify(variable(e.text) || 'OK');
        }
      } catch (err) { notify(err.message, 'error'); }
    }
  }

  async buttonSetFn(id) {
    const a = clone(B[id].format?.button) || { name: 'Button', icon: '⏺', actions: [] };
    a.actions ||= [];
    const [pages, cols] = await Promise.all([loadPageNames(), request('/collections')]);
    const label = h('input', { class: 'input', value: a.name || '' });
    const icon = h('button', { class: 'button', text: a.icon || '⏺', onclick: async e => { const em = await pickEmoji(e.currentTarget, { kaldirilabilir: false }); if (em) { a.icon = em; icon.textContent = em; } } });
    const confirm = h('input', { type: 'checkbox', checked: !!a.confirm });
    const list = h('div', { class: 'button-actions' });
    const TYPES = [['add', 'Add block'], ['row', 'Add record to database'], ['open', 'Open page / link'], ['notify', 'Show notification']];
    const draw = () => {
      list.innerHTML = '';
      a.actions.forEach((e, i) => {
        const selection = h('select', { class: 'input small' }, ...TYPES.map(([v, t]) => h('option', { value: v, text: t, selected: v === e.type })));
        selection.addEventListener('change', () => { a.actions[i] = { type: selection.value }; draw(); });
        const fields = [];
        if (e.type === 'add') {
          const ta = h('textarea', { class: 'input code-input', rows: 3, placeholder: '- [ ] {{today}} daily task\n## Heading (markdown)' }); ta.value = e.text || '';
          ta.addEventListener('input', () => { e.text = ta.value; });
          const k = h('select', { class: 'input small' }, ...[['alt', 'Below the button'], ['top', 'Above the button'], ['page_end', 'End of page']].map(([v, t]) => h('option', { value: v, text: t, selected: (e.placeInfo || 'alt') === v })));
          k.addEventListener('change', () => { e.placeInfo = k.value; });
          fields.push(ta, k);
        } else if (e.type === 'row') {
          const k = h('select', { class: 'input small' }, h('option', { value: '', text: 'Select a database' }), ...cols.map(c => h('option', { value: c.id, text: (c.icon || '🗃') + ' ' + c.name, selected: c.id === e.newCollectionKey })));
          k.addEventListener('change', () => { e.newCollectionKey = k.value; });
          const rangeStart = h('input', { class: 'input small', placeholder: 'Title, e.g. Meeting {{date}}', value: e.title || '' });
          rangeStart.addEventListener('input', () => { e.title = rangeStart.value; });
          const openIt = h('label', { class: 'small-text' }, h('input', { type: 'checkbox', checked: !!e.ac, onchange: parentPageId => { e.ac = parentPageId.target.checked; } }), ' Open added record');
          fields.push(k, rangeStart, openIt);
        } else if (e.type === 'open') {
          const k = h('select', { class: 'input small' }, h('option', { value: '', text: 'Select a page' }), ...pages.map(sf => h('option', { value: sf.id, text: (sf.icon || '📄') + ' ' + sf.title, selected: sf.id === e.target })));
          const url = h('input', { class: 'input small', placeholder: 'or https://...', value: /^https?:/.test(e.target || '') ? e.target : '' });
          k.addEventListener('change', () => { e.target = k.value; url.value = ''; });
          url.addEventListener('input', () => { e.target = url.value.trim(); });
          fields.push(k, url);
        } else if (e.type === 'notify') {
          const m = h('input', { class: 'input small', placeholder: 'Message, e.g. Saved {{time}}', value: e.text || '' });
          m.addEventListener('input', () => { e.text = m.value; });
          fields.push(m);
        }
        list.append(h('div', { class: 'button-action' }, h('div', { class: 'row' }, h('b', { text: (i + 1) + '.' }), selection,
          h('button', { class: 'small-button', text: '🗑', onclick: () => { a.actions.splice(i, 1); draw(); } })), ...fields));
      });
    };
    draw();
    const save = () => { a.name = label.value.trim() || 'Button'; a.confirm = confirm.checked; md.close(); this.formatWrite('button', a, id); };
    const md = modal(h('div', { class: 'question button-setting-holder' },
      h('h3', { text: 'Button' }),
      h('div', { class: 'row' }, icon, label),
      h('div', { class: 'menu-title', text: 'Actions (run in order)' }), list,
      h('button', { class: 'button small', text: '+ Add action', onclick: () => { a.actions.push({ type: 'add', placeInfo: 'alt' }); draw(); } }),
      h('label', { class: 'small-text row' }, confirm, 'Ask for confirmation before running'),
      h('p', { class: 'muted small-text', text: 'Variables: {{today}} {{date}} {{time}}' }),
      h('div', { class: 'question-buttons' }, h('button', { class: 'button', text: 'Cancel', onclick: () => md.close() }), h('button', { class: 'button blue', text: 'Save', onclick: save }))),
    { width: 520 });
    label.focus();
  }

  // collection choice for the linked database
  async pageSelect(target) {
    const list = (await loadPageNames()).filter(s => s.id !== this.rootId);
    if (!list.length) { notify('No other page to link to'); return null; }
    return new Promise(resolveOne => {
      menu(target, list.map(s => ({ name: s.title, icon: s.icon || '📄', click: () => resolveOne(s.id) })),
        { filter: true, width: 300, on_close: () => setTimeout(() => resolveOne(null), 0) });
    });
  }

  async collectionSelect(target) {
    const cols = await request('/collections');
    if (!cols.length) { notify('No database yet'); return null; }
    return new Promise(resolveOne => {
      menu(target, cols.map(c => ({ name: c.name, icon: c.icon || '🗃', description: Object.keys(c.schema || {}).length + ' property', click: () => resolveOne(c.id) })),
        { filter: true, width: 300, on_close: () => setTimeout(() => resolveOne(null), 0) });
    });
  }

  toggleChange(id) {
    localStorage.setItem('toggle:' + id, toggleOpen(id) ? '0' : '1');
    this.refreshBlock(id);
  }

  // inline formatting in a row
  formatApply(m, marker) {
    const s = selectionRange(m);
    if (!s || s.emptyFlag) return;
    const id = m.dataset.id;
    const b = B[id];
    const newItem = rtFormat(b.properties.title, s.a, s.b, marker);
    b.properties.title = newItem;
    textWrite(m, newItem);
    setCaret(m, s.a, s.b);
    this.textSave(id, newItem);
  }

  async linkAdd(m) {
    const s = selectionRange(m);
    if (!s || s.emptyFlag) return;
    const id = m.dataset.id;
    const b = B[id];
    const existing = (rtSlice(b.properties.title, s.a, s.b)[0]?.[1] || []).find(x => x[0] === 'a');
    const url = await ask('Link', existing ? existing[1] : 'https://', { description: 'Leave empty to remove the link.' });
    if (url === null) return;
    const newItem = url.trim() ? rtFormat(b.properties.title, s.a, s.b, ['a', url.trim()], true) : rtFormat(b.properties.title, s.a, s.b, ['a'], false);
    b.properties.title = newItem;
    textWrite(m, newItem);
    this.textSave(id, newItem);
  }

  selectionChange() {
    if (this.selectionTime) return;
    this.selectionTime = requestAnimationFrame(() => {
      this.selectionTime = null;
      const s = getSelection();
      if (!s.rangeCount || s.isCollapsed) return this.toolClose();
      const r = s.getRangeAt(0);
      const holder = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
      const m = holder?.closest('.text');
      if (!m || !this.shell.contains(m) || m.classList.contains('code') || m.dataset.title || m.classList.contains('cell') || this.locked) return this.toolClose();
      this.toolOpen(m, r.getBoundingClientRect());
    });
  }

  toolOpen(m, checkboxEl) {
    if (!this.toolItem) {
      const d = (text, title, f, class_name = '') => h('button', { class: 'tool-button ' + class_name, html: text, title: title, onmousedown: e => { e.preventDefault(); f(e.currentTarget); } });
      this.toolItem = h('div', { class: 'selection-tool' },
        d('Convert ▾', 'Change block type', el => this.blockMenusu(this.toolText.dataset.id, el, true)),
        h('span', { class: 'tool-separator' }),
        d('<b>B</b>', 'Bold (Ctrl+B)', () => this.formatApply(this.toolText, ['b'])),
        d('<i>i</i>', 'Italic (Ctrl+I)', () => this.formatApply(this.toolText, ['i'])),
        d('<u>U</u>', 'Underline (Ctrl+U)', () => this.formatApply(this.toolText, ['_'])),
        d('<s>S</s>', 'Strikethrough (Ctrl+Shift+S)', () => this.formatApply(this.toolText, ['s'])),
        d('&lt;/&gt;', 'Code (Ctrl+E)', () => this.formatApply(this.toolText, ['c'])),
        d('√x', 'Equation', () => this.makeSelectionEquation(this.toolText)),
        d('🔗', 'Link (Ctrl+Shift+K)', () => this.linkAdd(this.toolText)),
        d('A ▾', 'Color', el => this.colorMenusu(el, selectionRange(this.toolText))),
        h('span', { class: 'tool-separator' }),
        d('💬', 'Comment', () => this.selectionComment(this.toolText)));
      document.body.append(this.toolItem);
    }
    this.toolText = m;
    this.toolItem.hidden = false;
    const g = this.toolItem.offsetWidth;
    this.toolItem.style.left = Math.max(8, Math.min(innerWidth - g - 8, checkboxEl.left + checkboxEl.width / 2 - g / 2)) + 'px';
    this.toolItem.style.top = Math.max(8, checkboxEl.top - 44) + 'px';
  }
  toolClose() { if (this.toolItem) this.toolItem.hidden = true; }

  colorMenusu(el, selection) {
    const m = this.toolText;
    const items = [{ title: 'Text color' },
      ...COLORS.map(([k, label]) => ({ name: label, ikonHtml: `<span class="color-sample color-${k}">A</span>`, icon: 'A', click: () => this.formatUygula2(m, ['h', k], selection) })),
      { title: 'Background' },
      ...COLORS.filter(([k]) => k !== 'default').map(([k, label]) => ({ name: label + ' background', ikonHtml: `<span class="color-sample color-${k}_background">A</span>`, icon: 'A', click: () => this.formatUygula2(m, ['h', k + '_background'], selection) }))];
    menu(el, items, { width: 220 });
  }

  formatUygula2(m, marker, s) {
    if (!s) return;
    const b = B[m.dataset.id];
    const newItem = marker[1] === 'default' ? rtFormat(b.properties.title, s.a, s.b, ['h'], false) : rtFormat(b.properties.title, s.a, s.b, marker, true);
    b.properties.title = newItem;
    textWrite(m, newItem);
    this.textSave(b.id, newItem);
  }

  makeSelectionEquation(m) {
    const s = selectionRange(m);
    if (!s || s.emptyFlag) return;
    const b = B[m.dataset.id];
    const tex = rtText(rtSlice(b.properties.title, s.a, s.b));
    const newItem = rtMerge(rtSlice(b.properties.title, 0, s.a), [['⁍', [['e', tex]]]], rtSlice(b.properties.title, s.b));
    b.properties.title = newItem;
    textWrite(m, newItem);
    this.textSave(b.id, newItem);
  }

  async selectionComment(m) {
    const s = selectionRange(m);
    if (!s || s.emptyFlag) return;
    const id = m.dataset.id;
    const b = B[id];
    const scope = rtText(rtSlice(b.properties.title, s.a, s.b));
    const text = await ask('Add comment', '', { cokRow: true, description: `"${scope.slice(0, 80)}". Press Ctrl+Enter to send.` });
    if (!text || !text.trim()) return;
    const did = newId(), cid = newId();
    takePending('t:' + id);
    const newItem = rtFormat(b.properties.title, s.a, s.b, ['m', did], true);
    b.properties.title = newItem;
    b.discussions = [...(b.discussions || []), did];
    await tx([
      op.set('discussion', did, [], { parent_id: id, parent_table: 'block', context: scope, comments: [cid] }),
      op.set('comment', cid, [], { parent_id: did, parent_table: 'discussion', text: [[text.trim()]] }),
      op.set('block', id, ['properties', 'title'], newItem),
      op.listAfter('block', id, ['discussions'], did),
    ]);
    this.refreshBlock(id);
    emit('open-comments', { blockId: id });
  }

  // / and @ menus
  menuTrack(m, e) {
    const c = getCaret(m);
    const text = rtText(B[m.dataset.id].properties.title);
    if (e.inputType === 'insertText' && e.data === '/' && !this.slash) {
      this.menuClose();
      this.slash = { id: m.dataset.id, begin: c - 1 };
      this.openMenu = menu(caretBox(), this.commandItems(), { width: 300, on_close: () => { this.slash = null; this.openMenu = null; } });
      return;
    }
    if (e.inputType === 'insertText' && (e.data === '@' || (e.data === '[' && text[c - 2] === '[')) && !this.mentionMenu) {
      this.menuClose();
      this.mentionMenu = { id: m.dataset.id, begin: c - (e.data === '@' ? 1 : 2) };
      this.mentionMenusuOpen('');
      return;
    }
    const follow = this.slash || this.mentionMenu;
    if (!follow) return;
    if (follow.id !== m.dataset.id || c <= follow.begin || !'/@['.includes(text[follow.begin])) { this.menuClose(); return; }
    const query = text.slice(follow.begin + 1, c).replace(/^\[/, '');
    if (query.length > 24 || /\s{2}/.test(query)) { this.menuClose(); return; }
    if (this.slash) {
      this.openMenu.filtrele(query);
      if (this.openMenu.bosMu() && query.length > 4) this.menuClose();
    } else this.mentionMenusuOpen(query);
  }

  menuClose() {
    if (this.openMenu) { const m = this.openMenu; this.openMenu = null; m.close(); }
    this.slash = null;
    this.mentionMenu = null;
  }

  // Removes the "/query" or "@query" text from the block and returns the remaining cursor position.
  triggerTextDelete(follow) {
    const m = this.shell.querySelector(`.text[data-id="${CSS.escape(follow.id)}"]`);
    const b = B[follow.id];
    const c = m ? getCaret(m) ?? follow.begin + 1 : follow.begin + 1;
    const newItem = rtMerge(rtSlice(b.properties.title, 0, follow.begin), rtSlice(b.properties.title, Math.max(c, follow.begin + 1)));
    b.properties.title = newItem;
    if (m) textWrite(m, newItem);
    return { m, b, placeInfo: follow.begin };
  }

  commandItems() {
    const follow = this.slash;
    return COMMANDS.map(k => k.title ? k : { ...k, click: () => this.commandRun(k, follow) });
  }

  async commandRun(k, follow) {
    this.slash = null;
    if (!follow) return;
    const { m, b, placeInfo: position } = this.triggerTextDelete(follow);
    const blank = !rtLength(b.properties.title);
    takePending('t:' + b.id);
    const textOp = op.set('block', b.id, ['properties', 'title'], b.properties.title);

    if (k.color) {
      b.format = { ...b.format, block_color: k.color === 'default' ? undefined : k.color };
      tx([textOp, op.set('block', b.id, ['format', 'block_color'], k.color === 'default' ? null : k.color)]);
      this.refreshBlock(b.id);
      this.focusTo(b.id, position);
      return;
    }
    if (k.operation === 'mention') {
      tx([textOp]);
      const newItem = rtMerge(rtSlice(b.properties.title, 0, position), [['@']], rtSlice(b.properties.title, position));
      b.properties.title = newItem;
      textWrite(m, newItem);
      setCaret(m, position + 1);
      this.mentionMenu = { id: b.id, begin: position };
      m.focus();
      this.mentionMenusuOpen('');
      return;
    }
    if (k.operation === 'date' || k.operation === 'ieq' || k.operation === 'emoji') {
      let piece = null;
      if (k.operation === 'date') piece = ['‣', [['d', { type: 'date', start_date: dateKey(Date.now()) }]]];
      if (k.operation === 'ieq') { const tex = await ask('Inline equation (TeX)', 'E = mc^2'); if (tex) piece = ['⁍', [['e', tex]]]; }
      if (k.operation === 'emoji') { const em = await pickEmoji(m || this.shell, { kaldirilabilir: false }); if (em) piece = [em]; }
      const newItem = piece ? rtMerge(rtSlice(b.properties.title, 0, position), [piece], rtSlice(b.properties.title, position)) : b.properties.title;
      b.properties.title = newItem;
      tx([op.set('block', b.id, ['properties', 'title'], newItem)]);
      this.refreshBlock(b.id);
      this.focusTo(b.id, position + (piece ? piece[0].length : 0));
      return;
    }
    if (k.type && TEXT_TYPES.has(k.type) && TEXT_TYPES.has(b.type) && (blank || k.type !== 'page')) {
      tx([textOp]);
      this.typeChange(b.id, k.type, { cursor: position, format: k.type === 'todo' ? { checked: false } : k.format || (b.format?.toggleable ? { toggleable: null } : undefined) });
      return;
    }
    if (k.operation === 'template' || k.operation === 'import' || k.operation === 'meeting') {
      tx([textOp]);
      if (k.operation === 'template') emit('pick-template', { target: m || this.shell, pageId: this.rootId });
      else if (k.operation === 'import') emit('import-content', { pageId: this.rootId });
      else emit('meeting-note', {});
      return;
    }
    // new block: an empty text block is replaced; if it has content, the new block is inserted below it
    const ops = [textOp];
    let instead = blank && TEXT_TYPES.has(b.type) && !live(b.content).length;
    const parent = b.parent_id;
    const positionInfo = { after: b.id };
    let targetId;
    let focusRing = null;
    if (k.db || k.dbPage) {
      const type = k.dbPage ? 'collection_view_page' : 'collection_view';
      const r = createBlockOps(parent, { type, placeInfo: positionInfo });
      const d = dbCreateOps(r.id, k.db || k.dbPage, k.dbPage ? 'Untitled database' : 'Untitled database');
      ops.push(...r.ops, ...d.ops);
      targetId = r.id;
      if (k.dbPage) { if (instead) ops.push(...deleteBlockOps(b.id)); await tx(ops); emit('tree', null); emit('go', targetId); return; }
    } else if (/^column\d$/.test(k.operation || '')) {
      const n = +k.operation.slice(5);
      const r = createBlockOps(parent, { type: 'column_list', placeInfo: positionInfo });
      ops.push(...r.ops);
      for (let i = 0; i < n; i++) {
        const s = createBlockOps(r.id, { type: 'column', format: { column_ratio: 1 } });
        const t = createBlockOps(s.id, {});
        ops.push(...s.ops, ...t.ops);
        if (i === 0) focusRing = t.id;
      }
      targetId = r.id;
    } else if (k.operation === 'sync') {
      const r = createBlockOps(parent, { type: 'transclusion_container', placeInfo: positionInfo });
      const t = createBlockOps(r.id, {});
      ops.push(...r.ops, ...t.ops);
      targetId = r.id; focusRing = t.id;
    } else if (k.operation === 'tabs') {
      const r = createBlockOps(parent, { type: 'tab', placeInfo: positionInfo });
      ops.push(...r.ops);
      for (const label of ['Tab 1', 'Tab 2']) {
        const pn = createBlockOps(r.id, { type: 'tab_panel', rt: [[label]] });
        const t = createBlockOps(pn.id, {});
        ops.push(...pn.ops, ...t.ops);
        if (!focusRing) focusRing = t.id;
      }
      targetId = r.id;
    } else if (k.operation === 'page_link') {
      const sid = await this.pageSelect(m || this.shell);
      if (!sid) { tx([textOp]); return; }
      const r = createBlockOps(parent, { type: 'alias', placeInfo: positionInfo, format: { alias_pointer: { id: sid, table: 'block', spaceId: appState.spaceId } } });
      ops.push(...r.ops);
      targetId = r.id;
    } else if (k.operation === 'linked_db') {
      const newCollectionKey = await this.collectionSelect(m || this.shell);
      if (!newCollectionKey) { tx([textOp]); return; }
      const gid = newId();
      const r = createBlockOps(parent, { type: 'collection_view', placeInfo: positionInfo, extras: { collection_id: newCollectionKey, view_ids: [gid] } });
      ops.push(...r.ops, op.set('collection_view', gid, [], { type: 'table', name: 'Table', query2: {}, format: {}, parent_id: r.id, parent_table: 'block' }));
      targetId = r.id;
    } else if (k.type === 'page') {
      const r = createBlockOps(parent, { type: 'page', placeInfo: positionInfo });
      ops.push(...r.ops);
      if (instead) ops.push(...deleteBlockOps(b.id));
      await tx(ops);
      emit('tree', null);
      emit('go', r.id);
      return;
    } else {
      const format = {};
      if (k.type === 'table') { format.table_block_column_order = [shortId(), shortId(), shortId()]; format.table_block_column_header = true; }
      if (k.type === 'code') format.code_language = 'python';
      if (k.type === 'drawing') format.drawing = { height: 320, strokes: [] };
      if (k.type === 'button') format.button = { name: 'New button', icon: '⏺', actions: [] };
      const r = createBlockOps(parent, { type: k.type, placeInfo: positionInfo, format });
      ops.push(...r.ops);
      targetId = r.id;
      if (k.type === 'table') for (let i = 0; i < 3; i++) ops.push(...createBlockOps(r.id, { type: 'table_row' }).ops);
      if (k.type === 'code') focusRing = r.id;
      if (k.type === 'divider') { const t = createBlockOps(parent, { placeInfo: { after: r.id } }); ops.push(...t.ops); focusRing = t.id; }
    }
    if (instead) ops.push(...deleteBlockOps(b.id));
    tx(ops);
    this.refreshParent(parent);
    if (focusRing) this.focusTo(focusRing, 0);
    else if (targetId && k.type === 'button') setTimeout(() => this.buttonSetFn(targetId), 30);
    else if (targetId && ['image', 'video', 'file', 'bookmark', 'embed', 'audio', 'pdf'].includes(k.type)) {
      const el = this.shell.querySelector(`[data-medya="${CSS.escape(targetId)}"]`);
      if (el) this.mediaSelect(targetId, el);
    } else if (k.type === 'equation') {
      const el = this.shell.querySelector(`.block[data-id="${CSS.escape(targetId)}"] .equation`);
      if (el) this.equationEdit(targetId, el);
    }
  }

  mentionMenusuOpen(query) {
    const follow = this.mentionMenu;
    const q = query.toLocaleLowerCase('tr');
    const pages = [...appState.pages.values()].filter(s => s.id !== this.rootId && containsText(s.title, q)).slice(0, 8);
    const today = new Date();
    const dayOfMonth = n => dateKey(today.getTime() + n * 86400000);
    const people = personList().filter(k => !q || containsText(k.name, q)).slice(0, 5);
    // in text, a date with a reminder: when "remind" is typed, the options multiply.
    const ruleQuery = /^(hat|rem)/.test(q);
    const oneHourLater = new Date(Date.now() + 60 * 60000);
    oneHourLater.setMinutes(Math.ceil(oneHourLater.getMinutes() / 5) * 5, 0, 0);
    const remind = (date, timeOfDay) => ['‣', [['d', { type: 'date', start_date: date, start_time: timeOfDay, reminder: { value: 0, unit: 'minute' } }]]];
    const reminders = [
      ['Reminder in 1 hour', dateKey(oneHourLater.getTime()), oneHourLater.toTimeString().slice(0, 5)],
      ['Tonight at 18:00', dayOfMonth(0), '18:00'],
      ['Reminder tomorrow at 09:00', dayOfMonth(1), '09:00'],
      ['Reminder next week at 09:00', dayOfMonth(7), '09:00'],
    ].filter(([label], i) => ruleQuery ? true : (!q ? i === 2 : containsText(label, q)));
    const items = [
      ...(people.length ? [{ title: 'People' }] : []),
      ...people.map(k => ({ name: k.name, icon: '👤', description: k.ben ? 'You' : '', click: () => this.mentionAdd(['‣', [['u', k.id]]], follow) })),
      { title: 'Pages' },
      ...pages.map(s => ({ name: s.title, icon: s.icon || '📄', click: () => this.mentionAdd(['‣', [['p', s.id]]], follow) })),
      ...(pages.length ? [] : [{ name: 'No matching page', icon: '·', inactive: true }]),
      { title: 'Date and reminder' },
      ...[['Today', 0], ['Tomorrow', 1], ['Next week', 7]].filter(([label]) => containsText(label, q) || !q)
        .map(([label, n]) => ({ name: label, icon: '📅', description: writeDate(dayOfMonth(n)), click: () => this.mentionAdd(['‣', [['d', { type: 'date', start_date: dayOfMonth(n) }]]], follow) })),
      ...reminders.map(([label, date, timeOfDay]) => ({ name: label, icon: '⏰', description: writeDate(date) + ' ' + timeOfDay, click: () => this.mentionAdd(remind(date, timeOfDay), follow) })),
    ];
    if (!personList().length && !this.personRequested) { this.personRequested = true; loadPeople().then(() => { if (this.mentionMenu === follow && this.openMenu) this.mentionMenusuOpen(query); }); }
    if (this.openMenu) { const old = this.openMenu; this.openMenu = null; old.close(); }
    this.mentionMenu = follow;
    this.openMenu = menu(caretBox() || this.shell, items, { width: 300, on_close: () => { if (this.openMenu === newMenu) { this.mentionMenu = null; this.openMenu = null; } } });
    const newMenu = this.openMenu;
  }

  // Clicking a date mention edits the date, time and reminder
  dateMentionEdit(el) {
    const blockEl = el.closest('.block[data-id]');
    const m = el.closest('.text');
    const b = blockEl && B[blockEl.dataset.id];
    if (!b || !m) return;
    const order = [...m.querySelectorAll('.mention[data-d]')].indexOf(el);
    let d;
    try { d = JSON.parse(el.dataset.d); } catch { return; }
    const date = h('input', { class: 'input', type: 'date', value: d.start_date || '' });
    const timeOfDay = h('input', { class: 'input', type: 'time', value: d.start_time || '' });
    const OPTION = [['', 'None'], ['0:minute', 'At time of event'], ['5:minute', '5 minutes before'], ['30:minute', '30 minutes before'],
      ['1:hour', '1 hour before'], ['1:day', '1 day before'], ['2:day', '2 days before'], ['1:week', '1 week before']];
    const rule = h('select', { class: 'input' }, ...OPTION.map(([v, label]) => h('option', { value: v, text: label })));
    rule.value = d.reminder ? `${d.reminder.value || 0}:${d.reminder.unit || 'minute'}` : '';
    if (![...rule.options].some(o => o.value === rule.value)) rule.value = '0:minute';
    const not = h('div', { class: 'muted small-text', text: 'If no time is set, the reminder is calculated for 09:00.' });
    popover(el, h('div', { class: 'date-picker' }, h('label', {}, 'Date'), date, h('label', {}, 'Time'), timeOfDay,
      h('label', {}, 'Reminder'), rule, not), { width: 240, on_close: () => {
      const newItem = { type: 'date', start_date: date.value || d.start_date };
      if (timeOfDay.value) newItem.start_time = timeOfDay.value;
      if (rule.value) { const [v, u] = rule.value.split(':'); newItem.reminder = { value: Number(v), unit: u }; if (!timeOfDay.value) newItem.reminder.time = '09:00'; }
      if (JSON.stringify(newItem) === JSON.stringify(d)) return;
      let n = -1;
      const rt = (b.properties.title || []).map(p => {
        if (!Array.isArray(p) || !(p[1] || []).some(x => x[0] === 'd')) return p;
        n++;
        return n === order ? ['‣', [['d', newItem]]] : p;
      });
      b.properties.title = rt;
      takePending('t:' + b.id);
      tx([op.set('block', b.id, ['properties', 'title'], rt)]);
      textWrite(m, rt);
      if (newItem.reminder) notify('⏰ Reminder set: ' + writeDate(newItem.start_date) + ' ' + (newItem.start_time || '09:00'));
    } });
  }

  mentionAdd(piece, follow) {
    this.mentionMenu = null;
    if (!follow) return;
    const { m, b, placeInfo: position } = this.triggerTextDelete(follow);
    const newItem = rtMerge(rtSlice(b.properties.title, 0, position), [piece, [' ']], rtSlice(b.properties.title, position));
    b.properties.title = newItem;
    takePending('t:' + b.id);
    tx([op.set('block', b.id, ['properties', 'title'], newItem)]);
    if (m) { textWrite(m, newItem); m.focus(); setCaret(m, position + 2); }
  }

  // click
  click(e) {
    const t = e.target;
    const go = t.closest('[data-go]');
    if (go && this.shell.contains(go)) { e.preventDefault(); emit('go', go.dataset.go); return; }
    const scroll = t.closest('[data-scroll]');
    if (scroll) { e.preventDefault(); this.goToBlock(scroll.dataset.scroll); return; }
    const mention = t.closest('.mention[data-p]');
    if (mention) { e.preventDefault(); emit('go', mention.dataset.p); return; }
    const dateB = t.closest('.mention[data-d]');
    if (dateB && this.shell.contains(dateB)) { e.preventDefault(); if (!this.locked) this.dateMentionEdit(dateB); return; }
    const ieq = t.closest('.ieq');
    if (ieq && !this.locked) { this.rowInnerEquationEdit(ieq); return; }
    const a = t.closest('.text a[href]');
    if (a) { e.preventDefault(); this.linkBalonu(a); return; }
    if (t.closest('.commented')) { const block = t.closest('.block'); if (block) emit('open-comments', { blockId: block.dataset.id }); }
    const blockEl = t.closest('.block');
    if (!blockEl || !this.shell.contains(blockEl)) { if (!t.closest('.popover')) this.choice([]); return; }
    const id = blockEl.dataset.id;
    if (t.classList.contains('todo-box')) { e.preventDefault(); if (!this.locked) this.todoChange(id); return; }
    if (t.classList.contains('toggle-arrow')) { this.toggleChange(id); return; }
    if (t.classList.contains('callout-icon') && !this.locked) {
      pickEmoji(t, { kaldirilabilir: false }).then(em => { if (em) this.formatWrite('page_icon', em, id); });
      return;
    }
    if (t.classList.contains('hold')) { this.choice(this.selected.includes(id) ? this.selected : [id]); this.blockMenusu(id, t); return; }
    if (t.classList.contains('hold-add')) { this.belowAddAndMenu(id, e.altKey); return; }
    if (t.closest('.empty-media') && t.closest('.empty-media').dataset.mediaItems && !this.locked) { this.mediaSelect(id, t.closest('.empty-media')); return; }
    if (t.closest('.equation') && B[id].type === 'equation' && !this.locked) { this.equationEdit(id, t.closest('.equation')); return; }
    if (['divider', 'image', 'video', 'file', 'bookmark', 'embed', 'equation'].includes(B[id].type) && !t.closest('.text, a, iframe, video')) this.choice([id]);
  }

  linkBalonu(a) {
    const url = a.dataset.href || a.getAttribute('href');
    const m = a.closest('.text');
    const p = popover(a, h('div', { class: 'connection-bubble' },
      h('span', { class: 'connection-url', text: url }),
      h('button', { class: 'small-button', text: 'Open', onclick: () => { p.close(); window.open(safeUrl(url), '_blank', 'noopener'); } }),
      h('button', { class: 'small-button', text: 'Copy', onclick: () => { p.close(); copyToClipboard(url); } }),
      !this.locked ? h('button', { class: 'small-button', text: 'Edit', onclick: () => { p.close(); this.linkDuzenle(m, a); } }) : null));
  }

  linkDuzenle(m, a) {
    const r = document.createRange();
    r.selectNodeContents(a);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    this.linkAdd(m);
  }

  belowAddAndMenu(id, onTop) {
    const b = B[id];
    const r = createBlockOps(b.parent_id, { rt: [['/']], placeInfo: onTop ? { before: id } : { after: id } });
    tx(r.ops);
    this.refreshParent(b.parent_id);
    this.focusTo(r.id, 1);
    const m = this.shell.querySelector(`.text[data-id="${CSS.escape(r.id)}"]`);
    this.slash = { id: r.id, begin: 0 };
    this.openMenu = menu(m || this.shell, this.commandItems(), { width: 300, on_close: () => { this.slash = null; this.openMenu = null; } });
  }

  equationEdit(id, target) {
    const b = B[id];
    const field = h('textarea', { class: 'input code-input', rows: 4, placeholder: 'example: \\frac{a}{b} + \\sqrt{x^2}' });
    field.value = rtText(b.properties?.title);
    const preview = h('div', { class: 'equation-preview' });
    const updateRow = () => { preview.innerHTML = field.value ? texMathml(field.value, true) : ''; };
    field.addEventListener('input', updateRow);
    updateRow();
    const save = () => {
      p.close();
      b.properties = { ...b.properties, title: field.value ? [[field.value]] : [] };
      tx([op.set('block', id, ['properties', 'title'], b.properties.title)]);
      this.refreshBlock(id);
    };
    field.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) { e.preventDefault(); save(); } });
    const p = popover(target, h('div', { class: 'equation-layout' }, field, preview,
      h('div', { class: 'row' }, h('small', { class: 'muted', text: 'Supported: \\frac \\sqrt ^ _ \\sum \\int, Greek letters' }),
        h('button', { class: 'button blue', text: 'OK', onclick: save }))), { width: 420 });
    setTimeout(() => field.focus(), 0);
  }

  rowInnerEquationEdit(el) {
    const m = el.closest('.text');
    const id = m.dataset.id;
    const b = B[id];
    const order = [...m.querySelectorAll('.ieq')].indexOf(el);
    ask('Inline equation (TeX)', el.dataset.e).then(tex => {
      if (tex === null) return;
      let n = -1;
      const newItem = b.properties.title.map(p => {
        if ((p[1] || []).some(x => x[0] === 'e')) { n++; if (n === order) return tex ? ['⁍', [['e', tex]]] : ['']; }
        return p;
      });
      b.properties.title = rtMerge(newItem);
      tx([op.set('block', id, ['properties', 'title'], b.properties.title)]);
      this.refreshBlock(id);
    });
  }

  focusEntered(e) {
    const m = e.target.closest?.('.text');
    if (m && this.selected.length) this.choice([]);
    if (m) emit('odak', { page: this });
  }

  focusLeft(e) {
    const m = e.target.closest?.('.text.code');
    if (m) {
      const b = B[m.dataset.id];
      if (b) { const t = rtText(b.properties?.title); m.innerHTML = highlightCode(t, m.dataset.language) + (t.endsWith('\n') ? '<br>' : ''); }
    }
  }

  // block selection
  choice(ids) {
    this.shell.querySelectorAll('.block.selected').forEach(e => e.classList.remove('selected'));
    this.selected = ids.filter(i => B[i]);
    for (const id of this.selected) this.shell.querySelector(`.block[data-id="${CSS.escape(id)}"]`)?.classList.add('selected');
    if (this.selected.length) emit('odak', { page: this });
  }

  selectedKey(e) {
    if (!this.selected.length) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    const shown = [...this.shell.querySelectorAll('.blocks .block')].map(x => x.dataset.id).filter(id => !x_closed(this.shell, id));
    const first = this.selected[0], lastItem = this.selected.at(-1);
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      const ops = [];
      const parents = new Set();
      for (const id of this.rootSelected()) {
        parents.add(B[id].parent_id);
        if (B[id].type === 'page' || B[id].type === 'collection_view_page') ops.push(...trashMoveOps(id)); else ops.push(...deleteBlockOps(id));
      }
      tx(ops);
      this.choice([]);
      this.drawAll();
      emit('tree', null);
      return true;
    }
    if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); this.multiply(this.rootSelected()); return true; }
    if (ctrl && e.key.toLowerCase() === 'c') { e.preventDefault(); this.selectedCopy(); return true; }
    if (ctrl && e.key.toLowerCase() === 'x') { e.preventDefault(); this.selectedCopy(); tx(this.rootSelected().flatMap(id => deleteBlockOps(id))); this.choice([]); this.drawAll(); return true; }
    if (e.key === 'Escape') { this.choice([]); return true; }
    if (e.key === 'Enter') { e.preventDefault(); const id = this.selected[0]; this.choice([]); this.focusTo(id, 'last_time'); return true; }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const dirValue = e.key === 'ArrowUp' ? -1 : 1;
      if (ctrl && e.shiftKey) { if (this.selected.length === 1) { this.moveUpDown(this.selected[0], dirValue); this.choice([this.selected[0]]); } return true; }
      const ref = dirValue < 0 ? first : lastItem;
      const i = shown.indexOf(ref);
      const newItem = shown[i + dirValue];
      if (!newItem) return true;
      this.choice(e.shiftKey ? (dirValue < 0 ? [newItem, ...this.selected] : [...this.selected, newItem]) : [newItem]);
      this.shell.querySelector(`.block[data-id="${CSS.escape(newItem)}"]`)?.scrollIntoView({ block: 'nearest' });
      return true;
    }
    if (e.key === 'Tab') { e.preventDefault(); for (const id of this.rootSelected()) e.shiftKey ? this.bulge(id) : this.indent(id); this.choice(this.selected); return true; }
    if (ctrl && e.altKey && /^[0-9]$/.test(e.key)) {
      e.preventDefault();
      const type = ['text', 'heading1', 'heading2', 'heading3', 'todo', 'bulleted_list', 'numbered_list', 'toggle', 'code', 'page'][+e.key];
      for (const id of this.rootSelected()) this.convert(id, type);
      return true;
    }
    return false;
  }

  // From the selected blocks, drop those whose parent is also selected.
  rootSelected() {
    const s = new Set(this.selected);
    return this.selected.filter(id => { let p = B[id]?.parent_id; while (p) { if (s.has(p)) return false; p = B[p]?.parent_id; } return true; });
  }

  selectedCopy() {
    const rows = this.rootSelected().map(id => {
      const backup = { content: [id] };
      const fake = '__copy__';
      B[fake] = backup;
      const md = pageMarkdown(fake);
      delete B[fake];
      return md;
    });
    copyToClipboard(rows.join('\n'));
  }

  mouseDown(e) {
    if (e.button !== 0 || this.locked) return;
    const t = e.target;
    if (t.closest('.text, button, input, select, textarea, a, .db, iframe, video, .popover, .cover, .image-size, .page-icon')) {
      const sizeValue = t.closest('.image-size');
      if (sizeValue) this.imageResize(e, sizeValue.dataset.size);
      return;
    }
    const page = t.closest('.page');
    if (!page) return;
    // multi-selection by dragging from empty space (rubber band)
    const rangeStart = { x: e.clientX, y: e.clientY };
    let checkboxEl = null;
    const blocks = [...this.shell.querySelectorAll('.blocks > .block, .blocks .children > .block')];
    const move = parentPageId => {
      if (!checkboxEl && Math.hypot(parentPageId.clientX - rangeStart.x, parentPageId.clientY - rangeStart.y) < 6) return;
      if (!checkboxEl) { checkboxEl = h('div', { class: 'rubber' }); document.body.append(checkboxEl); getSelection().removeAllRanges(); }
      const x1 = Math.min(rangeStart.x, parentPageId.clientX), y1 = Math.min(rangeStart.y, parentPageId.clientY), x2 = Math.max(rangeStart.x, parentPageId.clientX), y2 = Math.max(rangeStart.y, parentPageId.clientY);
      Object.assign(checkboxEl.style, { left: x1 + 'px', top: y1 + 'px', width: (x2 - x1) + 'px', height: (y2 - y1) + 'px' });
      const chosen = blocks.filter(b => { const r = b.getBoundingClientRect(); return r.bottom > y1 && r.top < y2 && r.right > x1 && r.left < x2; }).map(b => b.dataset.id);
      this.choice(chosen);
    };
    const drop = () => {
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', drop);
      if (checkboxEl) { checkboxEl.remove(); this.choice(this.rootSelected()); }
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', drop);
  }

  imageResize(e, id) {
    e.preventDefault();
    const fig = e.target.closest('figure');
    const rangeStart = e.clientX, w0 = fig.offsetWidth;
    const max = fig.parentElement.offsetWidth;
    const move = parentPageId => { fig.style.width = Math.max(80, Math.min(max, w0 + (parentPageId.clientX - rangeStart))) + 'px'; };
    const drop = () => {
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', drop);
      B[id].format = { ...B[id].format, block_width: fig.offsetWidth };
      tx([op.set('block', id, ['format', 'block_width'], fig.offsetWidth)]);
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', drop);
  }

  // block menu
  blockMenusu(id, target, convertOnly = false) {
    const b = B[id];
    const convert = Object.entries(TYPE_NAMES).map(([type, [label, icon]]) => ({ name: label, icon, selected: b.type === type, click: () => { this.selected.length > 1 ? this.rootSelected().forEach(i => this.convert(i, type)) : this.convert(id, type); } }));
    if (convertOnly) { menu(target, convert, { width: 220 }); return; }
    const colors = [{ title: 'Text' }, ...COLORS.map(([k, label]) => ({ name: label, ikonHtml: `<span class="color-sample color-${k}">A</span>`, icon: 'A', click: () => this.blockRengi(k) })),
      { title: 'Background' }, ...COLORS.filter(([k]) => k !== 'default').map(([k, label]) => ({ name: label + ' background', ikonHtml: `<span class="color-sample color-${k}_background">A</span>`, icon: 'A', click: () => this.blockRengi(k + '_background') }))];
    const items = [
      { title: TYPE_NAMES[b.type]?.[0] || b.type },
      { name: 'Delete', icon: '🗑', shortcut: 'Del', click: () => this.selectedKey(new KeyboardEvent('keydown', { key: 'Delete' })) },
      { name: 'Duplicate', icon: '⧉', shortcut: 'Ctrl+D', click: () => this.multiply(this.rootSelected()) },
      { name: 'Convert', icon: '↻', alt: convert },
      { name: 'Color', icon: '🎨', alt: colors },
      // Tables keep their cells in rows, so an inserted text block would land inside the table.
      ...(['table', 'table_row'].includes(b.type) ? [] : [{ name: 'Ask AI', icon: '✨', click: () => openAiPanel(rtText(b.properties?.title), result => this.insertTextLines(id, result)) }]),
      { name: 'Copy link', icon: '🔗', click: () => copyToClipboard(`#/${this.rootId}?block=${id}`) },
      { name: 'Move', icon: '↪', click: () => this.moveMenu(target) },
      { name: 'Add comment', icon: '💬', click: () => emit('comment-start', { blockId: id }) },
      { splitter: true },
      { name: 'Last edited: ' + timeDiff(b.last_edited_time), icon: '🕘', inactive: true },
    ];
    menu(target, items, { filter: true, width: 260 });
  }

  // Adds each non-empty line of text as a new text block directly after the given block.
  insertTextLines(afterId, text) {
    const lines = String(text || '').split('\n').map(l => l.trimEnd()).filter(l => l.trim());
    if (!lines.length) return;
    const parentId = B[afterId].parent_id;
    const ops = [];
    let previous = afterId;
    for (const line of lines) {
      const r = createBlockOps(parentId, { rt: [[line]], placeInfo: { after: previous } });
      ops.push(...r.ops);
      previous = r.id;
    }
    tx(ops);
    this.refreshParent(parentId);
  }

  blockRengi(colorValue) {
    const ops = [];
    for (const id of this.rootSelected()) {
      const b = B[id];
      b.format = { ...b.format };
      if (colorValue === 'default') delete b.format.block_color; else b.format.block_color = colorValue;
      ops.push(op.set('block', id, ['format', 'block_color'], colorValue === 'default' ? null : colorValue));
    }
    tx(ops);
    this.rootSelected().forEach(id => this.refreshBlock(id));
  }

  convert(id, type) {
    const b = B[id];
    if (!b || b.type === type) return;
    if (type === 'page') {
      const childrenList = live(b.content);
      this.typeChange(id, 'page');
      if (childrenList.length) this.refreshBlock(id);
      return;
    }
    if (!TEXT_TYPES.has(b.type) && b.type !== 'code' && b.type !== 'page') return;
    this.typeChange(id, type, { format: type === 'todo' ? { checked: false } : undefined });
  }

  async multiply(ids) {
    const ops = [];
    let lastItem = null;
    for (const id of ids) {
      const b = B[id];
      const r = await copyOps(id, b.parent_id, b.parent_table || 'block', { after: lastItem && B[lastItem].parent_id === b.parent_id ? lastItem : id });
      ops.push(...r.ops);
      lastItem = r.id;
    }
    await tx(ops);
    this.drawAll();
    emit('tree', null);
  }

  async moveMenu(target) {
    const ids = this.rootSelected();
    await loadPageNames();
    const pages = [...appState.pages.values()].filter(s => !ids.includes(s.id) && !s.collection);
    menu(target, pages.map(s => ({
      name: s.title, icon: s.icon || '📄',
      click: async () => {
        if (!B[s.id]) await loadPage(s.id);
        const ops = [];
        let lastItem = live(B[s.id].content).at(-1);
        for (const id of ids) { ops.push(...moveOps(id, s.id, 'block', lastItem ? { after: lastItem } : {})); lastItem = id; }
        await tx(ops);
        notify(`${ids.length} block${ids.length === 1 ? '' : 's'} moved to "${s.title}"`);
        this.choice([]);
        this.drawAll();
        emit('tree', null);
      },
    })), { filter: true, width: 300 });
  }

  rightClick(e) {
    const cellEl = e.target.closest('.cell');
    if (cellEl && !this.locked) { e.preventDefault(); this.tableMenusu(cellEl, e.clientX, e.clientY); }
  }

  cellKey(e, m) {
    const table = B[m.dataset.table];
    const rows = live(table.content);
    const columns = table.format.table_block_column_order || [];
    let r = rows.indexOf(m.dataset.row), c = columns.indexOf(m.dataset.column);
    const go = (rr, cc) => {
      const h2 = this.shell.querySelector(`.cell[data-row="${CSS.escape(rows[rr])}"][data-column="${CSS.escape(columns[cc])}"]`);
      if (h2) { h2.focus(); setCaret(h2, rtLength(B[rows[rr]].properties?.[columns[cc]])); }
    };
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) { c--; if (c < 0) { c = columns.length - 1; r--; } }
      else { c++; if (c >= columns.length) { c = 0; r++; } }
      if (r >= rows.length) { this.tableRowAdd(table.id); setTimeout(() => this.shell.querySelector(`.cell[data-row="${CSS.escape(live(table.content).at(-1))}"]`)?.focus(), 0); return; }
      if (r >= 0) go(r, c);
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (r + 1 >= rows.length) { const newItem = this.tableRowAdd(table.id); setTimeout(() => this.shell.querySelector(`.cell[data-row="${CSS.escape(newItem)}"][data-column="${CSS.escape(columns[c])}"]`)?.focus(), 0); }
      else go(r + 1, c);
    } else if (e.key === 'ArrowUp' && onFirstLine(m) && r > 0) { e.preventDefault(); go(r - 1, c); }
    else if (e.key === 'ArrowDown' && onLastLine(m) && r + 1 < rows.length) { e.preventDefault(); go(r + 1, c); }
  }

  // paste
  async paste(e) {
    const m = e.target.closest?.('.text');
    if (!m || !this.shell.contains(m)) return;
    const data = e.clipboardData;
    const fileList = [...(data.files || [])];
    if (fileList.length && !m.dataset.title && !m.classList.contains('cell')) {
      e.preventDefault();
      const id = m.dataset.id;
      let lastItem = id;
      for (const d of fileList) {
        try {
          const r = await fileLoad(d);
          const type = d.type.startsWith('image/') ? 'image' : d.type.startsWith('video/') ? 'video' : 'file';
          const y = createBlockOps(B[id].parent_id, { type, placeInfo: { after: lastItem }, format: { display_source: r.url, file_name: r.name, file_size: r.size } });
          await tx(y.ops);
          lastItem = y.id;
        } catch (err) { notify(err.message, 'error'); }
      }
      this.refreshParent(B[id].parent_id);
      return;
    }
    const text = data.getData('text/plain') || '';
    const html = data.getData('text/html') || '';
    if (!text && !html) return;
    e.preventDefault();
    if (m.dataset.title || m.classList.contains('cell') || m.classList.contains('code')) {
      document.execCommand('insertText', false, m.dataset.title ? text.replace(/\s*\n\s*/g, ' ') : text);
      return;
    }
    const id = m.dataset.id;
    const b = B[id];
    const s = selectionRange(m);
    if (/^https?:\/\/\S+$/.test(text.trim()) && s && !s.emptyFlag) {
      const newItem = rtFormat(b.properties.title, s.a, s.b, ['a', text.trim()], true);
      b.properties.title = newItem;
      textWrite(m, newItem);
      this.textSave(id, newItem);
      return;
    }
    // Word / Google Docs / web page: keep the title, lists, bold, links and tables in text/html
    let list = null;
    if (html) {
      try { const l = htmlBlocks(html); if (preferHtml(l, text)) list = l; } catch (err) { console.warn('HTML paste', err); }
    }
    if (!list) {
      if (!text.includes('\n')) { document.execCommand('insertText', false, text); return; }
      list = mdBlocks(text);
    }
    if (!list.length) return;
    // first row goes into the current block, the rest below
    const rt = b.properties.title;
    const leftSide = rtSlice(rt, 0, s.a), rightSide = rtSlice(rt, s.b);
    const first = list[0];
    const ops = [];
    takePending('t:' + id);
    let remaining = list;
    // the first piece is pasted into the current block only if the block is empty or the same type; a title is never pasted into a filled paragraph
    if (TEXT_TYPES.has(first.type) && first.nestLevel === 0 && (!rtLength(leftSide) || first.type === 'text' || first.type === b.type)) {
      b.properties.title = rtMerge(leftSide, first.rt);
      ops.push(op.set('block', id, ['properties', 'title'], b.properties.title));
      if (!rtLength(leftSide) && first.type !== b.type && b.type === 'text') { b.type = first.type; ops.push(op.set('block', id, ['type'], first.type)); }
      remaining = list.slice(1);
      if (!remaining.length) {
        // single formatted text piece: the part to the right of the cursor stays in the same block
        const cursor = rtLength(b.properties.title);
        b.properties.title = rtMerge(b.properties.title, rightSide);
        ops[0] = op.set('block', id, ['properties', 'title'], b.properties.title);
        tx(ops);
        this.refreshParent(b.parent_id);
        this.focusTo(id, cursor);
        return;
      }
    } else {
      b.properties.title = leftSide;
      ops.push(op.set('block', id, ['properties', 'title'], leftSide));
    }
    const r = blocksAddOps(b.parent_id, { after: id }, remaining);
    ops.push(...r.ops);
    let lastId = r.idler.at(-1) || id;
    if (rtLength(rightSide)) { const y = createBlockOps(B[lastId].parent_id, { rt: rightSide, placeInfo: { after: lastId } }); ops.push(...y.ops); }
    tx(ops);
    this.refreshParent(b.parent_id);
    this.focusTo(lastId, 'last_time');
  }

  // drag and drop
  dragBegin(e) {
    const hold = e.target.closest?.('.hold');
    if (!hold) return;
    const el = hold.closest('.block');
    const id = el.dataset.id;
    const ids = this.selected.includes(id) ? this.rootSelected() : [id];
    this.surukle = { ids };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', ids.map(i => rtText(B[i].properties?.title)).join('\n'));
    e.dataTransfer.setDragImage(el, 20, 14);
    this.choice(ids);
  }

  dragOver(e) {
    const isFile = e.dataTransfer.types.includes('Files');
    if (!this.surukle && !isFile) return;
    const block = e.target.closest?.('.block');
    if (!block || !this.shell.contains(block) || block.closest('.db')) { this.dashboardHide(); return; }
    const id = block.dataset.id;
    if (this.surukle && this.surukle.ids.some(s => s === id || block.closest(`.block[data-id="${CSS.escape(s)}"]`))) { this.dashboardHide(); return; }
    e.preventDefault();
    const r = block.getBoundingClientRect();
    let spot = e.clientY < r.top + Math.min(r.height / 2, 16) ? 'ust' : 'alt';
    if (!isFile && e.clientX > r.right - 48 && !block.closest('.column') && B[id].parent_id === this.rootId) spot = 'sag';
    this.dropTarget = { id, place2: spot };
    if (!this.gauge) { this.gauge = h('div', { class: 'drop-indicator' }); document.body.append(this.gauge); }
    const g = this.gauge;
    g.hidden = false;
    if (spot === 'sag') Object.assign(g.style, { left: r.right - 2 + 'px', top: r.top + 'px', width: '4px', height: r.height + 'px' });
    else Object.assign(g.style, { left: r.left + 'px', top: (spot === 'ust' ? r.top - 2 : r.bottom - 2) + 'px', width: r.width + 'px', height: '4px' });
  }

  dashboardHide() { if (this.gauge) this.gauge.hidden = true; this.dropTarget = null; }

  async drop(e) {
    const target = this.dropTarget;
    this.dashboardHide();
    if (!target) return;
    e.preventDefault();
    const hb = B[target.id];
    if (!this.surukle && e.dataTransfer.files.length) {
      let lastItem = target.id;
      for (const d of e.dataTransfer.files) {
        const rule = MEDIA_MIME[hb.type];
        if (rule && !rule.test(d.type) && !(hb.type === 'pdf' && /\.pdf$/i.test(d.name))) {
          notify(`This block accepts ${MEDIA_LABEL[hb.type]} files only`, 'error');
          continue;
        }
        try {
          const r = await fileLoad(d);
          const type = d.type.startsWith('image/') ? 'image' : d.type.startsWith('video/') ? 'video' : 'file';
          const y = createBlockOps(hb.parent_id, { type, placeInfo: { after: lastItem }, format: { display_source: r.url, file_name: r.name, file_size: r.size } });
          await tx(y.ops);
          lastItem = y.id;
        } catch (err) { notify(err.message, 'error'); }
      }
      this.refreshParent(hb.parent_id);
      return;
    }
    const ids = this.surukle.ids;
    this.surukle = null;
    const ops = [];
    if (target.place2 === 'sag') {
      const list = createBlockOps(hb.parent_id, { type: 'column_list', placeInfo: { before: hb.id } });
      const s1 = createBlockOps(list.id, { type: 'column', format: { column_ratio: 1 } });
      const s2 = createBlockOps(list.id, { type: 'column', format: { column_ratio: 1 } });
      ops.push(...list.ops, ...s1.ops, ...s2.ops, ...moveOps(hb.id, s1.id));
      let lastItem = null;
      for (const id of ids) { ops.push(...moveOps(id, s2.id, 'block', lastItem ? { after: lastItem } : {})); lastItem = id; }
    } else {
      let position = target.place2 === 'ust' ? { before: hb.id } : { after: hb.id };
      for (const id of ids) {
        if (id === hb.id) continue;
        ops.push(...moveOps(id, hb.parent_id, hb.parent_table || 'block', position));
        position = { after: id };
      }
    }
    await tx(ops);
    this.drawAll();
    this.choice(ids);
  }

  dragEnd() { this.dashboardHide(); this.surukle = null; }
}

function x_closed(holder, id) {
  const el = holder.querySelector(`.block[data-id="${CSS.escape(id)}"]`);
  return !el || !!el.closest('.children[hidden]');
}
