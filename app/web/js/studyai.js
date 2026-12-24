// AI Study Assistant page: a real chat with the configured AI provider, with saved chat history.
// Nothing is answered locally. Without a configured key the page only explains how to connect AI.
// Features that are not built yet are shown as disabled "Next stage" controls, never as working buttons.
import { request, emit, tx, appState } from './api.js';
import { h, notify } from './ui.js';
import { parseBlocks, parseInline, pageToMarkdown } from './studymd.js';
import { createPage } from './sidebar.js';
import { createBlockOps } from './editor.js';

const STARTERS = [
  'Explain Python OOP.',
  'What is subnetting?',
  'Explain image processing.',
  'Create a study plan for my exams.',
];
const NEXT = 'Coming in the next stage';

const ROBOT = `<svg viewBox="0 0 120 120" aria-hidden="true">
  <line x1="60" y1="14" x2="60" y2="27" stroke="#A78BFA" stroke-width="4" stroke-linecap="round"/>
  <circle cx="60" cy="12" r="6" fill="#FFD166"/>
  <rect x="26" y="27" width="68" height="56" rx="20" fill="#FFFFFF" stroke="#A78BFA" stroke-width="3"/>
  <rect x="36" y="43" width="48" height="24" rx="12" fill="#2B2350"/>
  <circle cx="50" cy="55" r="4" fill="#A78BFA"/>
  <circle cx="70" cy="55" r="4" fill="#A78BFA"/>
  <rect x="14" y="52" width="10" height="20" rx="5" fill="#A78BFA"/>
  <rect x="96" y="52" width="10" height="20" rx="5" fill="#A78BFA"/>
  <rect x="34" y="88" width="52" height="26" rx="10" fill="#A78BFA"/>
  <rect x="44" y="94" width="32" height="14" rx="3" fill="#FFFFFF"/>
</svg>`;

const state = {
  status: null,          // { connected } from /api/ai/status; null until loaded
  conversations: [],     // newest first, with question_count
  current: null,         // open conversation id
  messages: [],
  draft: '',
  sending: false,
  loading: false,
  view: 'chat',          // 'chat' | 'summary'
  courses: null,         // Class Notes courses (null until loaded)
  course: null,          // chosen course id
  selected: new Map(),   // note id -> title
  kind: 'short',
  result: null,         // { kind, text, title } after Summarize
  busy: false,
  summaries: { count: 0, list: [] },
};

let root = null;

export async function drawStudyAssistant(holder) {
  root = h('div', { class: 'sa-root' });
  holder.replaceChildren(root);
  state.loading = true;
  paint();
  try {
    const [status, list] = await Promise.all([request('/ai/status'), request('/study/conversations')]);
    state.status = status;
    state.conversations = list.conversations;
    if (state.conversations.length) await openChat(state.conversations[0].id, false);
    await loadSummaries().catch(() => {});
  } catch (e) {
    fail(e);
  } finally {
    state.loading = false;
    paint();
  }
}

function fail(e) {
  notify((e && e.message) || 'The request failed.', 'error');
}

async function refreshList() {
  state.conversations = (await request('/study/conversations')).conversations;
}

async function openChat(id, repaint = true) {
  const chat = await request(`/study/conversations/${id}`);
  state.current = id;
  state.messages = chat.messages;
  state.draft = '';
  if (repaint) paint();
}

async function newChat() {
  const chat = await request('/study/conversations', { method: 'POST' });
  state.current = chat.id;
  state.messages = [];
  state.draft = '';
  await refreshList();
  paint();
  root.querySelector('.sa-input')?.focus();
}

async function removeChat(id) {
  if (!window.confirm('Delete this chat and all of its messages?')) return;
  try {
    await request(`/study/conversations/${id}`, { method: 'DELETE' });
    if (state.current === id) {
      state.current = null;
      state.messages = [];
    }
    await refreshList();
    paint();
  } catch (e) {
    fail(e);
  }
}

