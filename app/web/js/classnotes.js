// Class Notes layout. Each child page (a course) becomes a card. The blocks keep their handlers,
// so opening a course still works. "Add a course" creates a real child page under Class Notes. Each card shows how many top-level items the course has,
// read from the server so the count is right even before a course is opened.
import { request } from './api.js';
import { createPage } from './sidebar.js';
import { notify } from './ui.js';

const CLASS_TITLE = 'Class Notes';
const TONES = 4;

export function isClassNotesPage(root) {
  const title = root?.properties?.title?.[0]?.[0];
  return title === CLASS_TITLE && root?.parent_table === 'space';
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export async function layoutClassNotes(page, { pageId } = {}) {
  if (page.querySelector('.class-hero')) return;
  const blocks = page.querySelector('.blocks');
  if (!blocks) return;
  const courses = [...blocks.children].filter(b => b.classList.contains('type-page'));
  if (!courses.length) return;

  const hero = el('div', 'class-hero');
  hero.append(
    el('h2', 'class-hero-title', 'My Learning Space ✨'),
    el('p', 'class-hero-text', 'All your classes, notes and study materials in one place.'),
  );
  blocks.insertBefore(hero, blocks.firstChild);

  const grid = el('div', 'class-courses');
  courses.forEach((course, i) => {
    course.classList.add('class-course', `tone-${i % TONES}`);
    grid.append(course);
  });
  if (pageId) {
    const add = el('button', 'class-course class-add');
    add.type = 'button';
    add.append(el('span', 'class-add-plus', '+'), el('span', 'class-add-title', 'Add a course'), el('span', 'class-add-text', 'Create a new subject'));
    add.addEventListener('click', () => {
      createPage(pageId, { title: 'New course' }).catch(err => notify(err.message, 'error'));
    });
    grid.append(add);
  }
  blocks.insertBefore(grid, hero.nextSibling);

  // Only the course count is shown: note counts are not reliable until a course has been opened.
  const stats = el('div', 'class-stats');
  const card = el('div', 'class-stat tone-0');
  card.append(el('span', 'class-stat-value', String(courses.length)), el('span', 'class-stat-label', 'Courses'));
  stats.append(card);
  blocks.insertBefore(stats, grid.nextSibling);

  // Item counts: one request per course, read from the server. A failed request just leaves that card without a badge.
  let items = 0;
  await Promise.all(courses.map(async course => {
    try {
      const data = await request('/block/' + course.dataset.id);
      const block = data.block || data;
      const count = Array.isArray(block.content) ? block.content.length : 0;
      items += count;
      const badge = el('span', 'class-course-badge', `${count} ${count === 1 ? 'item' : 'items'}`);
      course.querySelector(':scope > .block-inner')?.append(badge);
    } catch { /* no badge for this course */ }
  }));
  const itemCard = el('div', 'class-stat tone-1');
  itemCard.append(el('span', 'class-stat-value', String(items)), el('span', 'class-stat-label', 'Items'));
  stats.append(itemCard);
}
