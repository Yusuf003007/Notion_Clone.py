// Ortak arayuz parcalari: DOM kurucu, menu, popover, modal, bildirim, emoji secici.
import { esc } from './zengin.js';

// Arama karsilastirmasi: "baglanti" ile "bağlantı" ayni sonucu bulsun
const KATLA = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
export const katla = m => String(m ?? '').toLocaleLowerCase('tr').normalize('NFC').replace(/[çğıöşüâîû]/g, c => KATLA[c]);
export const icerir = (metin, q) => !q || katla(metin).includes(katla(q));

export function h(etiket, ozellik = {}, ...cocuklar) {
  const e = document.createElement(etiket);
  for (const [k, v] of Object.entries(ozellik || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of cocuklar.flat()) {
    if (c === null || c === undefined || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export const RENKLER = [
  ['default', 'Varsayılan'], ['gray', 'Gri'], ['brown', 'Kahverengi'], ['orange', 'Turuncu'],
  ['yellow', 'Sarı'], ['green', 'Yeşil'], ['blue', 'Mavi'], ['purple', 'Mor'], ['pink', 'Pembe'], ['red', 'Kırmızı'],
];
export const rastgeleRenk = () => RENKLER[1 + Math.floor(Math.random() * (RENKLER.length - 1))][0];

// konumlandirma

function konumla(kutu, hedef, { yon = 'alt', bosluk = 4 } = {}) {
  const r = hedef instanceof DOMRect || (hedef && 'left' in hedef && !(hedef instanceof Element))
    ? hedef : hedef.getBoundingClientRect();
  kutu.style.visibility = 'hidden';
  document.body.append(kutu);
  const g = kutu.offsetWidth, y = kutu.offsetHeight;
  let x = r.left, ty = yon === 'ust' ? r.top - y - bosluk : (r.bottom ?? r.top) + bosluk;
  if (yon === 'sag') { x = r.right + bosluk; ty = r.top; }
  if (x + g > innerWidth - 8) x = Math.max(8, innerWidth - g - 8);
  if (ty + y > innerHeight - 8) ty = Math.max(8, (yon === 'alt' ? r.top - y - bosluk : innerHeight - y - 8));
  if (ty < 8) ty = 8;
  kutu.style.left = x + 'px';
  kutu.style.top = ty + 'px';
  kutu.style.visibility = '';
}

const acikKatmanlar = [];
export function hepsiniKapat() { while (acikKatmanlar.length) acikKatmanlar.pop().kapat(); }
export const katmanAcikMi = () => acikKatmanlar.length > 0;

document.addEventListener('mousedown', e => {
  for (let i = acikKatmanlar.length - 1; i >= 0; i--) {
    const k = acikKatmanlar[i];
    if (k.el.contains(e.target) || (k.haric && k.haric.contains && k.haric.contains(e.target))) break;
    k.kapat();
  }
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && acikKatmanlar.length) {
    const k = acikKatmanlar[acikKatmanlar.length - 1];
    if (!k.escYok) { e.stopPropagation(); e.preventDefault(); k.kapat(); }
  }
}, true);

export function popover(hedef, icerik, { sinif = '', yon, genislik, kapaninca, haric, escYok } = {}) {
  const el = h('div', { class: 'popover ' + sinif });
  if (genislik) el.style.width = genislik + 'px';
  el.append(icerik);
  const k = {
    el, haric, escYok,
    kapat() {
      const i = acikKatmanlar.indexOf(k);
      if (i < 0) return;
      acikKatmanlar.splice(i, 1);
      el.remove();
      kapaninca && kapaninca();
    },
    konumla() { konumla(el, hedef, { yon }); },
  };
  acikKatmanlar.push(k);
  konumla(el, hedef, { yon });
  return k;
}

// menu
// ogeler: {ad, ikon, aciklama, kisayol, tik(), alt: [...] | () => [...], secili, tehlike, ayirici, baslik, anahtar}

export function menu(hedef, ogeler, { filtre = false, filtreMetni = '', genislik = 260, yon, kapaninca, haric, disFiltre, ustKapat } = {}) {
  const kap = h('div', { class: 'menu' });
  const giris = filtre ? h('input', { class: 'menu-filtre', placeholder: 'Ara...', value: filtreMetni }) : null;
  const liste = h('div', { class: 'menu-liste' });
  if (giris) kap.append(giris);
  kap.append(liste);
  let gorunen = [];
  let sec = 0;
  let altMenu = null;
  const p = popover(hedef, kap, { genislik, yon, kapaninca: () => { altMenu && altMenu.kapat(); kapaninca && kapaninca(); }, haric });

  function ciz(q = '') {
    liste.innerHTML = '';
    q = q.toLocaleLowerCase('tr');
    gorunen = [];
    let sonBaslik = null;
    for (const o of ogeler) {
      if (o.baslik) { sonBaslik = h('div', { class: 'menu-baslik', text: o.baslik }); if (!q) liste.append(sonBaslik); continue; }
      if (o.ayirici) { if (!q) liste.append(h('div', { class: 'menu-ayirici' })); continue; }
      if (q && !icerir((o.ad + ' ' + (o.anahtar || '')), q)) continue;
      if (q && sonBaslik && !sonBaslik.isConnected) liste.append(sonBaslik);
      const i = gorunen.length;
      const satir = h('div', { class: 'menu-oge' + (o.tehlike ? ' tehlike' : '') + (o.pasif ? ' pasif' : '') },
        o.ikon !== undefined ? h('span', { class: 'menu-ikon', html: o.ikonHtml || esc(o.ikon) }) : null,
        h('span', { class: 'menu-ad' }, o.ad, o.aciklama ? h('small', { text: o.aciklama }) : null),
        o.kisayol ? h('kbd', { text: o.kisayol }) : null,
        o.secili ? h('span', { class: 'menu-tik', text: '✓' }) : null,
        o.alt ? h('span', { class: 'menu-ok', text: '›' }) : null);
      satir.addEventListener('mousemove', () => isaretle(i));
      satir.addEventListener('mousedown', e => e.preventDefault());
      satir.addEventListener('click', () => calistir(i));
      liste.append(satir);
      gorunen.push({ o, satir });
    }
    if (!gorunen.length) liste.append(h('div', { class: 'menu-bos', text: 'Sonuç yok' }));
    isaretle(0);
  }
  function isaretle(i) {
    sec = Math.max(0, Math.min(i, gorunen.length - 1));
    gorunen.forEach((g, j) => g.satir.classList.toggle('aktif', j === sec));
    gorunen[sec] && gorunen[sec].satir.scrollIntoView({ block: 'nearest' });
  }
  function calistir(i) {
    const g = gorunen[i];
    if (!g || g.o.pasif) return;
    if (g.o.alt) {
      altMenu && altMenu.kapat();
      const alt = typeof g.o.alt === 'function' ? g.o.alt() : g.o.alt;
      altMenu = menu(g.satir, alt, { yon: 'sag', genislik: 220, filtre: alt.length > 12, ustKapat: () => { p.kapat(); ustKapat && ustKapat(); } });
      return;
    }
    p.kapat();
    ustKapat && ustKapat();
    g.o.tik && g.o.tik();
  }
  ciz(filtreMetni);
  const tus = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); isaretle((sec + 1) % Math.max(1, gorunen.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); isaretle((sec - 1 + gorunen.length) % Math.max(1, gorunen.length)); }
    else if (e.key === 'Enter') { e.preventDefault(); calistir(sec); }
    else if (e.key === 'ArrowRight' && gorunen[sec] && gorunen[sec].o.alt) { e.preventDefault(); calistir(sec); }
  };
  if (giris) {
    giris.addEventListener('input', () => ciz(giris.value));
    giris.addEventListener('keydown', tus);
    setTimeout(() => giris.focus(), 0);
  }
  return {
    kapat: () => p.kapat(),
    filtrele: q => ciz(q),
    tus: e => { tus(e); return ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key) && gorunen.length > 0; },
    bosMu: () => gorunen.length === 0,
    el: kap,
    disFiltre,
  };
}

