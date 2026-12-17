// Rich paste: HTML from web pages, Word and Google Docs → block list.
// Output has the same shape as mdBlocks(): [{ type, rt, format, nestLevel, property? }]
// HTML is parsed read-only with DOMParser (scripts do not run), and is never added to the document.
import { shortId } from './api.js';

const SKIP = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'OBJECT', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'HEAD']);
const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR', 'TABLE', 'FIGURE', 'SECTION',
  'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'DL', 'DT', 'DD', 'DETAILS', 'SUMMARY', 'FORM', 'FIELDSET', 'CENTER', 'ADDRESS', 'BODY', 'IMG']);

// inline formatting
function stilFormat(el, m) {
  const s = el.style;
  if (!s) return m;
  let y = m;
  const place = x => { y = y.filter(z => z[0] !== x[0]).concat([x]); };
  const extract = k => { y = y.filter(z => z[0] !== k); };
  const thickness = s.fontWeight;
  if (thickness) { if (thickness === 'bold' || +thickness >= 600) place(['b']); else if (thickness === 'normal' || +thickness < 600) extract('b'); }
  if (s.fontStyle === 'italic') place(['i']);
  const styling = `${s.textDecoration} ${s.textDecorationLine}`;
  if (/underline/.test(styling)) place(['_']);
  if (/line-through/.test(styling)) place(['s']);
  if (/mono|courier|consolas/i.test(s.fontFamily || '')) place(['c']);
  return y;
}

function rowInner(nodes) {
  const out = [];
  const walk = (node, m) => {
    if (node.nodeType === 3) {
      const t = node.nodeValue.replace(/[\t\r\n ]+/g, ' ');
      if (t) out.push(m.length ? [t, m] : [t]);
      return;
    }
    if (node.nodeType !== 1 || SKIP.has(node.nodeName)) return;
    if (/mso-list:\s*ignore/i.test(node.getAttribute('style') || '')) return;   // Word'un madde isareti
    const tag = node.nodeName;
    if (tag === 'BR') { out.push(['\n']); return; }
    if (tag === 'IMG') return;
    let y = stilFormat(node, m);
    const place = x => { y = y.filter(z => z[0] !== x[0]).concat([x]); };
    if (tag === 'B' || tag === 'STRONG') { if (!/font-weight:\s*(normal|[1-5]00)/i.test(node.getAttribute('style') || '')) place(['b']); }
    if (tag === 'I' || tag === 'EM') place(['i']);
    if (tag === 'U' || tag === 'INS') place(['_']);
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') place(['s']);
    if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP') place(['c']);
    if (tag === 'MARK') place(['h', 'yellow_background']);
    if (tag === 'A') {
      const href = (node.getAttribute('href') || '').trim();
      if (/^(https?:|mailto:|tel:)/i.test(href)) place(['a', href]);   // relative and javascript: links are dropped
    }
    for (const c of node.childNodes) walk(c, y);
  };
  for (const d of nodes) walk(d, []);
  // trim leading/trailing spaces, merge adjacent pieces with the same formatting
  const merged = [];
  for (const p of out) {
    const lastItem = merged[merged.length - 1];
    if (lastItem && JSON.stringify(lastItem[1] || []) === JSON.stringify(p[1] || [])) lastItem[0] += p[0];
    else merged.push([p[0], ...(p[1] ? [p[1]] : [])]);
  }
  while (merged.length && !merged[0][0].trimStart()) merged.shift();
  while (merged.length && !merged.at(-1)[0].trimEnd()) merged.pop();
  if (merged.length) {
    merged[0][0] = merged[0][0].trimStart();
    merged.at(-1)[0] = merged.at(-1)[0].trimEnd();
  }
  return merged
    .map(p => [p[0].replace(/ *\n */g, '\n'), ...(p[1] ? [p[1]] : [])])
    .filter(p => p[0]);
}

const textVar = rt => rt.some(p => p[0].trim());

