// Rich-text bicimi: [[metin, [[isaret, deger?], ...]], ...]
//   b kalin, i italik, _ alti cizili, s ustu cizili, c kod, a baglanti,
//   h renk, m yorum, p sayfa bahsetme (metin "‣"), u kisi bahsetme, d tarih bahsetme (hatirlatici alabilir),
//   e satir ici denklem (metin "⁍")
// Bu dosya: rich-text <-> DOM donusumu, karakter ofseti ile imlec, kucuk TeX->MathML ve kod renklendirme.
import { sayfaAdi, kisiAdi } from './api.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function guvenliUrl(u) {
  const t = String(u || '').trim();
  if (/^(https?:|mailto:|tel:|#|\/)/i.test(t)) return t;
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(t)) return 'https://' + t;
  return '#';
}

const ATOMIK = new Set(['p', 'd', 'e', 'u']);
const atomikMi = m => (m || []).some(x => ATOMIK.has(x[0]));

export function tarihYaz(d) {
  if (!d) return '';
  const [bas, son] = String(d).split('/');
  const f = x => {
    const t = new Date(x.length <= 10 ? x + 'T00:00' : x);
    if (isNaN(t)) return x;
    const g = t.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
    return x.length > 10 ? g + ' ' + t.toTimeString().slice(0, 5) : g;
  };
  return son ? `${f(bas)} → ${f(son)}` : f(bas);
}

// rich-text -> HTML

// Tarih bahsetmesi: saat ve hatirlatici varsa yaninda gosterilir; zamani gecmis hatirlatici kirmizi
export function tarihBahsetmeHtml(d) {
  const saat = d.start_time ? ' ' + d.start_time : '';
  const hat = d.reminder && typeof d.reminder === 'object';
  const an = new Date((d.start_date || '') + 'T' + (d.start_time || d.reminder?.time || '09:00'));
  const gecti = hat && !isNaN(an) && an < new Date();
  const sinif = 'bahsetme tarih' + (hat ? ' hatirlatici' : '') + (gecti ? ' gecti' : '');
  return `<span class="${sinif}" contenteditable="false" data-d="${esc(JSON.stringify(d))}"${hat ? ' title="Hatırlatıcı"' : ''}>${hat ? '⏰ ' : ''}@${esc(tarihYaz(d.start_date))}${esc(saat)}</span>`;
}

export function rtHtml(rt) {
  if (!Array.isArray(rt)) return '';
  return rt.map(parca => {
    if (!Array.isArray(parca)) return '';
    const [t, m = []] = parca;
    const p = m.find(x => x[0] === 'p');
    if (p) {
      const s = sayfaAdi(p[1]);
      return `<span class="bahsetme" contenteditable="false" data-p="${esc(p[1])}">${esc(s.ikon || '📄')}<u>${esc(s.baslik)}</u></span>`;
    }
    const u = m.find(x => x[0] === 'u');
    if (u) return `<span class="bahsetme kisi" contenteditable="false" data-u="${esc(u[1])}">@${esc(kisiAdi(u[1]))}</span>`;
    const d = m.find(x => x[0] === 'd');
    if (d) return tarihBahsetmeHtml(d[1] || {});
    const e = m.find(x => x[0] === 'e');
    if (e) return `<span class="ieq" contenteditable="false" data-e="${esc(e[1])}">${texMathml(e[1], false)}</span>`;
    let h = esc(t);
    for (const x of m) {
      switch (x[0]) {
        case 'b': h = `<b>${h}</b>`; break;
        case 'i': h = `<i>${h}</i>`; break;
        case '_': h = `<u>${h}</u>`; break;
        case 's': h = `<s>${h}</s>`; break;
        case 'c': h = `<code>${h}</code>`; break;
        case 'a': h = `<a href="${esc(guvenliUrl(x[1]))}" data-href="${esc(x[1])}">${h}</a>`; break;
        case 'h': h = `<span class="renk-${esc(String(x[1]).replace(/[^a-z_]/g, ''))}">${h}</span>`; break;
        case 'm': h = `<span class="yorumlu" data-m="${esc(x[1])}">${h}</span>`; break;
      }
    }
    return h;
  }).join('');
}

// DOM -> rich-text

const isaretSirasi = ['b', 'i', '_', 's', 'c', 'a', 'h', 'm'];
function isaretNormal(m) {
  if (!m || !m.length) return null;
  return [...m].sort((a, b) => isaretSirasi.indexOf(a[0]) - isaretSirasi.indexOf(b[0]));
}
const ayni = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

export function rtNormal(rt) {
  const out = [];
  for (const parca of rt || []) {
    if (!Array.isArray(parca)) continue;
    const t = parca[0];
    const m = isaretNormal(parca[1]);
    if (!t) continue;
    const son = out[out.length - 1];
    if (son && !atomikMi(m) && !atomikMi(son[1]) && ayni(son[1], m)) son[0] += t;
    else out.push(m ? [t, m] : [t]);
  }
  return out;
}

export function domRt(kok) {
  const out = [];
  function yuru(node, m) {
    if (node.nodeType === 3) {
      const t = node.nodeValue.replace(/​/g, '');
      if (t) out.push(m.length ? [t, m] : [t]);
      return;
    }
    if (node.nodeType !== 1) return;
    const cl = node.classList;
    if (cl.contains('bahsetme')) {
      if (node.dataset.p) out.push(['‣', [['p', node.dataset.p]]]);
      else if (node.dataset.u) out.push(['‣', [['u', node.dataset.u]]]);
      else if (node.dataset.d) { try { out.push(['‣', [['d', JSON.parse(node.dataset.d)]]]); } catch { } }
      return;
    }
    if (cl.contains('ieq')) { out.push(['⁍', [['e', node.dataset.e || '']]]); return; }
    if (node.nodeName === 'BR') return;
    let y = m;
    const ekle = x => { y = y.filter(z => z[0] !== x[0]).concat([x]); };
    const tag = node.nodeName;
    if (tag === 'B' || tag === 'STRONG') ekle(['b']);
    if (tag === 'I' || tag === 'EM') ekle(['i']);
    if (tag === 'U' && !node.parentNode.classList?.contains('bahsetme')) ekle(['_']);
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') ekle(['s']);
    if (tag === 'CODE') ekle(['c']);
    if (tag === 'A' && (node.dataset.href || node.getAttribute('href'))) ekle(['a', node.dataset.href || node.getAttribute('href')]);
    if (tag === 'SPAN') {
      const r = [...cl].find(c => c.startsWith('renk-'));
      if (r) ekle(['h', r.slice(5)]);
      if (node.dataset.m) ekle(['m', node.dataset.m]);
    }
    for (const c of node.childNodes) yuru(c, y);
  }
  for (const c of kok.childNodes) yuru(c, []);
  return rtNormal(out);
}

