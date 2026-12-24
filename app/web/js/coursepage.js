// Course page layout (a page inside "Class Notes"). Each heading and the blocks under it become a
// tinted card. Blocks keep their handlers. The item count per card is the number of blocks in it.
import { B } from './api.js';

const TONES = 4;

export function isCoursePage(root) {
  const parent = B[root?.parent_id];
  return root?.parent_table === 'block' && parent?.properties?.title?.[0]?.[0] === 'Class Notes';
}

function sectionHeading(block) {
  return block.classList.contains('type-heading2') || block.classList.contains('type-heading1');
}

export function layoutCoursePage(page) {
  if (page.querySelector('.course-sections')) return;
  const blocks = page.querySelector('.blocks');
  if (!blocks) return;

  const groups = [];
  let current = null;
  for (const child of [...blocks.children]) {
    if (sectionHeading(child)) {
      current = { heading: child, items: [] };
      groups.push(current);
    } else if (current) {
      current.items.push(child);
    }
  }
  if (!groups.length) return;

  const grid = document.createElement('div');
  grid.className = 'course-sections';
  blocks.insertBefore(grid, groups[0].heading);

  groups.forEach((group, i) => {
    const card = document.createElement('section');
    card.className = `course-card tone-${i % TONES}`;
    const head = document.createElement('div');
    head.className = 'course-card-head';
    head.append(group.heading);
    const count = document.createElement('span');
    count.className = 'course-card-count';
    count.textContent = `${group.items.length} ${group.items.length === 1 ? 'item' : 'items'}`;
    head.append(count);
    const body = document.createElement('div');
    body.className = 'course-card-body';
    for (const item of group.items) body.append(item);
    card.append(head, body);
    grid.append(card);
  });
}
