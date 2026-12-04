// Zengin yapıştırma: web sayfası, Word ve Google Docs'tan gelen text/html → blok listesi.
// Çıktı mdBloklar() ile aynı biçimde: [{ tip, rt, format, girinti, ozellik? }]
// HTML yalnızca DOMParser ile okunur (betik çalışmaz), belgeye hiçbir zaman eklenmez.
import { kisaId } from './api.js';

const ATLA = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'OBJECT', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'HEAD']);
const BLOK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR', 'TABLE', 'FIGURE', 'SECTION',
  'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'ASIDE', 'NAV', 'DL', 'DT', 'DD', 'DETAILS', 'SUMMARY', 'FORM', 'FIELDSET', 'CENTER', 'ADDRESS', 'BODY', 'IMG']);

// satır içi biçim
function stilBicim(el, m) {
  const s = el.style;
  if (!s) return m;
  let y = m;
  const koy = x => { y = y.filter(z => z[0] !== x[0]).concat([x]); };
  const cikar = k => { y = y.filter(z => z[0] !== k); };
  const kalinlik = s.fontWeight;
  if (kalinlik) { if (kalinlik === 'bold' || +kalinlik >= 600) koy(['b']); else if (kalinlik === 'normal' || +kalinlik < 600) cikar('b'); }
  if (s.fontStyle === 'italic') koy(['i']);
  const susleme = `${s.textDecoration} ${s.textDecorationLine}`;
  if (/underline/.test(susleme)) koy(['_']);
  if (/line-through/.test(susleme)) koy(['s']);
  if (/mono|courier|consolas/i.test(s.fontFamily || '')) koy(['c']);
  return y;
}

function satirIci(dugumler) {
  const out = [];
  const yuru = (node, m) => {
    if (node.nodeType === 3) {
      const t = node.nodeValue.replace(/[\t\r\n ]+/g, ' ');
      if (t) out.push(m.length ? [t, m] : [t]);
      return;
    }
    if (node.nodeType !== 1 || ATLA.has(node.nodeName)) return;
    if (/mso-list:\s*ignore/i.test(node.getAttribute('style') || '')) return;   // Word'un madde isareti
    const tag = node.nodeName;
    if (tag === 'BR') { out.push(['\n']); return; }
    if (tag === 'IMG') return;
    let y = stilBicim(node, m);
    const koy = x => { y = y.filter(z => z[0] !== x[0]).concat([x]); };
    if (tag === 'B' || tag === 'STRONG') { if (!/font-weight:\s*(normal|[1-5]00)/i.test(node.getAttribute('style') || '')) koy(['b']); }
    if (tag === 'I' || tag === 'EM') koy(['i']);
    if (tag === 'U' || tag === 'INS') koy(['_']);
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') koy(['s']);
    if (tag === 'CODE' || tag === 'KBD' || tag === 'SAMP') koy(['c']);
    if (tag === 'MARK') koy(['h', 'yellow_background']);
    if (tag === 'A') {
      const href = (node.getAttribute('href') || '').trim();
      if (/^(https?:|mailto:|tel:)/i.test(href)) koy(['a', href]);   // goreli ve javascript: baglantilari atilir
    }
    for (const c of node.childNodes) yuru(c, y);
  };
  for (const d of dugumler) yuru(d, []);
  // bas/son bosluklari kirp, bitisik ayni bicimli parcalari birlestir
  const birlesik = [];
  for (const p of out) {
    const son = birlesik[birlesik.length - 1];
    if (son && JSON.stringify(son[1] || []) === JSON.stringify(p[1] || [])) son[0] += p[0];
    else birlesik.push([p[0], ...(p[1] ? [p[1]] : [])]);
  }
  while (birlesik.length && !birlesik[0][0].trimStart()) birlesik.shift();
  while (birlesik.length && !birlesik.at(-1)[0].trimEnd()) birlesik.pop();
  if (birlesik.length) {
    birlesik[0][0] = birlesik[0][0].trimStart();
    birlesik.at(-1)[0] = birlesik.at(-1)[0].trimEnd();
  }
  return birlesik
    .map(p => [p[0].replace(/ *\n */g, '\n'), ...(p[1] ? [p[1]] : [])])
    .filter(p => p[0]);
}

