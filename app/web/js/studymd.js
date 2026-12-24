// Small, dependency-free Markdown reader for AI replies.
// It only turns text into blocks and inline pieces; the caller renders them with textContent,
// so model output is never inserted as HTML.
// Supports: headings (#, ##, ###), paragraphs, bullet and numbered lists, fenced code, **bold**, `code`.

const FENCE = /^\s*```/;
const HEADING = /^(#{1,3})\s+(.*)$/;
const BULLET = /^\s*[-*]\s+/;
const NUMBERED = /^\s*\d+[.)]\s+/;

export function parseBlocks(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (FENCE.test(line)) {
      const lang = line.trim().slice(3).trim();
      const code = [];
      i += 1;
      while (i < lines.length && !FENCE.test(lines[i])) { code.push(lines[i]); i += 1; }
      i += 1;                                   // closing fence (or end of text)
      blocks.push({ type: 'code', lang, text: code.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim() });
      i += 1;
      continue;
    }
    if (BULLET.test(line) || NUMBERED.test(line)) {
      const ordered = NUMBERED.test(line);
      const pattern = ordered ? NUMBERED : BULLET;
      const items = [];
      while (i < lines.length && pattern.test(lines[i])) {
        items.push(lines[i].replace(pattern, ''));
        i += 1;
      }
      blocks.push({ type: ordered ? 'ol' : 'ul', items });
      continue;
    }
    if (!line.trim()) { i += 1; continue; }
    const paragraph = [];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'p', text: paragraph.join('\n') });
  }
  return blocks;
}

function startsBlock(line) {
  return FENCE.test(line) || HEADING.test(line) || BULLET.test(line) || NUMBERED.test(line);
}

// Splits inline text into { type: 'text' | 'bold' | 'code', text } pieces.
export function parseInline(source) {
  const parts = String(source ?? '').split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/);
  return parts.map((part, index) => {
    if (index % 2 === 0) return part ? { type: 'text', text: part } : null;
    if (part.startsWith('**')) return { type: 'bold', text: part.slice(2, -2) };
    return { type: 'code', text: part.slice(1, -1) };
  }).filter(Boolean);
}
