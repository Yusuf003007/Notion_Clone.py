// Converts a page into a standalone HTML file.
// Equations as MathML, code blocks colored, loaded images embedded in the file
// (data: URL) so it opens completely even when the file application is closed.
import { B, pageName, request } from './api.js';
import { rtHtml, rtText, texMathml, highlightCode, codeLangName, esc, safeUrl, writeDate } from './rich_text.js';

const live = ids => (ids || []).filter(x => B[x] && B[x].alive !== false);
const MAX_EMBED = 8 * 1024 * 1024;

// removes editing attributes from the editor's rich-text HTML
const cleanRt = rt => rtHtml(rt || [])
  .replace(/ contenteditable="false"/g, '')
  .replace(/ data-(?:p|d|u|e|m|href)="[^"]*"/g, '');

async function source(src) {
  if (!src) return '';
  if (!src.startsWith('/')) return safeUrl(src);
  try {
    const r = await fetch(src);
    if (!r.ok) return new URL(src, location.href).href;
    const blob = await r.blob();
    if (blob.size > MAX_EMBED) return new URL(src, location.href).href;
    return await new Promise(res => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => res(src);
      fr.readAsDataURL(blob);
    });
  } catch { return src; }
}

const iconHtml = async (icon, class_name) => {
  if (!icon) return '';
  if (/^(\/|https?:)/.test(icon)) return `<img class="${class_name}" src="${esc(await source(icon))}" alt="">`;
  return `<span class="${class_name}">${esc(icon)}</span>`;
};

function valueText(definition, v, row) {
  if (definition.type === 'title') return esc(row.title || 'Untitled');
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (definition.type === 'checkbox') return v ? '☑' : '☐';
  if (definition.type === 'date' || definition.type === 'created_time' || definition.type === 'last_edited_time') return esc(writeDate(v));
  if (definition.type === 'relation') return esc([].concat(v).map(x => pageName(x).title || 'Untitled').join(', '));
  if (definition.type === 'url') return `<a href="${esc(safeUrl(v))}">${esc(v)}</a>`;
  const text = x => (x && typeof x === 'object' ? (x.name || x.name || x.address || x.title || '') : String(x));
  if (Array.isArray(v)) return esc(v.map(text).join(', '));
  return esc(text(v));
}

async function dbHtml(c) {
  const gid = (c.view_ids || [])[0];
  if (!c.collection_id || !gid) return '';
  let r;
  try { r = await request(`/collection/${c.collection_id}/view/${gid}`); } catch { return ''; }
  const schemaDef = r.collection?.schema || {};
  const isSaved = (r.view?.format?.properties || []).filter(p => p.visible !== false && schemaDef[p.property]).map(p => p.property);
  const columns = [...new Set([Object.keys(schemaDef).find(k => schemaDef[k].type === 'title'), ...(isSaved.length ? isSaved : Object.keys(schemaDef))])].filter(Boolean);
  const rows = (r.gruplar || []).flatMap(g => g.rows || []);
  const label = rtText(c.properties?.title) || (Array.isArray(r.collection?.name) ? rtText(r.collection.name) : r.collection?.name) || '';
  return `<figure class="database">${label && c.type !== 'collection_view_page' ? `<figcaption>${esc(label)}</figcaption>` : ''}<table><thead><tr>`
    + columns.map(k => `<th>${esc(schemaDef[k].name || k)}</th>`).join('') + '</tr></thead><tbody>'
    + rows.map(s => '<tr>' + columns.map(k => `<td>${valueText(schemaDef[k], s.values?.[k], s)}</td>`).join('') + '</tr>').join('')
    + `</tbody></table><div class="db-note">${rows.length} record</div></figure>`;
}

