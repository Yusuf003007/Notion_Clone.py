// Sayfada bul ve degistir (Ctrl+F, Ctrl+H).
// Eslesmeler CSS Custom Highlight API ile boyanir, sayfanin DOM'una isaret
// eklenmez. "Tumunu degistir" tek transaction'dir; Ctrl+Z hepsini birlikte geri alir.
import { B, op, tx, bekleyeniAl, yay, olay, baslikMetni } from './api.js';
import { rtMetin, rtDilim, rtBirlestir } from './zengin.js';
import { h, bildir, katla } from './ui.js';

const DESTEK = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
const ATLA = 'button, select, option, input, textarea, .blok-tutamak, .baslik-arac, .bul-cubugu, .db-arac, .db-sekmeler, [hidden]';

let durum = null;   // { sayfa, kutu, giris, yeni, sayac, eslesmeler, aktif, buyukKucuk, kelime }

// Karakter karakter katlama: konumlar degismesin diye her UTF-16 birimi tek birime donusur.
function katlaAyni(s, buyukKucuk) {
  if (buyukKucuk) return s;
  let o = '';
  for (const c of s) {
    const k = katla(c);
    o += k.length === c.length ? k : c.toLowerCase().length === c.length ? c.toLowerCase() : c;
  }
  return o;
}

const KELIME = /[\p{L}\p{N}_]/u;

// metin icinde aranani bulur; [baslangic, bitis] listesi doner
function eslesmeler(metin, aranan, { buyukKucuk, kelime }) {
  if (!aranan) return [];
  const m = katlaAyni(metin, buyukKucuk), q = katlaAyni(aranan, buyukKucuk);
  const out = [];
  for (let i = m.indexOf(q); i !== -1; i = m.indexOf(q, i + q.length)) {
    if (kelime && ((i > 0 && KELIME.test(metin[i - 1])) || KELIME.test(metin[i + q.length] || ''))) continue;
    out.push([i, i + q.length]);
  }
  return out;
}

