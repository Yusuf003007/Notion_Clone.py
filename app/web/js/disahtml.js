// Sayfayi tek basina acilan bir HTML dosyasina cevirir.
// Denklemler MathML, kod bloklari renkli, yuklenmis resimler dosyanin icine gomulu
// (data: URL) olur; boylece dosya uygulama kapaliyken de eksiksiz acilir.
import { B, sayfaAdi, istek } from './api.js';
import { rtHtml, rtMetin, texMathml, kodRenklendir, kodDilAdi, esc, guvenliUrl, tarihYaz } from './zengin.js';

const canli = ids => (ids || []).filter(x => B[x] && B[x].alive !== false);
const AZAMI_GOMULU = 8 * 1024 * 1024;

// editorun rich-text HTML'inden duzenleme niteliklerini atar
const temizRt = rt => rtHtml(rt || [])
  .replace(/ contenteditable="false"/g, '')
  .replace(/ data-(?:p|d|u|e|m|href)="[^"]*"/g, '');

async function kaynak(src) {
  if (!src) return '';
  if (!src.startsWith('/')) return guvenliUrl(src);
  try {
    const r = await fetch(src);
    if (!r.ok) return new URL(src, location.href).href;
    const blob = await r.blob();
    if (blob.size > AZAMI_GOMULU) return new URL(src, location.href).href;
    return await new Promise(res => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => res(src);
      fr.readAsDataURL(blob);
    });
  } catch { return src; }
}

const ikonHtml = async (ikon, sinif) => {
  if (!ikon) return '';
  if (/^(\/|https?:)/.test(ikon)) return `<img class="${sinif}" src="${esc(await kaynak(ikon))}" alt="">`;
  return `<span class="${sinif}">${esc(ikon)}</span>`;
};

function degerYazi(tanim, v, satir) {
  if (tanim.type === 'title') return esc(satir.baslik || 'Adsız');
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '';
  if (tanim.type === 'checkbox') return v ? '☑' : '☐';
  if (tanim.type === 'date' || tanim.type === 'created_time' || tanim.type === 'last_edited_time') return esc(tarihYaz(v));
  if (tanim.type === 'relation') return esc([].concat(v).map(x => sayfaAdi(x).baslik || 'Adsız').join(', '));
  if (tanim.type === 'url') return `<a href="${esc(guvenliUrl(v))}">${esc(v)}</a>`;
  const metin = x => (x && typeof x === 'object' ? (x.ad || x.name || x.adres || x.baslik || '') : String(x));
  if (Array.isArray(v)) return esc(v.map(metin).join(', '));
  return esc(metin(v));
}

async function dbHtml(c) {
  const gid = (c.view_ids || [])[0];
  if (!c.collection_id || !gid) return '';
  let r;
  try { r = await istek(`/collection/${c.collection_id}/view/${gid}`); } catch { return ''; }
  const sema = r.koleksiyon?.schema || {};
  const kayitli = (r.gorunum?.format?.properties || []).filter(p => p.visible !== false && sema[p.property]).map(p => p.property);
  const sutunlar = [...new Set([Object.keys(sema).find(k => sema[k].type === 'title'), ...(kayitli.length ? kayitli : Object.keys(sema))])].filter(Boolean);
  const satirlar = (r.gruplar || []).flatMap(g => g.satirlar || []);
  const ad = rtMetin(c.properties?.title) || (Array.isArray(r.koleksiyon?.name) ? rtMetin(r.koleksiyon.name) : r.koleksiyon?.name) || '';
  return `<figure class="veritabani">${ad && c.type !== 'collection_view_page' ? `<figcaption>${esc(ad)}</figcaption>` : ''}<table><thead><tr>`
    + sutunlar.map(k => `<th>${esc(sema[k].name || k)}</th>`).join('') + '</tr></thead><tbody>'
    + satirlar.map(s => '<tr>' + sutunlar.map(k => `<td>${degerYazi(sema[k], s.degerler?.[k], s)}</td>`).join('') + '</tr>').join('')
    + `</tbody></table><div class="db-not">${satirlar.length} kayıt</div></figure>`;
}

