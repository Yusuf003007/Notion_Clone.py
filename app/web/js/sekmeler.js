// Sekme cubugu.
// Ctrl+T yeni sekme, Ctrl+W kapat, Ctrl+Tab / Ctrl+Shift+Tab gecis, orta tik kapatir,
// kenar cubugunda Ctrl+tik sayfayi yeni sekmede acar. Sekmeler kapanip acilinca geri gelir.
import { sayfaAdi } from './api.js';
import { h } from './ui.js';
import { IKON } from './ikonlar.js';

const ANAHTAR = 'sekmeler';
export const OZEL_ROTALAR = { 'ana-sayfa': ['ev', 'Ana sayfa'], takvim: ['takvim', 'Takvim'] };

let liste = [];          // [{ rota }]  rota: 'ana-sayfa' | 'takvim' | '<sayfa-id>' | '<id>?blok=<id>'
let aktif = 0;
let kap = null;
let gitFn = () => {};
let surukle = null;

function kaydet() { localStorage.setItem(ANAHTAR, JSON.stringify({ liste, aktif })); }
function yukle() {
  try {
    const d = JSON.parse(localStorage.getItem(ANAHTAR) || 'null');
    if (d && Array.isArray(d.liste) && d.liste.length) {
      liste = d.liste.filter(s => s && typeof s.rota === 'string');
      aktif = Math.max(0, Math.min(d.aktif || 0, liste.length - 1));
    }
  } catch { liste = []; }
}

export function sekmeKur(el, { git }) {
  kap = el;
  gitFn = git;
  yukle();
  ciz();
}

export const aktifRota = () => liste[aktif]?.rota || null;

/** Adres degisti (sayfa acildi): aktif sekmenin rotasini guncelle. */
export function rotaDegisti(rota) {
  if (!liste.length) { liste = [{ rota }]; aktif = 0; }
  else liste[aktif].rota = rota;
  kaydet();
  ciz();
}

export function yeniSekme(rota = 'ana-sayfa') {
  liste.splice(aktif + 1, 0, { rota });
  aktif += liste.length > 1 ? 1 : 0;
  kaydet();
  ciz();
  gitFn(rota);
}

export function sekmeKapat(i = aktif) {
  if (liste.length <= 1) { liste = [{ rota: 'ana-sayfa' }]; aktif = 0; kaydet(); ciz(); gitFn('ana-sayfa'); return; }
  const aktifti = i === aktif;
  liste.splice(i, 1);
  if (i < aktif) aktif -= 1;
  if (aktif >= liste.length) aktif = liste.length - 1;
  kaydet();
  ciz();
  if (aktifti) gitFn(liste[aktif].rota);
}

export function sekmeSec(i) {
  if (i < 0 || i >= liste.length) return;
  aktif = i;
  kaydet();
  ciz();
  gitFn(liste[i].rota);
}

export const sonrakiSekme = (yon = 1) => sekmeSec((aktif + yon + liste.length) % liste.length);

/** Sayfa basligi ya da ikonu degisince sekme etiketlerini tazele. */
export function sekmeleriYenile() { ciz(); }

/** Silinen sayfanin sekmelerini kapat. */
export function sayfaSekmeleriniKapat(id) {
  for (let i = liste.length - 1; i >= 0; i--) if (liste[i].rota.split('?')[0] === id && liste.length > 1) liste.splice(i, 1);
  if (aktif >= liste.length) aktif = liste.length - 1;
  kaydet();
  ciz();
}

function etiket(rota) {
  const id = rota.split('?')[0];
  if (OZEL_ROTALAR[id]) return { svg: IKON[OZEL_ROTALAR[id][0]], baslik: OZEL_ROTALAR[id][1] };
  const s = sayfaAdi(id);
  return { emoji: s.ikon, svg: s.ikon ? null : IKON.sayfa, baslik: s.baslik || 'Adsız' };
}

function ciz() {
  if (!kap) return;
  kap.innerHTML = '';
  liste.forEach((s, i) => {
    const e = etiket(s.rota);
    const ikon = e.svg ? h('span', { class: 'sekme-ikon', html: e.svg }) : h('span', { class: 'sekme-ikon emoji', text: e.emoji });
    const sekme = h('div', {
      class: 'sekme' + (i === aktif ? ' aktif' : ''), title: e.baslik, draggable: 'true',
      onclick: () => { if (i !== aktif) sekmeSec(i); },
      onauxclick: ev => { if (ev.button === 1) { ev.preventDefault(); sekmeKapat(i); } },
      onmousedown: ev => { if (ev.button === 1) ev.preventDefault(); },
      ondragstart: ev => { surukle = i; ev.dataTransfer.effectAllowed = 'move'; },
      ondragover: ev => { if (surukle !== null) ev.preventDefault(); },
      ondrop: ev => {
        ev.preventDefault();
        if (surukle === null || surukle === i) return;
        const aktifRotasi = liste[aktif];
        const [tasinan] = liste.splice(surukle, 1);
        liste.splice(i, 0, tasinan);
        aktif = liste.indexOf(aktifRotasi);
        surukle = null;
        kaydet();
        ciz();
      },
      ondragend: () => { surukle = null; },
    }, ikon, h('span', { class: 'sekme-ad', text: e.baslik }),
    h('button', { class: 'sekme-kapat', title: 'Sekmeyi kapat (Ctrl+W)', html: IKON.kapat, onclick: ev => { ev.stopPropagation(); sekmeKapat(i); } }));
    kap.append(sekme);
  });
  kap.append(h('button', { class: 'sekme-yeni', title: 'Yeni sekme (Ctrl+T)', html: IKON.arti, onclick: () => yeniSekme() }));
}
