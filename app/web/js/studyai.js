// AI Study Assistant page: a real chat with the configured AI provider, with saved chat history.
// Nothing is answered locally. Without a configured key the page only explains how to connect AI.
// Features that are not built yet are shown as disabled "Next stage" controls, never as working buttons.
import { request, emit, tx, appState } from './api.js';
import { h, notify } from './ui.js';
import { parseBlocks, parseInline, pageToMarkdown } from './studymd.js';
import { createPage } from './sidebar.js';
import { createBlockOps } from './editor.js';
import { addPlanToCalendar } from './studyplan_calendar.js';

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
  view: 'chat',          // 'chat' | 'summary' | 'quiz' | 'plan'
  courses: null,         // Class Notes courses (null until loaded)
  course: null,          // chosen course id
  selected: new Map(),   // note id -> title
  kind: 'short',
  result: null,         // { kind, text, title } after Summarize
  busy: false,
  summaries: { count: 0, list: [] },
  quizSet: { count: 5, difficulty: 'medium', types: ['multiple_choice', 'true_false', 'short_answer'] },
  quiz: null,
  quizTaken: 0,
  quizList: [],
  planSet: { minutes: 60, goals: '', subjects: {} },
  plan: null,
  planOnCalendar: false,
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
    await loadQuizList().catch(() => {});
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
  state.view = 'chat';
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
        pill('Create Quizzes', null, () => switchView('quiz')),
        pill('Explain Concepts', null, () => prefill('Explain ')),
        pill('Plan Your Study', null, () => switchView('plan')))));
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
  const body = { summary: summaryCard, quiz: quizCard, plan: planCard }[state.view] || chatCard;
  return h('div', { class: 'sa-column' }, tabs(), body());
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
    tab('Quiz Generator', 'quiz'),
    tab('Study Planner', 'plan'));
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
      card('Create Quiz', '🧩', 'mint', () => switchView('quiz')),
      card('Explain Concept', '💡', 'yellow', () => prefill('Explain ')),
      card('Plan Study', '🗓️', 'pink', () => switchView('plan'))));
}