async function blokHtml(c) {
  const f = c.format || {};
  const rt = temizRt(c.properties?.title);
  const metin = rtMetin(c.properties?.title);
  const renk = f.block_color ? ` class="renk-${esc(String(f.block_color).replace(/[^a-z_]/g, ''))}"` : '';
  const cocuklar = async () => (c.content?.length ? await bloklarHtml(c.content) : '');
  const girinti = async () => { const x = await cocuklar(); return x ? `<div class="girinti">${x}</div>` : ''; };
  const src = f.display_source || '';
  switch (c.type) {
    case 'text': return `<p${renk}>${rt || '<br>'}</p>${await girinti()}`;
    case 'heading1': case 'heading2': case 'heading3': case 'heading4': {
      const n = Number(c.type.slice(-1));
      const baslik = `<h${n}${renk}>${rt}</h${n}>`;
      return f.toggleable ? `<details open><summary>${baslik}</summary>${await cocuklar()}</details>` : baslik + await girinti();
    }
    case 'bulleted_list': case 'numbered_list': return `<li${renk}>${rt}${await cocuklar()}</li>`;
    case 'todo': return `<li${f.checked ? ' class="tamam"' : ''}><input type="checkbox" disabled${f.checked ? ' checked' : ''}><span>${rt}</span>${await cocuklar()}</li>`;
    case 'toggle': return `<details open><summary>${rt}</summary>${await cocuklar()}</details>`;
    case 'quote': return `<blockquote${renk}>${rt}${await cocuklar()}</blockquote>`;
    case 'callout': return `<div class="callout${f.block_color ? ' renk-' + esc(f.block_color) : ''}">${await ikonHtml(f.page_icon || '💡', 'callout-ikon')}<div>${rt}${await cocuklar()}</div></div>`;
    case 'divider': return '<hr>';
    case 'code': return `<figure class="kod"><figcaption>${esc(kodDilAdi(f.code_language || 'plain'))}</figcaption><pre><code class="language-${esc(f.code_language || 'plain')}">${kodRenklendir(metin, f.code_language || 'plain')}</code></pre></figure>`;
    case 'equation': return `<div class="denklem">${texMathml(metin, true).replace(/^(<math[^>]*>)([\s\S]*)(<\/math>)$/,
      (_, a, ic, b) => `${a}<semantics>${ic}<annotation encoding="application/x-tex">${esc(metin)}</annotation></semantics>${b}`)}</div>`;
    case 'image': return src ? `<figure class="resim"><img src="${esc(await kaynak(src))}" alt="${esc(metin)}">${metin ? `<figcaption>${rt}</figcaption>` : ''}</figure>` : '';
    case 'bookmark': {
      const aciklama = rtMetin(c.properties?.description);
      return `<a class="yer-imi" href="${esc(guvenliUrl(src))}"><div><div class="yer-imi-baslik">${esc(metin || src)}</div>`
        + (aciklama ? `<div class="yer-imi-aciklama">${esc(aciklama)}</div>` : '') + `<div class="yer-imi-url">${esc(src)}</div></div>`
        + (f.bookmark_cover ? `<img src="${esc(guvenliUrl(f.bookmark_cover))}" alt="">` : '') + '</a>';
    }
    case 'video': case 'audio': case 'file': case 'pdf': case 'embed': {
      if (!src) return '';
      const ikon = { video: '🎬', audio: '🎵', file: '📎', pdf: '📄', embed: '🧩' }[c.type];
      const adres = src.startsWith('/') ? new URL(src, location.href).href : guvenliUrl(src);
      return `<p class="ek"><a href="${esc(adres)}">${ikon} ${esc(f.file_name || metin || src)}</a></p>`;
    }
    case 'page': return `<p class="alt-sayfa">${await ikonHtml(f.page_icon || '📄', 'kucuk-ikon')} ${esc(metin || 'Adsız')}</p>`;
    case 'alias': { const s = sayfaAdi(f.alias_pointer?.id); return `<p class="alt-sayfa">↗ ${esc(s.ikon || '📄')} ${esc(s.baslik || 'Adsız')}</p>`; }
    case 'table': {
      const sutunlar = f.table_block_column_order || [];
      const satirlar = canli(c.content);
      return '<table class="basit">' + satirlar.map((rid, i) => {
        const hucreEtiketi = j => (f.table_block_column_header && i === 0) || (f.table_block_row_header && j === 0) ? 'th' : 'td';
        return '<tr>' + sutunlar.map((s, j) => `<${hucreEtiketi(j)}>${temizRt(B[rid].properties?.[s])}</${hucreEtiketi(j)}>`).join('') + '</tr>';
      }).join('') + '</table>';
    }
    case 'column_list': {
      const sutunlar = [];
      for (const s of canli(c.content)) sutunlar.push(`<div class="sutun">${await bloklarHtml(B[s].content)}</div>`);
      return `<div class="sutunlar">${sutunlar.join('')}</div>`;
    }
    case 'collection_view': case 'collection_view_page': return await dbHtml(c);
    case 'table_of_contents': case 'breadcrumb': case 'button': return '';
    default: return (rt ? `<p>${rt}</p>` : '') + await girinti();
  }
}