// rich-text islemleri (karakter ofseti)

export const rtMetin = rt => (rt || []).map(p => (Array.isArray(p) ? p[0] : '')).join('');
export const rtUzunluk = rt => rtMetin(rt).length;

export function rtDilim(rt, a, b = Infinity) {
  const out = [];
  let n = 0;
  for (const [t, m] of rt || []) {
    const bas = n, son = n + t.length;
    n = son;
    if (son <= a || bas >= b) continue;
    if (atomikMi(m)) { if (bas >= a && son <= b) out.push([t, m]); continue; }
    const parca = t.slice(Math.max(0, a - bas), Math.min(t.length, b - bas));
    if (parca) out.push(m ? [parca, m] : [parca]);
  }
  return out;
}

export const rtBirlestir = (...rtler) => rtNormal([].concat(...rtler.map(r => r || [])));

// [a,b) araligina isaret uygula; aralikta zaten hepsi isaretliyse kaldir (degistir mantigi).
export function rtBicim(rt, a, b, isaret, zorla) {
  const orta = rtDilim(rt, a, b);
  const hepsiVar = orta.length && orta.every(([, m]) => atomikMi(m) || (m || []).some(x => x[0] === isaret[0] &&
    (isaret.length < 2 || x[1] === isaret[1])));
  const kaldir = zorla === undefined ? hepsiVar : !zorla;
  const yeni = orta.map(([t, m]) => {
    if (atomikMi(m)) return [t, m];
    let mm = (m || []).filter(x => x[0] !== isaret[0]);
    if (!kaldir && !(isaret[0] === 'h' && isaret[1] === 'default')) mm.push(isaret);
    return mm.length ? [t, mm] : [t];
  });
  return rtBirlestir(rtDilim(rt, 0, a), yeni, rtDilim(rt, b));
}

export function rtIsaretVar(rt, a, b, anahtar) {
  const orta = rtDilim(rt, a, b).filter(([, m]) => !atomikMi(m));
  return orta.length > 0 && orta.every(([, m]) => (m || []).some(x => x[0] === anahtar));
}

// imlec <-> karakter ofseti

const atomikDugum = n => n.nodeType === 1 && (n.classList.contains('bahsetme') || n.classList.contains('ieq'));

function uzunluk(n) {
  if (n.nodeType === 3) return n.nodeValue.replace(/​/g, '').length;
  if (n.nodeType !== 1) return 0;
  if (atomikDugum(n)) return 1;
  let t = 0;
  for (const c of n.childNodes) t += uzunluk(c);
  return t;
}

export function ofset(kok, kap, off) {
  let n = 0;
  let bulundu = false;
  (function yuru(node) {
    if (bulundu) return;
    if (node === kap) {
      if (node.nodeType === 3) n += node.nodeValue.slice(0, off).replace(/​/g, '').length;
      else for (let i = 0; i < off && i < node.childNodes.length; i++) n += uzunluk(node.childNodes[i]);
      bulundu = true;
      return;
    }
    if (node.nodeType === 3) { n += uzunluk(node); return; }
    if (atomikDugum(node)) { n += 1; if (node.contains(kap)) bulundu = true; return; }
    for (const c of node.childNodes) { yuru(c); if (bulundu) return; }
  })(kok);
  return n;
}

export function secimAraligi(kok) {
  const s = getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0);
  if (!kok.contains(r.startContainer) || !kok.contains(r.endContainer)) return null;
  const a = ofset(kok, r.startContainer, r.startOffset);
  const b = ofset(kok, r.endContainer, r.endOffset);
  return { a: Math.min(a, b), b: Math.max(a, b), bos: r.collapsed };
}

export const imlecAl = kok => { const s = secimAraligi(kok); return s ? s.a : null; };

function noktaBul(kok, hedef) {
  let n = 0;
  let sonuc = null;
  (function yuru(node) {
    if (sonuc) return;
    if (node.nodeType === 3) {
      const L = uzunluk(node);
      if (n + L >= hedef) { sonuc = { node, off: hedef - n }; return; }
      n += L;
      return;
    }
    if (node.nodeType !== 1) return;
    if (atomikDugum(node)) {
      if (n + 1 <= hedef) { n += 1; if (n === hedef) sonuc = { sonra: node }; }
      return;
    }
    for (const c of node.childNodes) { yuru(c); if (sonuc) return; }
  })(kok);
  return sonuc;
}