async function send(text) {
  const message = (text || '').trim();
  if (!message || state.sending) return;
  state.sending = true;
  const pending = { id: 'pending', role: 'user', content: message };
  state.messages.push(pending);
  state.draft = '';
  paint();
  let createdHere = null;   // chat opened only for this message; removed again if the send fails
  try {
    if (!state.current) {
      const chat = await request('/study/conversations', { method: 'POST' });
      state.current = chat.id;
      createdHere = chat.id;
    }
    const data = await request(`/study/conversations/${state.current}/messages`, {
      method: 'POST',
      body: { text: message },
    });
    state.messages = state.messages.filter(m => m !== pending).concat(data.user, data.assistant);
    state.status = { ...(state.status || {}), connected: true };
    await refreshList();
  } catch (e) {
    // The question goes back into the box so nothing typed is lost.
    state.messages = state.messages.filter(m => m !== pending);
    state.draft = message;
    if (createdHere) {
      state.current = null;
      await request(`/study/conversations/${createdHere}`, { method: 'DELETE' }).catch(() => {});
    }
    try { state.status = await request('/ai/status'); } catch { /* keep the previous state */ }
    await refreshList().catch(() => {});
    fail(e);
  } finally {
    state.sending = false;
    paint();
    root.querySelector('.sa-input')?.focus();
  }
}

// Puts text in the question box (used by "Explain Concept") so the user can finish it before sending.
function prefill(text) {
  state.draft = text;
  paint();
  const input = root.querySelector('.sa-input');
  if (input) {
    input.focus();
    input.setSelectionRange(text.length, text.length);
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    notify('Copied.', 'success');
  } catch {
    notify('The text could not be copied.', 'error');
  }
}

function paint() {
  if (!root) return;
  root.replaceChildren(hero(), topRow(), bottomRow());
  const box = root.querySelector('.sa-messages');
  if (box) box.scrollTop = box.scrollHeight;
}

// ---- layout -------------------------------------------------------------------------------

function hero() {
  return h('section', { class: 'sa-hero' },
    h('div', { class: 'sa-robot', html: ROBOT }),
    h('div', { class: 'sa-hero-text' },
      h('span', { class: 'sa-badge', text: 'AI Study Assistant' }),
      h('h1', { text: 'Your Personal Study Copilot ✨' }),
      h('p', { class: 'sa-sub', text: 'Summarize, learn, and plan smarter with AI.' }),
      h('div', { class: 'sa-pills' },
        pill('Summarize Notes', null, () => switchView('summary')),
        pill('Create Quizzes', 'Quiz generator', null),
        pill('Explain Concepts', null, () => prefill('Explain ')),
        pill('Plan Your Study', 'Study planner', null))));
}

// A hero button works only when it has an action; otherwise it is disabled and says it is coming.
function pill(label, nextName, action) {
  return action
    ? h('button', { class: 'sa-pill', text: label, onclick: action })
    : h('button', { class: 'sa-pill', disabled: true, title: `${nextName}: ${NEXT}`, text: label });
}

function topRow() {
  return h('div', { class: 'sa-top' }, chatColumn(), sideColumn());
}

function bottomRow() {
  return h('div', { class: 'sa-bottom' }, statsRow(), quoteCard());
}

function chatColumn() {
  return h('div', { class: 'sa-column' }, tabs(), state.view === 'summary' ? summaryCard() : chatCard());
}

function sideColumn() {
  return h('div', { class: 'sa-column' }, quickActions(), studyPlanCard(), recentChats());
}

function tabs() {
  const soon = label => h('button', { class: 'sa-tab', disabled: true, title: NEXT },
    h('span', { text: label }), h('small', { text: 'Soon' }));
  const tab = (label, view) => h('button', {
    class: 'sa-tab' + (state.view === view ? ' active' : ''), text: label, onclick: () => switchView(view),
  });
  return h('div', { class: 'sa-tabs' },
    tab('Chat', 'chat'),
    tab('Summarizer', 'summary'),
    soon('Quiz Generator'),
    soon('Study Planner'));
}

// ---- chat ---------------------------------------------------------------------------------

function chatCard() {
  if (state.loading) return h('section', { class: 'sa-card sa-chat' }, h('p', { class: 'sa-muted', text: 'Loading…' }));
  if (state.status && state.status.connected === false) return setupCard();
  return h('section', { class: 'sa-card sa-chat' }, messagesArea(), composer());
}

function setupCard() {
  return h('section', { class: 'sa-card sa-chat sa-setup' },
    h('h2', { text: 'Connect AI to start' }),
    h('p', { class: 'sa-muted', text: 'The study assistant answers with a real AI provider. Add your API key in the AI section of Settings. It is saved on this computer only.' }),
    h('p', { class: 'sa-muted', text: 'Until a key is connected, no answers are shown.' }));
}

