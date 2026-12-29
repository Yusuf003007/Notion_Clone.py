// Shared UI pieces: DOM builder, menu, popover, modal, notification, emoji picker.
import { esc } from './rich_text.js';

// Search comparison: "connection" and "connection" should match the same results
const FOLD = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export const fold = m => String(m ?? '').toLocaleLowerCase('tr').normalize('NFC').replace(/[çğıöşüâîû]/g, c => FOLD[c]);
export const containsText = (text, q) => !q || fold(text).includes(fold(q));

export function h(tag, property = {}, ...childrenList) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(property || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of childrenList.flat()) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export const COLORS = [
  ['default', 'Default'], ['gray', 'Gray'], ['brown', 'Brown'], ['orange', 'Orange'],
  ['yellow', 'Yellow'], ['green', 'Green'], ['blue', 'Blue'], ['purple', 'Purple'], ['pink', 'Pink'], ['red', 'Red'],
];
export const randomColor = () => COLORS[1 + Math.floor(Math.random() * (COLORS.length - 1))][0];

// positioning

function placeAt(checkboxEl, target, { dirFlag: dirValue = 'alt', spaceChar: gap = 4 } = {}) {
  const r = target instanceof DOMRect || (target && 'left' in target && !(target instanceof Element))
    ? target : target.getBoundingClientRect();
  checkboxEl.style.visibility = 'hidden';
  document.body.append(checkboxEl);
  const placeMenu = () => {
    const g = checkboxEl.offsetWidth, y = checkboxEl.offsetHeight;
    let x = r.left, ty = dirValue === 'ust' ? r.top - y - gap : (r.bottom ?? r.top) + gap;
    if (dirValue === 'sag') { x = r.right + gap; ty = r.top; }
    if (x + g > innerWidth - 8) x = Math.max(8, innerWidth - g - 8);
    if (ty + y > innerHeight - 8) ty = dirValue === 'sag' ? innerHeight - y - 8 : r.top - y - gap;
    ty = Math.min(ty, innerHeight - y - 8);
    if (ty < 8) ty = 8;
    checkboxEl.style.left = x + 'px';
    checkboxEl.style.top = ty + 'px';
  };
  placeMenu();
  checkboxEl.style.visibility = '';
  // content may finish rendering after the first measure: place again
  requestAnimationFrame(placeMenu);
  setTimeout(placeMenu, 60);
}

const openLayers = [];
export function closeAll() { while (openLayers.length) openLayers.pop().close(); }
export const isLayerOpen = () => openLayers.length > 0;

document.addEventListener('mousedown', e => {
  for (let i = openLayers.length - 1; i >= 0; i--) {
    const k = openLayers[i];
    if (k.el.contains(e.target) || (k.haric && k.haric.contains && k.haric.contains(e.target))) break;
    k.close();
  }
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && openLayers.length) {
    const k = openLayers[openLayers.length - 1];
    if (!k.escYok) { e.stopPropagation(); e.preventDefault(); k.close(); }
  }
}, true);

export function popover(target, content, { class_name = '', dirFlag: dirValue, width, on_close, haric: except, escYok } = {}) {
  const el = h('div', { class: 'popover ' + class_name });
  if (width) el.style.width = width + 'px';
  el.append(content);
  const k = {
    el, haric: except, escYok,
    close() {
      const i = openLayers.indexOf(k);
      if (i < 0) return;
      openLayers.splice(i, 1);
      el.remove();
      on_close && on_close();
    },
    placeAt() { placeAt(el, target, { dirFlag: dirValue }); },
  };
  openLayers.push(k);
  placeAt(el, target, { dirFlag: dirValue });
  return k;
}

// menu
// items: {label, icon, description, shortcut, click(), alt: [...] | () => [...], selected, danger, divider, title, key}