export function imlecKoy(kok, a, b = a) {
  const r = document.createRange();
  const yerlestir = (hedef, bas) => {
    if (hedef <= 0) { bas ? r.setStart(kok, 0) : r.setEnd(kok, 0); return; }
    const nk = noktaBul(kok, hedef);
    if (!nk) { bas ? r.setStart(kok, kok.childNodes.length) : r.setEnd(kok, kok.childNodes.length); return; }
    if (nk.sonra) { bas ? r.setStartAfter(nk.sonra) : r.setEndAfter(nk.sonra); return; }
    bas ? r.setStart(nk.node, nk.off) : r.setEnd(nk.node, nk.off);
  };
  try {
    yerlestir(a, true);
    yerlestir(b, false);
  } catch { r.selectNodeContents(kok); r.collapse(false); }
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

export function imlecKutusu() {
  const s = getSelection();
  if (!s.rangeCount) return null;
  const r = s.getRangeAt(0).cloneRange();
  let k = r.getClientRects()[0];
  if (!k) {
    const span = document.createElement('span');
    span.textContent = '​';
    r.insertNode(span);
    k = span.getBoundingClientRect();
    span.remove();
  }
  return k;
}

// Imlec ilk/son satirda mi? (yukari/asagi ok ile bloklar arasi gezinme)
export function ilkSatirda(kok) {
  const k = imlecKutusu();
  if (!k) return true;
  const kk = kok.getBoundingClientRect();
  return k.top - kk.top < parseFloat(getComputedStyle(kok).lineHeight || 24) * 0.8;
}
export function sonSatirda(kok) {
  const k = imlecKutusu();
  if (!k) return true;
  const kk = kok.getBoundingClientRect();
  return kk.bottom - k.bottom < parseFloat(getComputedStyle(kok).lineHeight || 24) * 0.8;
}

// kucuk TeX -> MathML

const YUNAN = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega'.split(' ');
const YUNAN_K = 'αβγδεζηθικλμνξπρστυφχψωΓΔΘΛΞΠΣΦΨΩ';
const SEMBOL = {
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠',
  approx: '≈', equiv: '≡', infty: '∞', to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒',
  Leftrightarrow: '⇔', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', forall: '∀',
  exists: '∃', partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫', oint: '∮', ldots: '…', cdots: '⋯',
  land: '∧', lor: '∨', neg: '¬', angle: '∠', degree: '°', prime: '′', emptyset: '∅', propto: '∝',
  mapsto: '↦', leftrightarrow: '↔', Leftarrow: '⇐', implies: '⟹', iff: '⟺', uparrow: '↑', downarrow: '↓',
  ll: '≪', gg: '≫', sim: '∼', simeq: '≃', cong: '≅', perp: '⊥', parallel: '∥', mid: '|', setminus: '∖',
  supset: '⊃', supseteq: '⊇', iint: '∬', iiint: '∭', bigcup: '⋃', bigcap: '⋂', circ: '∘', bullet: '•',
  star: '⋆', ast: '∗', vdots: '⋮', ddots: '⋱', dots: '…', hbar: 'ℏ', ell: 'ℓ', Re: 'ℜ', Im: 'ℑ', aleph: 'ℵ',
  varepsilon: 'ε', varphi: 'φ', vartheta: 'ϑ', langle: '⟨', rangle: '⟩', lfloor: '⌊', rfloor: '⌋',
  lceil: '⌈', rceil: '⌉', '{': '{', '}': '}', '|': '‖', therefore: '∴', because: '∵', oplus: '⊕', otimes: '⊗',
  nexists: '∄', ni: '∋', top: '⊤', bot: '⊥', triangle: '△', square: '□', checkmark: '✓', dagger: '†',
};
// \mathbb, \mathcal, \mathbf: Chromium MathML Core mathvariant desteklemez, Unicode matematik harfleri kullanilir
const HARF_OZEL = {
  bb: { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' },
  cal: { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' },
};
const HARF_TABAN = { bb: [0x1D538, 0x1D552, 0x1D7D8], cal: [0x1D49C, 0x1D4B6, null], bf: [0x1D400, 0x1D41A, 0x1D7CE] };
function harfDonustur(metin, tur) {
  return [...metin].map(c => {
    if (HARF_OZEL[tur]?.[c]) return HARF_OZEL[tur][c];
    const [buyuk, kucuk, rakam] = HARF_TABAN[tur];
    if (c >= 'A' && c <= 'Z') return String.fromCodePoint(buyuk + c.charCodeAt(0) - 65);
    if (c >= 'a' && c <= 'z' && kucuk) return String.fromCodePoint(kucuk + c.charCodeAt(0) - 97);
    if (c >= '0' && c <= '9' && rakam) return String.fromCodePoint(rakam + c.charCodeAt(0) - 48);
    return c;
  }).join('');
}
const FONKSIYONLAR = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'sinh', 'cosh', 'tanh', 'arcsin', 'arccos', 'arctan',
  'log', 'ln', 'lg', 'exp', 'det', 'dim', 'ker', 'gcd', 'deg', 'arg', 'hom', 'Pr', 'mod']);
const SINIRLI = new Set(['lim', 'max', 'min', 'sup', 'inf', 'liminf', 'limsup']);
// matris ortamlarinin parantezleri (KaTeX ile ayni ortam adlari)
const ORTAM_SINIR = { pmatrix: ['(', ')'], bmatrix: ['[', ']'], Bmatrix: ['{', '}'], vmatrix: ['|', '|'], Vmatrix: ['‖', '‖'], cases: ['{', ''], rcases: ['', '}'] };
const BUYUK = new Set(['∑', '∏', '∫', '∮']);

export function texMathml(tex, blok = true) {
  const j = [];
  const s = String(tex || '');
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+|.)/.exec(s.slice(i));
      j.push({ t: 'k', v: m[1] }); i += m[0].length;
    } else if (/\s/.test(c)) i++;
    else if (/\d/.test(c)) { const m = /^\d+(\.\d+)?/.exec(s.slice(i)); j.push({ t: 'n', v: m[0] }); i += m[0].length; }
    else { j.push({ t: 'c', v: c }); i++; }
  }
  let k = 0;
  const grup = () => {
    if (j[k] && j[k].t === 'c' && j[k].v === '{') {
      k++;
      const out = [];
      while (k < j.length && !(j[k].t === 'c' && j[k].v === '}')) out.push(atom());
      k++;
      return `<mrow>${out.join('')}</mrow>`;
    }
    return atom(true);
  };
  // {...} icindeki ham metin (\begin{pmatrix}, \mathbb{R}, \operatorname{rank})
  const hamGrup = () => {
    let t = '';
    if (j[k] && j[k].t === 'c' && j[k].v === '{') {
      k++;
      while (k < j.length && !(j[k].t === 'c' && j[k].v === '}')) { t += j[k].t === 'k' ? '\\' + j[k].v : j[k].v; k++; }
      k++;
    } else if (j[k]) { t = j[k].v; k++; }
    return t;
  };
  // \begin{ortam} ... \end{ortam}: & sutun, \\ satir ayirir
  const ortam = () => {
    const ad = hamGrup().replace(/\*$/, '');
    if (ad === 'array') hamGrup();
    const satirlar = [[[]]];
    while (k < j.length) {
      const x = j[k];
      if (x.t === 'k' && x.v === 'end') { k++; hamGrup(); break; }
      if (x.t === 'c' && x.v === '&') { k++; satirlar[satirlar.length - 1].push([]); continue; }
      if (x.t === 'k' && x.v === '\\') { k++; satirlar.push([[]]); continue; }
      if (x.t === 'k' && x.v === 'hline') { k++; continue; }
      const satir = satirlar[satirlar.length - 1];
      satir[satir.length - 1].push(atom());
    }
    const son = satirlar[satirlar.length - 1];
    if (satirlar.length > 1 && son.length === 1 && !son[0].length) satirlar.pop();
    const hizala = /^(align|aligned|split|eqnarray)$/.test(ad);
    const hiza = i => (/cases$/.test(ad) ? 'left' : hizala ? (i % 2 ? 'left' : 'right') : 'center');
    const tablo = `<mtable class="tex-tablo${hizala ? ' hizali' : ''}">` + satirlar.map(r => `<mtr>${r.map((hucre, i) =>
      `<mtd columnalign="${hiza(i)}" style="text-align:${hiza(i)}"><mrow>${hucre.join('')}</mrow></mtd>`).join('')}</mtr>`).join('') + '</mtable>';
    const [a, b] = ORTAM_SINIR[ad] || ['', ''];
    const sinir = c => (c ? `<mo stretchy="true" symmetric="true">${esc(c)}</mo>` : '');
    return `<mrow>${sinir(a)}${tablo}${sinir(b)}</mrow>`;
  };
  const harfli = (tur) => {
    const t = hamGrup();
    return /^[A-Za-z0-9]+$/.test(t) ? `<mi mathvariant="normal">${esc(harfDonustur(t, tur))}</mi>` : `<mrow style="font-weight:bold">${esc(t)}</mrow>`;
  };
  const temel = () => {
    const x = j[k++];
    if (!x) return '<mrow></mrow>';
    if (x.t === 'n') return `<mn>${x.v}</mn>`;
    if (x.t === 'c') {
      if (x.v === '{') { k--; return grup(); }
      if (/[a-zA-Z]/.test(x.v)) return `<mi>${esc(x.v)}</mi>`;
      if (x.v === '-') return '<mo>−</mo>';
      if ('()[]|'.includes(x.v)) return `<mo stretchy="false">${esc(x.v)}</mo>`;
      return `<mo>${esc(x.v)}</mo>`;
    }
    const ad = x.v;
    if (ad === 'frac') { const a = grup(); const b = grup(); return `<mfrac>${a}${b}</mfrac>`; }
    if (ad === 'sqrt') {
      if (j[k] && j[k].v === '[') {
        k++; const n = []; while (k < j.length && j[k].v !== ']') n.push(atom()); k++;
        const ic = grup(); return `<mroot>${ic}<mrow>${n.join('')}</mrow></mroot>`;
      }
      return `<msqrt>${grup()}</msqrt>`;
    }
    if (ad === 'text' || ad === 'mathrm') {
      let t = '';
      if (j[k] && j[k].v === '{') { k++; while (k < j.length && j[k].v !== '}') { t += j[k].t === 'k' ? '\\' + j[k].v : j[k].v; k++; } k++; }
      return `<mtext>${esc(t)}</mtext>`;
    }
    if (ad === 'begin') return ortam();
    if (ad === 'mathbb') return harfli('bb');
    if (ad === 'mathcal' || ad === 'mathscr') return harfli('cal');
    if (ad === 'mathbf' || ad === 'boldsymbol' || ad === 'bm') {
      if (j[k] && j[k].v === '{' && j[k + 1] && /^[A-Za-z0-9]$/.test(j[k + 1].v) && j[k + 2]?.v === '}') return harfli('bf');
      return `<mrow style="font-weight:bold">${grup()}</mrow>`;
    }
    if (ad === 'operatorname') return `<mi>${esc(hamGrup())}</mi>`;
    if (ad === 'binom') { const a = grup(); const b = grup(); return `<mrow><mo>(</mo><mfrac linethickness="0">${a}${b}</mfrac><mo>)</mo></mrow>`; }
    if (ad === 'dot') return `<mover accent="true">${grup()}<mo>˙</mo></mover>`;
    if (ad === 'ddot') return `<mover accent="true">${grup()}<mo>¨</mo></mover>`;
    if (ad === 'tilde' || ad === 'widetilde') return `<mover accent="true">${grup()}<mo>~</mo></mover>`;
    if (ad === 'underline') return `<munder accentunder="true">${grup()}<mo>_</mo></munder>`;
    if (ad === 'overbrace') return `<mover>${grup()}<mo stretchy="true">⏞</mo></mover>`;
    if (ad === 'underbrace') return `<munder>${grup()}<mo stretchy="true">⏟</mo></munder>`;
    if (ad === 'displaystyle' || ad === 'textstyle' || ad === '!' || ad === 'limits' || ad === 'nolimits') return '';
    if (ad === 'qquad') return '<mspace width="2em"/>';
    if (ad === ' ') return '<mspace width="0.3em"/>';
    if (ad === 'vec') return `<mover accent="true">${grup()}<mo>→</mo></mover>`;
    if (ad === 'hat') return `<mover accent="true">${grup()}<mo>^</mo></mover>`;
    if (ad === 'bar' || ad === 'overline') return `<mover accent="true">${grup()}<mo>¯</mo></mover>`;
    const sinirAl = () => { const d = j[k++]; return d ? (d.v === '.' ? '' : d.t === 'k' ? (SEMBOL[d.v] || d.v) : d.v) : ''; };
    if (ad === 'left') {
      const a = sinirAl();
      const ic = [];
      while (k < j.length && !(j[k].t === 'k' && j[k].v === 'right')) ic.push(atom());
      k++;
      const b = sinirAl();
      const mo = v => (v ? `<mo stretchy="true" fence="true" symmetric="true">${esc(v)}</mo>` : '');
      return `<mrow>${mo(a)}${ic.join('')}${mo(b)}</mrow>`;
    }
    if (ad === 'right') return `<mo stretchy="true">${esc(sinirAl())}</mo>`;
    if (ad === ',' || ad === ';' || ad === 'quad') return '<mspace width="0.4em"/>';
    if (ad === '\\') return '<mspace linebreak="newline"/>';
    const yi = YUNAN.indexOf(ad);
    if (yi >= 0) return `<mi>${YUNAN_K[yi]}</mi>`;
    if (SEMBOL[ad]) return BUYUK.has(SEMBOL[ad]) ? `<mo largeop="true">${SEMBOL[ad]}</mo>` : `<mo>${SEMBOL[ad]}</mo>`;
    if (SINIRLI.has(ad)) return `<mo movablelimits="true" form="prefix">${ad}</mo>`;
    if (FONKSIYONLAR.has(ad)) return `<mi>${ad}</mi>`;
    return `<mi>${esc(ad)}</mi>`;
  };
  const atom = (tek) => {
    let b = temel();
    if (tek) return b;
    let alt = null, ust = null;
    for (let tur = 0; tur < 2; tur++) {
      if (j[k] && j[k].t === 'c' && j[k].v === '_') { k++; alt = grup(); }
      else if (j[k] && j[k].t === 'c' && j[k].v === '^') { k++; ust = grup(); }
    }
    const buyuk = /largeop|movablelimits/.test(b);
    if (alt && ust) return buyuk ? `<munderover>${b}${alt}${ust}</munderover>` : `<msubsup>${b}${alt}${ust}</msubsup>`;
    if (alt) return buyuk ? `<munder>${b}${alt}</munder>` : `<msub>${b}${alt}</msub>`;
    if (ust) return buyuk ? `<mover>${b}${ust}</mover>` : `<msup>${b}${ust}</msup>`;
    return b;
  };
  const out = [];
  while (k < j.length) out.push(atom());
  return `<math display="${blok ? 'block' : 'inline'}"><mrow>${out.join('')}</mrow></math>`;
}