async function blockHtml(c) {
  const f = c.format || {};
  const rt = cleanRt(c.properties?.title);
  const text = rtText(c.properties?.title);
  const colorValue = f.block_color ? ` class="color-${esc(String(f.block_color).replace(/[^a-z_]/g, ''))}"` : '';
  const childrenList = async () => (c.content?.length ? await blocksHtml(c.content) : '');
  const indent = async () => { const x = await childrenList(); return x ? `<div class="indent">${x}</div>` : ''; };
  const src = f.display_source || '';
  switch (c.type) {
    case 'text': return `<p${colorValue}>${rt || '<br>'}</p>${await indent()}`;
    case 'heading1': case 'heading2': case 'heading3': case 'heading4': {
      const n = Number(c.type.slice(-1));
      const title = `<h${n}${colorValue}>${rt}</h${n}>`;
      return f.toggleable ? `<details open><summary>${title}</summary>${await childrenList()}</details>` : title + await indent();
    }
    case 'bulleted_list': case 'numbered_list': return `<li${colorValue}>${rt}${await childrenList()}</li>`;
    case 'todo': return `<li${f.checked ? ' class="done"' : ''}><input type="checkbox" disabled${f.checked ? ' checked' : ''}><span>${rt}</span>${await childrenList()}</li>`;
    case 'toggle': return `<details open><summary>${rt}</summary>${await childrenList()}</details>`;
    case 'quote': return `<blockquote${colorValue}>${rt}${await childrenList()}</blockquote>`;
    case 'callout': return `<div class="callout${f.block_color ? ' color-' + esc(f.block_color) : ''}">${await iconHtml(f.page_icon || '💡', 'callout-icon')}<div>${rt}${await childrenList()}</div></div>`;
    case 'divider': return '<hr>';
    case 'code': return `<figure class="code"><figcaption>${esc(codeLangName(f.code_language || 'plain'))}</figcaption><pre><code class="language-${esc(f.code_language || 'plain')}">${highlightCode(text, f.code_language || 'plain')}</code></pre></figure>`;
    case 'equation': return `<div class="equation">${texMathml(text, true).replace(/^(<math[^>]*>)([\s\S]*)(<\/math>)$/,
      (_, a, inner, b) => `${a}<semantics>${inner}<annotation encoding="application/x-tex">${esc(text)}</annotation></semantics>${b}`)}</div>`;
    case 'image': return src ? `<figure class="image"><img src="${esc(await source(src))}" alt="${esc(text)}">${text ? `<figcaption>${rt}</figcaption>` : ''}</figure>` : '';
    case 'bookmark': {
      const description = rtText(c.properties?.description);
      return `<a class="bookmark" href="${esc(safeUrl(src))}"><div><div class="bookmark-title">${esc(text || src)}</div>`
        + (description ? `<div class="bookmark-description">${esc(description)}</div>` : '') + `<div class="bookmark-url">${esc(src)}</div></div>`
        + (f.bookmark_cover ? `<img src="${esc(safeUrl(f.bookmark_cover))}" alt="">` : '') + '</a>';
    }
    case 'video': case 'audio': case 'file': case 'pdf': case 'embed': {
      if (!src) return '';
      const icon = { video: '🎬', audio: '🎵', file: '📎', pdf: '📄', embed: '🧩' }[c.type];
      const address = src.startsWith('/') ? new URL(src, location.href).href : safeUrl(src);
      return `<p class="ek"><a href="${esc(address)}">${icon} ${esc(f.file_name || text || src)}</a></p>`;
    }
    case 'page': return `<p class="subpage">${await iconHtml(f.page_icon || '📄', 'small-icon')} ${esc(text || 'Untitled')}</p>`;
    case 'alias': { const s = pageName(f.alias_pointer?.id); return `<p class="subpage">↗ ${esc(s.icon || '📄')} ${esc(s.title || 'Untitled')}</p>`; }
    case 'table': {
      const columns = f.table_block_column_order || [];
      const rows = live(c.content);
      return '<table class="simple">' + rows.map((rid, i) => {
        const cellLabel = j => (f.table_block_column_header && i === 0) || (f.table_block_row_header && j === 0) ? 'th' : 'td';
        return '<tr>' + columns.map((s, j) => `<${cellLabel(j)}>${cleanRt(B[rid].properties?.[s])}</${cellLabel(j)}>`).join('') + '</tr>';
      }).join('') + '</table>';
    }
    case 'column_list': {
      const columns = [];
      for (const s of live(c.content)) columns.push(`<div class="column">${await blocksHtml(B[s].content)}</div>`);
      return `<div class="columns">${columns.join('')}</div>`;
    }
    case 'collection_view': case 'collection_view_page': return await dbHtml(c);
    case 'table_of_contents': case 'breadcrumb': case 'button': return '';
    default: return (rt ? `<p>${rt}</p>` : '') + await indent();
  }
}