async function bloklarHtml(ids) {
  let out = '', liste = null;
  const kapat = () => { if (liste) { out += `</${liste.split(' ')[0]}>`; liste = null; } };
  for (const id of canli(ids)) {
    const c = B[id];
    const lt = c.type === 'bulleted_list' ? 'ul' : c.type === 'numbered_list' ? 'ol' : c.type === 'todo' ? 'ul class="yapilacak"' : null;
    if (lt !== liste) { kapat(); if (lt) { out += `<${lt}>`; liste = lt; } }
    out += await blokHtml(c);
  }
  kapat();
  return out;
}

const CSS = `
:root { color-scheme: light; --t-gray:#7d7a75; --t-brown:#9f765a; --t-orange:#d27b2d; --t-yellow:#cb9434; --t-green:#50946e; --t-blue:#387dc9; --t-purple:#9a6bb4; --t-pink:#c14c8a; --t-red:#cf5148;
  --b-gray:#f0efed; --b-brown:#f5ede9; --b-orange:#fbebde; --b-yellow:#f9f3dc; --b-green:#e8f1ec; --b-blue:#e5f2fc; --b-purple:#f3ebf9; --b-pink:#fae9f1; --b-red:#fce9e7; }
body { margin: 0; font: 16px/1.6 ui-sans-serif, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #37352f; background: #fff; }
.sayfa { max-width: 760px; margin: 0 auto; padding: 0 24px 80px; }
.kapak { width: 100vw; margin-left: calc(50% - 50vw); height: 240px; object-fit: cover; display: block; }
header { padding-top: 56px; } .sayfa-ikon { font-size: 64px; line-height: 1; } img.sayfa-ikon { width: 72px; height: 72px; object-fit: cover; border-radius: 6px; }
.sayfa-baslik { font-size: 40px; line-height: 1.2; margin: 12px 0 24px; }
h1 { font-size: 30px; margin: 32px 0 6px; } h2 { font-size: 24px; margin: 26px 0 4px; } h3 { font-size: 20px; margin: 20px 0 2px; } h4 { font-size: 17px; margin: 16px 0 2px; }
p { margin: 4px 0; } .girinti { margin-left: 26px; } ul, ol { margin: 4px 0; padding-left: 26px; }
ul.yapilacak { list-style: none; padding-left: 4px; } ul.yapilacak li { display: block; } ul.yapilacak input { margin-right: 8px; } li.tamam > span { text-decoration: line-through; color: #9b9a97; }
blockquote { border-left: 3px solid currentColor; margin: 6px 0; padding: 0 14px; }
details { margin: 4px 0; } summary { cursor: pointer; } summary > h1, summary > h2, summary > h3, summary > h4 { display: inline; }
.callout { display: flex; gap: 10px; padding: 14px 16px; border-radius: 6px; background: #f1f1ef; margin: 6px 0; } .callout-ikon { font-size: 20px; line-height: 1.4; } img.callout-ikon { width: 22px; height: 22px; }
hr { border: 0; border-top: 1px solid #e3e2e0; margin: 16px 0; }
figure { margin: 10px 0; } figcaption { font-size: 13px; color: #787774; margin-top: 4px; }
figure.kod { background: #f7f6f3; border-radius: 6px; padding: 10px 14px; } figure.kod figcaption { margin: 0 0 6px; }
pre { margin: 0; white-space: pre-wrap; font: 13.5px/1.55 ui-monospace, SFMono-Regular, Consolas, monospace; }
code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; background: rgba(135,131,120,.15); color: #eb5757; border-radius: 4px; padding: 0 4px; font-size: 85%; }
pre code { background: none; color: inherit; padding: 0; font-size: inherit; }
.k-yorum { color: #8a8a8a; font-style: italic; } .k-metin { color: #0b7a3e; } .k-sayi { color: #b45309; } .k-anahtar { color: #a626a4; } .k-fonk { color: #2563eb; } .k-tip { color: #c18401; }
.k-ekle { color: #0b7a3e; background: rgba(46,160,67,.12); } .k-sil { color: #c0262d; background: rgba(224,62,62,.12); }
.denklem { text-align: center; margin: 10px 0; padding: 4px 0; font-size: 1.15em; overflow-x: auto; overflow-y: hidden; } math .tex-tablo mtd { padding: .15em .45em; }
.resim img { max-width: 100%; border-radius: 4px; }
.yer-imi { display: flex; border: 1px solid #e3e2e0; border-radius: 6px; text-decoration: none; color: inherit; overflow: hidden; margin: 6px 0; }
.yer-imi > div { flex: 1; padding: 12px 14px; min-width: 0; } .yer-imi img { width: 30%; max-height: 110px; object-fit: cover; }
.yer-imi-baslik { font-weight: 500; } .yer-imi-aciklama { font-size: 13px; color: #787774; margin-top: 4px; } .yer-imi-url { font-size: 12px; color: #9b9a97; margin-top: 6px; overflow-wrap: anywhere; }
.alt-sayfa { font-weight: 500; text-decoration: underline; text-decoration-color: #d3d2cf; } .kucuk-ikon { width: 18px; height: 18px; vertical-align: -3px; }
table { border-collapse: collapse; width: 100%; margin: 8px 0; font-size: 14px; } th, td { border: 1px solid #e3e2e0; padding: 6px 9px; text-align: left; vertical-align: top; } th { background: #f7f6f3; font-weight: 500; }
.veritabani figcaption { font-weight: 600; font-size: 16px; color: inherit; margin: 0 0 6px; } .db-not { font-size: 12px; color: #9b9a97; }
.sutunlar { display: flex; gap: 32px; } .sutun { flex: 1; min-width: 0; }
.bahsetme { color: #787774; } .bahsetme u { text-decoration-color: #d3d2cf; } .bahsetme.tarih.hatirlatici { color: #2383e2; }
.yorumlu { background: rgba(255,212,0,.14); border-bottom: 2px solid rgba(255,212,0,.6); }
a { color: inherit; } .ek a { text-decoration: none; padding: 4px 6px; border-radius: 4px; background: #f7f6f3; }
.renk-gray{color:var(--t-gray)} .renk-brown{color:var(--t-brown)} .renk-orange{color:var(--t-orange)} .renk-yellow{color:var(--t-yellow)} .renk-green{color:var(--t-green)} .renk-blue{color:var(--t-blue)} .renk-purple{color:var(--t-purple)} .renk-pink{color:var(--t-pink)} .renk-red{color:var(--t-red)}
.renk-gray_background{background:var(--b-gray)} .renk-brown_background{background:var(--b-brown)} .renk-orange_background{background:var(--b-orange)} .renk-yellow_background{background:var(--b-yellow)} .renk-green_background{background:var(--b-green)} .renk-blue_background{background:var(--b-blue)} .renk-purple_background{background:var(--b-purple)} .renk-pink_background{background:var(--b-pink)} .renk-red_background{background:var(--b-red)}
footer { margin-top: 48px; font-size: 12px; color: #9b9a97; border-top: 1px solid #e3e2e0; padding-top: 10px; }
@media print { .kapak { width: 100%; margin: 0; } }
`;

export async function sayfaHtml(id) {
  const b = B[id];
  if (!b) throw new Error('Sayfa yüklenmemiş');
  const baslik = rtMetin(b.properties?.title) || 'Adsız';
  const f = b.format || {};
  const kapak = f.page_cover && !/^(grad|renk):/.test(f.page_cover) ? await kaynak(f.page_cover) : null;
  let govde = await bloklarHtml(b.content);
  if (b.type === 'collection_view_page') govde = await dbHtml(b) + govde;
  return '<!DOCTYPE html>\n<html lang="tr"><head><meta charset="utf-8">'
    + `<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="generator" content="Potion">`
    + `<title>${esc(baslik)}</title><style>${CSS}</style></head><body><article class="sayfa">`
    + (kapak ? `<img class="kapak" src="${esc(kapak)}" alt="">` : '')
    + `<header>${await ikonHtml(f.page_icon, 'sayfa-ikon')}<h1 class="sayfa-baslik">${esc(baslik)}</h1></header>`
    + `<div class="sayfa-govde">${govde}</div>`
    + `<footer>Potion ile dışa aktarıldı · ${esc(new Date().toLocaleString('tr-TR'))}</footer></article></body></html>\n`;
}
