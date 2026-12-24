// Sekme cubugu.
// Ctrl+T new tab, Ctrl+W close, Ctrl+Tab / Ctrl+Shift+Tab switch, middle click closes,
// Ctrl+click in the sidebar opens the page in a new tab. Tabs are restored on reopen.
import { pageName } from './api.js';
import { h } from './ui.js';
import { ICON } from './icons.js';

const KEY = 'tabs';
export const SPECIAL_ROUTES = { 'main-page': ['parentPageId', 'Home'], calendar: ['calendar', 'Calendar'], pomodoro: ['todo', 'Pomodoro'], habits: ['graph', 'Habit Tracker'], studyai: ['ai', 'AI Study Assistant'] };

let list = [];          // [{ route }]  route: 'main-page' | 'calendar' | '<page-id>' | '<id>?block=<id>'
let active = 0;
let holder = null;
let goFn = () => {};
let drag = null;

function save() { localStorage.setItem(KEY, JSON.stringify({ list, active })); }
function loadData() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (d && Array.isArray(d.list) && d.list.length) {
      list = d.list.filter(s => s && typeof s.rota === 'string');
      active = Math.max(0, Math.min(d.active || 0, list.length - 1));
    }
  } catch { list = []; }
}

export function setupTabs(el, { go }) {
  holder = el;
  goFn = go;
  loadData();
  draw();
}

export const activeRoute = () => list[active]?.rota || null;

/** Address changed (page opened): update the active tab's route. */
export function routeChanged(route) {
  if (!list.length) { list = [{ rota: route }]; active = 0; }
  else list[active].rota = route;
  save();
  draw();
}

export function newTab(route = 'main-page') {
  list.splice(active + 1, 0, { rota: route });
  active += list.length > 1 ? 1 : 0;
  save();
  draw();
  goFn(route);
}

export function closeTab(i = active) {
  if (list.length <= 1) { list = [{ rota: 'main-page' }]; active = 0; save(); draw(); goFn('main-page'); return; }
  const wasActive = i === active;
  list.splice(i, 1);
  if (i < active) active -= 1;
  if (active >= list.length) active = list.length - 1;
  save();
  draw();
  if (wasActive) goFn(list[active].rota);
}

export function selectTab(i) {
  if (i < 0 || i >= list.length) return;
  active = i;
  save();
  draw();
  goFn(list[i].rota);
}

export const nextTab = (dirValue = 1) => selectTab((active + dirValue + list.length) % list.length);

/** When the page title or icon changes, refresh the tab labels. */
export function refreshTabs() { draw(); }

/** Close the tabs of a deleted page. */
export function closePageTabs(id) {
  for (let i = list.length - 1; i >= 0; i--) if (list[i].rota.split('?')[0] === id && list.length > 1) list.splice(i, 1);
  if (active >= list.length) active = list.length - 1;
  save();
  draw();
}

function tag(route) {
  const id = route.split('?')[0];
  if (SPECIAL_ROUTES[id]) return { svg: ICON[SPECIAL_ROUTES[id][0]], title: SPECIAL_ROUTES[id][1] };
  const s = pageName(id);
  return { emoji: s.icon, svg: s.icon ? null : ICON.page, title: s.title || 'Untitled' };
}

function draw() {
  if (!holder) return;
  holder.innerHTML = '';
  list.forEach((s, i) => {
    const e = tag(s.rota);
    const icon = e.svg ? h('span', { class: 'tab-icon', html: e.svg }) : h('span', { class: 'tab-icon emoji', text: e.emoji });
    const tab = h('div', {
      class: 'tab' + (i === active ? ' active' : ''), title: e.title, draggable: 'true',
      onclick: () => { if (i !== active) selectTab(i); },
      onauxclick: parentPageId => { if (parentPageId.button === 1) { parentPageId.preventDefault(); closeTab(i); } },
      onmousedown: parentPageId => { if (parentPageId.button === 1) parentPageId.preventDefault(); },
      ondragstart: parentPageId => { drag = i; parentPageId.dataTransfer.effectAllowed = 'move'; },
      ondragover: parentPageId => { if (drag !== null) parentPageId.preventDefault(); },
      ondrop: parentPageId => {
        parentPageId.preventDefault();
        if (drag === null || drag === i) return;
        const currentRoute = list[active];
        const [movedOne] = list.splice(drag, 1);
        list.splice(i, 0, movedOne);
        active = list.indexOf(currentRoute);
        drag = null;
        save();
        draw();
      },
      ondragend: () => { drag = null; },
    }, icon, h('span', { class: 'tab-name', text: e.title }),
    h('button', { class: 'tab-close', title: 'Close tab (Ctrl+W)', html: ICON.close, onclick: parentPageId => { parentPageId.stopPropagation(); closeTab(i); } }));
    holder.append(tab);
  });
  holder.append(h('button', { class: 'tab-new', title: 'New tab (Ctrl+T)', html: ICON.arti, onclick: () => newTab() }));
}