// block structure
export function htmlBlocks(html) {
  const docNode = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  const add = (type, rt, format = {}, indent = 0, addOn = {}) => out.push({ type, rt, format, nestLevel: indent, ...addOn });

  // Word: <p class=MsoListParagraph style="mso-list:l0 level2 lfo1">
  const wordList = el => {
    const st = el.getAttribute('style') || '';
    if (!/mso-list:\s*l\d+/i.test(st) && !/MsoList/i.test(el.className || '')) return null;
    const level = +(/level(\d+)/i.exec(st)?.[1] || 1);
    const marker = el.querySelector('[style*="mso-list:Ignore"], [style*="mso-list: Ignore"]')?.textContent.trim() || '';
    return { type: /^[\da-z]{1,3}[.)]$/i.test(marker) ? 'numbered_list' : 'bulleted_list', indentValue: level - 1 };
  };

  function collectRows(holder, indent, rowInnerBuf) {
    // inline + block mix: hold inline pieces in a buffer and flush them when a block arrives
    const clearOut = () => {
      if (!rowInnerBuf.length) return;
      const rt = rowInner(rowInnerBuf);
      rowInnerBuf.length = 0;
      if (textVar(rt)) add('text', rt, {}, indent);
    };
    for (const node of [...holder.childNodes]) {
      if (node.nodeType === 8) continue;
      if (node.nodeType === 1 && SKIP.has(node.nodeName)) continue;
      if (node.nodeType === 3 || !BLOCK.has(node.nodeName)) {
        // an item inside a row; if it has a block inside (like a div inside a span), handle it separately
        if (node.nodeType === 1 && node.querySelector('p,div,ul,ol,table,h1,h2,h3,h4,h5,h6,pre,blockquote,img')) { clearOut(); processBlock(node, indent); }
        else rowInnerBuf.push(node);
        continue;
      }
      clearOut();
      processBlock(node, indent);
    }
    clearOut();
  }

  function list(el, indent, type) {
    for (const li of el.children) {
      if (li.nodeName !== 'LI') { if (li.nodeName === 'UL' || li.nodeName === 'OL') list(li, indent + 1, li.nodeName === 'OL' ? 'numbered_list' : 'bulleted_list'); continue; }
      const checkboxEl = li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]');
      const ariaLevel = +(li.getAttribute('aria-level') || 0);
      const g = ariaLevel ? Math.max(indent, ariaLevel - 1) : indent;
      const rowInners = [], subs = [];
      for (const c of li.childNodes) {
        if (c.nodeType === 1 && (c.nodeName === 'UL' || c.nodeName === 'OL')) subs.push(c);
        else if (c.nodeType === 1 && c.nodeName === 'P') rowInners.push(...c.childNodes);
        else rowInners.push(c);
      }
      const rt = rowInner(rowInners);
      if (checkboxEl) add('todo', rt, { checked: checkboxEl.checked || checkboxEl.hasAttribute('checked') }, g);
      else add(type, rt, {}, g);
      for (const a of subs) list(a, g + 1, a.nodeName === 'OL' ? 'numbered_list' : 'bulleted_list');
    }
  }

  function table(el, indent) {
    const rows = [...el.querySelectorAll('tr')].filter(tr => tr.closest('table') === el);
    if (!rows.length) return;
    const width = Math.max(...rows.map(tr => [...tr.children].filter(c => c.nodeName === 'TD' || c.nodeName === 'TH').length));
    if (!width) return;
    const columns = Array.from({ length: Math.min(width, 20) }, shortId);
    const withTitle = !!rows[0].querySelector('th');
    add('table', [], { table_block_column_order: columns, table_block_column_header: withTitle }, indent);
    for (const tr of rows.slice(0, 200)) {
      const cells = [...tr.children].filter(c => c.nodeName === 'TD' || c.nodeName === 'TH');
      const property = {};
      columns.forEach((s, i) => { const h = cells[i]; property[s] = h ? rowInner([...h.childNodes]).map(p => [p[0].replace(/\n/g, ' '), ...(p[1] ? [p[1]] : [])]) : []; });
      add('table_row', [], {}, indent + 1, { property });
    }
  }

  function processBlock(el, indent) {
    const tag = el.nodeName;
    if (SKIP.has(tag)) return;
    const w = (tag === 'P' || tag === 'DIV') ? wordList(el) : null;
    if (w) { const rt = rowInner([...el.childNodes]); if (textVar(rt)) add(w.type, rt, {}, indent + w.indentValue); return; }
    if (/^H[1-6]$/.test(tag)) {
      const n = Math.min(+tag[1], 4);
      const rt = rowInner([...el.childNodes]).map(p => [p[0].replace(/\n/g, ' '), ...(p[1] ? [p[1].filter(x => x[0] !== 'b')] : [])]).map(p => (p[1] && !p[1].length ? [p[0]] : p));
      if (textVar(rt)) add('heading' + n, rt, {}, indent);
      return;
    }
    if (tag === 'UL' || tag === 'OL') { list(el, indent, tag === 'OL' ? 'numbered_list' : 'bulleted_list'); return; }
    if (tag === 'LI') { list({ children: [el] }, indent, 'bulleted_list'); return; }
    if (tag === 'BLOCKQUOTE') {
      const rt = rowInner([...el.childNodes]);
      if (textVar(rt)) add('quote', rt, {}, indent);
      return;
    }
    if (tag === 'PRE') {
      const codeText = el.querySelector('code') || el;
      const language = /(?:language|lang)-([\w+#-]+)/.exec(codeText.className || '')?.[1] || 'plain';
      add('code', [[el.textContent.replace(/\n$/, '')]], { code_language: language.toLowerCase() }, indent);
      return;
    }
    if (tag === 'HR') { add('divider', [], {}, indent); return; }
    if (tag === 'IMG') {
      const src = el.getAttribute('src') || '';
      if (/^https?:\/\//i.test(src)) add('image', el.getAttribute('alt') ? [[el.getAttribute('alt')]] : [], { display_source: src }, indent);
      return;
    }
    if (tag === 'TABLE') { table(el, indent); return; }
    if (tag === 'DETAILS') {
      const summary = el.querySelector(':scope > summary');
      add('toggle', rowInner(summary ? [...summary.childNodes] : [document.createTextNode('Details')]), {}, indent);
      const pageBody = el.cloneNode(true);
      pageBody.querySelector(':scope > summary')?.remove();
      collectRows(pageBody, indent + 1, []);
      return;
    }
    if (tag === 'P' || tag === 'DT' || tag === 'DD' || tag === 'SUMMARY' || tag === 'ADDRESS') {
      const inner = [...el.childNodes];
      if (el.querySelector('img') && !el.textContent.trim()) { for (const img of el.querySelectorAll('img')) processBlock(img, indent); return; }
      const rt = rowInner(inner);
      if (textVar(rt)) add('text', rt, {}, indent + (tag === 'DD' ? 1 : 0));
      return;
    }
    // DIV, SECTION, FIGURE, BODY...: process their contents at the same indent
    collectRows(el, indent, []);
  }

  collectRows(docNode.body, 0, []);
  return out.slice(0, 2000);
}

/**
 * Is HTML parsing better than plain text? Editors like VS Code copy plain text as colored <div>s,
 * so in that case the markdown parser gives a more accurate result.
 */
export function preferHtml(list, plainText = '') {
  if (!list.length) return false;
  if (list.some(o => o.type !== 'text')) return true;
  if (/^\s*(#{1,4}\s|[-*+]\s|\d+[.)]\s|>\s|```)/m.test(plainText)) return false;
  const isCode = p => (p[1] || []).some(x => x[0] === 'c');
  if (list.every(o => o.rt.every(isCode))) return false;
  return list.length > 1 || list.some(o => o.rt.some(p => p[1] && p[1].length));
}