// kod renklendirme
// Kutuphane kullanmadan dil basina yorum bicimi, anahtar kelime ve tip/yazmac
// listesiyle calisan hafif bir tarayici.

const C_YORUM = '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/';
const DIZE = `"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\``;
const CIFT_DIZE = '"(?:[^"\\\\\\n]|\\\\.)*"';
const SAYI = '\\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b';
const HEX_H = '\\b(?:[0-9][0-9a-fA-F]*[hH]|[01]+[bB]|0[xX][0-9a-fA-F]+|\\d+)\\b';
const SATIR_BASI_ANAHTAR = sinif => `(?<=^|\\n)[ \\t]*-?[ \\t]*[\\w.-]+(?=[ \\t]*${sinif})`;

const C_ANAHTAR = 'if else for while do return switch case break continue default goto sizeof typedef struct union enum const static extern volatile register inline';
const C_TIP = 'int char float double void long short unsigned signed bool size_t uint8_t uint16_t uint32_t int8_t int16_t int32_t FILE NULL true false';
const JS_ANAHTAR = 'async await break case catch class const continue debugger default delete do else export extends false finally for from function get if import in instanceof let new null of return set static super switch this throw true try typeof undefined var void while with yield';

const DILLER = {
  plain: { ad: 'Düz metin', duz: true },
  python: { ad: 'Python', yorum: '#[^\\n]*', dize: `"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|[rbfu]?${DIZE}`,
    ek: [['@[A-Za-z_][\\w.]*', 'k-fonk']],
    anahtar: 'and as assert async await break class continue def del elif else except False finally for from global if import in is lambda None nonlocal not or pass raise return True try while with yield match case',
    tip: 'int float str list dict set tuple bool bytes object range len print self cls super type isinstance enumerate zip open map filter sorted' },
  javascript: { ad: 'JavaScript', anahtar: JS_ANAHTAR, tip: 'console document window Math JSON Array Object String Number Promise Map Set Date Error RegExp' },
  typescript: { ad: 'TypeScript', anahtar: JS_ANAHTAR + ' interface type enum implements private public protected readonly abstract declare namespace keyof as is',
    tip: 'string number boolean any unknown never void object Record Partial Promise Array Map Set' },
  java: { ad: 'Java', ek: [['@[A-Za-z_]\\w*', 'k-fonk']], anahtar: 'abstract assert break case catch class continue default do else enum extends final finally for if implements import instanceof interface native new package private protected public return static super switch synchronized this throw throws transient try volatile while var record true false null',
    tip: 'int long short byte char float double boolean void String Integer List Map ArrayList HashMap Object System' },
  c: { ad: 'C', ek: [['#[ \\t]*[a-z]+', 'k-anahtar']], anahtar: C_ANAHTAR, tip: C_TIP + ' printf scanf malloc free' },
  cpp: { ad: 'C++', ek: [['#[ \\t]*[a-z]+', 'k-anahtar']], anahtar: C_ANAHTAR + ' class public private protected virtual override template typename namespace using new delete this try catch throw auto constexpr nullptr operator friend',
    tip: C_TIP + ' std string vector map set cout cin endl unique_ptr shared_ptr' },
  csharp: { ad: 'C#', anahtar: 'abstract as base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new null operator out override params private protected public readonly ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while async await var get set true false',
    tip: 'int long short byte char float double decimal bool string object void List Dictionary Task Console' },
  go: { ad: 'Go', anahtar: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var true false nil',
    tip: 'int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float32 float64 string bool byte rune error make len cap append fmt' },
  rust: { ad: 'Rust', ek: [['[A-Za-z_]\\w*!', 'k-fonk'], ["'[a-z]\\w*\\b(?!')", 'k-tip']], dize: CIFT_DIZE,
    anahtar: 'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
    tip: 'i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box Some None Ok Err' },
  kotlin: { ad: 'Kotlin', anahtar: 'as break class continue do else false for fun if in interface is null object package return super this throw true try typealias val var when while by companion data enum init inner lateinit open override private protected public sealed suspend',
    tip: 'Int Long Short Byte Double Float Boolean Char String Unit Any List Map Set println' },
  swift: { ad: 'Swift', anahtar: 'associatedtype class deinit enum extension func import init inout internal let open operator private protocol public static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch false is nil rethrows self super throw throws true try async await',
    tip: 'Int Double Float Bool String Character Array Dictionary Set Optional print' },
  php: { ad: 'PHP', yorum: C_YORUM + '|#[^\\n]*', ek: [['\\$[A-Za-z_]\\w*', 'k-tip']],
    anahtar: 'abstract and array as break case catch class clone const continue declare default do echo else elseif empty endforeach endif extends final finally fn for foreach function global if implements include instanceof interface isset namespace new or print private protected public require require_once return static switch throw trait try unset use var while yield true false null' },
  ruby: { ad: 'Ruby', yorum: '#[^\\n]*', ek: [['@{1,2}[A-Za-z_]\\w*', 'k-tip'], [':[A-Za-z_]\\w*', 'k-sayi']],
    anahtar: 'alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield attr_accessor require puts' },
  dart: { ad: 'Dart', anahtar: 'abstract as assert async await break case catch class const continue default do dynamic else enum export extends extension external factory false final finally for get if implements import in is late library mixin new null on operator part required rethrow return set static super switch this throw true try typedef var void while with yield',
    tip: 'int double num String bool List Map Set Future Stream Widget print' },
  scala: { ad: 'Scala', anahtar: 'abstract case catch class def do else extends false final finally for forSome if implicit import lazy match new null object override package private protected return sealed super this throw trait try true type val var while with yield given using then',
    tip: 'Int Long Double Float Boolean Char String Unit Any List Map Option Some None println' },
  r: { ad: 'R', yorum: '#[^\\n]*', anahtar: 'if else repeat while function for in next break TRUE FALSE NULL Inf NaN NA library return',
    tip: 'c list data.frame vector matrix print paste length mean sum' },
  matlab: { ad: 'MATLAB', yorum: '%\\{[\\s\\S]*?%\\}|%[^\\n]*', dize: CIFT_DIZE + "|'(?:[^'\\n]|'')*'",
    anahtar: 'break case catch classdef continue else elseif end for function global if otherwise parfor persistent return spmd switch try while',
    tip: 'zeros ones eye rand size length disp plot figure imread imshow rgb2gray fft abs sum mean' },
  lua: { ad: 'Lua', yorum: '--\\[\\[[\\s\\S]*?\\]\\]|--[^\\n]*', anahtar: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while',
    tip: 'print pairs ipairs table string math require' },
  perl: { ad: 'Perl', yorum: '#[^\\n]*', ek: [['[$@%][A-Za-z_]\\w*', 'k-tip']], anahtar: 'my our local sub if elsif else unless while until for foreach last next redo return use package require print' },
  haskell: { ad: 'Haskell', yorum: '\\{-[\\s\\S]*?-\\}|--[^\\n]*', dize: CIFT_DIZE,
    anahtar: 'case class data default deriving do else if import in infix infixl infixr instance let module newtype of then type where',
    tip: 'Int Integer Float Double Bool Char String Maybe Either IO Just Nothing True False' },
  elixir: { ad: 'Elixir', yorum: '#[^\\n]*', ek: [[':[A-Za-z_]\\w*', 'k-sayi'], ['@[A-Za-z_]\\w*', 'k-tip']],
    anahtar: 'def defp defmodule defstruct defmacro do end fn if else unless case cond with when in import alias require use true false nil and or not' },
  sql: { ad: 'SQL', yorum: '--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/', kucuk: true,
    anahtar: 'select from where insert into values update set delete create alter drop table view index trigger join left right inner outer full cross on group by order having limit offset and or not null is in between like as distinct union all exists case when then else end primary key foreign references default unique check begin commit rollback transaction pragma with returning',
    tip: 'int integer text varchar char real float double boolean date datetime timestamp blob count sum avg min max coalesce' },
  bash: { ad: 'Bash', yorum: '#[^\\n]*', ek: [['\\$\\{?[A-Za-z_]\\w*\\}?|\\$[0-9#?@*$!]', 'k-tip']],
    anahtar: 'if then else elif fi for in do done while until case esac function select return exit break continue local export readonly declare',
    tip: 'echo cd ls grep cat sed awk find chmod mkdir rm cp mv sudo apt pip git curl' },
  powershell: { ad: 'PowerShell', yorum: '<#[\\s\\S]*?#>|#[^\\n]*', kucuk: true, ek: [['\\$[\\w:]+', 'k-tip'], ['\\b[A-Z][a-z]+-[A-Z][A-Za-z]+\\b', 'k-fonk']],
    anahtar: 'begin break catch class continue data do dynamicparam else elseif end exit filter finally for foreach from function if in param process return switch throw trap try until using while -eq -ne -gt -lt -ge -le -like -match -and -or -not' },
  html: { ad: 'HTML', ozel: 'isaretleme' },
  xml: { ad: 'XML', ozel: 'isaretleme' },
  css: { ad: 'CSS', yorum: '\\/\\*[\\s\\S]*?\\*\\/', ek: [['@[a-z-]+', 'k-anahtar'], ['#[0-9a-fA-F]{3,8}\\b', 'k-sayi'], ['(?<=[{;]\\s*)-?[a-z-]+(?=\\s*:)', 'k-fonk'], ['!important', 'k-anahtar']],
    kimlik: '-?[A-Za-z_][\\w-]*' },
  scss: { ad: 'SCSS', yorum: C_YORUM, ek: [['@[a-z-]+', 'k-anahtar'], ['\\$[\\w-]+', 'k-tip'], ['#[0-9a-fA-F]{3,8}\\b', 'k-sayi'], ['(?<=[{;]\\s*)-?[a-z-]+(?=\\s*:)', 'k-fonk']],
    kimlik: '-?[A-Za-z_][\\w-]*' },
  json: { ad: 'JSON', yorum: '', ek: [[`${CIFT_DIZE}(?=\\s*:)`, 'k-fonk']], dize: CIFT_DIZE, anahtar: 'true false null' },
  yaml: { ad: 'YAML', yorum: '#[^\\n]*', ek: [[SATIR_BASI_ANAHTAR(':'), 'k-fonk']], anahtar: 'true false null yes no on off' },
  toml: { ad: 'TOML', yorum: '#[^\\n]*', ek: [['\\[\\[?[^\\]\\n]+\\]\\]?', 'k-anahtar'], [SATIR_BASI_ANAHTAR('='), 'k-fonk']], anahtar: 'true false' },
  ini: { ad: 'INI', yorum: '[;#][^\\n]*', ek: [['\\[[^\\]\\n]+\\]', 'k-anahtar'], [SATIR_BASI_ANAHTAR('='), 'k-fonk']], dize: CIFT_DIZE },
  markdown: { ad: 'Markdown', ozel: 'markdown' },
  latex: { ad: 'LaTeX', yorum: '%[^\\n]*', dize: '\\$\\$[\\s\\S]*?\\$\\$|\\$[^$\\n]*\\$', ek: [['\\\\[A-Za-z]+\\*?', 'k-anahtar']], kimlik: '(?!)' },
  dockerfile: { ad: 'Dockerfile', yorum: '#[^\\n]*', anahtar: 'FROM RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL AS', ek: [['\\$\\{?\\w+\\}?', 'k-tip']] },
  makefile: { ad: 'Makefile', yorum: '#[^\\n]*', ek: [['(?<=^|\\n)[\\w./%-]+(?=\\s*:)', 'k-fonk'], ['\\$[({][\\w@<^]+[)}]|\\$[@<^*?]', 'k-tip']], anahtar: 'ifeq ifneq ifdef ifndef else endif include define endef export' },
  graphql: { ad: 'GraphQL', yorum: '#[^\\n]*', ek: [['\\$\\w+', 'k-tip']], anahtar: 'query mutation subscription fragment on type input enum interface union scalar schema extend implements directive true false null',
    tip: 'Int Float String Boolean ID' },
  diff: { ad: 'Diff', ozel: 'diff' },
  // Mikroislemciler dersi: 8085 ve 8086 komutlari, yazmaclar ve sembolik onekler
  assembly: { ad: 'Assembly (8085/8086)', yorum: ';[^\\n]*', kucuk: true, sayi: HEX_H, kimlik: '[A-Za-z_.?@][\\w.?@]*', ek: [['(?<=^|\\n)[ \\t]*[A-Za-z_.?@][\\w.?@]*(?=:)', 'k-fonk']],
    anahtar: 'mov mvi lxi lda sta lhld shld ldax stax xchg sphl pchl xthl add adi adc aci sub sui sbb sbi inr dcr inx dcx dad daa ana ani ora ori xra xri cmp cpi rlc rrc ral rar cma cmc stc jmp jc jnc jz jnz jp jm jpe jpo call cc cnc cz cnz cp cm cpe cpo ret rc rnc rz rnz rp rm rpe rpo rst push pop in out ei di hlt nop rim sim '
      + 'movsb movsw movs lods lodsb lodsw stos stosb stosw scas scasb cmps cmpsb rep repe repne repz repnz lea lds les xlat lahf sahf pushf popf inc dec neg mul imul div idiv cbw cwd and or xor not test shl shr sal sar rol ror rcl rcr je jne jg jge jl jle ja jae jb jbe jcxz jo jno js jns loop loope loopne loopz loopnz int into iret clc cld cli std sti cmc wait lock esc '
      + 'org db dw dd dq dt equ end proc endp segment ends assume model stack data code offset ptr byte word dword near far macro endm include public extrn .model .stack .data .code .startup .exit',
    tip: 'a b c d e h l m sp psw pc ax bx cx dx si di bp ip al ah bl bh cl ch dl dh cs ds es ss flags' },
  verilog: { ad: 'Verilog', ek: [["\\d+'[bodhBODH][0-9a-fA-F_xzXZ]+", 'k-sayi'], ['`\\w+', 'k-anahtar'], ['\\$\\w+', 'k-fonk']],
    anahtar: 'module endmodule input output inout wire reg logic always always_ff always_comb assign begin end if else case endcase default for posedge negedge parameter localparam initial integer function endfunction task endtask generate endgenerate genvar' },
  vhdl: { ad: 'VHDL', yorum: '--[^\\n]*', kucuk: true, dize: CIFT_DIZE + "|'[01XZ]'",
    anahtar: 'library use entity is port in out inout end architecture of signal begin process if then else elsif case when others loop for while generate component map constant variable type subtype array range to downto and or not xor nand nor rising_edge falling_edge',
    tip: 'std_logic std_logic_vector integer natural boolean bit bit_vector unsigned signed ieee std_logic_1164 numeric_std' },
  arduino: { ad: 'Arduino', ek: [['#[ \\t]*[a-z]+', 'k-anahtar']], anahtar: C_ANAHTAR + ' class public private',
    tip: C_TIP + ' byte word boolean String HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN Serial setup loop' },
};
const DIL_TAKMA = { js: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', py: 'python', sh: 'bash', shell: 'bash', zsh: 'bash',
  ps1: 'powershell', 'c++': 'cpp', 'c#': 'csharp', cs: 'csharp', asm: 'assembly', nasm: 'assembly', '8085': 'assembly', '8086': 'assembly',
  yml: 'yaml', md: 'markdown', tex: 'latex', golang: 'go', rs: 'rust', kt: 'kotlin', rb: 'ruby', htm: 'html', svg: 'xml', ino: 'arduino',
  docker: 'dockerfile', make: 'makefile', text: 'plain', txt: 'plain', 'plain text': 'plain' };