async function blocksHtml(ids) {
  let out = '', list = null;
  const close = () => { if (list) { out += `</${list.split(' ')[0]}>`; list = null; } };
  for (const id of live(ids)) {
    const c = B[id];
    const lt = c.type === 'bulleted_list' ? 'ul' : c.type === 'numbered_list' ? 'ol' : c.type === 'todo' ? 'ul class="todo"' : null;
    if (lt !== list) { close(); if (lt) { out += `<${lt}>`; list = lt; } }
    out += await blockHtml(c);
  }
  close();
  return out;
}

const CSS = `
:root { color-scheme: light; --t-gray:#7d7a75; --t-brown:#9f765a; --t-orange:#d27b2d; --t-yellow:#cb9434; --t-green:#50946e; --t-blue:#387dc9; --t-purple:#9a6bb4; --t-pink:#c14c8a; --t-red:#cf5148;
  --b-gray:#f0efed; --b-brown:#f5ede9; --b-orange:#fbebde; --b-yellow:#f9f3dc; --b-green:#e8f1ec; --b-blue:#e5f2fc; --b-purple:#f3ebf9; --b-pink:#fae9f1; --b-red:#fce9e7; }
body { margin: 0; font: 16px/1.6 ui-sans-serif, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #37352f; background: #fff; }
.page { max-width: 760px; margin: 0 auto; padding: 0 24px 80px; }
.cover { width: 100vw; margin-left: calc(50% - 50vw); height: 240px; object-fit: cover; display: block; }
header { padding-top: 56px; } .page-icon { font-size: 64px; line-height: 1; } img.page-icon { width: 72px; height: 72px; object-fit: cover; border-radius: 6px; }
.page-title { font-size: 40px; line-height: 1.2; margin: 12px 0 24px; }
h1 { font-size: 30px; margin: 32px 0 6px; } h2 { font-size: 24px; margin: 26px 0 4px; } h3 { font-size: 20px; margin: 20px 0 2px; } h4 { font-size: 17px; margin: 16px 0 2px; }
p { margin: 4px 0; } .indent { margin-left: 26px; } ul, ol { margin: 4px 0; padding-left: 26px; }
ul.todo { list-style: none; padding-left: 4px; } ul.todo li { display: block; } ul.todo input { margin-right: 8px; } li.done > span { text-decoration: line-through; color: #9b9a97; }
blockquote { border-left: 3px solid currentColor; margin: 6px 0; padding: 0 14px; }
details { margin: 4px 0; } summary { cursor: pointer; } summary > h1, summary > h2, summary > h3, summary > h4 { display: inline; }
.callout { display: flex; gap: 10px; padding: 14px 16px; border-radius: 6px; background: #f1f1ef; margin: 6px 0; } .callout-icon { font-size: 20px; line-height: 1.4; } img.callout-icon { width: 22px; height: 22px; }
hr { border: 0; border-top: 1px solid #e3e2e0; margin: 16px 0; }
figure { margin: 10px 0; } figcaption { font-size: 13px; color: #787774; margin-top: 4px; }
figure.code { background: #f7f6f3; border-radius: 6px; padding: 10px 14px; } figure.code figcaption { margin: 0 0 6px; }
pre { margin: 0; white-space: pre-wrap; font: 13.5px/1.55 ui-monospace, SFMono-Regular, Consolas, monospace; }
code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; background: rgba(135,131,120,.15); color: #eb5757; border-radius: 4px; padding: 0 4px; font-size: 85%; }
pre code { background: none; color: inherit; padding: 0; font-size: inherit; }
.token-comment { color: #8a8a8a; font-style: italic; } .token-string { color: #0b7a3e; } .token-number { color: #b45309; } .token-keyword { color: #a626a4; } .token-function { color: #2563eb; } .token-type { color: #c18401; }
.token-added { color: #0b7a3e; background: rgba(46,160,67,.12); } .token-removed { color: #c0262d; background: rgba(224,62,62,.12); }
.equation { text-align: center; margin: 10px 0; padding: 4px 0; font-size: 1.15em; overflow-x: auto; overflow-y: hidden; } math .tex-table mtd { padding: .15em .45em; }
.image img { max-width: 100%; border-radius: 4px; }
.bookmark { display: flex; border: 1px solid #e3e2e0; border-radius: 6px; text-decoration: none; color: inherit; overflow: hidden; margin: 6px 0; }
.bookmark > div { flex: 1; padding: 12px 14px; min-width: 0; } .bookmark img { width: 30%; max-height: 110px; object-fit: cover; }
.bookmark-title { font-weight: 500; } .bookmark-description { font-size: 13px; color: #787774; margin-top: 4px; } .bookmark-url { font-size: 12px; color: #9b9a97; margin-top: 6px; overflow-wrap: anywhere; }
.subpage { font-weight: 500; text-decoration: underline; text-decoration-color: #d3d2cf; } .small-icon { width: 18px; height: 18px; vertical-align: -3px; }
table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 14px; } th, td { border: 1px solid #e3e2e0; padding: 6px 9px; text-align: left; vertical-align: top; } th { background: #f7f6f3; font-weight: 500; }
.database figcaption { font-weight: 600; font-size: 16px; color: inherit; margin: 0 0 6px; } .db-note { font-size: 12px; color: #9b9a97; }
.columns { display: flex; gap: 32px; } .column { flex: 1; min-width: 0; }
.mention { color: #787774; } .mention u { text-decoration-color: #d3d2cf; } .mention.date.reminder { color: #2383e2; }
.yorumlu { background: rgba(255,212,0,.14); border-bottom: 2px solid rgba(255,212,0,.6); }
a { color: inherit; } .ek a { text-decoration: none; padding: 4px 6px; border-radius: 4px; background: #f7f6f3; }
.color-gray{color:var(--t-gray)} .color-brown{color:var(--t-brown)} .color-orange{color:var(--t-orange)} .color-yellow{color:var(--t-yellow)} .color-green{color:var(--t-green)} .color-blue{color:var(--t-blue)} .color-purple{color:var(--t-purple)} .color-pink{color:var(--t-pink)} .color-red{color:var(--t-red)}
.color-gray_background{background:var(--b-gray)} .color-brown_background{background:var(--b-brown)} .color-orange_background{background:var(--b-orange)} .color-yellow_background{background:var(--b-yellow)} .color-green_background{background:var(--b-green)} .color-blue_background{background:var(--b-blue)} .color-purple_background{background:var(--b-purple)} .color-pink_background{background:var(--b-pink)} .color-red_background{background:var(--b-red)}
footer { margin-top: 48px; font-size: 12px; color: #9b9a97; border-top: 1px solid #e3e2e0; padding-top: 10px; }
@media print { .cover { width: 100%; margin: 0; } }
`;

export async function pageHtml(id) {
  const b = B[id];
  if (!b) throw new Error('Page is not loaded');
  const title = rtText(b.properties?.title) || 'Untitled';
  const f = b.format || {};
  const coverImage = f.page_cover && !/^(grad|color):/.test(f.page_cover) ? await source(f.page_cover) : null;
  let pageBody = await blocksHtml(b.content);
  if (b.type === 'collection_view_page') pageBody = await dbHtml(b) + pageBody;
  return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">'
    + `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="generator" content="Potion">`
    + `<title>${esc(title)}</title><style>${CSS}</style></head><body><article class="page">`
    + (coverImage ? `<img class="cover" src="${esc(coverImage)}" alt="">` : '')
    + `<header>${await iconHtml(f.page_icon, 'page-icon')}<h1 class="page-title">${esc(title)}</h1></header>`
    + `<div class="page-body">${pageBody}</div>`
    + `<footer>Potion exported · ${esc(new Date().toLocaleString('en-US'))}</footer></article></body></html>\n`;
}
