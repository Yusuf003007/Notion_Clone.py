// AI Study Assistant page: a real chat with the configured AI provider, with saved chat history.
// Nothing is answered locally. Without a configured key the page only explains how to connect AI.
import { request } from './api.js';
import { h, notify } from './ui.js';
import { parseBlocks, parseInline } from './studymd.js';

const STARTERS = [
  'Explain Python OOP.',
  'What is subnetting?',
  'Explain image processing.',
  'Create a study plan for my exams.',
];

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
  conversations: [],     // newest first
  current: null,         // open conversation id
  messages: [],
  draft: '',
  sending: false,
  loading: false,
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
    // The question is kept in the box so nothing typed is lost.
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
  root.replaceChildren(hero(), body());
  const box = root.querySelector('.sa-messages');
  if (box) box.scrollTop = box.scrollHeight;
}

function hero() {
  return h('section', { class: 'sa-hero' },
    h('div', { class: 'sa-robot', html: ROBOT }),
    h('div', { class: 'sa-hero-text' },
      h('span', { class: 'sa-badge', text: 'AI Study Assistant' }),
      h('h1', { text: 'Your Personal Study Copilot ✨' }),
      h('p', { class: 'sa-sub', text: 'Summarize, learn, and plan smarter with AI.' })));
}

function body() {
  return h('div', { class: 'sa-body' }, historyCard(), mainCard());
}

function historyCard() {
  const items = state.conversations.map(chat => h('div', {
    class: 'sa-chat-item' + (chat.id === state.current ? ' active' : ''),
  },
    h('button', { class: 'sa-chat-open', text: chat.title || 'New chat', onclick: () => openChat(chat.id).catch(fail) }),
    h('button', { class: 'sa-chat-del', title: 'Delete chat', text: '×', onclick: () => removeChat(chat.id) })));
  return h('aside', { class: 'sa-card sa-history' },
    h('div', { class: 'sa-history-head' },
      h('strong', { text: 'Chats' }),
      h('button', { class: 'sa-small-button', text: '+ New chat', onclick: () => newChat().catch(fail) })),
    items.length
      ? h('div', { class: 'sa-chat-list' }, ...items)
      : h('p', { class: 'sa-muted', text: 'No chats yet. Ask a question to start one.' }));
}

function mainCard() {
  if (state.loading) return h('section', { class: 'sa-card sa-main' }, h('p', { class: 'sa-muted', text: 'Loading…' }));
  if (state.status && state.status.connected === false) return setupCard();
  return h('section', { class: 'sa-card sa-main' }, messagesArea(), composer());
}

function setupCard() {
  return h('section', { class: 'sa-card sa-setup' },
    h('h2', { text: 'Connect AI to start' }),
    h('p', { class: 'sa-muted', text: 'The study assistant answers with a real AI provider. Add your API key in the AI section of Settings. It is saved on this computer only.' }),
    h('p', { class: 'sa-muted', text: 'Until a key is connected, no answers are shown.' }));
}

function messagesArea() {
  const children = state.messages.length ? state.messages.map(messageView) : [welcome()];
  if (state.sending) children.push(typingView());
  return h('div', { class: 'sa-messages' }, ...children);
}

function welcome() {
  return h('div', { class: 'sa-welcome' },
    h('p', { text: 'Ask anything about your studies: explain a concept, plan your exams, or work through a topic step by step.' }),
    h('div', { class: 'sa-chips' },
      ...STARTERS.map(text => h('button', { class: 'sa-chip', text, onclick: () => send(text) }))));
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