export const KOD_DILLERI = Object.keys(DILLER);
export const kodDilAdi = d => DILLER[d]?.ad || DILLER[DIL_TAKMA[d]]?.ad || d;

const span = (sinif, metin) => (sinif ? `<span class="${sinif}">${esc(metin)}</span>` : esc(metin));

function isaretlemeRenklendir(kod) {
  const re = /<!--[\s\S]*?-->|<\/?[A-Za-z!?][^>]*>?/g;
  let out = '', son = 0, m;
  while ((m = re.exec(kod))) {
    out += esc(kod.slice(son, m.index));
    if (m[0].startsWith('<!--')) out += span('k-yorum', m[0]);
    else {
      const p = /^(<\/?[!?]?)([\w:.-]*)([\s\S]*?)(\/?>|\?>)?$/.exec(m[0]);
      let ic = '';
      const ar = /([\w:.@-]+)(\s*=\s*)?("[^"]*"|'[^']*'|[^\s"'>]+)?/g;
      let n = 0, a;
      while ((a = ar.exec(p[3]))) {
        ic += esc(p[3].slice(n, a.index)) + span('k-fonk', a[1]) + esc(a[2] || '') + (a[3] ? span('k-metin', a[3]) : '');
        n = ar.lastIndex;
      }
      ic += esc(p[3].slice(n));
      out += esc(p[1]) + span('k-anahtar', p[2]) + ic + esc(p[4] || '');
    }
    son = re.lastIndex;
  }
  return out + esc(kod.slice(son));
}