export function menu(target, items, { filter = false, filterMetni: filterText = '', width = 260, dirFlag: dirValue, on_close, haric: except, disFilter: outerFilter, topClose } = {}) {
  const holder = h('div', { class: 'menu' });
  const input = filter ? h('input', { class: 'menu-filter', placeholder: 'Search...', value: filterText }) : null;
  const list = h('div', { class: 'menu-list' });
  if (input) holder.append(input);
  holder.append(list);
  let shown = [];
  let choice = 0;
  let altMenu = null;
  const p = popover(target, holder, { width, dirFlag: dirValue, on_close: () => { altMenu && altMenu.close(); on_close && on_close(); }, haric: except });

  function draw(q = '') {
    list.innerHTML = '';
    q = q.toLocaleLowerCase('tr');
    shown = [];
    let lastTitle = null;
    for (const o of items) {
      if (o.title) { lastTitle = h('div', { class: 'menu-title', text: o.title }); if (!q) list.append(lastTitle); continue; }
      if (o.splitter) { if (!q) list.append(h('div', { class: 'menu-divider' })); continue; }
      if (q && !containsText((o.name + ' ' + (o.keyword || '')), q)) continue;
      if (q && lastTitle && !lastTitle.isConnected) list.append(lastTitle);
      const i = shown.length;
      const row = h('div', { class: 'menu-item' + (o.danger ? ' danger' : '') + (o.inactive ? ' inactive' : '') },
        o.icon !== undefined ? h('span', { class: 'menu-icon', html: o.ikonHtml || esc(o.icon) }) : null,
        h('span', { class: 'menu-name' }, o.name, o.description ? h('small', { text: o.description }) : null),
        o.shortcut ? h('kbd', { text: o.shortcut }) : null,
        o.selected ? h('span', { class: 'menu-click', text: '✓' }) : null,
        o.alt ? h('span', { class: 'menu-arrow', text: '›' }) : null);
      row.addEventListener('mousemove', () => markAs(i));
      row.addEventListener('mousedown', e => e.preventDefault());
      row.addEventListener('click', () => run(i));
      list.append(row);
      shown.push({ o, row });
    }
    if (!shown.length) list.append(h('div', { class: 'menu-empty', text: 'No results' }));
    markAs(step(-1, 1));   // start on the first item that can be chosen ("No matching page" rows are skipped)
  }
  // Next selectable index from `from` in direction `dir` (wrapping); stays put if every row is inactive.
  function step(from, dir) {
    const n = shown.length;
    for (let k = 1; k <= n; k++) {
      const i = ((from + dir * k) % n + n) % n;
      if (!shown[i].o.inactive) return i;
    }
    return Math.max(0, from);
  }
  function markAs(i) {
    choice = Math.max(0, Math.min(i, shown.length - 1));
    shown.forEach((g, j) => g.row.classList.toggle('active', j === choice));
    shown[choice] && shown[choice].row.scrollIntoView({ block: 'nearest' });
  }
  function run(i) {
    const g = shown[i];
    if (!g || g.o.inactive) return;
    if (g.o.alt) {
      altMenu && altMenu.close();
      const bottomSide = typeof g.o.alt === 'function' ? g.o.alt() : g.o.alt;
      altMenu = menu(g.row, bottomSide, { dirFlag: 'sag', width: 220, filter: bottomSide.length > 12, topClose: () => { p.close(); topClose && topClose(); } });
      return;
    }
    p.close();
    topClose && topClose();
    g.o.click && g.o.click();
  }
  draw(filterText);
  const keyPress = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (shown.length) markAs(step(choice, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) markAs(step(choice, -1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(choice); }
    else if (e.key === 'ArrowRight' && shown[choice] && shown[choice].o.alt) { e.preventDefault(); run(choice); }
  };
  if (input) {
    input.addEventListener('input', () => draw(input.value));
    input.addEventListener('keydown', keyPress);
    setTimeout(() => input.focus(), 0);
  }
  return {
    close: () => p.close(),
    filtrele: q => draw(q),
    keyValue: e => { keyPress(e); return ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) && shown.length > 0; },
    bosMu: () => shown.length === 0,
    el: holder,
    disFilter: outerFilter,
  };
}

// modal / notification / questions

export function modal(content, { width = 560, class_name = '', on_close } = {}) {
  const backdrop = h('div', { class: 'modal-arka' });
  const checkboxEl = h('div', { class: 'modal ' + class_name, style: { width: width + 'px' } }, content);
  backdrop.append(checkboxEl);
  document.body.append(backdrop);
  const k = {
    el: checkboxEl,
    close() {
      const i = openLayers.indexOf(k);
      if (i >= 0) openLayers.splice(i, 1);
      backdrop.remove();
      on_close && on_close();
    },
  };
  backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) k.close(); });
  openLayers.push(k);
  return k;
}

export function notify(messageText, type = 'info', duration = 2600) {
  let holder = document.getElementById('notifications');
  if (!holder) { holder = h('div', { id: 'notifications' }); document.body.append(holder); }
  const b = h('div', { class: 'notification ' + type, text: messageText });
  holder.append(b);
  setTimeout(() => { b.classList.add('going'); setTimeout(() => b.remove(), 300); }, duration);
}

export function confirmBtn(messageText, { yes = 'Yes', danger = false } = {}) {
  return new Promise(resolveOne => {
    let outcome = false;
    const m = modal(h('div', { class: 'question' },
      h('p', { text: messageText }),
      h('div', { class: 'question-buttons' },
        h('button', { class: 'button', text: 'Cancel', onclick: () => m.close() }),
        h('button', { class: 'button ' + (danger ? 'red' : 'blue'), text: yes, onclick: () => { outcome = true; m.close(); } }))),
    { width: 380, on_close: () => resolveOne(outcome) });
    setTimeout(() => m.el.querySelector('.button:last-child').focus(), 0);
  });
}