function studyPlanCard() {
  return h('section', { class: 'sa-card sa-plan' },
    h('h3', { class: 'sa-card-title', text: 'Study Plan Suggestion' }),
    h('p', { class: 'sa-muted', text: state.plan ? 'You have a plan open in Study Planner.' : 'No plan yet. Create one in Study Planner from your subjects and exam dates.' }),
    h('button', { class: 'sa-small-button', text: 'Open Study Planner', onclick: () => switchView('plan') }));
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
      stat('🧩', String(state.quizTaken), 'Quizzes completed', 'pink')));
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
  if (view !== 'chat' && state.courses === null) {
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

async function uploadSummary(file) {
  if (state.busy) return;
  state.busy = true;
  state.result = null;
  paint();
  try {
    const form = new FormData();
    form.append('kind', state.kind);
    form.append('file', file);
    const data = await request('/study/summarize-file', { method: 'POST', form });
    state.result = {
      kind: data.kind,
      text: data.result,
      title: `${KIND_LABEL[data.kind]}: ${data.filename}`.slice(0, 200),
    };
  } catch (e) {
    fail(e);
  } finally {
    state.busy = false;
    paint();
  }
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
  children.push(h('div', { class: 'sa-upload' },
    h('span', { class: 'sa-muted', text: 'Or summarize a file (PDF, TXT or DOCX, up to 5 MB). Files are not saved.' }),
    h('label', { class: 'sa-small-button sa-upload-button' }, state.busy ? 'Summarizing…' : 'Choose file',
      h('input', {
        type: 'file',
        accept: '.pdf,.txt,.docx',
        class: 'sa-file-input',
        disabled: state.busy || null,
        onchange: e => {
          const file = e.target.files[0];
          e.target.value = '';
          if (file) uploadSummary(file);
        },
      }))));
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

// ---- quiz and study planner -----------------------------------------------------------------

const QUIZ_TYPE_LABEL = { multiple_choice: 'Multiple choice', true_false: 'True / False', short_answer: 'Short answer' };
const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function notePicker() {
  if (state.courses === null) return h('p', { class: 'sa-muted', text: 'Loading your courses…' });
  if (!state.courses.length) return h('p', { class: 'sa-muted', text: 'No courses in Class Notes yet. Add a course and write some notes first.' });
  const current = state.courses.find(c => c.id === state.course);
  return h('div', {},
    h('div', { class: 'sa-chips' }, ...state.courses.map(course => h('button', {
      class: 'sa-chip' + (state.course === course.id ? ' active' : ''),
      text: course.title || 'Untitled',
      onclick: () => { state.course = course.id; paint(); },
    }))),
    current ? (current.cocuklar || []).length
      ? h('div', { class: 'sa-note-list' }, ...current.cocuklar.map(note => h('label', { class: 'sa-note' },
        h('input', { type: 'checkbox', checked: state.selected.has(note.id) || null,
          onchange: e => toggleNote(note, e.target.checked) }),
        h('span', { text: note.title || 'Untitled' }))))
      : h('p', { class: 'sa-muted', text: 'This course has no notes yet.' })
      : null);
}

function quizCard() {
  return state.quiz ? quizPlay() : quizSetup();
}

function quizSetup() {
  const set = state.quizSet;
  const toggleType = type => {
    const next = set.types.includes(type) ? set.types.filter(t => t !== type) : [...set.types, type];
    if (next.length) { set.types = next; paint(); }
  };
  const generate = h('button', { class: 'sa-send', text: state.busy ? 'Creating quiz…' : 'Create Quiz', onclick: () => generateQuiz() });
  generate.disabled = state.busy || state.selected.size === 0 || set.types.length === 0;
  return h('section', { class: 'sa-card sa-chat sa-summarizer' },
    h('h3', { class: 'sa-card-title', text: 'Create a quiz from your notes' }),
    notePicker(),
    h('div', { class: 'sa-chips' }, ...['easy', 'medium', 'hard'].map(level => h('button', {
      class: 'sa-chip' + (set.difficulty === level ? ' active' : ''), text: level[0].toUpperCase() + level.slice(1),
      onclick: () => { set.difficulty = level; paint(); },
    }))),
    h('div', { class: 'sa-chips' }, ...[3, 5, 10].map(n => h('button', {
      class: 'sa-chip' + (set.count === n ? ' active' : ''), text: `${n} questions`,
      onclick: () => { set.count = n; paint(); },
    }))),
    h('div', { class: 'sa-chips' }, ...Object.entries(QUIZ_TYPE_LABEL).map(([type, label]) => h('button', {
      class: 'sa-chip' + (set.types.includes(type) ? ' active' : ''), text: label, onclick: () => toggleType(type),
    }))),
    h('div', { class: 'sa-composer' },
      h('span', { class: 'sa-muted', text: state.selected.size ? `${state.selected.size} note(s) selected` : 'Select one or more notes.' }),
      generate),
    savedQuizzes());
}

async function loadQuizList() {
  const q = await request('/study/quizzes');
  state.quizTaken = q.taken;
  state.quizList = q.quizzes;
}

function savedQuizzes() {
  const list = state.quizList;
  return h('div', { class: 'sa-saved' },
    h('h4', { text: 'Saved quizzes' }),
    list.length
      ? h('div', { class: 'sa-subjects' }, ...list.map(q => h('button', {
        class: 'sa-chip',
        text: `${q.title} · ${q.difficulty} · ${q.attempts} attempt${q.attempts === 1 ? '' : 's'}`,
        onclick: () => openSavedQuiz(q.id),
      })))
      : h('p', { class: 'sa-muted', text: 'No saved quizzes yet. Create one above.' }));
}

async function openSavedQuiz(id) {
  try {
    const data = await request(`/study/quizzes/${id}`);
    state.quiz = {
      title: data.title,
      difficulty: data.difficulty,
      questions: data.questions,
      answers: {},
      finished: false,
      quizId: data.id,
    };
    paint();
  } catch (e) {
    fail(e);
  }
}

async function generateQuiz() {
  if (!state.selected.size || state.busy) return;
  state.busy = true;
  paint();
  try {
    const text = await selectedNotesText();
    if (!text.trim()) throw new Error('The selected notes have no text yet.');
    const set = state.quizSet;
    const data = await request('/study/quiz', {
      method: 'POST',
      body: { text, count: set.count, difficulty: set.difficulty, types: set.types },
    });
    const titles = [...state.selected.values()].join(', ');
    state.quiz = {
      title: `Quiz: ${titles}`.slice(0, 200),
      difficulty: data.difficulty,
      questions: data.questions,
      answers: {},
      finished: false,
      quizId: null,
    };
  } catch (e) {
    fail(e);
  } finally {
    state.busy = false;
    paint();
  }
}

const isRight = (question, answer) => (question.type === 'short_answer' ? answer === 'right' : answer === question.answer);

function quizScore() {
  const q = state.quiz;
  const correct = q.questions.reduce((n, question, i) => n + (isRight(question, q.answers[i]) ? 1 : 0), 0);
  return { correct, total: q.questions.length };
}

function answerQuestion(index, value) {
  if (state.quiz.answers[index] !== undefined) return;
  state.quiz.answers[index] = value;
  paint();
}

async function finishQuiz() {
  const q = state.quiz;
  if (!q.questions.every((_, i) => q.answers[i] !== undefined)) {
    notify('Answer every question first.', 'error');
    return;
  }
  q.finished = true;
  const { correct, total } = quizScore();
  try {
    if (!q.quizId) {
      const saved = await request('/study/quizzes', {
        method: 'POST',
        body: { title: q.title, difficulty: q.difficulty, questions: q.questions },
      });
      q.quizId = saved.id;
    }
    await request(`/study/quizzes/${q.quizId}/results`, { method: 'POST', body: { correct, total } });
    loadQuizList().catch(() => {});
  } catch (e) {
    fail(e);
  }
  paint();
}

function retryQuiz() {
  state.quiz.answers = {};
  state.quiz.finished = false;
  paint();
}

function quizPlay() {
  const q = state.quiz;
  const answered = Object.keys(q.answers).length;
  const children = [
    h('div', { class: 'sa-card-head' },
      h('h3', { class: 'sa-card-title', text: q.title }),
      h('button', { class: 'sa-small-button', text: 'New quiz', onclick: () => { state.quiz = null; paint(); } })),
    h('p', { class: 'sa-muted', text: `${answered} of ${q.questions.length} answered · ${q.difficulty}` }),
  ];
  q.questions.forEach((question, i) => children.push(questionView(question, i)));
  if (q.finished) {
    const { correct, total } = quizScore();
    const percent = total ? Math.round((correct / total) * 100) : 0;
    children.push(h('div', { class: 'sa-result' },
      h('h4', { text: `Score: ${percent}%` }),
      h('p', { text: `${correct} correct · ${total - correct} wrong` }),
      h('div', { class: 'sa-msg-actions' },
        h('button', { class: 'sa-copy', text: 'Try again', onclick: () => retryQuiz() }))));
  } else {
    const finish = h('button', { class: 'sa-send', text: 'Finish quiz', onclick: () => finishQuiz() });
    finish.disabled = answered < q.questions.length;
    children.push(h('div', { class: 'sa-composer' }, finish));
  }
  return h('section', { class: 'sa-card sa-chat sa-summarizer' }, ...children);
}

function questionView(question, index) {
  const q = state.quiz;
  const answer = q.answers[index];
  const locked = answer !== undefined || q.finished;
  const head = h('p', { class: 'sa-q-text' }, h('span', { class: 'sa-q-type', text: QUIZ_TYPE_LABEL[question.type] + ' · ' }), h('strong', { text: `${index + 1}. ${question.question}` }));
  if (question.type === 'short_answer') {
    const reveal = answer !== undefined || q.finished;
    return h('div', { class: 'sa-q' }, head,
      reveal
        ? h('p', { class: 'sa-muted', text: `Model answer: ${question.answer}` })
        : h('button', { class: 'sa-copy', text: 'Show model answer', onclick: () => { q.revealed = { ...(q.revealed || {}), [index]: true }; paint(); } }),
      (reveal || (q.revealed && q.revealed[index])) && answer === undefined && !q.finished
        ? h('div', { class: 'sa-chips' },
          h('button', { class: 'sa-chip', text: 'I got it', onclick: () => answerQuestion(index, 'right') }),
          h('button', { class: 'sa-chip', text: 'I need to review', onclick: () => answerQuestion(index, 'wrong') }))
        : null,
      answer !== undefined ? h('p', { class: 'sa-feedback', text: answer === 'right' ? 'Marked as got it.' : 'Marked for review.' }) : null,
      question.explanation ? h('p', { class: 'sa-muted', text: question.explanation }) : null);
  }
  const options = question.type === 'true_false' ? ['True', 'False'] : question.options;
  return h('div', { class: 'sa-q' }, head,
    h('div', { class: 'sa-options' }, ...options.map(option => {
      const picked = answer === option;
      const cls = 'sa-option' + (locked && option === question.answer ? ' correct' : '') + (picked && option !== question.answer ? ' wrong' : '') + (picked ? ' picked' : '');
      return h('button', { class: cls, text: option, disabled: locked, onclick: () => answerQuestion(index, option) });
    })),
    answer !== undefined && !q.finished
      ? h('p', { class: 'sa-feedback', text: answer === question.answer ? 'Correct ✓' : `Not quite. The answer is: ${question.answer}` })
      : null,
    (locked && question.explanation) ? h('p', { class: 'sa-muted', text: question.explanation }) : null);
}

function planCard() {
  return state.plan ? planResult() : planSetup();
}

function planSetup() {
  const ps = state.planSet;
  const subjects = state.courses === null ? h('p', { class: 'sa-muted', text: 'Loading your courses…' })
    : !state.courses.length ? h('p', { class: 'sa-muted', text: 'No courses in Class Notes yet. Add a course there first.' })
    : h('div', { class: 'sa-subjects' }, ...state.courses.map(course => {
      const on = ps.subjects[course.id];
      return h('div', { class: 'sa-subject' },
        h('button', { class: 'sa-chip' + (on ? ' active' : ''), text: course.title || 'Untitled',
          onclick: () => { ps.subjects[course.id] = on ? null : { examDate: '', difficulty: 'medium', title: course.title || 'Untitled' }; paint(); } }),
        on ? h('div', { class: 'sa-subject-fields' },
          h('label', { class: 'sa-small' }, 'Exam date ',
            h('input', { type: 'date', value: on.examDate, onchange: e => { on.examDate = e.target.value; } })),
          h('label', { class: 'sa-small' }, 'Difficulty ',
            h('select', { onchange: e => { on.difficulty = e.target.value; } },
              ...['easy', 'medium', 'hard'].map(l => h('option', { value: l, selected: on.difficulty === l || null, text: l })))))
          : null);
    }));
  const chosen = Object.values(ps.subjects).filter(Boolean).length;
  const generate = h('button', { class: 'sa-send', text: state.busy ? 'Creating plan…' : 'Create Study Plan', onclick: () => generatePlan() });
  generate.disabled = state.busy || chosen === 0;
  const goals = h('textarea', { class: 'sa-input sa-plan-goals', rows: 2, placeholder: 'Goals, e.g. finish chapter 5 before Friday', spellcheck: false });
  goals.value = ps.goals;
  goals.addEventListener('input', () => { ps.goals = goals.value; });
  return h('section', { class: 'sa-card sa-chat sa-summarizer' },
    h('h3', { class: 'sa-card-title', text: 'Plan your week' }),
    h('p', { class: 'sa-muted', text: 'Choose your subjects and exam dates. The plan is built from these and your goals.' }),
    subjects,
    h('div', { class: 'sa-chips' }, ...[30, 60, 90, 120, 180].map(m => h('button', {
      class: 'sa-chip' + (ps.minutes === m ? ' active' : ''), text: `${m} min / day`,
      onclick: () => { ps.minutes = m; paint(); },
    }))),
    goals,
    h('div', { class: 'sa-composer' },
      h('span', { class: 'sa-muted', text: chosen ? `${chosen} subject(s)` : 'Pick at least one subject.' }), generate));
}

async function generatePlan() {
  const ps = state.planSet;
  const chosen = Object.values(ps.subjects).filter(Boolean);
  if (!chosen.length || state.busy) return;
  state.busy = true;
  paint();
  try {
    const lines = [`Today: ${new Date().toISOString().slice(0, 10)}`, 'Subjects:'];
    chosen.forEach(s => lines.push(`- ${s.title}: exam ${s.examDate || 'date not set'}, difficulty ${s.difficulty}`));
    lines.push(`Goals: ${ps.goals.trim() || 'none'}`);
    const data = await request('/study/plan', {
      method: 'POST',
      body: { text: lines.join('\n'), minutes_per_day: ps.minutes },
    });
    state.plan = data.days;
    state.planOnCalendar = false;
  } catch (e) {
    fail(e);
  } finally {
    state.busy = false;
    paint();
  }
}

function planResult() {
  const grid = h('div', { class: 'sa-plan-grid' }, ...state.plan.map((day, di) => {
    const total = day.items.reduce((n, item) => n + item.minutes, 0);
    return h('div', { class: 'sa-plan-day' },
      h('strong', { text: day.day }),
      h('span', { class: 'sa-muted sa-small', text: total ? `${total} min` : 'Rest' }),
      ...day.items.map((item, ii) => h('div', { class: 'sa-plan-item' },
        h('span', { text: `${item.subject}${item.topic ? ' · ' + item.topic : ''} (${item.minutes} min)` }),
        h('button', { class: 'sa-chat-del', title: 'Remove', text: '×', onclick: () => { state.plan[di].items.splice(ii, 1); paint(); } }))));
  }));
  return h('section', { class: 'sa-card sa-chat sa-summarizer' },
    h('div', { class: 'sa-card-head' },
      h('h3', { class: 'sa-card-title', text: 'Your study plan' }),
      h('button', { class: 'sa-small-button', text: 'New plan', onclick: () => { state.plan = null; paint(); } })),
    grid,
    h('div', { class: 'sa-composer' },
      h('span', { class: 'sa-muted', text: 'You can remove items before saving.' }),
      h('button', { class: 'sa-small-button', text: state.planOnCalendar ? 'Added to calendar' : 'Add to calendar', disabled: state.planOnCalendar || null, onclick: () => addToCalendar() }),
      h('button', { class: 'sa-send', text: 'Save plan', onclick: () => savePlan() })));
}

async function addToCalendar() {
  try {
    const added = await addPlanToCalendar(state.plan);
    if (added) { state.planOnCalendar = true; paint(); }
  } catch (e) {
    fail(e);
  }
}

async function savePlan() {
  try {
    await request('/study/plans', {
      method: 'POST',
      body: { title: `Study plan ${new Date().toISOString().slice(0, 10)}`, days: state.plan },
    });
    notify('Study plan saved.', 'success');
  } catch (e) {
    fail(e);
  }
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