function messagesArea() {
  const children = [greeting()];
  if (state.messages.length === 0) children.push(starters());
  state.messages.forEach(message => children.push(messageView(message)));
  if (state.sending) children.push(typingView());
  return h('div', { class: 'sa-messages' }, ...children);
}

// Static greeting from the interface, not an AI answer.
function greeting() {
  return h('div', { class: 'sa-msg assistant' },
    h('span', { class: 'sa-avatar', text: '🤖' }),
    h('div', { class: 'sa-bubble' },
      h('p', { text: "Hello! I'm your Potion AI Study Assistant 💜" }),
      h('p', { text: 'Ask me anything about your studies: explain a concept, plan your exams, or work through a topic step by step.' })));
}

function starters() {
  return h('div', { class: 'sa-chips' },
    ...STARTERS.map(text => h('button', { class: 'sa-chip', text, onclick: () => send(text) })));
}

function messageView(message) {
  const isUser = message.role === 'user';
  return h('div', { class: 'sa-msg ' + (isUser ? 'user' : 'assistant') },
    isUser ? null : h('span', { class: 'sa-avatar', text: '🤖' }),
    h('div', { class: 'sa-bubble' },
      isUser ? h('p', { class: 'sa-user-text', text: message.content }) : markdown(message.content),
      isUser ? null : h('div', { class: 'sa-msg-actions' },
        h('button', { class: 'sa-copy', text: 'Copy', onclick: () => copyText(message.content) }))));
}

function typingView() {
  return h('div', { class: 'sa-msg assistant' },
    h('span', { class: 'sa-avatar', text: '🤖' }),
    h('div', { class: 'sa-bubble sa-typing', title: 'Thinking…' }, h('span'), h('span'), h('span')));
}

function composer() {
  const input = h('textarea', { class: 'sa-input', rows: 2, placeholder: 'Ask anything about your study…', spellcheck: false });
  input.value = state.draft;
  input.addEventListener('input', () => { state.draft = input.value; });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send(input.value);
    }
  });
  const button = h('button', { class: 'sa-send', text: 'Send', onclick: () => send(input.value) });
  button.disabled = state.sending;
  return h('div', { class: 'sa-composer' }, input, button);
}

// ---- side column --------------------------------------------------------------------------

function quickActions() {
  const card = (label, icon, tone, action) => action
    ? h('button', { class: 'sa-quick ' + tone, onclick: action },
      h('span', { class: 'sa-quick-icon', text: icon }), h('span', { text: label }))
    : h('button', { class: 'sa-quick ' + tone, disabled: true, title: NEXT },
      h('span', { class: 'sa-quick-icon', text: icon }), h('span', { text: label }), h('small', { text: 'Soon' }));
  return h('section', { class: 'sa-card' },
    h('h3', { class: 'sa-card-title', text: 'Quick Actions' }),
    h('div', { class: 'sa-quick-grid' },
      card('Summarize Notes', '📝', 'lavender', () => switchView('summary')),
      card('Create Quiz', '🧩', 'mint', null),
      card('Explain Concept', '💡', 'yellow', () => prefill('Explain ')),
      card('Plan Study', '🗓️', 'pink', null)));
}

function studyPlanCard() {
  return h('section', { class: 'sa-card sa-plan' },
    h('h3', { class: 'sa-card-title', text: 'Study Plan Suggestion' }),
    h('p', { class: 'sa-muted', text: 'No plan yet. A study plan built from your courses and exam dates will appear here.' }),
    h('p', { class: 'sa-muted sa-small', text: NEXT + '.' }));
}

function recentChats() {
  const items = state.conversations.slice(0, 8).map(chat => h('div', {
    class: 'sa-chat-item' + (chat.id === state.current ? ' active' : ''),
  },
    h('button', { class: 'sa-chat-open', text: chat.title || 'New chat', onclick: () => openChat(chat.id).catch(fail) }),
    h('button', { class: 'sa-chat-del', title: 'Delete chat', text: '×', onclick: () => removeChat(chat.id) })));
  return h('section', { class: 'sa-card' },
    h('div', { class: 'sa-card-head' },
      h('h3', { class: 'sa-card-title', text: 'Chats' }),
      h('button', { class: 'sa-small-button', text: '+ New chat', onclick: () => newChat().catch(fail) })),
    items.length
      ? h('div', { class: 'sa-chat-list' }, ...items)
      : h('p', { class: 'sa-muted', text: 'No chats yet. Your conversations are saved here.' }));
}

