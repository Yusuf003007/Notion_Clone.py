// Side panel: comments (discussion + comment + reaction) and page history (transaction_log).
import { B, op, tx, request, newId, emit } from './api.js';
import { rtHtml, rtText, esc } from './rich_text.js';
import { h, notify, confirmBtn, timeDiff } from './ui.js';
import { timeMachine } from './time.js';

const REACTIONS = ['👍', '❤️', '🎉', '😄', '👀', '🚀', '✅', '🤔'];
const user = () => localStorage.getItem('user-name') || 'Me';

export async function commentsPanel(holder, page, { newBlock, focusBlock } = {}) {
  const rootId = page.rootId;
  holder.innerHTML = '';
  const showResolved = localStorage.getItem('cozulenler') === '1';
  const headerBar = h('div', { class: 'panel-top' }, h('strong', { text: 'Comments' }), h('span', { class: 'gap' }),
    h('label', { class: 'small-text muted' }, h('input', { type: 'checkbox', checked: showResolved, onchange: e => { localStorage.setItem('cozulenler', e.target.checked ? '1' : '0'); commentsPanel(holder, page); } }), ' Resolved'));
  holder.append(headerBar);

  // new comment thread
  const targetBlock = newBlock || rootId;
  holder.append(commentWriter(targetBlock === rootId ? 'Add a comment to the page...' : 'Add a comment to this block...', async text => {
    const did = newId(), cid = newId();
    const b = B[targetBlock];
    if (b) b.discussions = [...(b.discussions || []), did];
    await tx([
      op.set('discussion', did, [], { parent_id: targetBlock, parent_table: 'block', comments: [cid] }),
      op.set('comment', cid, [], { parent_id: did, parent_table: 'discussion', text: [[text]] }),
      op.listAfter('block', targetBlock, ['discussions'], did),
    ]);
    if (targetBlock !== rootId) page.refreshBlock(targetBlock);
    commentsPanel(holder, page, { focusBlock: targetBlock });
  }, newBlock && newBlock !== rootId ? rtText(B[newBlock]?.properties?.title).slice(0, 80) : null, !!newBlock));

  const idleIds = [rootId, ...Object.values(B).filter(b => b.alive !== false && (b.discussions || []).length && b.id !== rootId && inThisPage(b.id, rootId)).map(b => b.id)];
  const results = await Promise.all(idleIds.map(id => request('/comment/' + id).then(t => t.map(x => ({ ...x, blockId: id }))).catch(() => [])));
  const threads = results.flat().filter(t => t.comments.length && (showResolved || !t.cozuldu));
  if (!threads.length) holder.append(h('div', { class: 'muted panel-empty', text: 'No comments yet.' }));
  for (const t of threads) {
    const card = h('div', { class: 'discussion' + (t.cozuldu ? ' resolved' : '') + (t.blockId === focusBlock ? ' focused' : '') });
    if (t.blockId !== rootId) {
      card.append(h('div', { class: 'discussion-context', onclick: () => page.goToBlock(t.blockId) },
        t.linkCtx ? `"${t.linkCtx}"` : rtText(B[t.blockId]?.properties?.title).slice(0, 90) || '(block)'));
    }
    for (const y of t.comments) card.append(commentDraw(y, t, holder, page));
    card.append(h('div', { class: 'discussion-tool' },
      h('button', { class: 'small-button', text: t.cozuldu ? 'Reopen' : '✓ Resolved', onclick: async () => { await tx([op.set('discussion', t.id, ['resolved'], t.cozuldu ? 0 : 1)]); commentsPanel(holder, page); } })));
    card.append(commentWriter('Reply...', async text => {
      const cid = newId();
      await tx([op.set('comment', cid, [], { parent_id: t.id, parent_table: 'discussion', text: [[text]] }), op.listAfter('discussion', t.id, ['comments'], cid)]);
      commentsPanel(holder, page, { focusBlock: t.blockId });
    }));
    holder.append(card);
  }
  holder.querySelector('.discussion.focused')?.scrollIntoView({ block: 'nearest' });
}

function inThisPage(id, rootId) {
  let p = B[id]?.parent_id, n = 0;
  while (p && n++ < 30) { if (p === rootId) return true; const b = B[p]; if (!b || b.type === 'page') return false; p = b.parent_id; }
  return false;
}

function commentDraw(y, t, holder, page) {
  const reactions = h('div', { class: 'reactions' },
    ...Object.entries(y.tepkiler || {}).map(([em, n]) => h('button', { class: 'reaction', text: `${em} ${n}`, onclick: () => reaction(y.id, em, holder, page, t.blockId) })),
    h('button', { class: 'Add reaction', text: '☺+', onclick: e => {
      const selector = h('div', { class: 'reaction-picker' }, ...REACTIONS.map(em => h('button', { text: em, onclick: () => reaction(y.id, em, holder, page, t.blockId) })));
      e.currentTarget.replaceWith(selector);
    } }));
  const text = h('div', { class: 'comment-text', html: rtHtml(y.text) });
  return h('div', { class: 'comment' },
    h('div', { class: 'comment-top' }, h('span', { class: 'avatar', text: user()[0] }), h('strong', { text: user() }),
      h('span', { class: 'muted small-text', text: ' ' + timeDiff(y.time) }), h('span', { class: 'gap' }),
      h('button', { class: 'small-button hidden-button', text: '✎', title: 'Edit', onclick: () => editComment(y, text, holder, page) }),
      h('button', { class: 'small-button hidden-button', text: '🗑', title: 'Delete', onclick: () => commentDelete(y, t, holder, page) })),
    text, reactions);
}

