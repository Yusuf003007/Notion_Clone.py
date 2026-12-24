// Welcome to Potion layout. The seeded page keeps its blocks. This module only wraps them into
// cards: "What is this application?" becomes the info card, "How to use it" becomes numbered
// steps, and "Markdown shortcuts" becomes the shortcut card. Nothing is added to the page data.

const WELCOME_TITLE = 'Welcome to Potion';
const TAGS = ['Learn', 'Organize', 'Be Productive', 'Achieve More'];
// Keys shown under each "How to use it" step, in the same order as the seeded list.
const STEP_KEYS = [
  [['Enter']],
  [['/']],
  [['Tab'], ['Shift']],
  [['Ctrl', 'P'], ['Ctrl', 'Z']],
];
const CARDS = {
  'what is this application?': 'info',
  'how to use it': 'steps',
  'markdown shortcuts': 'shortcuts',
};

export function isWelcomePage(root) {
  const title = root?.properties?.title?.[0]?.[0];
  return title === WELCOME_TITLE && root?.parent_table === 'space';
}

function headingKey(block) {
  if (!block.classList.contains('type-heading2')) return null;
  const text = (block.querySelector('.block-inner')?.textContent || '').trim().toLowerCase();
  return CARDS[text] || null;
}

export function layoutWelcomePage(page) {
  if (page.querySelector('.welcome-hero')) return;
  const blocks = page.querySelector('.blocks');
  if (!blocks) return;

  const hero = document.createElement('div');
  hero.className = 'welcome-hero';
  const heroTitle = document.createElement('h2');
  heroTitle.className = 'welcome-hero-title';
  heroTitle.textContent = 'Welcome to Potion 👋';
  const heroText = document.createElement('p');
  heroText.className = 'welcome-hero-text';
  heroText.textContent = 'Your all-in-one workspace for notes, tasks and more.';
  const tags = document.createElement('div');
  tags.className = 'welcome-tags';
  TAGS.forEach((label, i) => {
    const tag = document.createElement('span');
    tag.className = `welcome-tag tone-${i}`;
    tag.textContent = label;
    tags.append(tag);
  });
  hero.append(heroTitle, heroText, tags);
  blocks.insertBefore(hero, blocks.firstChild);

  const grid = document.createElement('div');
  grid.className = 'welcome-cards';
  blocks.insertBefore(grid, hero.nextSibling);

  // Collect each card's blocks in order. A divider ends the last card, so the rest of the page stays as it is.
  const cards = [];
  let current = null;
  for (const child of [...blocks.children]) {
    if (child === hero || child === grid) continue;
    const key = headingKey(child);
    if (key) {
      current = { key, heading: child, items: [] };
      cards.push(current);
    } else if (child.classList.contains('type-divider')) {
      current = null;
    } else if (current) {
      current.items.push(child);
    }
  }

  // Blocks after the divider (quote, to-do items) go into their own tinted card.
  const divider = [...blocks.children].find(c => c.classList.contains('type-divider'));
  const tail = [];
  for (let n = divider?.nextElementSibling; n; n = n.nextElementSibling) tail.push(n);

  for (const card of cards) {
    const el = document.createElement('section');
    el.className = `welcome-card welcome-${card.key}`;
    const head = document.createElement('div');
    head.className = 'welcome-card-head';
    head.append(card.heading);
    el.append(head);
    if (card.key === 'steps') {
      const steps = document.createElement('div');
      steps.className = 'welcome-step-list';
      card.items.forEach((item, i) => {
        const step = document.createElement('div');
        step.className = `welcome-step tone-${i % 4}`;
        const num = document.createElement('span');
        num.className = 'welcome-step-num';
        num.textContent = String(i + 1);
        step.append(num, item);
        const keys = STEP_KEYS[i];
        if (keys) {
          // Key caps for the shortcut this step describes, e.g. [['Ctrl', 'P'], ['Ctrl', 'Z']].
          const row = document.createElement('div');
          row.className = 'welcome-keys';
          for (const combo of keys) {
            const group = document.createElement('span');
            group.className = 'welcome-combo';
            combo.forEach((k, j) => {
              if (j) group.append(document.createTextNode('+'));
              const cap = document.createElement('kbd');
              cap.textContent = k;
              group.append(cap);
            });
            row.append(group);
          }
          step.append(row);
        }
        steps.append(step);
      });
      el.append(steps);
    } else {
      for (const item of card.items) el.append(item);
    }
    grid.append(el);
  }

  if (tail.length) {
    const el = document.createElement('section');
    el.className = 'welcome-card welcome-more';
    for (const item of tail) el.append(item);
    grid.append(el);
  }
}