// modal / bildirim / sorular

export function modal(icerik, { genislik = 560, sinif = '', kapaninca } = {}) {
  const arka = h('div', { class: 'modal-arka' });
  const kutu = h('div', { class: 'modal ' + sinif, style: { width: genislik + 'px' } }, icerik);
  arka.append(kutu);
  document.body.append(arka);
  const k = {
    el: kutu,
    kapat() {
      const i = acikKatmanlar.indexOf(k);
      if (i >= 0) acikKatmanlar.splice(i, 1);
      arka.remove();
      kapaninca && kapaninca();
    },
  };
  arka.addEventListener('mousedown', e => { if (e.target === arka) k.kapat(); });
  acikKatmanlar.push(k);
  return k;
}

export function bildir(mesaj, tip = 'bilgi', sure = 2600) {
  let kap = document.getElementById('bildirimler');
  if (!kap) { kap = h('div', { id: 'bildirimler' }); document.body.append(kap); }
  const b = h('div', { class: 'bildirim ' + tip, text: mesaj });
  kap.append(b);
  setTimeout(() => { b.classList.add('gidiyor'); setTimeout(() => b.remove(), 300); }, sure);
}

export function onayla(mesaj, { evet = 'Evet', tehlike = false } = {}) {
  return new Promise(coz => {
    let sonuc = false;
    const m = modal(h('div', { class: 'soru' },
      h('p', { text: mesaj }),
      h('div', { class: 'soru-dugmeler' },
        h('button', { class: 'dugme', text: 'Vazgeç', onclick: () => m.kapat() }),
        h('button', { class: 'dugme ' + (tehlike ? 'kirmizi' : 'mavi'), text: evet, onclick: () => { sonuc = true; m.kapat(); } }))),
    { genislik: 380, kapaninca: () => coz(sonuc) });
    setTimeout(() => m.el.querySelector('.dugme:last-child').focus(), 0);
  });
}