export function ask(title, defaultValue = '', { cokRow: manyRow = false, description = '' } = {}) {
  return new Promise(resolveOne => {
    let outcome = null;
    const input = manyRow ? h('textarea', { class: 'input', rows: 6 }) : h('input', { class: 'input' });
    input.value = defaultValue;
    const done = () => { outcome = input.value; m.close(); };
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && (!manyRow || e.ctrlKey)) { e.preventDefault(); done(); } });
    const m = modal(h('div', { class: 'question' },
      h('h3', { text: title }), description ? h('p', { class: 'muted', text: description }) : null, input,
      h('div', { class: 'question-buttons' },
        h('button', { class: 'button', text: 'Cancel', onclick: () => m.close() }),
        h('button', { class: 'button blue', text: 'OK', onclick: done }))),
    { width: 440, on_close: () => resolveOne(outcome) });
    setTimeout(() => { input.focus(); input.select && input.select(); }, 0);
  });
}

// emoji

const EMOJI = {
  'Frequently used': '📄 📝 📚 📒 📌 📎 ✅ ☑️ ⭐ 🔥 💡 🚀 🎯 📊 📈 🗂️ 🗓️ 📅 🧠 💻 🐍 🔒 🔑 🛡️ ⚙️ 🧪 🎓 🏫 ✏️ 🖊️',
  'Faces': '😀 😃 😄 😁 😆 😅 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤓 😎 🧐 🤔 🤨 😐 😑 😶 🙄 😏 😴 😌 😮 😲 😳 🥺 😢 😭 😤 😡 🤯 😱 🥳 🤗 🤫 🤐 🥶 🥵',
  'People': '👍 👎 👏 🙌 👋 🤝 🙏 💪 👀 🧑‍💻 👩‍🏫 👨‍🎓 🧑‍🔬 🕵️ 🧑‍🎨 🏃 🚶 🧘',
  'Nature': '🌱 🌿 🍀 🌵 🌲 🌳 🌸 🌻 🌼 🍁 🍂 🌍 🌙 ⭐ ☀️ ⛅ 🌧️ ❄️ 🌈 🌊 🐶 🐱 🦊 🐻 🐼 🐨 🦁 🐸 🐢 🐝 🦋 🐙',
  'Food': '🍎 🍊 🍋 🍉 🍇 🍓 🍒 🥑 🥕 🌽 🍞 🧀 🍕 🍔 🍟 🌮 🍜 🍣 🍪 🍩 🍫 ☕ 🍵 🧃',
  'Objects': '📱 💻 🖥️ ⌨️ 🖱️ 💾 📷 🎥 📺 📻 ⏰ ⌛ 🔋 🔌 💰 💳 📦 📫 📮 🗃️ 🗄️ 📁 📂 🧾 📋 📐 📏 ✂️ 🔍 🔬 🔭 🧲 🧰 🔧 🔨 🛠️ 🎨 🎮 🎲 🎧 🎵 🏆 🎁',
  'Symbols': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 ✔️ ❌ ⚠️ ❓ ❗ 💯 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ ➡️ ⬅️ ⬆️ ⬇️ 🔁 ♻️ 🆕 🆗',
};
export const allEmojis = () => Object.values(EMOJI).join(' ').split(' ').filter(Boolean);

export function pickEmoji(target, { kaldirilabilir: removable = true } = {}) {
  return new Promise(resolveOne => {
    let chosen;
    const headerBar = h('div', { class: 'emoji-top' },
      h('button', { class: 'button small', text: '🎲 Random', onclick: () => { const t = allEmojis(); chosen = t[Math.floor(Math.random() * t.length)]; p.close(); } }),
      removable ? h('button', { class: 'button small', text: 'Remove', onclick: () => { chosen = null; p.close(); } }) : null);
    const pageBody = h('div', { class: 'emoji-body' });
    for (const [label, list] of Object.entries(EMOJI)) {
      pageBody.append(h('div', { class: 'menu-title', text: label }));
      const gridEl = h('div', { class: 'emoji-grid' });
      for (const em of list.split(' ').filter(Boolean)) {
        gridEl.append(h('button', { class: 'emoji', text: em, onclick: () => { chosen = em; p.close(); } }));
      }
      pageBody.append(gridEl);
    }
    const p = popover(target, h('div', { class: 'emoji-picker' }, headerBar, pageBody), { width: 352, on_close: () => resolveOne(chosen) });
  });
}

// time

export function timeDiff(ms) {
  if (!ms) return '';
  const difference = (Date.now() - ms) / 1000;
  if (difference < 45) return 'just now';
  if (difference < 3600) return Math.round(difference / 60) + ' min ago';
  if (difference < 86400) return Math.round(difference / 3600) + ' h ago';
  if (difference < 86400 * 7) return Math.round(difference / 86400) + ' days ago';
  return new Date(ms).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const dateKey = t => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function download(url) {
  const a = h('a', { href: url, download: '' });
  document.body.append(a);
  a.click();
  a.remove();
}

export async function copyToClipboard(text) {
  try { await navigator.clipboard.writeText(text); notify('Copied to clipboard'); }
  catch {
    const t = h('textarea'); t.value = text; document.body.append(t); t.select();
    document.execCommand('copy'); t.remove(); notify('Copied to clipboard');
  }
}
