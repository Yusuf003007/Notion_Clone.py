// Find and replace in a page (Ctrl+F, Ctrl+H).
// Matches are painted with the CSS Custom Highlight API; no marks are
// added to the page DOM. "Replace all" is a single transaction; Ctrl+Z undoes all of it together.
import { B, op, tx, takePending, emit, event, titleText } from './api.js';
import { rtText, rtSlice, rtMerge } from './rich_text.js';
import { h, notify, fold } from './ui.js';

const SUPPORT = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const SKIP = 'button, select, option, input, textarea, .block-handle, .title-tool, .find-bar, .db-tool, .db-tabs, [hidden]';

let appState = null;   // { page, box, input, new, counter, matches, active, caseSensitive, word }

// Character-by-character folding: each UTF-16 unit maps to one unit so positions stay the same.
function foldSame(s, caseFold) {
  if (caseFold) return s;
  let o = '';
  for (const c of s) {
    const k = fold(c);
    o += k.length === c.length ? k : c.toLowerCase().length === c.length ? c.toLowerCase() : c;
  }
  return o;
}

const WORD = /[\p{L}\p{N}_]/u;

// finds the text inside a text; returns a list of [start, end]
function eslesmeler(text, searched, { bigSmall: caseFold, wordItem: word }) {
  if (!searched) return [];
  const m = foldSame(text, caseFold), q = foldSame(searched, caseFold);
  const out = [];
  for (let i = m.indexOf(q); i !== -1; i = m.indexOf(q, i + q.length)) {
    if (word && ((i > 0 && WORD.test(text[i - 1])) || WORD.test(text[i + q.length] || ''))) continue;
    out.push([i, i + q.length]);
  }
  return out;
}

// Collects the page text into groups: each group is one editable field (block text, cell, database cell).
function groups(rootNode) {
  const map = new Map();
  const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (!n.nodeValue || n.parentElement?.closest(SKIP)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement.closest('.text, td, .db-hucre, .db-card, .db-row-title, .db-title') || n.parentElement;
    let g = map.get(el);
    if (!g) map.set(el, g = { el, nodes: [], text: '' });
    g.nodes.push({ n, begin: g.text.length });
    g.text += n.nodeValue;
  }
  return [...map.values()];
}

function range(g, a, b) {
  const r = document.createRange();
  const searchOne = k => {
    let s = g.nodes[0];
    for (const d of g.nodes) { if (d.begin <= k) s = d; else break; }
    return [s.n, Math.min(k - s.begin, s.n.nodeValue.length)];
  };
  r.setStart(...searchOne(a));
  r.setEnd(...searchOne(b));
  return r;
}

// The replaceable source of a group: block title or simple table cell.
function source(el) {
  if (!el.matches?.('.text')) return null;
  if (el.classList.contains('cell')) {
    const { row, column: column } = el.dataset;
    return B[row] ? { id: row, pathBar: ['properties', column], keyword: 'h:' + row + column } : null;
  }
  const id = el.dataset.id;
  return B[id] ? { id, pathBar: ['properties', 'title'], keyword: 't:' + id, title: !!el.dataset.title } : null;
}

const rtTake = k => {
  let v = B[k.id];
  for (const p of k.pathBar) v = v?.[p];
  return Array.isArray(v) ? v : [];
};

function lookup() {
  if (!appState) return;
  const q = appState.input.value;
  const rootNode = appState.page.shell.querySelector('.page-body') || appState.page.shell;
  appState.eslesmeler = [];
  if (q) {
    for (const g of groups(rootNode)) {
      for (const [a, b] of eslesmeler(g.text, q, appState)) appState.eslesmeler.push({ g, a, b, r: range(g, a, b) });
    }
  }
  if (appState.active >= appState.eslesmeler.length) appState.active = appState.eslesmeler.length ? 0 : -1;
  if (appState.active < 0 && appState.eslesmeler.length) appState.active = 0;
  paint(false);
}

function paint(scroll = true) {
  const n = appState.eslesmeler.length;
  appState.countdown.textContent = !appState.input.value ? '' : n ? `${appState.active + 1}/${n}` : 'Not found';
  appState.box.classList.toggle('none', !!appState.input.value && !n);
  if (SUPPORT) {
    CSS.highlights.set('find-all', new Highlight(...appState.eslesmeler.map(e => e.r)));
    const ak = appState.eslesmeler[appState.active];
    if (ak) CSS.highlights.set('find-active', new Highlight(ak.r)); else CSS.highlights.delete('find-active');
  }
  const ak = appState.eslesmeler[appState.active];
  if (ak && scroll) {
    const checkboxEl = ak.r.getBoundingClientRect();
    if (checkboxEl.top < 90 || checkboxEl.bottom > innerHeight - 40) (ak.r.startContainer.parentElement).scrollIntoView({ block: 'center' });
    if (!SUPPORT) { const s = getSelection(); s.removeAllRanges(); s.addRange(ak.r); }
  }
}

function go(dirValue) {
  const n = appState.eslesmeler.length;
  if (!n) return;
  appState.active = (appState.active + dirValue + n) % n;
  paint();
}

// Replace: finds the same matches in each source's rich text and swaps them while keeping the marks.
function rtChange(rt, q, newItem, option, only) {
  const text = rtText(rt);
  let list = eslesmeler(text, q, option);
  if (only !== undefined) list = list[only] ? [list[only]] : [];
  let numberValue = 0;
  for (const [a, b] of list.reverse()) {
    if (rtText(rtSlice(rt, a, b)) !== text.slice(a, b)) continue;   // a mention-like piece that cannot be split
    const marker = rtSlice(rt, a, a + 1)[0]?.[1];
    rt = rtMerge(rtSlice(rt, 0, a), newItem ? [marker ? [newItem, marker] : [newItem]] : [], rtSlice(rt, b));
    numberValue++;
  }
  return { rt, number: numberValue };
}

