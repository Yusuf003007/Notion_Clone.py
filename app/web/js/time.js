// Time machine: page history and restoring an old version.
// The server rebuilds each page's past state from reverse operations in transaction_log (app/history.py);
// Here the versions are listed; the selected moment is shown read-only and can be restored.
import { B, request, emit } from './api.js';
import { rtHtml, rtText } from './rich_text.js';
import { h, modal, notify, confirmBtn } from './ui.js';

const TYPE_CLASS = {
  header: 'h1', sub_header: 'h2', sub_sub_header: 'h3', heading1: 'h1', heading2: 'h2', heading3: 'h3', heading4: 'h4',
  quote: 'quote', callout: 'note', code: 'code', page: 'page', collection_view_page: 'page', divider: 'divider',
};
const PREFIX = { bulleted_list: '•  ', numbered_list: '1.  ', toggle: '▸  ' };

const timeOfDay = t => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
function dayName(t) {
  const g = new Date(t), b = new Date();
  const difference = Math.round((new Date(b.toDateString()) - new Date(g.toDateString())) / 864e5);
  if (difference === 0) return 'Today';
  if (difference === 1) return 'Yesterday';
  return g.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: g.getFullYear() === b.getFullYear() ? undefined : 'numeric' });
}

function blockDraw(b, blocks, depth = 0) {
  const holder = h('div', { class: depth ? 'tm-indent' : '' });
  const current = B[b.id];
  const different = !current || current.alive === false || JSON.stringify(current.properties?.title || []) !== JSON.stringify(b.properties?.title || []);
  if (b.type === 'divider') holder.append(h('div', { class: 'tm-block divider' }));
  else if (b.type === 'image' && b.format?.display_source) holder.append(h('img', { src: b.format.display_source, style: { maxWidth: '100%', borderRadius: '4px' } }));
  else if (b.type === 'collection_view' || b.type === 'collection_view_page') holder.append(h('div', { class: 'tm-block page', text: '🗃 ' + (rtText(b.properties?.title) || 'Database') }));
  else {
    let prefixStr = PREFIX[b.type] || '';
    if (b.type === 'todo') prefixStr = (b.properties?.checked?.[0]?.[0] === 'Yes' || b.format?.checked ? '☑' : '☐') + '  ';
    if (b.type === 'page') prefixStr = (b.format?.page_icon || '📄') + ' ';
    if (b.type === 'callout') prefixStr = (b.format?.page_icon || '💡') + '  ';
    const el = h('div', { class: `tm-block ${TYPE_CLASS[b.type] || ''}${different ? ' different' : ''}` });
    el.innerHTML = (prefixStr ? `<span>${prefixStr}</span>` : '') + rtHtml(b.properties?.title || []);
    holder.append(el);
  }
  if (!['page', 'collection_view_page', 'collection_view'].includes(b.type)) {
    for (const c of b.content || []) if (blocks[c]) holder.append(blockDraw(blocks[c], blocks, depth + 1));
  }
  return holder;
}

export async function timeMachine(rootId) {
  let versions;
  try { versions = await request('/versions/' + encodeURIComponent(rootId)); }
  catch (e) { notify(e.message, 'error'); return; }
  const list = h('div', { class: 'tm-list' });
  const title = h('strong', { text: 'Version history' });
  const info = h('span', { class: 'muted small-text' });
  const restoreBtn = h('button', { class: 'button blue small', text: 'Restore this version', disabled: true });
  const preview = h('div', { class: 'tm-preview' });
  const holder = h('div', { class: 'tm' }, list,
    h('div', { class: 'tm-right' }, h('div', { class: 'tm-top' }, title, info, h('span', { class: 'gap' }), restoreBtn), preview));
  const m = modal(holder, { width: 1040, class_name: 'tm-modal' });

  let selected = null;
  async function show(s, item) {
    list.querySelectorAll('.tm-item').forEach(x => x.classList.toggle('active', x === item));
    selected = s;
    restoreBtn.disabled = !s;
    if (!s) {
      info.textContent = 'current state';
      preview.innerHTML = '';
      const rootNode = B[rootId];
      preview.append(h('h1', { class: 'tm-page-title', text: rtText(rootNode?.properties?.title) || 'Untitled' }));
      for (const c of rootNode?.content || []) if (B[c] && B[c].alive !== false) preview.append(blockDraw(B[c], B));
      return;
    }
    info.textContent = `${dayName(s.time)} ${timeOfDay(s.time)} · ${s.who} · yellow rows differ from the current state`;
    preview.innerHTML = '';
    preview.append(h('div', { class: 'tm-empty', text: 'Loading...' }));
    let v;
    try { v = await request(`/version/${encodeURIComponent(rootId)}/${encodeURIComponent(s.tx)}`); }
    catch (e) { preview.innerHTML = ''; preview.append(h('div', { class: 'tm-empty', text: e.message })); restoreBtn.disabled = true; return; }
    if (selected !== s) return;
    preview.innerHTML = '';
    const rootNode = v.bloklar[v.root];
    preview.append(h('h1', { class: 'tm-page-title', text: rtText(rootNode.properties?.title) || 'Untitled' }));
    if (!(rootNode.content || []).length) preview.append(h('div', { class: 'tm-empty', text: 'The page was empty at this point.' }));
    for (const c of rootNode.content || []) if (v.bloklar[c]) preview.append(blockDraw(v.bloklar[c], v.bloklar));
  }

  const currentItem = h('div', { class: 'tm-item' }, h('b', { text: 'Current version' }), h('small', { text: 'current state of the page' }));
  currentItem.addEventListener('click', () => show(null, currentItem));
  list.append(currentItem);
  // The newest group is the current state itself; the list starts from the previous one
  let lastDay = '';
  versions.slice(1).forEach(s => {
    const dayOfMonth = dayName(s.time);
    if (dayOfMonth !== lastDay) { list.append(h('div', { class: 'tm-title', text: dayOfMonth })); lastDay = dayOfMonth; }
    const details = `${s.who} · ${s.operation} ${s.operation === 1 ? 'operation' : 'operations'}` + (s.restore_ops ? ' · restored' : '');
    const item = h('div', { class: 'tm-item' }, h('b', { text: timeOfDay(s.time) }), h('small', { text: details }));
    item.addEventListener('click', () => show(s, item));
    list.append(item);
  });
  if (versions.length <= 1) list.append(h('div', { class: 'muted small-text', style: { padding: '10px' }, text: 'There is no previous version yet. Versions appear here as you edit the page.' }));

  restoreBtn.addEventListener('click', async () => {
    if (!selected) return;
    if (!await confirmBtn(`Restore the page to its state on ${dayName(selected.time).toLocaleLowerCase('tr')} ${timeOfDay(selected.time)}? Sub-pages added later are kept. You can undo the restore with Ctrl+Z.`, { yes: 'Restore' })) return;
    try {
      const r = await request(`/version/${encodeURIComponent(rootId)}/restore-upload`, { method: 'POST', body: { tx: selected.tx } });
      notify(r.changed_count ? 'Version restored' : 'The page was already in this state');
      m.close?.();
      emit('refresh');
    } catch (e) { notify(e.message, 'error'); }
  });
  show(versions.length > 1 ? versions[1] : null, versions.length > 1 ? list.querySelector('.tm-item:not(:first-child)') : currentItem);
}