// ---- bottom row ---------------------------------------------------------------------------

function statsRow() {
  const questions = state.conversations.reduce((sum, chat) => sum + (chat.question_count || 0), 0);
  const stat = (icon, value, label, tone) => h('div', { class: 'sa-stat ' + tone },
    h('span', { class: 'sa-stat-icon', text: icon }),
    h('strong', { text: value }),
    h('span', { text: label }));
  return h('section', { class: 'sa-card sa-stats' },
    h('h3', { class: 'sa-card-title', text: 'Your Learning Stats' }),
    h('div', { class: 'sa-stat-grid' },
      stat('💬', String(state.conversations.length), 'Chats', 'lavender'),
      stat('❓', String(questions), 'Questions asked', 'mint'),
      stat('📝', String(state.summaries.count), 'Notes summarized', 'yellow'),
      stat('🧩', '—', 'Quizzes completed (next stage)', 'pink')));
}

function quoteCard() {
  return h('section', { class: 'sa-card sa-quote' },
    h('p', { class: 'sa-quote-mark', text: '“' }),
    h('p', { text: 'Knowledge is the key to a brighter future. 💜' }));
}

// ---- summarizer ---------------------------------------------------------------------------

const KIND_LABEL = {
  short: 'Short Summary',
  detailed: 'Detailed Summary',
  exam: 'Exam Preparation Notes',
  key_concepts: 'Key Concepts',
  definitions: 'Important Definitions',
};

function findNode(nodes, title) {
  for (const node of nodes || []) {
    if (node.title === title) return node;
    const inside = findNode(node.cocuklar, title);
    if (inside) return inside;
  }
  return null;
}

async function loadCourses() {
  const data = await request('/edges/' + appState.spaceId);
  const classNotes = findNode(data.tree, 'Class Notes');
  state.courses = classNotes ? classNotes.cocuklar || [] : [];
}

async function loadSummaries() {
  const data = await request('/study/summaries');
  state.summaries = { count: data.count, list: data.summaries };
}

async function switchView(view) {
  state.view = view;
  if (view === 'summary' && state.courses === null) {
    try { await loadCourses(); } catch (e) { fail(e); }
  }
  paint();
}

function toggleNote(note, on) {
  if (on) state.selected.set(note.id, note.title);
  else state.selected.delete(note.id);
  paint();
}

// Joins the Markdown of every selected note. Each note is read from the server when summarizing.
async function selectedNotesText() {
  const parts = [];
  for (const id of state.selected.keys()) {
    const page = await request('/page/' + id + '?visit=0');
    const md = pageToMarkdown(page.bloklar, id);
    if (md) parts.push(md);
  }
  return parts.join('\n\n---\n\n');
}

async function summarize() {
  if (!state.selected.size || state.busy) return;
  state.busy = true;
  state.result = null;
  paint();
  try {
    const text = await selectedNotesText();
    if (!text.trim()) throw new Error('The selected notes have no text yet.');
    const titles = [...state.selected.values()].join(', ');
    const data = await request('/study/summarize', { method: 'POST', body: { text, kind: state.kind } });
    state.result = {
      kind: data.kind,
      text: data.result,
      title: `${KIND_LABEL[data.kind]}: ${titles}`.slice(0, 200),
    };
  } catch (e) {
    fail(e);
  } finally {
    state.busy = false;
    paint();
  }
}

// Summary lines become Potion blocks: headings, paragraphs, lists and code.
function blockItems(block) {
  if (block.type === 'heading') {
    const type = block.level === 1 ? 'heading1' : block.level === 2 ? 'heading2' : 'heading3';
    return [{ type, text: block.text }];
  }
  if (block.type === 'p') return block.text.split('\n').filter(Boolean).map(text => ({ type: 'text', text }));
  if (block.type === 'ul') return block.items.map(text => ({ type: 'bulleted_list', text }));
  if (block.type === 'ol') return block.items.map(text => ({ type: 'numbered_list', text }));
  return [{ type: 'code', text: block.text }];
}

function plainText(text) {
  return text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
}

