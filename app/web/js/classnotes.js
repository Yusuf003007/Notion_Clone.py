// Class Notes layout. Each child page (a course) becomes a card. The blocks keep their handlers,
// so opening a course still works. Each card shows how many top-level items the course has,
// read from the server so the count is right even before a course is opened.
import { request } from './api.js';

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

export async function layoutClassNotes(page) {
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