function diffRenklendir(kod) {
  return kod.split('\n').map(s => span(s.startsWith('+') ? 'k-ekle' : s.startsWith('-') ? 'k-sil' : s.startsWith('@@') ? 'k-anahtar' : '', s)).join('\n');
}

function markdownRenklendir(kod) {
  return kod.split('\n').map(s => {
    if (/^#{1,6}\s/.test(s)) return span('k-anahtar', s);
    if (/^\s*>/.test(s)) return span('k-yorum', s);
    let out = '';
    const on = /^(\s*(?:[-*+]|\d+\.)\s(?:\[[ xX]\]\s)?)/.exec(s);
    if (on) { out += span('k-sayi', on[1]); s = s.slice(on[1].length); }
    const re = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\[[^\]]*\]\([^)]*\))/g;
    let son = 0, m;
    while ((m = re.exec(s))) {
      out += esc(s.slice(son, m.index)) + span(m[1] ? 'k-metin' : m[2] ? 'k-anahtar' : 'k-fonk', m[0]);
      son = re.lastIndex;
    }
    return out + esc(s.slice(son));
  }).join('\n');
}

const derlenmis = new Map();
function dilKurallari(dil) {
  if (derlenmis.has(dil)) return derlenmis.get(dil);
  const d = DILLER[dil] || DILLER[DIL_TAKMA[dil]] || DILLER.plain;
  const norm = x => (d.kucuk ? x.toLowerCase() : x);
  const kurallar = [[d.yorum === undefined ? C_YORUM : d.yorum, 'k-yorum'], ...(d.ek || []), [d.dize || DIZE, 'k-metin'], [d.sayi || SAYI, 'k-sayi'], [d.kimlik || '[A-Za-z_$][\\w$]*', null]]
    .filter(([p]) => p);
  const sonuc = {
    d, norm, kurallar,
    re: new RegExp(kurallar.map(([p]) => `(${p})`).join('|'), 'g'),
    anahtar: new Set((d.anahtar || '').split(' ').filter(Boolean).map(norm)),
    tip: new Set((d.tip || '').split(' ').filter(Boolean).map(norm)),
  };
  derlenmis.set(dil, sonuc);
  return sonuc;
}

export function kodRenklendir(kod, dil) {
  const k = dilKurallari(dil);
  if (k.d.duz) return esc(kod);
  if (k.d.ozel === 'isaretleme') return isaretlemeRenklendir(kod);
  if (k.d.ozel === 'diff') return diffRenklendir(kod);
  if (k.d.ozel === 'markdown') return markdownRenklendir(kod);
  const re = k.re;
  re.lastIndex = 0;
  let out = '', son = 0, m;
  while ((m = re.exec(kod))) {
    if (!m[0]) { re.lastIndex++; continue; }
    out += esc(kod.slice(son, m.index));
    const gi = m.findIndex((x, i) => i > 0 && x !== undefined) - 1;
    const sinif = k.kurallar[gi][1];
    if (sinif) out += span(sinif, m[0]);
    else {
      const w = k.norm(m[0]);
      const fonk = kod[m.index + m[0].length] === '(';
      out += span(k.anahtar.has(w) ? 'k-anahtar' : k.tip.has(w) ? 'k-tip' : fonk ? 'k-fonk' : '', m[0]);
    }
    son = re.lastIndex;
  }
  return out + esc(kod.slice(son));
}