const metinVar = rt => rt.some(p => p[0].trim());

// blok yapısı
export function htmlBloklar(html) {
  const belge = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  const ekle = (tip, rt, format = {}, girinti = 0, ek = {}) => out.push({ tip, rt, format, girinti, ...ek });

  // Word: <p class=MsoListParagraph style="mso-list:l0 level2 lfo1">
  const wordListe = el => {
    const st = el.getAttribute('style') || '';
    if (!/mso-list:\s*l\d+/i.test(st) && !/MsoList/i.test(el.className || '')) return null;
    const seviye = +(/level(\d+)/i.exec(st)?.[1] || 1);
    const isaret = el.querySelector('[style*="mso-list:Ignore"], [style*="mso-list: Ignore"]')?.textContent.trim() || '';
    return { tip: /^[\da-z]{1,3}[.)]$/i.test(isaret) ? 'numbered_list' : 'bulleted_list', girinti: seviye - 1 };
  };

  function satirlariTopla(kap, girinti, satirIciBuf) {
    // ic ice inline + blok karisimi: inline parcalari tampon olarak tutup blok gelince bosalt
    const bosalt = () => {
      if (!satirIciBuf.length) return;
      const rt = satirIci(satirIciBuf);
      satirIciBuf.length = 0;
      if (metinVar(rt)) ekle('text', rt, {}, girinti);
    };
    for (const node of [...kap.childNodes]) {
      if (node.nodeType === 8) continue;
      if (node.nodeType === 1 && ATLA.has(node.nodeName)) continue;
      if (node.nodeType === 3 || !BLOK.has(node.nodeName)) {
        // satir ici oge; icinde blok varsa (span icinde div gibi) ayri ele al
        if (node.nodeType === 1 && node.querySelector('p,div,ul,ol,table,h1,h2,h3,h4,h5,h6,pre,blockquote,img')) { bosalt(); blokIsle(node, girinti); }
        else satirIciBuf.push(node);
        continue;
      }
      bosalt();
      blokIsle(node, girinti);
    }
    bosalt();
  }

  function liste(el, girinti, tip) {
    for (const li of el.children) {
      if (li.nodeName !== 'LI') { if (li.nodeName === 'UL' || li.nodeName === 'OL') liste(li, girinti + 1, li.nodeName === 'OL' ? 'numbered_list' : 'bulleted_list'); continue; }
      const kutu = li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]');
      const ariaSeviye = +(li.getAttribute('aria-level') || 0);
      const g = ariaSeviye ? Math.max(girinti, ariaSeviye - 1) : girinti;
      const satirIciler = [], altlar = [];
      for (const c of li.childNodes) {
        if (c.nodeType === 1 && (c.nodeName === 'UL' || c.nodeName === 'OL')) altlar.push(c);
        else if (c.nodeType === 1 && c.nodeName === 'P') satirIciler.push(...c.childNodes);
        else satirIciler.push(c);
      }
      const rt = satirIci(satirIciler);
      if (kutu) ekle('todo', rt, { checked: kutu.checked || kutu.hasAttribute('checked') }, g);
      else ekle(tip, rt, {}, g);
      for (const a of altlar) liste(a, g + 1, a.nodeName === 'OL' ? 'numbered_list' : 'bulleted_list');
    }
  }

  function tablo(el, girinti) {
    const satirlar = [...el.querySelectorAll('tr')].filter(tr => tr.closest('table') === el);
    if (!satirlar.length) return;
    const genislik = Math.max(...satirlar.map(tr => [...tr.children].filter(c => c.nodeName === 'TD' || c.nodeName === 'TH').length));
    if (!genislik) return;
    const sutunlar = Array.from({ length: Math.min(genislik, 20) }, kisaId);
    const baslikli = !!satirlar[0].querySelector('th');
    ekle('table', [], { table_block_column_order: sutunlar, table_block_column_header: baslikli }, girinti);
    for (const tr of satirlar.slice(0, 200)) {
      const hucreler = [...tr.children].filter(c => c.nodeName === 'TD' || c.nodeName === 'TH');
      const ozellik = {};
      sutunlar.forEach((s, i) => { const h = hucreler[i]; ozellik[s] = h ? satirIci([...h.childNodes]).map(p => [p[0].replace(/\n/g, ' '), ...(p[1] ? [p[1]] : [])]) : []; });
      ekle('table_row', [], {}, girinti + 1, { ozellik });
    }
  }

  function blokIsle(el, girinti) {
    const tag = el.nodeName;
    if (ATLA.has(tag)) return;
    const w = (tag === 'P' || tag === 'DIV') ? wordListe(el) : null;
    if (w) { const rt = satirIci([...el.childNodes]); if (metinVar(rt)) ekle(w.tip, rt, {}, girinti + w.girinti); return; }
    if (/^H[1-6]$/.test(tag)) {
      const n = Math.min(+tag[1], 4);
      const rt = satirIci([...el.childNodes]).map(p => [p[0].replace(/\n/g, ' '), ...(p[1] ? [p[1].filter(x => x[0] !== 'b')] : [])]).map(p => (p[1] && !p[1].length ? [p[0]] : p));
      if (metinVar(rt)) ekle('heading' + n, rt, {}, girinti);
      return;
    }
    if (tag === 'UL' || tag === 'OL') { liste(el, girinti, tag === 'OL' ? 'numbered_list' : 'bulleted_list'); return; }
    if (tag === 'LI') { liste({ children: [el] }, girinti, 'bulleted_list'); return; }
    if (tag === 'BLOCKQUOTE') {
      const rt = satirIci([...el.childNodes]);
      if (metinVar(rt)) ekle('quote', rt, {}, girinti);
      return;
    }
    if (tag === 'PRE') {
      const kod = el.querySelector('code') || el;
      const dil = /(?:language|lang)-([\w+#-]+)/.exec(kod.className || '')?.[1] || 'plain';
      ekle('code', [[el.textContent.replace(/\n$/, '')]], { code_language: dil.toLowerCase() }, girinti);
      return;
    }
    if (tag === 'HR') { ekle('divider', [], {}, girinti); return; }
    if (tag === 'IMG') {
      const src = el.getAttribute('src') || '';
      if (/^https?:\/\//i.test(src)) ekle('image', el.getAttribute('alt') ? [[el.getAttribute('alt')]] : [], { display_source: src }, girinti);
      return;
    }
    if (tag === 'TABLE') { tablo(el, girinti); return; }
    if (tag === 'DETAILS') {
      const ozet = el.querySelector(':scope > summary');
      ekle('toggle', satirIci(ozet ? [...ozet.childNodes] : [document.createTextNode('Ayrıntılar')]), {}, girinti);
      const govde = el.cloneNode(true);
      govde.querySelector(':scope > summary')?.remove();
      satirlariTopla(govde, girinti + 1, []);
      return;
    }
    if (tag === 'P' || tag === 'DT' || tag === 'DD' || tag === 'SUMMARY' || tag === 'ADDRESS') {
      const ic = [...el.childNodes];
      if (el.querySelector('img') && !el.textContent.trim()) { for (const img of el.querySelectorAll('img')) blokIsle(img, girinti); return; }
      const rt = satirIci(ic);
      if (metinVar(rt)) ekle('text', rt, {}, girinti + (tag === 'DD' ? 1 : 0));
      return;
    }
    // DIV, SECTION, FIGURE, BODY...: icindekileri ayni girintide isle
    satirlariTopla(el, girinti, []);
  }

  satirlariTopla(belge.body, 0, []);
  return out.slice(0, 2000);
}

/**
 * HTML ayrıştırması düz metinden iyi mi? VS Code gibi editörler düz metni de renkli <div>'ler olarak
 * kopyalar; orada markdown ayrıştırıcısı daha doğru sonuç verir.
 */
export function htmlTercihEt(liste, duzMetin = '') {
  if (!liste.length) return false;
  if (liste.some(o => o.tip !== 'text')) return true;
  if (/^\s*(#{1,4}\s|[-*+]\s|\d+[.)]\s|>\s|```)/m.test(duzMetin)) return false;
  const kodMu = p => (p[1] || []).some(x => x[0] === 'c');
  if (liste.every(o => o.rt.every(kodMu))) return false;
  return liste.length > 1 || liste.some(o => o.rt.some(p => p[1] && p[1].length));
}