export function sor(baslik, varsayilan = '', { cokSatir = false, aciklama = '' } = {}) {
  return new Promise(coz => {
    let sonuc = null;
    const giris = cokSatir ? h('textarea', { class: 'giris', rows: 6 }) : h('input', { class: 'giris' });
    giris.value = varsayilan;
    const tamam = () => { sonuc = giris.value; m.kapat(); };
    giris.addEventListener('keydown', e => { if (e.key === 'Enter' && (!cokSatir || e.ctrlKey)) { e.preventDefault(); tamam(); } });
    const m = modal(h('div', { class: 'soru' },
      h('h3', { text: baslik }), aciklama ? h('p', { class: 'soluk', text: aciklama }) : null, giris,
      h('div', { class: 'soru-dugmeler' },
        h('button', { class: 'dugme', text: 'Vazgeç', onclick: () => m.kapat() }),
        h('button', { class: 'dugme mavi', text: 'Tamam', onclick: tamam }))),
    { genislik: 440, kapaninca: () => coz(sonuc) });
    setTimeout(() => { giris.focus(); giris.select && giris.select(); }, 0);
  });
}

// emoji

const EMOJI = {
  'Sik kullanilan': '📄 📝 📚 📒 📌 📎 ✅ ☑️ ⭐ 🔥 💡 🚀 🎯 📊 📈 🗂️ 🗓️ 📅 🧠 💻 🐍 🔒 🔑 🛡️ ⚙️ 🧪 🎓 🏫 ✏️ 🖊️',
  'Yuzler': '😀 😃 😄 😁 😆 😅 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤪 🤓 😎 🧐 🤔 🤨 😐 😑 😶 🙄 😏 😴 😌 😮 😲 😳 🥺 😢 😭 😤 😡 🤯 😱 🥳 🤗 🤫 🤐 🥶 🥵',
  'Insanlar': '👍 👎 👏 🙌 👋 🤝 🙏 💪 👀 🧑‍💻 👩‍🏫 👨‍🎓 🧑‍🔬 🕵️ 🧑‍🎨 🏃 🚶 🧘',
  'Doga': '🌱 🌿 🍀 🌵 🌲 🌳 🌸 🌻 🌼 🍁 🍂 🌍 🌙 ⭐ ☀️ ⛅ 🌧️ ❄️ 🌈 🌊 🐶 🐱 🦊 🐻 🐼 🐨 🦁 🐸 🐢 🐝 🦋 🐙',
  'Yiyecek': '🍎 🍊 🍋 🍉 🍇 🍓 🍒 🥑 🥕 🌽 🍞 🧀 🍕 🍔 🍟 🌮 🍜 🍣 🍪 🍩 🍫 ☕ 🍵 🧃',
  'Nesneler': '📱 💻 🖥️ ⌨️ 🖱️ 💾 📷 🎥 📺 📻 ⏰ ⌛ 🔋 🔌 💰 💳 📦 📫 📮 🗃️ 🗄️ 📁 📂 🧾 📋 📐 📏 ✂️ 🔍 🔬 🔭 🧲 🧰 🔧 🔨 🛠️ 🎨 🎮 🎲 🎧 🎵 🏆 🎁',
  'Semboller': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 ✔️ ❌ ⚠️ ❓ ❗ 💯 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ ➡️ ⬅️ ⬆️ ⬇️ 🔁 ♻️ 🆕 🆗',
};
export const tumEmojiler = () => Object.values(EMOJI).join(' ').split(' ').filter(Boolean);