async function reaction(commentId, emoji, holder, page, blockId) {
  await request('/reaction/' + commentId, { method: 'POST', body: { emoji } });
  commentsPanel(holder, page, { focusBlock: blockId });
}

function editComment(y, textEl, holder, page) {
  const field = h('textarea', { class: 'input', rows: 2 });
  field.value = rtText(y.text);
  field.addEventListener('keydown', async e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      await tx([op.set('comment', y.id, ['text'], [[field.value]])]);
      commentsPanel(holder, page);
    }
    if (e.key === 'Escape') commentsPanel(holder, page);
  });
  textEl.replaceWith(field);
  field.focus();
}

async function commentDelete(y, t, holder, page) {
  if (!(await confirmBtn('Delete this comment?', { yes: 'Delete', danger: true }))) return;
  const ops = [op.set('comment', y.id, ['alive'], 0), op.listRemove('discussion', t.id, ['comments'], y.id)];
  if (t.comments.length === 1) {
    ops.push(op.set('discussion', t.id, ['alive'], 0), op.listRemove('block', t.blockId, ['discussions'], t.id));
    const b = B[t.blockId];
    if (b) {
      b.discussions = (b.discussions || []).filter(x => x !== t.id);
      const clean = (b.properties?.title || []).map(([m, i]) => {
        const k = (i || []).filter(x => !(x[0] === 'm' && x[1] === t.id));
        return k.length ? [m, k] : [m];
      });
      if (JSON.stringify(clean) !== JSON.stringify(b.properties?.title || [])) {
        b.properties.title = clean;
        ops.push(op.set('block', b.id, ['properties', 'title'], clean));
      }
    }
  }
  await tx(ops);
  if (t.blockId !== page.rootId) page.refreshBlock(t.blockId);
  commentsPanel(holder, page);
}

function commentWriter(spot, send, scope, focusOn) {
  const field = h('textarea', { class: 'input comment-input', rows: 1, placeholder: spot });
  const buttonEl = h('button', { class: 'button blue small', text: 'Send', disabled: true });
  const dispatch = async () => {
    const m = field.value.trim();
    if (!m) return;
    buttonEl.disabled = true;
    try { await send(m); } catch (e) { notify(e.message, 'error'); buttonEl.disabled = false; }
  };
  field.addEventListener('input', () => { buttonEl.disabled = !field.value.trim(); field.style.height = 'auto'; field.style.height = field.scrollHeight + 'px'; });
  field.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); dispatch(); } });
  buttonEl.addEventListener('click', dispatch);
  if (focusOn) setTimeout(() => field.focus(), 50);
  return h('div', { class: 'comment-box' }, scope ? h('div', { class: 'discussion-context', text: scope }) : null,
    h('div', { class: 'row' }, h('span', { class: 'avatar', text: user()[0] }), field, buttonEl));
}

// history

export async function historyPanel(holder, page, { undoAction: undo, redo }) {
  holder.innerHTML = '';
  holder.append(h('div', { class: 'panel-top' }, h('strong', { text: 'Page history' }), h('span', { class: 'gap' }),
    h('button', { class: 'small-button', text: '⏱ Versions', title: 'Return the page to an earlier state', onclick: () => timeMachine(page.rootId) }),
    h('button', { class: 'small-button', text: '↶ Undo', title: 'Ctrl+Z', onclick: undo }),
    h('button', { class: 'small-button', text: '↷ Redo', title: 'Ctrl+Y', onclick: redo })));
  holder.append(h('p', { class: 'muted small-text', text: 'Each row is one transaction. Undo is saved as a new transaction too.' }));
  let list;
  try { list = await request('/history?block=' + encodeURIComponent(page.rootId)); } catch (e) { holder.append(h('div', { class: 'muted', text: e.message })); return; }
  if (!list.length) holder.append(h('div', { class: 'muted panel-empty', text: 'No saved operations on this page.' }));
  let lastDay = '';
  for (const g of list) {
    const dayOfMonth = new Date(g.time).toLocaleDateString('en-US', { day: 'numeric', month: 'long' });
    if (dayOfMonth !== lastDay) { holder.append(h('div', { class: 'menu-title', text: dayOfMonth })); lastDay = dayOfMonth; }
    holder.append(h('div', { class: 'history-row' + (g.undo_ops ? ' back' : '') },
      h('span', { class: 'history-time', text: new Date(g.time).toTimeString().slice(0, 5) }),
      h('span', { class: 'history-summary', text: g.summary || 'operation' }),
      g.undo_ops ? h('span', { class: 'badge', text: 'undo' }) : g.redo ? h('span', { class: 'badge', text: 'redo' }) : null,
      h('span', { class: 'muted small-text', text: g.op_count + ' op' })));
  }
}

export { esc };