// Sayfadaki metni gruplar halinde toplar: her grup bir duzenlenebilir alan (blok metni, hucre, veritabani hucresi).
function gruplar(kok) {
  const harita = new Map();
  const yuruyucu = document.createTreeWalker(kok, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (!n.nodeValue || n.parentElement?.closest(ATLA)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = yuruyucu.nextNode(); n; n = yuruyucu.nextNode()) {
    const el = n.parentElement.closest('.metin, td, .db-hucre, .db-kart, .db-satir-baslik, .db-baslik') || n.parentElement;
    let g = harita.get(el);
    if (!g) harita.set(el, g = { el, dugumler: [], metin: '' });
    g.dugumler.push({ n, bas: g.metin.length });
    g.metin += n.nodeValue;
  }
  return [...harita.values()];
}

function aralik(g, a, b) {
  const r = document.createRange();
  const bul = k => {
    let s = g.dugumler[0];
    for (const d of g.dugumler) { if (d.bas <= k) s = d; else break; }
    return [s.n, Math.min(k - s.bas, s.n.nodeValue.length)];
  };
  r.setStart(...bul(a));
  r.setEnd(...bul(b));
  return r;
}

// Bir grubun degistirilebilir kaynagi: blok basligi ya da basit tablo hucresi.
function kaynak(el) {
  if (!el.matches?.('.metin')) return null;
  if (el.classList.contains('hucre')) {
    const { satir, sutun } = el.dataset;
    return B[satir] ? { id: satir, yol: ['properties', sutun], anahtar: 'h:' + satir + sutun } : null;
  }
  const id = el.dataset.id;
  return B[id] ? { id, yol: ['properties', 'title'], anahtar: 't:' + id, baslik: !!el.dataset.baslik } : null;
}

const rtAl = k => {
  let v = B[k.id];
  for (const p of k.yol) v = v?.[p];
  return Array.isArray(v) ? v : [];
};

function ara() {
  if (!durum) return;
  const q = durum.giris.value;
  const kok = durum.sayfa.kap.querySelector('.sayfa-govde') || durum.sayfa.kap;
  durum.eslesmeler = [];
  if (q) {
    for (const g of gruplar(kok)) {
      for (const [a, b] of eslesmeler(g.metin, q, durum)) durum.eslesmeler.push({ g, a, b, r: aralik(g, a, b) });
    }
  }
  if (durum.aktif >= durum.eslesmeler.length) durum.aktif = durum.eslesmeler.length ? 0 : -1;
  if (durum.aktif < 0 && durum.eslesmeler.length) durum.aktif = 0;
  boya(false);
}

function boya(kaydir = true) {
  const n = durum.eslesmeler.length;
  durum.sayac.textContent = !durum.giris.value ? '' : n ? `${durum.aktif + 1}/${n}` : 'Bulunamadı';
  durum.kutu.classList.toggle('yok', !!durum.giris.value && !n);
  if (DESTEK) {
    CSS.highlights.set('bul-hepsi', new Highlight(...durum.eslesmeler.map(e => e.r)));
    const ak = durum.eslesmeler[durum.aktif];
    if (ak) CSS.highlights.set('bul-aktif', new Highlight(ak.r)); else CSS.highlights.delete('bul-aktif');
  }
  const ak = durum.eslesmeler[durum.aktif];
  if (ak && kaydir) {
    const kutu = ak.r.getBoundingClientRect();
    if (kutu.top < 90 || kutu.bottom > innerHeight - 40) (ak.r.startContainer.parentElement).scrollIntoView({ block: 'center' });
    if (!DESTEK) { const s = getSelection(); s.removeAllRanges(); s.addRange(ak.r); }
  }
}

function git(yon) {
  const n = durum.eslesmeler.length;
  if (!n) return;
  durum.aktif = (durum.aktif + yon + n) % n;
  boya();
}

// Degistirme: her kaynagin zengin metninde ayni eslesmeleri bulup isaretleri koruyarak yer degistirir.
function rtDegistir(rt, q, yeni, secenek, sadece) {
  const metin = rtMetin(rt);
  let liste = eslesmeler(metin, q, secenek);
  if (sadece !== undefined) liste = liste[sadece] ? [liste[sadece]] : [];
  let sayi = 0;
  for (const [a, b] of liste.reverse()) {
    if (rtMetin(rtDilim(rt, a, b)) !== metin.slice(a, b)) continue;   // bahsetme gibi bolunemez parca
    const isaret = rtDilim(rt, a, a + 1)[0]?.[1];
    rt = rtBirlestir(rtDilim(rt, 0, a), yeni ? [isaret ? [yeni, isaret] : [yeni]] : [], rtDilim(rt, b));
    sayi++;
  }
  return { rt, sayi };
}

function uygula(degisenler) {
  const ops = [];
  for (const { k, rt } of degisenler) {
    bekleyeniAl(k.anahtar);
    let hedef = B[k.id];
    for (const p of k.yol.slice(0, -1)) hedef = (hedef[p] ||= {});
    hedef[k.yol[k.yol.length - 1]] = rt;
    ops.push(op.set('block', k.id, k.yol, rt));
    if (k.baslik) yay('baslik', { id: k.id, metin: baslikMetni(B[k.id]) });
  }
  if (!ops.length) return;
  tx(ops);
  const kap = durum.sayfa.kap, kaydir = kap.scrollTop;
  durum.sayfa.ciz();
  kap.scrollTop = kaydir;
}

function degistir(hepsi) {
  if (durum.sayfa.kilitli) { bildir('Sayfa kilitli', 'hata'); return; }
  const q = durum.giris.value, yeni = durum.yeni.value;
  if (!q) return;
  const degisenler = [];
  let toplam = 0;
  if (hepsi) {
    const gorulen = new Set();
    for (const { g } of durum.eslesmeler) {
      const k = kaynak(g.el);
      if (!k || gorulen.has(k.anahtar)) continue;
      gorulen.add(k.anahtar);
      const s = rtDegistir(rtAl(k), q, yeni, durum);
      if (s.sayi) { degisenler.push({ k, rt: s.rt }); toplam += s.sayi; }
    }
  } else {
    const ak = durum.eslesmeler[durum.aktif];
    const k = ak && kaynak(ak.g.el);
    if (!k) { bildir('Bu eşleşme burada değiştirilemiyor', 'hata'); return; }
    const sira = durum.eslesmeler.filter(e => e.g === ak.g).indexOf(ak);
    const s = rtDegistir(rtAl(k), q, yeni, durum, sira);
    if (s.sayi) { degisenler.push({ k, rt: s.rt }); toplam = 1; }
  }
  if (!toplam) { bildir('Hiçbir eşleşme değiştirilmedi'); return; }
  uygula(degisenler);
  if (hepsi) bildir(`${toplam} eşleşme değiştirildi. Geri almak için Ctrl+Z.`);
  ara();
  if (!hepsi) boya();
}

export function bulKapat() {
  if (!durum) return;
  if (DESTEK) { CSS.highlights.delete('bul-hepsi'); CSS.highlights.delete('bul-aktif'); }
  durum.kutu.remove();
  durum.cozucu();
  durum = null;
}

export function bulAc(sayfa, { degistirme = false } = {}) {
  if (!sayfa?.kokId) return;
  const secim = String(getSelection() || '').trim();
  if (durum && durum.sayfa !== sayfa) bulKapat();
  if (!durum) {
    const giris = h('input', { class: 'bul-giris', placeholder: 'Sayfada bul…', spellcheck: 'false' });
    const yeni = h('input', { class: 'bul-giris', placeholder: 'Şununla değiştir…', spellcheck: 'false' });
    const sayac = h('span', { class: 'bul-sayac' });
    const sec = (ad, baslik, anahtar) => h('button', {
      class: 'bul-dugme sec', text: ad, title: baslik,
      onclick: e => { durum[anahtar] = !durum[anahtar]; e.currentTarget.classList.toggle('aktif', durum[anahtar]); ara(); boya(); },
    });
    const satir2 = h('div', { class: 'bul-satir degistir-satir' }, yeni,
      h('button', { class: 'bul-dugme yazili', text: 'Değiştir', onclick: () => degistir(false) }),
      h('button', { class: 'bul-dugme yazili', text: 'Tümünü değiştir', onclick: () => degistir(true) }));
    const kutu = h('div', { class: 'bul-cubugu' },
      h('div', { class: 'bul-satir' },
        h('button', { class: 'bul-dugme ac-kapa', text: '›', title: 'Değiştir (Ctrl+H)', onclick: () => degistirmeAc(!kutu.classList.contains('degistir')) }),
        giris, sayac,
        sec('Aa', 'Büyük/küçük harfe duyarlı', 'buyukKucuk'),
        sec('ab', 'Tam kelime', 'kelime'),
        h('button', { class: 'bul-dugme', text: '↑', title: 'Önceki (Shift+Enter)', onclick: () => git(-1) }),
        h('button', { class: 'bul-dugme', text: '↓', title: 'Sonraki (Enter)', onclick: () => git(1) }),
        h('button', { class: 'bul-dugme', text: '✕', title: 'Kapat (Esc)', onclick: bulKapat })),
      satir2);
    const degistirmeAc = ac => {
      kutu.classList.toggle('degistir', ac);
      kutu.querySelector('.ac-kapa').textContent = ac ? '⌄' : '›';
      if (ac && sayfa.kilitli) yeni.placeholder = 'Sayfa kilitli';
      yeni.disabled = !!sayfa.kilitli;
    };
    let zaman;
    const tekrar = () => { clearTimeout(zaman); zaman = setTimeout(() => { if (durum) { ara(); } }, 250); };
    giris.addEventListener('input', () => { durum.aktif = 0; ara(); boya(); });
    giris.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); git(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); bulKapat(); }
    });
    yeni.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); degistir(e.ctrlKey || e.metaKey); }
      else if (e.key === 'Escape') { e.preventDefault(); bulKapat(); }
    });
    // sayfa degisince ya da yeniden cizilince eslesmeleri tazele
    const cizildi = e => { if (!durum) return; if (e.detail?.sayfa === sayfa) tekrar(); };
    olay.addEventListener('sayfa-cizildi', cizildi);
    sayfa.kap.addEventListener('input', tekrar);
    durum = {
      sayfa, kutu, giris, yeni, sayac, eslesmeler: [], aktif: -1, buyukKucuk: false, kelime: false, degistirmeAc,
      cozucu: () => { olay.removeEventListener('sayfa-cizildi', cizildi); sayfa.kap.removeEventListener('input', tekrar); },
    };
    (sayfa.peek ? sayfa.kap.parentElement : document.body).append(kutu);
    if (sayfa.peek) kutu.classList.add('peek');
  }
  durum.degistirmeAc(degistirme || durum.kutu.classList.contains('degistir'));
  if (secim && !secim.includes('\n') && secim.length < 200) durum.giris.value = secim;
  durum.giris.focus();
  durum.giris.select();
  ara();
  boya();
}

export const bulAcikMi = () => !!durum;