function apply(changes) {
  const ops = [];
  for (const { k, rt } of changes) {
    takePending(k.keyword);
    let target = B[k.id];
    for (const p of k.pathBar.slice(0, -1)) target = (target[p] ||= {});
    target[k.pathBar[k.pathBar.length - 1]] = rt;
    ops.push(op.set('block', k.id, k.pathBar, rt));
    if (k.title) emit('title', { id: k.id, text: titleText(B[k.id]) });
  }
  if (!ops.length) return;
  tx(ops);
  const holder = appState.page.shell, scroll = holder.scrollTop;
  appState.page.drawAll();
  holder.scrollTop = scroll;
}

function change(all) {
  if (appState.page.locked) { notify('Page locked', 'error'); return; }
  const q = appState.input.value, newItem = appState.newItem.value;
  if (!q) return;
  const changes = [];
  let totalCount = 0;
  if (all) {
    const seen = new Set();
    for (const { g } of appState.eslesmeler) {
      const k = source(g.el);
      if (!k || seen.has(k.keyword)) continue;
      seen.add(k.keyword);
      const s = rtChange(rtTake(k), q, newItem, appState);
      if (s.number) { changes.push({ k, rt: s.rt }); totalCount += s.number; }
    }
  } else {
    const ak = appState.eslesmeler[appState.active];
    const k = ak && source(ak.g.el);
    if (!k) { notify('This match cannot be replaced here', 'error'); return; }
    const order = appState.eslesmeler.filter(e => e.g === ak.g).indexOf(ak);
    const s = rtChange(rtTake(k), q, newItem, appState, order);
    if (s.number) { changes.push({ k, rt: s.rt }); totalCount = 1; }
  }
  if (!totalCount) { notify('No matches were replaced'); return; }
  apply(changes);
  if (all) notify(`${totalCount} matches replaced. Press Ctrl+Z to undo.`);
  lookup();
  if (!all) paint();
}

export function findClose() {
  if (!appState) return;
  if (SUPPORT) { CSS.highlights.delete('find-all'); CSS.highlights.delete('find-active'); }
  appState.box.remove();
  appState.cozucu();
  appState = null;
}

export function openFind(page, { replaceValue: replaceMode = false } = {}) {
  if (!page?.rootId) return;
  const selection = String(getSelection() || '').trim();
  if (appState && appState.page !== page) findClose();
  if (!appState) {
    const input = h('input', { class: 'find-input', placeholder: 'Find in page…', spellcheck: 'false' });
    const newItem = h('input', { class: 'find-input', placeholder: 'Replace with…', spellcheck: 'false' });
    const counter = h('span', { class: 'find-counter' });
    const choice = (label, title, keyName) => h('button', {
      class: 'find-button select', text: label, title: title,
      onclick: e => { appState[keyName] = !appState[keyName]; e.currentTarget.classList.toggle('active', appState[keyName]); lookup(); paint(); },
    });
    const row2 = h('div', { class: 'find-row change-row' }, newItem,
      h('button', { class: 'find-button written', text: 'Replace', onclick: () => change(false) }),
      h('button', { class: 'find-button written', text: 'Replace all', onclick: () => change(true) }));
    const checkboxEl = h('div', { class: 'find-bar' },
      h('div', { class: 'find-row' },
        h('button', { class: 'find-button open-close', text: '›', title: 'Replace (Ctrl+H)', onclick: () => openReplace(!checkboxEl.classList.contains('change')) }),
        input, counter,
        choice('Aa', 'Match case', 'buyukKucuk'),
        choice('ab', 'Whole word', 'word'),
        h('button', { class: 'find-button', text: '↑', title: 'Previous (Shift+Enter)', onclick: () => go(-1) }),
        h('button', { class: 'find-button', text: '↓', title: 'Next (Enter)', onclick: () => go(1) }),
        h('button', { class: 'find-button', text: '✕', title: 'Close (Esc)', onclick: findClose })),
      row2);
    const openReplace = openIt => {
      checkboxEl.classList.toggle('change', openIt);
      checkboxEl.querySelector('.open-close').textContent = openIt ? '⌄' : '›';
      if (openIt && page.locked) newItem.placeholder = 'Page locked';
      newItem.disabled = !!page.locked;
    };
    let timestamp;
    const again = () => { clearTimeout(timestamp); timestamp = setTimeout(() => { if (appState) { lookup(); } }, 250); };
    input.addEventListener('input', () => { appState.active = 0; lookup(); paint(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); findClose(); }
    });
    newItem.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); change(e.ctrlKey || e.metaKey); }
      else if (e.key === 'Escape') { e.preventDefault(); findClose(); }
    });
    // refresh matches when the page changes or is redrawn
    const drawnFlag = e => { if (!appState) return; if (e.detail?.page === page) again(); };
    event.addEventListener('page-drawn', drawnFlag);
    page.shell.addEventListener('input', again);
    appState = {
      page, box: checkboxEl, input, newItem, countdown: counter, eslesmeler: [], active: -1, bigSmall: false, wordItem: false, openReplaceBox: openReplace,
      cozucu: () => { event.removeEventListener('page-drawn', drawnFlag); page.shell.removeEventListener('input', again); },
    };
    (page.peek ? page.shell.parentElement : document.body).append(checkboxEl);
    if (page.peek) checkboxEl.classList.add('peek');
  }
  appState.openReplaceBox(replaceMode || appState.box.classList.contains('change'));
  if (selection && !selection.includes('\n') && selection.length < 200) appState.input.value = selection;
  appState.input.focus();
  appState.input.select();
  lookup();
  paint();
}

export const isFindOpen = () => !!appState;