export function emojiSec(hedef, { kaldirilabilir = true } = {}) {
  return new Promise(coz => {
    let secilen;
    const ust = h('div', { class: 'emoji-ust' },
      h('button', { class: 'dugme kucuk', text: '🎲 Rastgele', onclick: () => { const t = tumEmojiler(); secilen = t[Math.floor(Math.random() * t.length)]; p.kapat(); } }),
      kaldirilabilir ? h('button', { class: 'dugme kucuk', text: 'Kaldır', onclick: () => { secilen = null; p.kapat(); } }) : null);
    const govde = h('div', { class: 'emoji-govde' });
    for (const [ad, liste] of Object.entries(EMOJI)) {
      govde.append(h('div', { class: 'menu-baslik', text: ad }));
      const izgara = h('div', { class: 'emoji-izgara' });
      for (const em of liste.split(' ').filter(Boolean)) {
        izgara.append(h('button', { class: 'emoji', text: em, onclick: () => { secilen = em; p.kapat(); } }));
      }
      govde.append(izgara);
    }
    const p = popover(hedef, h('div', { class: 'emoji-secici' }, ust, govde), { genislik: 352, kapaninca: () => coz(secilen) });
  });
}

// zaman

export function zamanFark(ms) {
  if (!ms) return '';
  const fark = (Date.now() - ms) / 1000;
  if (fark < 45) return 'az önce';
  if (fark < 3600) return Math.round(fark / 60) + ' dk önce';
  if (fark < 86400) return Math.round(fark / 3600) + ' saat önce';
  if (fark < 86400 * 7) return Math.round(fark / 86400) + ' gün önce';
  return new Date(ms).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const tarihAnahtari = t => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function indir(url) {
  const a = h('a', { href: url, download: '' });
  document.body.append(a);
  a.click();
  a.remove();
}

export async function panoyaKopyala(metin) {
  try { await navigator.clipboard.writeText(metin); bildir('Panoya kopyalandı'); }
  catch {
    const t = h('textarea'); t.value = metin; document.body.append(t); t.select();
    document.execCommand('copy'); t.remove(); bildir('Panoya kopyalandı');
  }
}
