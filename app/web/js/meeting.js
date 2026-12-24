// Meeting note layout. The sections of a meeting note (Agenda, Notes, To-do items, Decisions)
// are grouped into cards. Only the wrapper elements change: the blocks themselves, their data
// and their handlers stay as the editor rendered them.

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
export function layoutMeetingNote(page, { onAddDecision } = {}) {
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
    card.append(head, body);
    grid.append(card);
  }
}