async function saveResult() {
  const r = state.result;
  if (!r) return;
  try {
    const pageId = await createPage(null, { ac: false, title: r.title });
    const ops = [];
    for (const block of parseBlocks(r.text)) {
      for (const item of blockItems(block)) {
        ops.push(...createBlockOps(pageId, { type: item.type, rt: [[plainText(item.text)]] }).ops);
      }
    }
    if (ops.length) await tx(ops);
    await request('/study/summaries', {
      method: 'POST',
      body: { title: r.title, kind: r.kind, content: r.text, page_id: pageId },
    });
    await loadSummaries();
    notify('Saved as a Potion page.', 'success');
    emit('go', pageId);
  } catch (e) {
    fail(e);
  }
  paint();
}

function summaryCard() {
  const children = [h('h3', { class: 'sa-card-title', text: 'Summarize your notes' })];
  if (state.courses === null) {
    children.push(h('p', { class: 'sa-muted', text: 'Loading your courses…' }));
  } else if (!state.courses.length) {
    children.push(h('p', { class: 'sa-muted', text: 'No courses in Class Notes yet. Add a course and write some notes, then come back here.' }));
  } else {
    children.push(h('div', { class: 'sa-chips' }, ...state.courses.map(course => h('button', {
      class: 'sa-chip' + (state.course === course.id ? ' active' : ''),
      text: course.title || 'Untitled',
      onclick: () => { state.course = course.id; paint(); },
    }))));
    const current = state.courses.find(c => c.id === state.course);
    if (current) {
      const notes = current.cocuklar || [];
      children.push(notes.length
        ? h('div', { class: 'sa-note-list' }, ...notes.map(note => h('label', { class: 'sa-note' },
          h('input', {
            type: 'checkbox',
            checked: state.selected.has(note.id) || null,
            onchange: e => toggleNote(note, e.target.checked),
          }),
          h('span', { text: note.title || 'Untitled' }))))
        : h('p', { class: 'sa-muted', text: 'This course has no notes yet.' }));
    }
    children.push(h('div', { class: 'sa-chips' }, ...Object.entries(KIND_LABEL).map(([kind, label]) => h('button', {
      class: 'sa-chip' + (state.kind === kind ? ' active' : ''),
      text: label,
      onclick: () => { state.kind = kind; paint(); },
    }))));
    const send = h('button', { class: 'sa-send', text: state.busy ? 'Summarizing…' : 'Summarize', onclick: () => summarize() });
    send.disabled = state.busy || state.selected.size === 0;
    children.push(h('div', { class: 'sa-composer' },
      h('span', { class: 'sa-muted', text: state.selected.size ? `${state.selected.size} note(s) selected` : 'Select one or more notes.' }),
      send));
  }
  if (state.result) {
    children.push(h('div', { class: 'sa-result' },
      h('h4', { text: state.result.title }),
      markdown(state.result.text),
      h('div', { class: 'sa-msg-actions' },
        h('button', { class: 'sa-copy', text: 'Copy', onclick: () => copyText(state.result.text) }),
        h('button', { class: 'sa-copy', text: 'Save as Potion page', onclick: () => saveResult() }))));
  }
  return h('section', { class: 'sa-card sa-chat sa-summarizer' }, ...children);
}

// ---- markdown -----------------------------------------------------------------------------

function markdown(content) {
  return h('div', { class: 'sa-md' }, ...parseBlocks(content).map(renderBlock));
}

function renderBlock(block) {
  if (block.type === 'heading') return h('h' + Math.min(block.level + 2, 5), {}, ...inline(block.text));
  if (block.type === 'p') return h('p', {}, ...inline(block.text));
  if (block.type === 'ul' || block.type === 'ol') {
    return h(block.type, {}, ...block.items.map(item => h('li', {}, ...inline(item))));
  }
  return h('div', { class: 'sa-code' },
    h('div', { class: 'sa-code-head' },
      h('span', { text: block.lang || 'code' }),
      h('button', { class: 'sa-copy', text: 'Copy', onclick: () => copyText(block.text) })),
    h('pre', {}, h('code', { text: block.text })));
}

function inline(text) {
  return parseInline(text).map(piece => {
    if (piece.type === 'bold') return h('strong', { text: piece.text });
    if (piece.type === 'code') return h('code', { text: piece.text });
    return document.createTextNode(piece.text);
  });
}
