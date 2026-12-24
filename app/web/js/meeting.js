// Meeting note layout. The sections of a meeting note (Agenda, Notes, To-do items, Decisions)
// are grouped into cards. Only the wrapper elements change: the blocks themselves, their data
// and their handlers stay as the editor rendered them.
import { B, tx, emit } from './api.js';
import { createBlockOps } from './editor.js';
import { notify, menu } from './ui.js';

const SECTIONS = {
  'agenda': 'agenda',
  'notes': 'notes',
  'to-do items': 'todo',
  'decisions': 'decisions',
};

function sectionKey(block) {
  if (!block.classList.contains('type-heading2')) return null;
  // The block's text lives in .block-inner; the drag handle has its own text, so it is skipped.
  const text = (block.querySelector('.block-inner')?.textContent || '').trim().toLowerCase();
  return SECTIONS[text] || null;
}

// Groups every section of the note into a card, keeping the blocks in their original order.
// Blocks before the first section (the intro callout) stay where they are.
export function layoutMeetingNote(page, { pageId, onAddDecision } = {}) {
  const blocks = page.querySelector('.blocks');
  if (!blocks || blocks.querySelector(':scope > .meeting-sections')) return;

  const groups = [];
  let current = null;
  for (const child of [...blocks.children]) {
    const key = sectionKey(child);
    if (key) {
      current = { key, heading: child, items: [] };
      groups.push(current);
    } else if (current) {
      current.items.push(child);
    }
  }
  if (!groups.length) return;

  // Static welcome line above the cards. It has no controls, so it does not change any data.
  const welcome = document.createElement('div');
  welcome.className = 'meeting-welcome';
  const welcomeTitle = document.createElement('strong');
  welcomeTitle.textContent = 'Welcome to your meeting space!';
  const welcomeText = document.createElement('span');
  welcomeText.textContent = 'Agenda, notes, tasks and decisions for this meeting are in the cards below.';
  welcome.append(welcomeTitle, welcomeText);
  blocks.insertBefore(welcome, blocks.firstChild);

  const grid = document.createElement('div');
  grid.className = 'meeting-sections';
  const first = groups[0].heading;
  blocks.insertBefore(grid, first);

  for (const group of groups) {
    const card = document.createElement('section');
    card.className = 'meeting-card section-' + group.key;
    const head = document.createElement('div');
    head.className = 'meeting-card-head';
    const body = document.createElement('div');
    body.className = 'meeting-card-body';
    blocks.insertBefore(card, group.heading);
    head.append(group.heading);
    if (group.key === 'decisions' && onAddDecision) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'meeting-card-action';
      add.textContent = '+ Add decision';
      add.addEventListener('click', () => onAddDecision());
      head.append(add);
    }
    for (const item of group.items) body.append(item);
    if (group.key === 'todo') addTodoTools(head, body, pageId);
    if (group.key === 'agenda') addAgendaTools(head, body, pageId);
    card.append(head, body);
    grid.append(card);
  }
}

// To-do card: a progress line that follows the checkboxes, and an "Add task" action that
// inserts a new to-do right after the last one in the card.
function addTodoTools(head, body, pageId) {
  const progress = document.createElement('div');
  progress.className = 'meeting-progress';
  const label = document.createElement('span');
  const track = document.createElement('div');
  track.className = 'meeting-progress-track';
  const fill = document.createElement('div');
  fill.className = 'meeting-progress-fill';
  track.append(fill);
  progress.append(label, track);
  head.append(progress);

  const update = () => {
    const todos = [...body.querySelectorAll(':scope > .block.type-todo')];
    const done = todos.filter(t => t.classList.contains('marked')).length;
    label.textContent = `${done}/${todos.length} completed`;
    fill.style.width = todos.length ? `${Math.round((done / todos.length) * 100)}%` : '0%';
  };
  new MutationObserver(update).observe(body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  update();

  if (!pageId) return;
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'meeting-card-action';
  add.textContent = '+ Add task';
  add.addEventListener('click', () => {
    const todos = body.querySelectorAll(':scope > .block.type-todo');
    const last = todos[todos.length - 1]?.dataset.id;
    const created = createBlockOps(pageId, {
      type: 'todo', format: { checked: false },
      placeInfo: last ? { after: last } : {},
    });
    tx(created.ops)
      .then(() => emit('go', pageId)) // reopen the note so the editor redraws it with the new task inside the card
      .catch(err => notify(err.message, 'error'));
  });
  head.append(add);
}

// Agenda card: each item can carry a duration (stored in the block format as "15 min").
// The duration is shown as a badge. "+ Add agenda item" asks for the duration first.
const AGENDA_DURATIONS = [15, 30, 45, 60];

function addAgendaTools(head, body, pageId) {
  for (const item of body.querySelectorAll(':scope > .block.type-bulleted_list')) {
    const duration = B[item.dataset.id]?.format?.duration;
    const inner = item.querySelector(':scope > .block-inner');
    if (!duration || !inner || inner.querySelector('.meeting-duration')) continue;
    const badge = document.createElement('span');
    badge.className = 'meeting-duration';
    badge.textContent = duration;
    inner.append(badge);
  }
  if (!pageId) return;
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'meeting-card-action';
  add.textContent = '+ Add agenda item';
  add.addEventListener('click', () => {
    menu(add, AGENDA_DURATIONS.map(minutes => ({
      name: `${minutes} min`,
      icon: '⏱',
      click: () => insertAgendaItem(pageId, body, `${minutes} min`),
    })), { width: 160 });
  });
  head.append(add);
}

function insertAgendaItem(pageId, body, duration) {
  const items = body.querySelectorAll(':scope > .block.type-bulleted_list');
  const last = items[items.length - 1]?.dataset.id;
  const created = createBlockOps(pageId, {
    type: 'bulleted_list', rt: [['New agenda item']], format: { duration },
    placeInfo: last ? { after: last } : {},
  });
  tx(created.ops)
    .then(() => emit('go', pageId))
    .catch(err => notify(err.message, 'error'));
}
